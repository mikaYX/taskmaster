import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  AuditExportService,
  auditLogActionId,
  auditLogTaskId,
} from './audit-export.service';
import { renderAuditFile } from './audit-file';

const day = new Date('2026-11-10T00:00:00Z');
const photoId = '12345678-1234-4234-8234-123456789012';

function setup(superAdmin: boolean) {
  const client = {
    site: {
      findUnique: jest.fn(async () => ({
        name: 'Nord',
        code: 'N',
        timezone: null,
      })),
    },
    status: {
      count: jest.fn(async () => 1),
      findMany: jest.fn(async () => [
        {
          taskId: 7,
          instanceDate: day,
          status: 'SUCCESS',
          comment: 'RAS\nTout va bien',
          updatedByUsername: 'bob',
          updatedAt: day,
          executionRecord: [
            { id: 'c', label: 'Contrôle', kind: 'CHECK', value: true },
            { id: 'p', label: 'Photo', kind: 'PHOTO', value: photoId },
          ],
          task: { name: 'Ronde', deletedAt: day },
        },
      ]),
    },
    correctiveAction: { findMany: jest.fn(async () => []) },
    taskOccurrenceOverride: { findMany: jest.fn(async () => []) },
    taskEvidence: {
      findMany: jest.fn(async () => [
        {
          id: photoId,
          taskId: 7,
          instanceDate: day,
          mimeType: 'image/webp',
          size: 10,
        },
      ]),
    },
    task: { findMany: jest.fn(async () => [{ id: 7, name: 'Ronde' }]) },
    auditLog: {
      findMany: jest.fn(async () => [
        {
          timestamp: day,
          actorName: 'bob',
          action: 'TASK_UPDATED',
          category: 'TASK',
          target: 'Task:7',
          details: null,
        },
        {
          timestamp: day,
          actorName: 'eve',
          action: 'TASK_UPDATED',
          category: 'TASK',
          target: 'Task:99',
          details: null,
        },
      ]),
    },
  };
  const service = new AuditExportService(
    {
      client,
      isSuperAdmin: () => superAdmin,
      getUserSiteIds: () => [1],
    } as never,
    { getRawValue: async () => 'Europe/Paris' } as never,
  );
  return { service, client };
}
const query = { siteId: 1, startDate: '2026-11-01', endDate: '2026-11-30' };

