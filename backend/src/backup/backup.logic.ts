import {
  Injectable,
  Logger,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
  createWriteStream,
  writeFileSync,
  createReadStream,
  rmSync,
  readFileSync,
  appendFileSync,
  openSync,
  readSync,
  closeSync,
  copyFileSync,
  renameSync,
} from 'fs';
import { cp, readdir, rm } from 'fs/promises';
import { execFile, spawn } from 'child_process';
import { pipeline } from 'stream/promises';
import { promisify } from 'util';
import * as archiver from 'archiver';
import * as crypto from 'crypto';
import { SettingsService } from '../settings';
import { EncryptionService } from './encryption.service';
import { removeBackupLeftovers } from './backup-leftovers';
import { commitRestoreSql, emptySchemaSql } from './replace-database';
import { isFromNewerVersion, resolveAppVersion } from '../config/app-version';

import {
  getBackupSystemDir,
  getBackupTempUploadsDir,
  getInstallDir,
  getPgBinaryPath,
  getTarBinaryPath,
  getProcedureStorageDir,
  getEvidenceStorageDir,
  getTodoAttachmentsDir,
  getUploadsDir,
  resolveDataPath,
} from '../config/app-paths';

export type BackupSourceType = 'backup_name' | 'temp_upload_path';

/** One step (dump, archive, restore): long enough for a large database. */
const TOOL_TIMEOUT_MS = 3600_000;
const USUAL_DATABASE_CONTAINERS = ['taskmaster_db', 'taskmaster_local_db'];

export interface RestoreResult {
  status: string;
  message: string;
  /** The data is there, but the migrations of this version could not be applied. */
  migrationsPending: boolean;
  /** The data is there, but some files of the archive could not be put back. */
  filesIncomplete: boolean;
  backupVersion?: string;
  backupDate?: string;
}

@Injectable()
export class BackupLogicService {
  private readonly logger = new Logger(BackupLogicService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly settings: SettingsService,
    private readonly encryptionService: EncryptionService,
  ) {}

  /**
   * Check if the current encryption key is the default one from .env.example
   */
  isEncryptionKeyDefault(): boolean {
    const key = this.configService.get<string>('BACKUP_ENCRYPTION_KEY');
    const defaultKeys = [
      'change-me-to-a-random-hex-string',
      'your-secure-encryption-key-min-32-chars',
    ];
    // We trim to handle potential accidental whitespace
    const trimmedKey = key?.trim();
    return !!trimmedKey && defaultKeys.includes(trimmedKey);
  }

  /**
   * Check if an encryption key is configured.
   */
  isEncryptionKeyPresent(): boolean {
    const key = this.configService.get<string>('BACKUP_ENCRYPTION_KEY');
    return !!key && key.trim().length > 0;
  }

  /**
   * Absolute folder holding the backup archives, without creating it.
   *
   * BACKUP_STORAGE_PATH (the deployment choice, shown as such in the UI) comes
   * first. The stored `backup.path` setting always has a value (it defaults to
   * `./backups`), so putting it first made the environment variable dead.
   */
  async resolveStoragePath(): Promise<string> {
    const envPath = this.configService
      .get<string>('BACKUP_STORAGE_PATH')
      ?.trim();
    const settingPath = await this.settings.getRawValue('backup.path');

    const rawPath = envPath || settingPath || getBackupSystemDir();

    // Resolve relative paths against the writable service data root.
    return resolveDataPath(rawPath);
  }

  /**
   * Get the effective storage path, creating the folder when missing.
   */
  private async getStoragePath(): Promise<string> {
    const absolutePath = await this.resolveStoragePath();

    if (!existsSync(absolutePath)) {
      this.logger.log(`Creating backup storage directory: ${absolutePath}`);
      mkdirSync(absolutePath, { recursive: true });
    }

    return absolutePath;
  }

  /**
   * Create a System Snapshot (Disaster Recovery).
   */
  async createSystemSnapshot(type: 'DB' | 'FULL' = 'FULL'): Promise<{
    filename: string;
    size: number;
    path: string;
  }> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const id = Math.random().toString(36).substring(2, 6);
    const backupName = `backup_${timestamp}_${id}_${type}`;

    const backupDir = await this.getStoragePath();

    // Temp directory for assembling the archive
    const tempDir = join(backupDir, `temp_${backupName}`);

    // Final encrypted file path
    const finalFilename = `${backupName}.tar.gz.enc`;
    const finalPath = join(backupDir, finalFilename);
    const partialPath = `${finalPath}.partial`;

