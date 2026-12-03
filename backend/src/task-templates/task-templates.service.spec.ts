import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RRule } from 'rrule';
import { RolesGuard } from '../auth/guards/roles.guard';
import { TaskTemplatesController } from './task-templates.controller';
import { TaskTemplatesService } from './task-templates.service';
import {
  anchorRule,
  definitionOf,
  stripRuleStart,
} from './template-definition';

const startDate = new Date().toISOString().slice(0, 10);

function setup(superAdmin = false, template: object = {}) {
  const tx = { task: { update: jest.fn() } };
  const client = {
    taskTemplate: {
      findUnique: jest.fn(async () => ({
        id: 4,
        createdById: 9,
        name: 'Ronde',
        procedureFile: 'template-4_procedure.pdf',
        definition: {
          name: 'Ronde du soir',
          periodicity: 'daily',
          description: 'Vérifier les locaux',
          rrule: 'RRULE:FREQ=DAILY;INTERVAL=1',
          timezone: 'UTC',
        },
        ...template,
      })),
      delete: jest.fn(),
      update: jest.fn(),
    },
    task: {
      findFirst: jest.fn(async () => ({ id: 1, siteId: 3 })),
    },
    site: {
      findMany: jest.fn(async () => [
        { id: 1, timezone: 'Europe/Paris' },
        { id: 2, timezone: null },
      ]),
    },
    $transaction: jest.fn((work: (client: unknown) => unknown) => work(tx)),
  };
  let nextId = 100;
  const tasks = { create: jest.fn(async () => ({ id: ++nextId })) };
  const files = { copyFile: jest.fn(), deleteSpecificFile: jest.fn() };
  const service = new TaskTemplatesService(
    {
      client,
      isSuperAdmin: () => superAdmin,
      getUserSiteIds: () => [1, 2],
    } as never,
    tasks as never,
    files as never,
  );
  return { service, client, tasks, files, tx };
}

describe('task templates', () => {
  it('forgets the start date of a rule and anchors it on the chosen day', () => {
    const stored = stripRuleStart(
      'DTSTART:20240101T000000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO',
    );
    expect(stored).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO');
    expect(stripRuleStart('FREQ=DAILY;DTSTART=20240101T000000Z')).toBe(
      'FREQ=DAILY',
    );
    const options = RRule.parseString(anchorRule(stored, '2027-03-05'));
    expect(options.dtstart?.toISOString()).toBe('2027-03-05T00:00:00.000Z');
    expect(options.freq).toBe(RRule.WEEKLY);
  });

  it('keeps nothing that belongs to a date, a person or a site', () => {
    const definition = definitionOf({
      name: 'Ronde',
      periodicity: 'daily',
      description: 'Vérifier',
      procedureUrl: 'local:1_procedure.pdf',
      startDate: new Date(),
      siteId: 3,
      project: null,
      useGlobalWindowDefaults: true,
      windowStartTime: '08:00',
    });
    expect(definition).toEqual({
      name: 'Ronde',
      periodicity: 'daily',
      description: 'Vérifier',
      useGlobalWindowDefaults: true,
    });
  });

  it('refuses the whole deployment when one site is not allowed', async () => {
    const { service, tasks } = setup();
    await expect(
      service.deploy(4, { siteIds: [1, 3], startDate }),
    ).rejects.toThrow(ForbiddenException);
    expect(tasks.create).not.toHaveBeenCalled();
  });

  it('creates one task per site, with its timezone and its own procedure file', async () => {
    const { service, tasks, files, tx } = setup();
    await expect(
      service.deploy(4, {
        siteIds: [1, 2],
        startDate,
        timezone: 'America/Montreal',
      }),
    ).resolves.toEqual([
      { taskId: 101, siteId: 1 },
      { taskId: 102, siteId: 2 },
    ]);
    expect(tasks.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ timezone: 'Europe/Paris', startDate }),
      { siteId: 1, tx },
    );
    expect(tasks.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ timezone: 'America/Montreal' }),
      { siteId: 2, tx },
    );
    expect(files.copyFile).toHaveBeenLastCalledWith(
      'template-4_procedure.pdf',
      '102_procedure.pdf',
    );
  });

  it('removes the copied files when one site fails', async () => {
    const { service, tasks, files } = setup();
    tasks.create
      .mockResolvedValueOnce({ id: 101 })
      .mockRejectedValueOnce(new Error('boom'));
    await expect(
      service.deploy(4, { siteIds: [1, 2], startDate }),
    ).rejects.toThrow('boom');
    expect(files.deleteSpecificFile).toHaveBeenCalledWith('101_procedure.pdf');
  });

  it('never deploys a definition that creation would refuse', async () => {
    const { service, tasks } = setup(false, {
      definition: { name: 'x', periodicity: 'daily', description: 'court' },
    });
    await expect(
      service.deploy(4, { siteIds: [1, 2], startDate }),
    ).rejects.toThrow(BadRequestException);
    expect(tasks.create).not.toHaveBeenCalled();
  });

  it('does not copy a task of another site, and protects the templates of others', async () => {
    const { service, client } = setup();
    const manager = { id: 8, role: 'MANAGER', username: 'm' };
    await expect(
      service.create({ taskId: 1, name: 'Copie' }, manager),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.remove(4, manager)).rejects.toThrow(
      ForbiddenException,
    );
    expect(client.taskTemplate.delete).not.toHaveBeenCalled();
  });

  it('edits a template without losing what the form does not send', async () => {
    const { service, client } = setup(true);
    const admin = { id: 1, role: 'SUPER_ADMIN' };
    await service.update(
      4,
      {
        name: 'Ronde de nuit',
        definition: {
          description: 'Nouvelle consigne',
          rrule: 'DTSTART:20260101T000000Z\nRRULE:FREQ=WEEKLY;BYDAY=TU',
          userIds: [3],
          startDate: '2020-01-01',
        },
      },
      admin,
    );
    expect(client.taskTemplate.update).toHaveBeenCalledWith({
      where: { id: 4 },
      data: {
        name: 'Ronde de nuit',
        definition: {
          name: 'Ronde du soir',
          periodicity: 'daily',
          description: 'Nouvelle consigne',
          rrule: 'RRULE:FREQ=WEEKLY;BYDAY=TU',
          timezone: 'UTC',
        },
      },
    });
  });

  it('refuses an edit that would make the template undeployable, or by someone else', async () => {
    const { service, client } = setup();
    const author = { id: 9, role: 'MANAGER' };
    await expect(
      service.update(4, { name: 'Ronde', definition: { name: 'x' } }, author),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.update(
        4,
        { name: 'Ronde', definition: {} },
        { id: 8, role: 'MANAGER' },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(client.taskTemplate.update).not.toHaveBeenCalled();
  });

  it('is reserved to managers and super admins', () => {
    const allows = (user: object) =>
      new RolesGuard(new Reflector()).canActivate({
        getHandler: () => TaskTemplatesController.prototype.deploy,
        getClass: () => TaskTemplatesController,
        switchToHttp: () => ({ getRequest: () => ({ user, method: 'POST' }) }),
      } as never);
    expect(allows({ role: 'MANAGER' })).toBe(true);
    expect(allows({ role: 'USER' })).toBe(false);
    expect(allows({ role: 'API_KEY', isApiKey: true, permissions: [] })).toBe(
      false,
    );
  });
});
