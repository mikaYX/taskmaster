import { Test } from '@nestjs/testing';
import { SettingsService } from '../../settings';
import { ReportExportService } from '../../backup/report-export.service';
import { AuditService } from '../../audit/audit.service';
import { EmailService } from '../../email/email.service';
import { PrismaService } from '../../prisma/prisma.service';
import { JobRunner } from '../job-runner.service';
import { memorySlots } from '../__mocks__/scheduled-slots';
import { ScheduledSlotService } from '../scheduled-slot.service';
import { AutoExportJob } from './auto-export.job';

describe('AutoExportJob reports', () => {
  afterEach(() => jest.useRealTimers());

  it.each([true, undefined, null])(
    'runs the report generator with enabled=%s (default on)',
    async (enabled) => {
      jest.useFakeTimers();
      const now = new Date(2026, 9, 20, 0, 0);
      jest.setSystemTime(now);
      const paths = ['exports/export_report.csv', 'exports/export_report.pdf'];
      const reports = { generate: jest.fn().mockResolvedValue(paths) };
      const settings = {
        getRawValue: jest.fn(async (key: string) =>
          key === 'export.autoExport.enabled' ? enabled : undefined,
        ),
      };
      const audit = { log: jest.fn() };
      const job = new AutoExportJob(
        reports as never,
        settings as never,
        audit as never,
        {} as never,
        {} as never,
        { register: jest.fn() } as never,
        memorySlots(),
      );

      await job.execute();

      expect(reports.generate).toHaveBeenCalledWith(now);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          details: expect.objectContaining({ paths }),
        }),
      );
    },
  );
});

describe('AutoExportJob schedule', () => {
  afterEach(() => jest.useRealTimers());

  it.each([
    ['daily', {}, new Date(2026, 9, 20), new Date(2026, 9, 21)],
    [
      'monthly, the last day',
      {
        'export.autoExport.scheduleType': 'monthly',
        'export.autoExport.monthMode': 'last',
      },
      new Date(2026, 9, 31),
      new Date(2026, 10, 30),
    ],
    [
      'monthly, the second Tuesday',
      {
        'export.autoExport.scheduleType': 'monthly',
        'export.autoExport.monthMode': 'relative',
        'export.autoExport.weekOrdinal': 'second',
        'export.autoExport.dayOfWeek': 2,
      },
      new Date(2026, 9, 13),
      new Date(2026, 10, 10),
    ],
  ])('makes the %s export missed at midnight', async (_c, values, on, next) => {
    jest.useFakeTimers();
    const generate = jest.fn().mockResolvedValue([]);
    const settings: Record<string, unknown> = values;
    const job = new AutoExportJob(
      { generate } as never,
      { getRawValue: async (key: string) => settings[key] } as never,
      { log: jest.fn() } as never,
      {} as never,
      {} as never,
      { register: jest.fn() } as never,
      memorySlots(),
    );
    const tick = async (now: Date) => {
      jest.setSystemTime(now);
      generate.mockClear();
      await job.execute();
      return generate.mock.calls.length;
    };
    const later = (day: Date, minutes: number) =>
      new Date(day.getTime() + minutes * 60_000);

    expect(await tick(on)).toBe(1);
    expect(await tick(later(on, 1))).toBe(0);
    expect(await tick(later(next, -1))).toBe(0);
    // Nothing ran at midnight: the first minute that does makes it.
    expect(await tick(later(next, 9 * 60))).toBe(1);
    expect(await tick(later(next, 9 * 60 + 1))).toBe(0);
  });
});

describe('AutoExportJob recipient settings', () => {
  it('resolves string IDs and the admin selector without sending strings to Prisma IDs', async () => {
    const values: Record<string, unknown> = {
      'export.autoExport.enabled': true,
      'export.autoExport.email.enabled': true,
      'export.autoExport.email.recipients': [
        'admin',
        'Admin',
        '42',
        'Custom',
        'invalid',
        '-1',
      ],
      'export.autoExport.email.customEmails': ['custom@example.com'],
    };
    const findMany = jest
      .fn()
      .mockResolvedValue([{ email: 'admin@example.com', deletedAt: null }]);
    const send = jest.fn();
    const module = await Test.createTestingModule({
      providers: [
        AutoExportJob,
        {
          provide: SettingsService,
          useValue: { getRawValue: async (key: string) => values[key] },
        },
        {
          provide: ReportExportService,
          useValue: { generate: jest.fn().mockResolvedValue([]) },
        },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: EmailService, useValue: { send } },
        {
          provide: PrismaService,
          useValue: { client: { user: { findMany } } },
        },
        { provide: JobRunner, useValue: { register: jest.fn() } },
        { provide: ScheduledSlotService, useValue: memorySlots() },
      ],
    }).compile();
    jest.useFakeTimers().setSystemTime(new Date(2026, 9, 20, 0, 0));
    try {
      await module.get(AutoExportJob).execute();
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: [{ id: { in: [42] } }, { role: 'SUPER_ADMIN' }],
          }),
        }),
      );
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: expect.arrayContaining([
            'custom@example.com',
            'admin@example.com',
          ]),
        }),
      );
    } finally {
      jest.useRealTimers();
      await module.close();
    }
  });
});