    try {
      mkdirSync(tempDir, { recursive: true });

      // 1. Dump Database
      await this.dumpDatabase(tempDir);

      // 2. Add Metadata Manifest
      const manifest = {
        version: '2.0',
        type,
        timestamp: new Date(),
        appVersion: resolveAppVersion(),
        checksum: 'pending', // Calculated during streaming
      };
      writeFileSync(
        join(tempDir, 'manifest.json'),
        JSON.stringify(manifest, null, 2),
      );

      // 3. Collect Artifacts (if FULL)
      if (type === 'FULL') {
        await this.collectSystemArtifacts(tempDir);
      }

      // 4. Create Archive & Encrypt Stream
      await this.archiveAndEncrypt(tempDir, partialPath);

      // 4.5 Sign Archive with HMAC SHA256
      const hmacKey = this.configService.get<string>('BACKUP_ENCRYPTION_KEY');
      if (!hmacKey)
        throw new InternalServerErrorException('Missing BACKUP_ENCRYPTION_KEY');
      const signature = await this.signFile(partialPath, hmacKey);
      appendFileSync(partialPath, Buffer.from(signature + '##HMAC##', 'utf8'));
      renameSync(partialPath, finalPath);

      // 5. Cleanup Temp
      rmSync(tempDir, { recursive: true, force: true });

      const stats = statSync(finalPath);
      this.logger.log(
        `Backup created successfully: ${finalFilename} (${(stats.size / 1024 / 1024).toFixed(2)} MB)`,
      );

      await this.removeLeftovers();

      // A retention failure must not delete a successfully signed backup.
      try {
        await this.cleanupExpired();
      } catch (error) {
        this.logger.warn(
          `Backup created, but retention cleanup failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        );
      }

      return {
        filename: finalFilename,
        size: stats.size,
        path: finalPath,
      };
    } catch (error: unknown) {
      if (error instanceof Error) {
        this.logger.error('Backup creation failed');
        this.logger.error(`CWD: ${process.cwd()}`);
        this.logger.error(`PATH: ${process.env.PATH}`);
        this.logger.error(
          `Key exists: ${!!this.configService.get('BACKUP_ENCRYPTION_KEY')}`,
        );
        this.logger.error(`Error name: ${error.name}`);
        this.logger.error(`Error message: ${error.message}`);
        this.logger.error(`Error stack: ${error.stack}`);
      } else {
        this.logger.error('Backup creation failed with an unknown error');
      }

      // Cleanup artifacts on failure
      if (existsSync(tempDir))
        rmSync(tempDir, { recursive: true, force: true });
      if (existsSync(partialPath)) unlinkSync(partialPath);
      if (existsSync(finalPath)) unlinkSync(finalPath);
      throw new InternalServerErrorException(
        'Backup creation failed: ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  /** Run directly, without cmd.exe/sh quoting or binary stdout conversion. */
  private async runTool(
    executable: string,
    args: string[],
    env: NodeJS.ProcessEnv = process.env,
    outputPath?: string,
    inputPath?: string,
  ): Promise<void> {
    const outputFd = outputPath ? openSync(outputPath, 'w') : undefined;
    const inputFd = inputPath ? openSync(inputPath, 'r') : undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(executable, args, {
          env,
          windowsHide: true,
          timeout: TOOL_TIMEOUT_MS,
          stdio: [inputFd ?? 'ignore', outputFd ?? 'ignore', 'pipe'],
        });
        let stderr = '';
        child.stderr?.on('data', (chunk: Buffer) => {
          stderr = (stderr + chunk.toString()).slice(-65536);
        });
        let spawnError: Error | undefined;
        child.on('error', (error) => {
          spawnError = error;
        });
        // close fires after stdio is closed, including after a spawn error.
        child.on('close', (code, signal) => {
          if (spawnError) return reject(spawnError);
          if (code === 0) return resolve();
          const detail =
            stderr.trim() || `exit code ${code}, signal ${signal ?? 'none'}`;
          reject(new Error(detail));
        });
      });
    } finally {
      if (outputFd !== undefined) closeSync(outputFd);
      if (inputFd !== undefined) closeSync(inputFd);
    }
  }

  private getDatabaseEnv(): NodeJS.ProcessEnv {
    const databaseUrl = this.configService.get<string>('DATABASE_URL');
    if (!databaseUrl)
      throw new BadRequestException('DATABASE_URL not configured');
    let url: URL;
    try {
      url = new URL(databaseUrl);
      if (!['postgres:', 'postgresql:'].includes(url.protocol))
        throw new Error();
    } catch {
      throw new BadRequestException(
        'DATABASE_URL must be a valid PostgreSQL URL',
      );
    }
    return {
      ...process.env,
      PGPASSWORD: decodeURIComponent(url.password),
      PGUSER: decodeURIComponent(url.username),
      PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
      PGPORT: url.port || '5432',
      PGDATABASE: decodeURIComponent(url.pathname.substring(1)),
      PGCONNECT_TIMEOUT: '15',
      ...(url.searchParams.has('sslmode')
        ? { PGSSLMODE: url.searchParams.get('sslmode')! }
        : {}),
    };
  }

  private safeToolError(error: unknown, env: NodeJS.ProcessEnv): string {
    let message = error instanceof Error ? error.message : String(error);
    for (const secret of [
      env.PGPASSWORD,
      this.configService.get<string>('DATABASE_URL'),
    ]) {
      if (secret) message = message.split(secret).join('****');
    }
    return message;
  }

  private async dumpDatabase(targetDir: string): Promise<void> {
    const env = this.getDatabaseEnv();
    const dumpPath = join(targetDir, 'db.dump');
    const binary = getPgBinaryPath('pg_dump');
    try {
      await this.runTool(binary, ['--format=c', '--file', dumpPath], env);
    } catch (error) {
      const message = this.safeToolError(error, env);
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && !message.includes('server version mismatch')) {
        throw new Error(`pg_dump failed: ${message}`);
      }

      const { containers, refused } = await this.getDatabaseContainers(env);
      const fallbackErrors = refused;
      for (const container of containers) {
        try {
          // Docker inherits PGPASSWORD from env; never put its value in argv.
          await this.runTool(
            'docker',
            [
              'exec',
              '-e',
              'PGPASSWORD',
              container,
              'pg_dump',
              '-U',
              env.PGUSER || 'taskmaster',
              '--format=c',
              env.PGDATABASE || 'taskmaster',
            ],
            env,
            dumpPath,
          );
          if (statSync(dumpPath).size === 0)
            throw new Error('Docker pg_dump produced an empty dump');
          return;
        } catch (dockerError) {
          fallbackErrors.push(
            `${container}: ${this.safeToolError(dockerError, env)}`,
          );
        }
      }
      throw new Error(
        `Database dump failed: ${message}. Check PG_BIN_PATH (PostgreSQL bin directory), ` +
          `the PostgreSQL client version and service account permissions. ` +
          `Docker fallback failed: ${fallbackErrors.join(' | ')}`,
      );
    }
    if (!existsSync(dumpPath) || statSync(dumpPath).size === 0) {
      throw new Error('pg_dump produced an empty database dump');
    }
  }

  /**
   * Containers that can stand in for the client tools of this server. The database
   * reached inside one must be the one of DATABASE_URL, or a backup would save, and a
   * restore overwrite, someone else's data: a container found by its usual name only
   * counts when it publishes the port the application connects to.
   */
  private async getDatabaseContainers(
    env: NodeJS.ProcessEnv,
  ): Promise<{ containers: string[]; refused: string[] }> {
    const configured = this.configService
      .get<string>('BACKUP_DOCKER_CONTAINER')
      ?.trim();
    if (configured) return { containers: [configured], refused: [] };
    if (this.isNonLocalHost(env.PGHOST))
      return { containers: [env.PGHOST!.trim()], refused: [] };

    const containers: string[] = [];
    const refused: string[] = [];
    for (const name of USUAL_DATABASE_CONTAINERS) {
      try {
        const ports = await this.publishedPorts(name);
        if (ports.includes(env.PGPORT || '5432')) containers.push(name);
        else
          refused.push(
            `${name}: does not publish port ${env.PGPORT || '5432'} of DATABASE_URL`,
          );
      } catch (error) {
        refused.push(`${name}: ${this.safeToolError(error, env)}`);
      }
    }
    return { containers, refused };
  }

  /** Host ports leading to PostgreSQL in a container. */
  private async publishedPorts(container: string): Promise<string[]> {
    const { stdout } = await promisify(execFile)(
      'docker',
      ['port', container, '5432/tcp'],
      { timeout: 15_000, windowsHide: true },
    );
    return stdout
      .split('\n')
      .map((line) => line.trim().split(':').pop() ?? '')
      .filter(Boolean);
  }

  private isNonLocalHost(host?: string): boolean {
    const normalizedHost = host?.trim().toLowerCase();

    return (
      !!normalizedHost &&
      !['localhost', '127.0.0.1', '::1'].includes(normalizedHost)
    );
  }

  private async collectSystemArtifacts(targetDir: string): Promise<void> {
    // Resolve artifacts from the same data root as the features that write them. Any
    // failure is fatal: a FULL snapshot must not silently omit files.
    for (const { name, source } of [
      { name: 'uploads', source: getUploadsDir() },
      { name: 'evidence', source: getEvidenceStorageDir(false) },
      { name: 'procedures', source: getProcedureStorageDir() },
      { name: 'todo-attachments', source: getTodoAttachmentsDir(false) },
    ]) {
      if (!existsSync(source)) continue;
      this.logger.log(`Collecting ${name} from: ${source}`);
      await cp(source, join(targetDir, name), { recursive: true });
    }

    // SECURITY (AUDIT.md Finding #4): .env is NEVER included in a FULL backup.
    // Rationale: an exfiltrated archive must not bootstrap an attack — the .env
    // contains AUTH_SECRET, BACKUP_ENCRYPTION_KEY (the one that could decrypt
    // this very archive), DATABASE_URL credentials and OIDC/SAML/SMTP secrets.
    // Operators must reconfigure secrets from their KMS / vault on restore.
    this.logger.log(
      'System artifact collection skipping .env by design (AUDIT #4). ' +
        'Reconfigure secrets from the vault on restore.',
    );
  }

  private async archiveAndEncrypt(
    sourceDir: string,
    destPath: string,
  ): Promise<void> {
    const archive = archiver.default('tar', {
      gzip: true,
      gzipOptions: { level: 9 },
    });
    const completion = pipeline(
      archive,
      this.encryptionService.createEncryptStream(),
      createWriteStream(destPath),
    );
    archive.directory(sourceDir, false);
    await Promise.all([completion, archive.finalize()]);
  }

  async listBackups() {
    const backupDir = await this.getStoragePath();

    if (!existsSync(backupDir)) {
      this.logger.warn(`Backup directory does not exist: ${backupDir}`);
      return [];
    }

    const files = readdirSync(backupDir);
    const filteredFiles = files.filter((f) => f.endsWith('.enc'));

    if (files.length > 0 && filteredFiles.length === 0) {
      this.logger.warn(
        `Directory ${backupDir} contains ${files.length} files but none match *.enc filter. First file: ${files[0]}`,
      );
    }

    return filteredFiles
      .map((f) => {
        const stats = statSync(join(backupDir, f));
        return {
          filename: f,
          size: stats.size,
          createdAt: stats.mtime,
          type: f.includes('_FULL') ? 'FULL' : 'DB',
        };
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async cleanupExpired(): Promise<number> {
    const count =
      (await this.settings.getRawValue('backup.retention.count')) || 10;
    const backups = await this.listBackups();
    const backupDir = await this.getStoragePath();
    let deleted = 0;

    if (backups.length > count) {
      const toDelete = backups.slice(count);
      toDelete.forEach((b) => {
        try {
          unlinkSync(join(backupDir, b.filename));
          this.logger.log(`Retention cleanup: deleted ${b.filename}`);
          deleted++;
        } catch (e) {
          this.logger.error(`Failed to delete backup ${b.filename}`, e);
        }
      });
    }

    return deleted;
  }

  async getBackupPath(filename: string) {
    if (
      filename.includes('..') ||
      filename.includes('/') ||
      filename.includes('\\')
    ) {
      throw new BadRequestException('Invalid filename');
    }
    const backupDir = await this.getStoragePath();
    const path = join(backupDir, filename);
    if (!existsSync(path)) throw new BadRequestException('File not found');
    return path;
  }

  private getTempUploadPath(filename: string): string {
    if (
      !filename ||
      filename.includes('..') ||
      filename.includes('/') ||
      filename.includes('\\')
    ) {
      throw new BadRequestException('Invalid temp filename');
    }

    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) {
      throw new BadRequestException('Invalid temp filename');
    }

    const tempPath = join(getBackupTempUploadsDir(), filename);
    if (!existsSync(tempPath)) {
      throw new BadRequestException('Temp backup file not found');
    }

    return tempPath;
  }

  private async resolveSourcePath(
    sourceRef: string,
    source: BackupSourceType,
  ): Promise<string> {
    if (source === 'temp_upload_path') {
      return this.getTempUploadPath(sourceRef);
    }
    return this.getBackupPath(sourceRef);
  }

  async deleteBackup(filename: string) {
    const path = await this.getBackupPath(filename);
    unlinkSync(path);
  }

  async importBackup(tempPath: string, originalName: string): Promise<any> {
    const safeName = originalName.replace(/[^a-zA-Z0-9_.-]/g, '_');
    // The history only lists *.enc files: anything else would vanish silently.
    if (!safeName.endsWith('.enc')) {
      if (existsSync(tempPath)) unlinkSync(tempPath);
      throw new BadRequestException('Only .enc backup files can be imported');
    }

    const backupDir = await this.getStoragePath();
    const destPath = join(backupDir, safeName);

    if (existsSync(destPath)) {
      throw new BadRequestException('A backup with this name already exists');
    }

    try {
      renameSync(tempPath, destPath);
    } catch {
      copyFileSync(tempPath, destPath);
      unlinkSync(tempPath);
    }

    return {
      filename: safeName,
      status: 'imported',
      message: 'File added to backup history',
    };
  }

  async validateBackup(
    sourceRef: string,
    source: BackupSourceType = 'backup_name',
  ): Promise<{
    isValid: boolean;
    needsDecryptionKey: boolean;
    manifest?: any;
    error?: string;
    details?: string;
  }> {
    let filepath: string;
    try {
      filepath = await this.resolveSourcePath(sourceRef, source);
    } catch {
      return {
        isValid: false,
        needsDecryptionKey: false,
        error: 'File not found',
      };
    }

    const backupDir = await this.getStoragePath();
    const validId = Math.random().toString(36).substring(7);
    const tempDir = join(backupDir, `validate_${validId}`);
    const extractDir = join(tempDir, 'extracted');

    try {
      mkdirSync(extractDir, { recursive: true });

      const hmacKey = this.configService.get<string>('BACKUP_ENCRYPTION_KEY');
      if (!hmacKey)
        throw new InternalServerErrorException('Missing BACKUP_ENCRYPTION_KEY');
      const sigStatus = await this.verifyFileSignature(filepath, hmacKey);

      if (!sigStatus.hasSignature) {
        return {
          isValid: false,
          needsDecryptionKey: false,
          error:
            'Security Error: Backup signature (.sig or appended) is missing. Cannot verify integrity.',
        };
      }

      if (sigStatus.hasSignature && !sigStatus.isValid) {
        return {
          isValid: false,
          needsDecryptionKey: false,
          error:
            'Security Error: Invalid HMAC signature. Backup file is corrupted or tampered with.',
        };
      }

      try {
        await this.decryptAndExtract(
          filepath,
          extractDir,
          undefined,
          ['manifest.json', 'db.dump'],
          sigStatus.hasSignature,
        );
      } catch (e: unknown) {
        if (
          e instanceof Error &&
          (e.message.includes('Decryption failed') ||
            e.message.includes('bad decrypt'))
        ) {
          return {
            isValid: false,
            needsDecryptionKey: true,
            error: 'Encrypted with unknown key',
          };
        }
        throw e;
      }

      const manifestPath = join(extractDir, 'manifest.json');
      if (!existsSync(manifestPath)) {
        return {
          isValid: false,
          needsDecryptionKey: false,
          error: 'Missing manifest.json',
        };
      }

      const manifestContent = readFileSync(manifestPath, 'utf-8');
      const manifest = JSON.parse(manifestContent) as { appVersion?: string };
      this.requireDatabaseDump(extractDir);
      const currentVersion = resolveAppVersion();
      if (isFromNewerVersion(manifest.appVersion, currentVersion)) {
        return {
          isValid: false,
          needsDecryptionKey: false,
          manifest,
          error: this.newerVersionMessage(manifest.appVersion, currentVersion),
        };
      }

      return {
        isValid: true,
        needsDecryptionKey: false,
        manifest,
        details:
          manifest.appVersion !== currentVersion
            ? `Version mismatch (Backup: ${manifest.appVersion}, Current: ${currentVersion})`
            : undefined,
      };
    } catch (error: unknown) {
      this.logger.error(`Validation failed for ${sourceRef}`, error);
      return {
        isValid: false,
        needsDecryptionKey: false,
        error: error instanceof Error ? error.message : 'Validation failed',
      };
    } finally {
      if (existsSync(tempDir))
        rmSync(tempDir, { recursive: true, force: true });
    }
  }

  private newerVersionMessage(backup: string | undefined, app: string): string {
    return (
      `Version Mismatch: Backup is ${backup}, App is ${app}. ` +
      `Update Taskmaster to that version first, or use force to override.`
    );
  }

  private requireDatabaseDump(directory: string): string {
    const dumpPath = join(directory, 'db.dump');
    if (
      !existsSync(dumpPath) ||
      !statSync(dumpPath).isFile() ||
      statSync(dumpPath).size === 0
    ) {
      throw new BadRequestException('Invalid Backup: Missing or empty db.dump');
    }
    return dumpPath;
  }

  async restoreSystemSnapshot(
    sourceRef: string,
    options: { decryptionKey?: string; force?: boolean } = {},
    source: BackupSourceType = 'backup_name',
  ): Promise<RestoreResult> {
    const filepath = await this.resolveSourcePath(sourceRef, source);

    const backupDir = await this.getStoragePath();
    const restoreId = Math.random().toString(36).substring(7);
    const tempDir = join(backupDir, `restore_${restoreId}`);
    const extractDir = join(tempDir, 'extracted');

    try {
      mkdirSync(extractDir, { recursive: true });

      const hmacKey = this.configService.get<string>('BACKUP_ENCRYPTION_KEY');
      if (!hmacKey)
        throw new InternalServerErrorException('Missing BACKUP_ENCRYPTION_KEY');
      const sigStatus = await this.verifyFileSignature(filepath, hmacKey);

      if (!sigStatus.hasSignature) {
        throw new BadRequestException(
          'Security Error: Backup signature is missing. Restoration blocked.',
        );
      }
      if (!sigStatus.isValid) {
        throw new BadRequestException(
          'Security Error: Invalid HMAC signature. Backup file is corrupted or tampered with.',
        );
      }

      await this.decryptAndExtract(
        filepath,
        extractDir,
        options.decryptionKey,
        undefined,
        sigStatus.hasSignature,
      );

      const manifestPath = join(extractDir, 'manifest.json');
      if (!existsSync(manifestPath)) {
        throw new BadRequestException('Invalid Backup: Missing manifest.json');
      }

      const manifestContent = readFileSync(manifestPath, 'utf-8');
      const manifest = JSON.parse(manifestContent) as {
        appVersion?: string;
        timestamp?: string;
      };

      const dumpPath = this.requireDatabaseDump(extractDir);
      const currentVersion = resolveAppVersion();
      if (
        !options.force &&
        isFromNewerVersion(manifest.appVersion, currentVersion)
      ) {
        throw new BadRequestException(
          this.newerVersionMessage(manifest.appVersion, currentVersion),
        );
      }

      // The database first: it is replaced whole or not at all, so a failure here
      // leaves the installation exactly as it was, files included.
      await this.restoreDatabase(dumpPath);
      const migrationsPending = !(await this.applyMigrations());
      const filesIncomplete = !(await this.restoreFiles(extractDir));

      const remaining = [
        migrationsPending &&
          'the database could not be brought to the current version: apply the migrations, then restart Taskmaster',
        filesIncomplete &&
          'some files could not be put back: see the server log, then restore again',
      ].filter(Boolean);
      return {
        status: 'success',
        message: remaining.length
          ? `Data restored, but ${remaining.join('; ')}`
          : 'System restored successfully',
        migrationsPending,
        filesIncomplete,
        backupVersion: manifest.appVersion,
        backupDate: manifest.timestamp,
      };
    } catch (error) {
      this.logger.error('Restore failed', error);
      throw error;
    } finally {
      if (existsSync(tempDir))
        rmSync(tempDir, { recursive: true, force: true });
      if (source === 'temp_upload_path' && existsSync(filepath)) {
        try {
          unlinkSync(filepath);
        } catch (e) {
          this.logger.warn(`Failed to cleanup temp file ${filepath}`, e);
        }
      }
    }
  }

  private async decryptAndExtract(
    inputPath: string,
    outputDir: string,
    key?: string,
    fileToExtract?: string | string[],
    hasSignature: boolean = false,
  ): Promise<void> {
    const stats = statSync(inputPath);
    const streamEnd = hasSignature ? Math.max(0, stats.size - 73) : undefined;
    const tempTar = join(outputDir, '../temp.tar.gz');
    const isEncrypted = inputPath.endsWith('.enc');
    try {
      // Initialize the decryptor before opening files, and await closed handles
      // before extraction/cleanup (required on Windows).
      const decrypt = isEncrypted
        ? this.encryptionService.createDecryptStream(key)
        : undefined;
      const input = createReadStream(
        inputPath,
        streamEnd !== undefined ? { end: streamEnd } : undefined,
      );
      const output = createWriteStream(tempTar);
      try {
        if (decrypt) await pipeline(input, decrypt, output);
        else await pipeline(input, output);
      } catch {
        throw new BadRequestException(
          isEncrypted
            ? 'Decryption failed. Invalid key or corrupt file.'
            : 'Stream processing failed',
        );
      }
      await this.runTool(getTarBinaryPath(), [
        '-xzf',
        tempTar,
        '-C',
        outputDir,
        ...(fileToExtract
          ? Array.isArray(fileToExtract)
            ? fileToExtract
            : [fileToExtract]
          : []),
      ]);
    } finally {
      if (existsSync(tempTar)) unlinkSync(tempTar);
    }
  }

  /**
   * Puts the files of an archive back. Older archives do not have every folder.
   * The data is already in place: a failure is reported, not thrown.
   */
  private async restoreFiles(extractDir: string): Promise<boolean> {
    let complete = true;
    for (const { name, target } of [
      { name: 'uploads', target: getUploadsDir },
      { name: 'evidence', target: getEvidenceStorageDir },
      { name: 'procedures', target: getProcedureStorageDir },
      { name: 'todo-attachments', target: getTodoAttachmentsDir },
    ]) {
      const source = join(extractDir, name);
      if (!existsSync(source)) continue;
      try {
        const destination = target();
        await cp(source, destination, { recursive: true });
        // Uploads are replaced, but only once the copy is complete, and entry by entry:
        // the folder itself is a mount point under Docker and cannot be removed.
        if (name === 'uploads') {
          const kept = new Set(await readdir(source));
          for (const entry of await readdir(destination)) {
            if (!kept.has(entry))
              await rm(join(destination, entry), {
                recursive: true,
                force: true,
              });
          }
        }
      } catch (error) {
        complete = false;
        this.logger.error(`Files of "${name}" not fully restored`, error);
      }
    }
    return complete;
  }

  /**
   * Replaces the content of the database by the one of the dump, in one transaction.
   * The dump is first turned into a complete SQL file: feeding one tool with the
   * output of the other would commit whatever was read before a failure.
   */
  private async restoreDatabase(dumpPath: string): Promise<void> {
    const env = this.getDatabaseEnv();
    const sqlPath = `${dumpPath}.sql`;
    const schema = this.getDatabaseSchema();
    let message: string;
    try {
      await this.runTool(
        getPgBinaryPath('pg_restore'),
        [...this.toSqlArgs(schema), '--file', sqlPath, dumpPath],
        env,
      );
      appendFileSync(sqlPath, commitRestoreSql(schema));
      await this.runTool(
        getPgBinaryPath('psql'),
        [...this.replaceArgs(schema), '--file', sqlPath],
        env,
      );
      return;
    } catch (error) {
      message = this.safeToolError(error, env);
      const { code, path } = error as NodeJS.ErrnoException;
      if (code === 'ENOENT' && path === getPgBinaryPath('psql')) {
        return this.restoreWithoutPsql(dumpPath, env);
      }
      // Only a client that is missing or older than the one that made the dump can be
      // helped by the database container; any other failure is reported as it is.
      if (code !== 'ENOENT' && !message.includes('unsupported version')) {
        throw new Error(
          `Database restore failed, nothing was changed: ${message}. Check PG_BIN_PATH and service account permissions.`,
        );
      }
    }
    await this.restoreThroughDocker(dumpPath, sqlPath, schema, env, message);
  }

  /** Schema the application works in (`?schema=` of DATABASE_URL). */
  private getDatabaseSchema(): string {
    const url = new URL(this.configService.get<string>('DATABASE_URL')!);
    return url.searchParams.get('schema') || 'public';
  }

  private toSqlArgs(schema: string): string[] {
    return ['--no-owner', '--exit-on-error', '--schema', schema];
  }

  private replaceArgs(schema: string): string[] {
    return [
      '--no-psqlrc',
      '--quiet',
      '--set',
      'ON_ERROR_STOP=1',
      '--command',
      'BEGIN',
      '--command',
      emptySchemaSql(schema),
    ];
  }

  /**
   * A server that only has pg_dump and pg_restore. This cannot remove the tables added
   * since the archive was made: it then fails, still without changing anything.
   */
  private async restoreWithoutPsql(
    dumpPath: string,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    try {
      await this.runTool(
        getPgBinaryPath('pg_restore'),
        [
          '--clean',
          '--if-exists',
          '--no-owner',
          '--exit-on-error',
          '--single-transaction',
          '--dbname',
          env.PGDATABASE || 'taskmaster',
          dumpPath,
        ],
        env,
      );
    } catch (error) {
      throw new Error(
        `Database restore failed, nothing was changed: ${this.safeToolError(error, env)}. ` +
          `Install psql next to pg_restore (PG_BIN_PATH): it is needed to restore a backup made by another version.`,
      );
    }
  }

  /**
   * Same fallback as the dump: the database container has the right client version. Files
   * go through the standard streams, and the password stays out of the arguments.
   */
  private async restoreThroughDocker(
    dumpPath: string,
    sqlPath: string,
    schema: string,
    env: NodeJS.ProcessEnv,
    hostError: string,
  ): Promise<void> {
    const { containers, refused } = await this.getDatabaseContainers(env);
    const fallbackErrors = refused;
    for (const container of containers) {
      try {
        await this.runTool(
          'docker',
          [
            'exec',
            '-i',
            container,
            'pg_restore',
            ...this.toSqlArgs(schema),
            '--file',
            '-',
          ],
          env,
          sqlPath,
          dumpPath,
        );
        appendFileSync(sqlPath, commitRestoreSql(schema));
        await this.runTool(
          'docker',
          [
            'exec',
            '-i',
            '-e',
            'PGPASSWORD',
            container,
            'psql',
            ...this.replaceArgs(schema),
            '--username',
            env.PGUSER || 'taskmaster',
            '--dbname',
            env.PGDATABASE || 'taskmaster',
            '--file',
            '-',
          ],
          env,
          undefined,
          sqlPath,
        );
        return;
      } catch (dockerError) {
        const detail = this.safeToolError(dockerError, env);
        fallbackErrors.push(`${container}: ${detail}`);
        // When the container did run it, its answer is the right one.
        const unreachable =
          (dockerError as NodeJS.ErrnoException).code === 'ENOENT' ||
          /No such container|is not running/i.test(detail);
        if (!unreachable) break;
      }
    }
    throw new Error(
      `Database restore failed, nothing was changed: ${hostError}. The PostgreSQL client tools of this server are missing or older than the backup: ` +
        `install the client of the same major version as the database, set PG_BIN_PATH, ` +
        `or set BACKUP_DOCKER_CONTAINER to the database container. ` +
        `Docker fallback failed: ${fallbackErrors.join(' | ')}`,
    );
  }

  /**
   * Brings a restored database to the version of the application, as an update does.
   * The data is already in place: a failure is reported, not thrown.
   */
  private async applyMigrations(): Promise<boolean> {
    const databaseUrl = this.configService.get<string>('DATABASE_URL');
    if (!databaseUrl) return false;
    try {
      await this.runTool(
        process.execPath,
        [
          require.resolve('prisma/build/index.js', {
            paths: [getInstallDir()],
          }),
          'migrate',
          'deploy',
          '--config',
          join(getInstallDir(), 'prisma.config.cjs'),
        ],
        // CHECKPOINT_DISABLE: no call to the outside from the Prisma CLI.
        {
          ...process.env,
          DATABASE_URL: databaseUrl,
          CHECKPOINT_DISABLE: '1',
        },
      );
      return true;
    } catch (error) {
      this.logger.error(
        `The restored database is not migrated: ${this.safeToolError(error, this.getDatabaseEnv())}`,
      );
      return false;
    }
  }

  /** Deletes what interrupted backups and restores left behind. Never throws. */
  async removeLeftovers(): Promise<void> {
    try {
      const removed = await removeBackupLeftovers(
        await this.resolveStoragePath(),
        getBackupTempUploadsDir(),
      );
      if (removed.length > 0)
        this.logger.warn(
          `Removed the leftovers of interrupted backup jobs: ${removed.join(', ')}`,
        );
    } catch (error) {
      this.logger.warn(
        `Could not look for backup leftovers: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async signFile(filePath: string, key: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hmac = crypto.createHmac('sha256', key);
      const stream = createReadStream(filePath);
      stream.on('data', (chunk) => hmac.update(chunk));
      stream.on('end', () => resolve(hmac.digest('hex')));
      stream.on('error', reject);
    });
  }

  private async verifyFileSignature(
    filePath: string,
    key: string,
  ): Promise<{ hasSignature: boolean; isValid: boolean }> {
    try {
      const stats = statSync(filePath);
      if (stats.size < 72) return { hasSignature: false, isValid: false };

      const fd = openSync(filePath, 'r');
      const magicBuffer = Buffer.alloc(8);
      readSync(fd, magicBuffer, 0, 8, stats.size - 8);

      const isMagic = magicBuffer.toString('utf8') === '##HMAC##';
      if (!isMagic) {
        closeSync(fd);
        return { hasSignature: false, isValid: false };
      }

      const sigBuffer = Buffer.alloc(64);
      readSync(fd, sigBuffer, 0, 64, stats.size - 72);
      closeSync(fd);

      const expectedSignature = sigBuffer.toString('utf8');

      return await new Promise<{ hasSignature: boolean; isValid: boolean }>(
        (resolve, reject) => {
          const hmac = crypto.createHmac('sha256', key);
          const stream = createReadStream(filePath, {
            start: 0,
            end: stats.size - 73,
          });
          stream.on('data', (chunk) => hmac.update(chunk));
          stream.on('end', () => {
            const actualSignature = hmac.digest('hex');
            try {
              const actualBuffer = Buffer.from(actualSignature, 'utf8');
              const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
              if (actualBuffer.length !== expectedBuffer.length)
                return resolve({ hasSignature: true, isValid: false });
              resolve({
                hasSignature: true,
                isValid: crypto.timingSafeEqual(actualBuffer, expectedBuffer),
              });
            } catch {
              resolve({ hasSignature: true, isValid: false });
            }
          });
          stream.on('error', reject);
        },
      );
    } catch {
      return { hasSignature: false, isValid: false };
    }
  }
}