describe('AuditExportService', () => {
  it('refuses a site the manager does not belong to', async () => {
    const { service, client } = setup(false);
    await expect(
      service.collect({ ...query, siteId: 2 }, 'alice'),
    ).rejects.toThrow(ForbiddenException);
    expect(client.status.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['2026-11-30', '2026-11-01'],
    ['2025-01-01', '2026-11-01'],
    ['2026-02-31', '2026-03-05'],
  ])('refuses the period %s to %s', async (startDate, endDate) => {
    const { service } = setup(true);
    await expect(
      service.collect({ siteId: 1, startDate, endDate }, 'alice'),
    ).rejects.toThrow(BadRequestException);
  });

  it('keeps the audit log for super admins, limited to the tasks of the site', async () => {
    const manager = await setup(false).service.collect(query, 'alice');
    expect(manager.log).toBeNull();
    const admin = await setup(true).service.collect(query, 'alice');
    expect(admin.log?.entries.map((entry) => entry.actor)).toEqual(['bob']);
  });

  it('reports a missing photo file and renders the file in both languages', async () => {
    for (const lang of ['fr', 'en'] as const) {
      const data = await setup(true).service.collect(
        { ...query, lang },
        'alice',
      );
      expect(data.lang).toBe(lang);
      expect(data.occurrences[0].taskDeleted).toBe(true);
      expect(data.occurrences[0].answers[1].photo?.omitted).toBe('missing');
      const pdf = await renderAuditFile(data);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('keeps the checklist hierarchy and names the main step of an orphan sub-step', async () => {
    const { service, client } = setup(false);
    const [status] = await client.status.findMany();
    client.status.findMany.mockResolvedValue([
      {
        ...status,
        executionRecord: [
          {
            id: 'files',
            label: 'Fichiers',
            kind: 'CHECK',
            value: false,
            conditional: true,
          },
          {
            id: 'run',
            label: 'Relance',
            kind: 'CHECK',
            value: true,
            parentId: 'files',
            parentLabel: 'Fichiers',
          },
          {
            id: 'note',
            label: 'Remarque',
            kind: 'TEXT',
            value: 'ok',
            parentId: 'gone',
            parentLabel: 'Archivage',
          },
        ],
      },
    ] as never);

    const data = await service.collect(query, 'alice');

    expect(data.occurrences[0].answers).toMatchObject([
      { label: 'Fichiers', conditional: true, nested: false },
      { label: 'Relance', nested: true },
      { label: 'Archivage › Remarque', nested: false },
    ]);
    for (const lang of ['fr', 'en'] as const) {
      const pdf = await renderAuditFile({ ...data, lang });
      expect(pdf.length).toBeGreaterThan(0);
    }
  });

  it('lists every photo of a step as its own entry', async () => {
    const { service, client } = setup(false);
    const [status] = await client.status.findMany();
    const other = '12345678-1234-4234-8234-000000000002';
    client.status.findMany.mockResolvedValue([
      {
        ...status,
        executionRecord: [
          { id: 'p', label: 'Photo', kind: 'PHOTO', value: [photoId, other] },
        ],
      },
    ] as never);

    const data = await service.collect(query, 'alice');

    expect(data.occurrences[0].answers).toMatchObject([
      { label: 'Photo (1/2)', value: photoId },
      { label: 'Photo (2/2)', value: other },
    ]);
    expect(client.taskEvidence.findMany).toHaveBeenCalledWith({
      where: { id: { in: [photoId, other] } },
    });
  });

  it('finds the task of every kind of log entry', () => {
    const entry = { category: 'TASK', details: null };
    expect(auditLogTaskId({ ...entry, target: 'Task:3' })).toBe(3);
    expect(auditLogTaskId({ ...entry, target: '4' })).toBe(4);
    expect(
      auditLogTaskId({
        ...entry,
        target: '/api/tasks/:id/status',
        details: JSON.stringify({ url: '/api/tasks/5/status' }),
      }),
    ).toBe(5);
    expect(auditLogTaskId({ ...entry, target: 'User:5' })).toBeNull();
  });
});

describe('corrective actions in the audit log', () => {
  const entry = (url: string, status: string) => ({
    details: JSON.stringify({ url, status }),
  });

  it('names the action of a successful operation only', () => {
    const url = '/api/corrective-actions/5/approve';
    expect(auditLogActionId(entry(url, 'SUCCESS'))).toBe(5);
    expect(auditLogActionId(entry(url, 'FAILURE'))).toBeNull();
    expect(auditLogActionId(entry('/api/tasks/5', 'SUCCESS'))).toBeNull();
    expect(auditLogActionId({ details: 'not json' })).toBeNull();
  });
});

it('keeps the validation history and the operations of corrective actions', async () => {
  const { service, client } = setup(true);
  client.correctiveAction.findMany.mockResolvedValue([
    {
      id: 5,
      taskId: 7,
      instanceDate: day,
      task: { name: 'Ronde', deletedAt: null },
      title: 'Repair',
      state: 'CLOSED',
      history: [
        { event: 'REJECTED', byName: 'chief', at: day, comment: 'Again' },
      ],
    },
  ] as never);
  client.auditLog.findMany.mockResolvedValue([
    {
      timestamp: day,
      actorName: 'chief',
      action: 'CORRECTIVE_ACTION_REJECTED',
      category: 'TASK',
      target: '/api/corrective-actions/:id/reject',
      details: JSON.stringify({
        url: '/api/corrective-actions/5/reject',
        status: 'SUCCESS',
      }),
    },
  ] as never);
  const data = await service.collect(
    { siteId: 1, startDate: '2026-11-01', endDate: '2026-11-30' },
    'admin',
  );
  expect(data.actions[0].history).toEqual([
    { event: 'REJECTED', by: 'chief', at: day, comment: 'Again' },
  ]);
  expect(data.log?.entries).toEqual([
    expect.objectContaining({
      action: 'CORRECTIVE_ACTION_REJECTED',
      taskName: 'Ronde',
    }),
  ]);
  expect((await renderAuditFile(data)).length).toBeGreaterThan(1000);
});
