import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard, RolesGuard } from '../auth';
import { IdempotencyInterceptor } from '../common/interceptors/idempotency.interceptor';
import { EmailService } from '../email';
import { SettingsService } from '../settings';
import { BackupController } from './backup.controller';
import { BackupService } from './backup.service';
import { ExportService } from './export.service';
import { ReportExportService } from './report-export.service';

/** The restore screen names the backup in a JSON body, without uploading it. */
describe('POST /backup/restore', () => {
  const restore = jest.fn().mockResolvedValue({ jobId: '1', status: 'queued' });
  let app: INestApplication<App>;

  beforeAll(async () => {
    const allow = {
      canActivate: (context: ExecutionContext) => {
        context.switchToHttp().getRequest<{ user: unknown }>().user = {
          username: 'admin',
        };
        return true;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [BackupController],
      providers: [
        {
          provide: BackupService,
          useValue: { restoreSystemSnapshot: restore },
        },
        { provide: ExportService, useValue: {} },
        { provide: ReportExportService, useValue: {} },
        { provide: SettingsService, useValue: {} },
        { provide: EmailService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(allow)
      .overrideGuard(RolesGuard)
      .useValue(allow)
      .overrideInterceptor(IdempotencyInterceptor)
      .useValue({
        intercept: (_: unknown, next: { handle: () => unknown }) =>
          next.handle(),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());
  beforeEach(() => restore.mockClear());

  it.each([
    [{ filename: 'stored.enc' }, 'stored.enc', 'backup_name'],
    [{ tempFilename: 'val_ext_1.enc' }, 'val_ext_1.enc', 'temp_upload_path'],
  ])('accepts %j', async (body, ref, source) => {
    await request(app.getHttpServer())
      .post('/backup/restore')
      .send({ ...body, decryptionKey: 'k', force: 'false' })
      .expect(202);

    expect(restore).toHaveBeenCalledWith(
      ref,
      { decryptionKey: 'k', force: false },
      source,
      'admin',
    );
  });

  it('refuses a request that names nothing', async () => {
    await request(app.getHttpServer())
      .post('/backup/restore')
      .send({})
      .expect(400);

    expect(restore).not.toHaveBeenCalled();
  });

  it.each(['/backup/validate-ext', '/backup/import'])(
    'still requires a file on %s',
    async (route) => {
      await request(app.getHttpServer()).post(route).send({}).expect(400);
    },
  );
});
