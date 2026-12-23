import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  forwardRef,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { createReadStream } from 'fs';
import { randomBytes } from 'crypto';
import { basename, extname } from 'path';
import { getBackupTempUploadsDir } from '../config/app-paths';
import { CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth';
import { IdempotencyInterceptor } from '../common/interceptors/idempotency.interceptor';
import { FileValidationPipe } from '../common/pipes/file-validation.pipe';
import { Audit } from '../audit/decorators/audit.decorator';
import { AuditAction, AuditCategory } from '../audit/audit.constants';
import { EmailService } from '../email';
import { SettingsService } from '../settings';
import { BackupService } from './backup.service';
import { ExportService } from './export.service';
import { ReportExportService } from './report-export.service';
import { getNextBackupRun } from './next-backup-run';
import { isSchedulerEnabled } from '../scheduler/scheduler-enabled';

// Local definition to avoid global namespace issues with Express.Multer.File
interface MulterFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  destination: string;
  filename: string;
  path: string;
  buffer: Buffer;
}

@Controller('backup')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class BackupController {
  constructor(
    private readonly backupService: BackupService,
    private readonly exportService: ExportService,
    private readonly reportExportService: ReportExportService,
    private readonly settingsService: SettingsService,
    @Inject(forwardRef(() => EmailService))
    private readonly emailService: EmailService,
  ) {}

  @Get('status')
  async status() {
    return {
      storagePath: await this.backupService.getStoragePath(),
      exportPath: await this.exportService.resolveExportDir(),
      encryptionKeyPresent: this.backupService.isEncryptionKeyPresent(),
      encryptionKeyIsDefault: this.backupService.isEncryptionKeyDefault(),
      serverTime: new Date().toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      nextRunAt: await this.nextAutomaticBackup(),
    };
  }

  private async nextAutomaticBackup(): Promise<string | null> {
    const get = (key: Parameters<SettingsService['getRawValue']>[0]) =>
      this.settingsService.getRawValue(key);
    if (!(await get('backup.enabled'))) return null;
    if (!(await isSchedulerEnabled(this.settingsService))) return null;
    // Same fallbacks as AutoBackupJob
    const next = getNextBackupRun({
      scheduleType: String((await get('backup.scheduleType')) || 'daily'),
      time: String((await get('backup.time')) || '00:00'),
      dayOfWeek: Number((await get('backup.dayOfWeek')) ?? 1),
      cron: String((await get('backup.cron')) || '0 3 * * *'),
    });
    return next?.toISOString() ?? null;
  }

  @Post('system')
  @Audit({
    action: AuditAction.SYSTEM_BACKUP_REQUESTED,
    category: AuditCategory.SYSTEM,
  })
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(IdempotencyInterceptor)
  async createSystemSnapshot(@Body() body: { type: 'DB' | 'FULL' }) {
    return this.backupService.createSystemSnapshot(body.type || 'FULL');
  }

  @Post('restore')
  @Audit({
    action: AuditAction.SYSTEM_RESTORE_REQUESTED,
    category: AuditCategory.SYSTEM,
  })
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => cb(null, getBackupTempUploadsDir()),
        filename: (req: any, file: any, cb: any) => {
          const randomName = randomBytes(16).toString('hex');
          cb(null, `${randomName}${extname(file.originalname)}`);
        },
      }),
    }),
  )
  async restore(
    @UploadedFile(
      new FileValidationPipe({
        allowedMimeTypes: ['application/gzip', 'application/x-gzip'],
        allowUndefinedMimeType: true, // for `.enc` streams
        allowedExtensionsWhenUndefined: ['.enc'],
        maxSizeBytes: 5 * 1024 * 1024 * 1024, // 5GB
        // A stored or already validated backup is named in the JSON body.
        optional: true,
      }),
    )
    file: MulterFile | undefined,
    @Body()
    body: {
      decryptionKey?: string;
      force?: string;
      filename?: string;
      tempFilename?: string;
    },
    @CurrentUser('username') requestedBy?: string,
  ) {
    let sourceRef = '';
    let source: 'backup_name' | 'temp_upload_path' = 'backup_name';

    if (file) {
      sourceRef = file.filename;
      source = 'temp_upload_path';
    } else if (body.tempFilename) {
      sourceRef = body.tempFilename;
      source = 'temp_upload_path';
    } else if (body.filename) {
      sourceRef = body.filename;
    } else {
      throw new BadRequestException('No backup source provided');
    }

    const force = body.force === 'true';
    return this.backupService.restoreSystemSnapshot(
      sourceRef,
      {
        decryptionKey: body.decryptionKey,
        force,
      },
      source,
      requestedBy,
    );
  }

  @Post('validate-ext')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => cb(null, getBackupTempUploadsDir()),
        filename: (req: any, file: any, cb: any) => {
          const randomName = randomBytes(16).toString('hex');
          cb(null, `val_ext_${randomName}${extname(file.originalname)}`);
        },
      }),
    }),
  )
  async validateExternal(
    @UploadedFile(
      new FileValidationPipe({
        allowedMimeTypes: ['application/gzip', 'application/x-gzip'],
        allowUndefinedMimeType: true, // for `.enc` streams
        allowedExtensionsWhenUndefined: ['.enc'],
        maxSizeBytes: 1024 * 1024 * 1024, // 1GB limit for validation
      }),
    )
    file: MulterFile,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');

    const result = await this.backupService.validateBackup(
      file.filename,
      'temp_upload_path',
    );

    // Return result + temp filename so frontend can reference it for restore
    return {
      ...result,
      tempFilename: file.filename,
    };
  }

  /**
   * Business-data export, written to the export folder (Settings > Export).
   * Generated on the spot: the screen needs the file name to offer the download,
   * which a queued job could not give it.
   */
  @Post('export')
  @HttpCode(HttpStatus.OK)
  async exportData(@Body() body: { format: 'json' | 'csv' }) {
    const path = await this.exportService.generateExport({
      format: body.format === 'json' ? 'json' : 'csv',
      encrypt: false,
    });
    return { filename: basename(path), path };
  }

  @Post('export/report')
  @HttpCode(HttpStatus.OK)
  async exportReport() {
    const paths = await this.reportExportService.generate();
    return { filename: paths.map((path) => basename(path)).join(', '), paths };
  }

  @Get('status/:jobId')
  async getJobStatus(@Param('jobId') jobId: string) {
    return this.backupService.getJobStatus(jobId);
  }

  @Get('list')
  list() {
    return this.backupService.listBackups();
  }

  @Get('export/list')
  listExports() {
    return this.exportService.listExports();
  }

  @Post('import')
  @Audit({
    action: AuditAction.SYSTEM_DATA_IMPORTED,
    category: AuditCategory.SYSTEM,
  })
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => cb(null, getBackupTempUploadsDir()),
        filename: (req: any, file: any, cb: any) => {
          const safeName = file.originalname.replace(/[^a-zA-Z0-9_.-]/g, '_');
          cb(null, `import_${Date.now()}_${safeName}`);
        },
      }),
    }),
    IdempotencyInterceptor,
  )
  async importBackup(
    @UploadedFile(
      new FileValidationPipe({
        allowedMimeTypes: ['application/gzip', 'application/x-gzip'],
        allowUndefinedMimeType: true, // for `.enc` streams
        allowedExtensionsWhenUndefined: ['.enc'],
        maxSizeBytes: 5 * 1024 * 1024 * 1024, // 5GB limit
      }),
    )
    file: MulterFile,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    // We pass the temp path and original name (stripped of prefix)
    const originalName = file.originalname;
    return this.backupService.importBackup(file.path, originalName);
  }

  @Get('download/:filename')
  async download(@Param('filename') filename: string): Promise<StreamableFile> {
    let filepath: string;

    if (filename.startsWith('export_')) {
      try {
        filepath = await this.exportService.getExportPath(filename);
      } catch {
        throw new BadRequestException('File not found');
      }
    } else {
      filepath = await this.backupService.getBackupPath(filename);
    }

    const file = createReadStream(filepath);
    return new StreamableFile(file, {
      type: 'application/octet-stream',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  /**
   * Legacy endpoint compatibility
   */
  @Post('export/test-email')
  @HttpCode(HttpStatus.OK)
  async testExportEmail(@Body() dto: { recipients: string[] }) {
    // Map 'recipients' to 'to'
    const to =
      dto.recipients && dto.recipients.length > 0 ? dto.recipients : [];
    if (to.length === 0) {
      throw new BadRequestException('No recipients provided');
    }

    return this.emailService.sendTest(
      to,
      'Test Export Email',
      'This is a test email from the backup system.',
    );
  }

  @Post('export/cleanup')
  @HttpCode(HttpStatus.OK)
  async triggerCleanup() {
    const retentionDays =
      (await this.settingsService.getRawValue('export.retention.days')) ?? 30;
    const deleted = await this.exportService.cleanupExpired(retentionDays);
    return { deleted };
  }

  @Get('validate/:filename')
  async validate(@Param('filename') filename: string) {
    return this.backupService.validateBackup(filename);
  }

  @Delete(':filename')
  @Audit({
    action: AuditAction.SYSTEM_BACKUP_DELETED,
    category: AuditCategory.SYSTEM,
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(@Param('filename') filename: string) {
    return await this.backupService.deleteBackup(filename);
  }
}
