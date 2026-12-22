import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ClosuresService } from './closures.service';

const place = { id: 1, name: 'Paris', country: 'FR', timezone: 'Europe/Paris' };

function setup(role: string, row?: Record<string, unknown>) {
  const full = row && {
    id: 5,
    label: 'x',
    siteId: null,
    groupId: null,
    site: null,
    group: null,
    ...row,
  };
  const closure = {
    findUnique: jest.fn().mockResolvedValue(full),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(({ data }) =>
      Promise.resolve({ id: 1, site: null, group: null, ...data }),
    ),
    update: jest.fn(({ data }) => Promise.resolve({ ...full, ...data })),
    delete: jest.fn(),
  };
  const client = {
    closure,
    site: { findUnique: jest.fn().mockResolvedValue(place) },
    group: {
      findFirst: jest.fn(({ where }) =>
        Promise.resolve({ site: { ...place, id: where.id === 7 ? 1 : 2 } }),
      ),
    },
    userSiteAssignment: {
      findMany: jest.fn().mockResolvedValue([{ siteId: 1 }]),
    },
  };
  const service = new ClosuresService(
    { client, getCurrentUser: () => ({ id: 3, role }) } as never,
    { getRawValue: () => Promise.resolve('FR') } as never,
  );
  return { service, closure };
}
const dto = { label: ' Noël ', startDate: '2026-12-24', endDate: '2027-01-01' };
const dates = (start: string, end: string) => ({
  startDate: new Date(start),
  endDate: new Date(end),
});

describe('ClosuresService', () => {
  beforeAll(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-22T10:00:00Z'));
  });
  afterAll(() => jest.useRealTimers());

  it('lets an administrator close every site, one site or one team', async () => {
    const { service, closure } = setup('SUPER_ADMIN');
    await service.create(dto);
    await service.create({ ...dto, siteId: 1 });
    await service.create({ ...dto, groupId: 8 });
    expect(closure.create).toHaveBeenCalledTimes(3);
    expect(closure.create.mock.calls[0][0].data.label).toBe('Noël');
  });

  it('limits a manager to the teams of their sites', async () => {
    const { service, closure } = setup('MANAGER');
    await expect(service.create(dto)).rejects.toThrow(ForbiddenException);
    await expect(service.create({ ...dto, siteId: 1 })).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.create({ ...dto, groupId: 8 })).rejects.toThrow(
      ForbiddenException,
    );
    expect(closure.create).not.toHaveBeenCalled();
    await service.create({ ...dto, groupId: 7 });
    expect(closure.create).toHaveBeenCalledTimes(1);
  });

  it('keeps a manager from changing or deleting the closure of a site', async () => {
    const { service, closure } = setup('MANAGER', {
      ...dates('2026-12-24', '2027-01-01'),
      siteId: 1,
      site: place,
    });
    await expect(service.update(5, { label: 'y' })).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.remove(5)).rejects.toThrow(ForbiddenException);
    expect(closure.delete).not.toHaveBeenCalled();
  });

  it.each(['USER', 'GUEST'])('refuses a %s', async (role) => {
    await expect(setup(role).service.list()).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each([
    ['a past start', { startDate: '2026-12-21' }],
    ['an inverted range', { endDate: '2026-12-23' }],
    [
      'a day that does not exist',
      { startDate: '2027-02-30', endDate: '2027-03-05' },
    ],
    ['more than a year', { endDate: '2028-01-01' }],
    ['a site and a team', { siteId: 1, groupId: 7 }],
  ])('refuses %s', async (_, over) => {
    await expect(
      setup('SUPER_ADMIN').service.create({ ...dto, ...over }),
    ).rejects.toThrow(BadRequestException);
  });

  it('only changes the end of a closure that has begun', async () => {
    const row = dates('2026-12-20', '2026-12-24');
    const { service, closure } = setup('SUPER_ADMIN', row);
    await expect(
      service.update(5, { startDate: '2026-12-23' }),
    ).rejects.toThrow(BadRequestException);
    await expect(service.update(5, { endDate: '2026-12-21' })).rejects.toThrow(
      BadRequestException,
    );
    await service.update(5, { endDate: '2026-12-22' });
    expect(closure.update).toHaveBeenCalledTimes(1);
  });

  it('ends a closure under way, deletes a future one, keeps a past one', async () => {
    const current = setup('SUPER_ADMIN', dates('2026-12-20', '2026-12-24'));
    expect(await current.service.remove(5)).toEqual({ ended: true });
    expect(current.closure.update.mock.calls[0][0].data.endDate).toEqual(
      new Date('2026-12-21'),
    );

    const future = setup('SUPER_ADMIN', dates('2026-12-24', '2026-12-25'));
    expect(await future.service.remove(5)).toEqual({ ended: false });
    expect(future.closure.delete).toHaveBeenCalled();

    const past = setup('SUPER_ADMIN', dates('2026-12-01', '2026-12-02'));
    await expect(past.service.remove(5)).rejects.toThrow(BadRequestException);
    await expect(
      past.service.update(5, { endDate: '2026-12-30' }),
    ).rejects.toThrow(BadRequestException);
  });
});
