import { createHash, randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import 'reflect-metadata';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Pool } from 'pg';
import { ConfigService } from '@nestjs/config';
import { BackupLogicService } from '../src/backup/backup.logic';
import { EncryptionService } from '../src/backup/encryption.service';
import { SettingsService } from '../src/settings';

const testUrl = process.env.TASKMASTER_UPGRADE_TEST_DATABASE_URL;
const suite = testUrl ? describe : describe.skip;

suite('legacy upgrade and real encrypted PostgreSQL restore', () => {
  let pool: Pool;
  let root: string;
  let backup: BackupLogicService;
  let legacy: { users: unknown[]; tasks: unknown[]; statuses: unknown[] };
  /** Taken by the previous version, before the update. */
  let legacySnapshot: string;
  let environment: NodeJS.ProcessEnv;
  const evidenceId = 'af273756-e1e8-4a86-83e9-c6f13ecc1892';
  // The migrations folded into the single migration: they build the "previous" database.
  const archiveRoot = join(__dirname, '../prisma/migrations-archive');
  const upgrade = '20261016000000_task_execution';
  // The single migration that upgrades it (and would also build a new database).
  // Migrations added since the last release stay beside it until the next re-fold.
  const migrations = readdirSync(join(__dirname, '../prisma/migrations'))
    .filter((name) => /^\d{14}_/.test(name))
    .sort();
  const single = migrations[0];
  const prisma = (args: string[]) =>
    promisify(execFile)(
      process.execPath,
      [require.resolve('prisma/build/index.js'), ...args],
      {
        cwd: join(__dirname, '..'),
        env: { ...process.env, DATABASE_URL: testUrl },
        timeout: 30000,
      },
    );

  async function rows(table: string, strip = '') {
    // table/strip are internal constants, never request input.
    return (
      await pool.query(
        `SELECT to_jsonb(t) ${strip} AS record FROM "${table}" t ORDER BY id`,
      )
    ).rows.map((row) => row.record);
  }

  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (url.pathname !== '/taskmaster_upgrade_test')
      throw new Error('Use an isolated database named taskmaster_upgrade_test');
    pool = new Pool({ connectionString: testUrl });
    const tables = await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    if (tables.rowCount)
      throw new Error('Upgrade test requires an empty disposable database');
    environment = { ...process.env };
    root = mkdtempSync(join(tmpdir(), 'taskmaster upgrade restore '));
    process.env.TASKMASTER_DATA_DIR = root;
    // A dedicated explicit value is the only database this test can dump/restore.
    const config = {
      get: (key: string) =>
        key === 'DATABASE_URL'
          ? testUrl
          : key === 'BACKUP_ENCRYPTION_KEY'
            ? 'upgrade-test-only-encryption-key'
            : undefined,
    } as ConfigService;
    backup = new BackupLogicService(
      config,
      { getRawValue: async () => null } as unknown as SettingsService,
      new EncryptionService(config),
    );
    // What a real older installation holds: the schema, and one history row per migration it ran.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS _prisma_migrations (
        id VARCHAR(36) PRIMARY KEY NOT NULL,
        checksum VARCHAR(64) NOT NULL,
        finished_at TIMESTAMPTZ,
        migration_name VARCHAR(255) NOT NULL,
        logs TEXT,
        rolled_back_at TIMESTAMPTZ,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        applied_steps_count INTEGER NOT NULL DEFAULT 0
      )`);
    for (const name of readdirSync(archiveRoot)
      .filter((name) => name < upgrade)
      .sort()) {
      if (/^\d/.test(name)) {
        const sql = readFileSync(
          join(archiveRoot, name, 'migration.sql'),
          'utf8',
        );
        await pool.query(sql);
        await pool.query(
          `INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count)
           VALUES ($1, $2, now(), $3, 1)`,
          [randomUUID(), createHash('sha256').update(sql).digest('hex'), name],
        );
      }
    }
    await pool.query(`
      INSERT INTO sites(name, code, updated_at) VALUES ('Legacy site', 'UPGRADE', NOW());
      INSERT INTO users(username, fullname, password_hash, updated_at) VALUES ('legacy-user', 'Legacy operator', 'test-only-hash', NOW());
      INSERT INTO tasks(name, description, periodicity, start_date, site_id, updated_at) VALUES ('Legacy task', 'Keep this description', 'daily', '2026-10-16', 1, NOW());
      INSERT INTO statuses(task_id, instance_date, status, comment, updated_at) VALUES (1, '2026-10-16', 'FAILED', 'Historical comment', NOW());
    `);
    legacy = {
      users: await rows('users'),
      tasks: await rows('tasks'),
      statuses: await rows('statuses'),
    };
    legacySnapshot = (await backup.createSystemSnapshot('DB')).filename;
  });
  afterAll(async () => {
    await pool?.end();
    if (environment) process.env = environment;
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it('applies the additive migration to the previous SQL schema without changing existing rows', async () => {
    await prisma(['migrate', 'deploy']);
    expect(
      (
        await pool.query(
          'SELECT migration_name FROM _prisma_migrations WHERE migration_name=$1 AND finished_at IS NOT NULL',
          [single],
        )
      ).rowCount,
    ).toBe(1);
    // Only the missing migrations ran, and the folded ones left the history.
    expect(
      (
        await pool.query(
          'SELECT migration_name FROM _prisma_migrations ORDER BY migration_name',
        )
      ).rows,
    ).toEqual(migrations.map((name) => ({ migration_name: name })));
    expect(
      (
        await pool.query(
          "SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='execution_checklist'",
        )
      ).rowCount,
    ).toBe(1);
    // guest_view and the todo_reminder_* opt-ins are additive columns with defaults.
    expect(
      await rows(
        'users',
        "- 'guest_view' - 'todo_reminder_push' - 'todo_reminder_email' - 'todo_reminder_collective'",
      ),
    ).toEqual(legacy.users);
    // exclude_from_analytics is an additive column (default false) of the discussions migration.
    expect(
      await rows(
        'tasks',
        "- 'execution_checklist' - 'exclude_from_analytics' - 'skip_closures' - 'planned_since'",
      ),
    ).toEqual(legacy.tasks);
    // Empty for the tasks of before: nothing changes for them.
    expect(
      (await pool.query('SELECT 1 FROM tasks WHERE planned_since IS NOT NULL'))
        .rowCount,
    ).toBe(0);
    expect(await rows('statuses', "- 'execution_record'")).toEqual(
      legacy.statuses,
    );
    expect(
      (await pool.query('SELECT execution_checklist FROM tasks')).rows[0]
        .execution_checklist,
    ).toEqual([]);
    expect(
      (await pool.query('SELECT execution_record FROM statuses')).rows[0]
        .execution_record,
    ).toBeNull();
  });

  it('enforces corrective action uniqueness and referential integrity after upgrade', async () => {
    await pool.query(
      "INSERT INTO corrective_actions(task_id, instance_date, title, assignee_id, created_by_id, updated_at) VALUES (1, '2026-10-16', 'Fix panel', 1, 1, NOW())",
    );
    await expect(
      pool.query(
        "INSERT INTO corrective_actions(task_id, instance_date, title, assignee_id, created_by_id, updated_at) VALUES (1, '2026-10-16', 'Duplicate', 1, 1, NOW())",
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      pool.query(
        "INSERT INTO corrective_actions(task_id, instance_date, title, assignee_id, created_by_id, updated_at) VALUES (1, '2026-10-17', 'Invalid assignee', 9999, 1, NOW())",
      ),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      pool.query("UPDATE corrective_actions SET state='INVALID'"),
    ).rejects.toMatchObject({ code: '23514' });
    await pool.query(
      'INSERT INTO task_evidence(id, task_id, instance_date, uploader_id, mime_type, size) VALUES ($1, 1, $2, 1, $3, 5)',
      [evidenceId, '2026-10-16', 'image/png'],
    );
  });

  it('uses real pg_dump and pg_restore to recover the database, corrective actions and private artifacts', async () => {
    for (const dir of [
      'public/uploads',
      'storage/procedures',
      'storage/evidence',
      'config',
    ])
      mkdirSync(join(root, dir), { recursive: true });
    const artifacts = {
      'public/uploads/avatar.png': 'original avatar',
      'storage/procedures/manual.txt': 'original procedure',
      [`storage/evidence/${evidenceId}`]: 'photo',
    };
    for (const [path, content] of Object.entries(artifacts))
      writeFileSync(join(root, path), content);
    writeFileSync(
      join(root, 'config/.env'),
      'TEST_SENTINEL=preserve-local-configuration',
    );
    const before = {
      users: await rows('users'),
      tasks: await rows('tasks'),
      statuses: await rows('statuses'),
      actions: await rows('corrective_actions'),
      evidence: await rows('task_evidence'),
    };
    await pool.query(
      "INSERT INTO configs(key, value, updated_at) VALUES ('scheduler.last_slot.auto-backup', '{}', NOW()), ('kept.setting', 'x', NOW())",
    );
    const snapshot = await backup.createSystemSnapshot('FULL');
    expect((await backup.validateBackup(snapshot.filename)).isValid).toBe(true);
    await pool.query(
      "UPDATE tasks SET name='Changed after backup'; UPDATE corrective_actions SET state='CLOSED'; DELETE FROM task_evidence;",
    );
    for (const path of Object.keys(artifacts))
      writeFileSync(join(root, path), 'changed after backup');
    expect((await backup.restoreSystemSnapshot(snapshot.filename)).status).toBe(
      'success',
    );
    expect({
      users: await rows('users'),
      tasks: await rows('tasks'),
      statuses: await rows('statuses'),
      actions: await rows('corrective_actions'),
      evidence: await rows('task_evidence'),
    }).toEqual(before);
    for (const [path, content] of Object.entries(artifacts))
      expect(readFileSync(join(root, path), 'utf8')).toBe(content);
    expect(readFileSync(join(root, 'config/.env'), 'utf8')).toBe(
      'TEST_SENTINEL=preserve-local-configuration',
    );
    // What was due when the archive was made is not to be caught up.
    const { rows: configs } = await pool.query(
      "SELECT key FROM configs WHERE key LIKE 'scheduler.last_slot.%' OR key = 'kept.setting'",
    );
    expect(configs).toEqual([{ key: 'kept.setting' }]);
    const next = await pool.query(
      "INSERT INTO tasks(name, description, periodicity, start_date, site_id, updated_at) VALUES ('After restore', '', 'daily', '2026-10-16', 1, NOW()) RETURNING id",
    );
    expect(next.rows[0].id).toBeGreaterThan(1);
  });

  type Internals = {
    runTool(
      tool: string,
      args: string[],
      env: NodeJS.ProcessEnv,
    ): Promise<void>;
    getDatabaseEnv(): NodeJS.ProcessEnv;
    replaceArgs(schema: string): string[];
    restoreDatabase(dump: string): Promise<void>;
  };

  it('changes nothing when what it replays stops halfway or is not a Taskmaster database', async () => {
    const internal = backup as unknown as Internals;
    const env = internal.getDatabaseEnv();
    const state = async () => ({
      tables: (
        await pool.query(
          "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1",
        )
      ).rows,
      constraints: (
        await pool.query(
          "SELECT conname FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY 1",
        )
      ).rows,
      tasks: await rows('tasks'),
    });
    const before = await state();

    // Cut before its end, as a killed `docker exec` would leave it: no COMMIT.
    const cut = join(root, 'cut.sql');
    writeFileSync(
      cut,
      'CREATE TABLE users (id int);\nCOPY users FROM stdin;\n1\n',
    );
    await internal.runTool(
      'psql',
      [...internal.replaceArgs('public'), '--file', cut],
      env,
    );
    expect(await state()).toEqual(before);

    const partial = join(root, 'partial.dump');
    await internal.runTool(
      'pg_dump',
      ['--format=c', '--table=sites', '--file', partial],
      env,
    );
    await expect(internal.restoreDatabase(partial)).rejects.toThrow(
      'nothing was changed',
    );
    expect(await state()).toEqual(before);
  });

  it('restores a backup made before the update, then brings it to the current version', async () => {
    // Nothing links this one to an older table: only a full replacement removes it.
    await pool.query('CREATE TABLE added_since (id int)');

    expect(await backup.restoreSystemSnapshot(legacySnapshot)).toMatchObject({
      status: 'success',
      migrationsPending: false,
    });

    expect(await rows('statuses', "- 'execution_record'")).toEqual(
      legacy.statuses,
    );
    expect((await rows('users')).length).toBe(legacy.users.length);
    expect(await rows('corrective_actions')).toEqual([]);
    expect(
      (await pool.query("SELECT to_regclass('public.added_since') AS t"))
        .rows[0].t,
    ).toBeNull();
    expect(
      (
        await pool.query(
          'SELECT migration_name FROM _prisma_migrations ORDER BY migration_name',
        )
      ).rows,
    ).toEqual(migrations.map((name) => ({ migration_name: name })));
    // The schema is exactly the one of this version.
    await prisma([
      'migrate',
      'diff',
      '--exit-code',
      '--from-config-datasource',
      '--to-schema',
      'prisma/schema.prisma',
    ]);
  });
});
