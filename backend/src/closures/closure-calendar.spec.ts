import { loadClosures } from './closure-calendar';

const row = (over: Record<string, unknown>) => ({
  startDate: new Date('2026-12-24'),
  endDate: new Date('2027-01-01'),
  siteId: null,
  groupId: null,
  announcedAt: new Date('2026-12-01'),
  ...over,
});
const load = (rows: unknown[], tasks: unknown[] = []) => {
  const findMany = jest.fn().mockResolvedValue(tasks);
  const client = {
    closure: { findMany: jest.fn().mockResolvedValue(rows) },
    task: { findMany },
  };
  return loadClosures(client as never).then((closures) => ({
    closures,
    findMany,
  }));
};
const DAY = '2026-12-28';

describe('loadClosures', () => {
  it('closes every site, or only the one chosen', async () => {
    const { closures: all } = await load([row({})]);
    expect(all.of({ id: 1, siteId: 2 })?.(DAY)).toBeDefined();
    expect(all.of({ id: 1, siteId: 2 })?.('2027-01-02')).toBeUndefined();

    const { closures: one, findMany } = await load([row({ siteId: 2 })]);
    expect(one.of({ id: 1, siteId: 2 })?.(DAY)).toBeDefined();
    expect(one.of({ id: 1, siteId: 3 })).toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });

  const closedTeam = [row({ groupId: 7 })];
  it.each([
    ['its only team is closed', [7], [], true],
    ['another team still works', [7, 8], [], false],
    ['someone is assigned by name', [7], [{ userId: 1 }], false],
  ])('when %s', async (_, groups, userAssignments, expected) => {
    const { closures } = await load(closedTeam, [
      {
        id: 1,
        groupAssignments: groups.map((groupId) => ({ groupId })),
        userAssignments,
      },
    ]);
    expect(!!closures.of({ id: 1, siteId: 2 })?.(DAY)).toBe(expected);
  });

  it('closes on the days all the teams share', async () => {
    const { closures } = await load(
      [
        row({ groupId: 7 }),
        row({ groupId: 8, startDate: new Date('2026-12-28') }),
      ],
      [
        {
          id: 1,
          groupAssignments: [{ groupId: 7 }, { groupId: 8 }],
          userAssignments: [],
        },
      ],
    );
    const on = closures.of({ id: 1, siteId: 2 });
    expect(on?.('2026-12-24')).toBeUndefined();
    expect(on?.(DAY)).toBeDefined();
  });
});
