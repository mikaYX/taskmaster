import { BeneficiaryResolverService } from './beneficiary-resolver.service';

describe('BeneficiaryResolverService', () => {
  const taskDelegation = { findMany: jest.fn() };
  const userGroupMembership = { findMany: jest.fn() };
  const service = new BeneficiaryResolverService({
    client: { taskDelegation, userGroupMembership },
  } as never);

  const toUser = (id: number, matches: boolean) => ({
    id,
    targetUsers: matches ? [{ userId: 7 }] : [],
    targetGroups: [],
  });
  const toTeam = (id: number, matches: boolean) => ({
    id,
    targetUsers: [],
    targetGroups: [
      { groupId: id, group: { members: matches ? [{ userId: 7 }] : [] } },
    ],
  });

  it.each([
    ['nobody', [], { isBeneficiary: false, resolutionMode: 'none' }],
    [
      'somebody else',
      [toUser(1, false), toTeam(2, false)],
      { isBeneficiary: false, resolutionMode: 'none' },
    ],
    [
      'two people at the same time',
      [toUser(1, false), toUser(2, true)],
      { isBeneficiary: true, resolutionMode: 'direct_user', delegationId: 2 },
    ],
    [
      'a person and a team at the same time',
      [toUser(1, false), toTeam(2, true)],
      { isBeneficiary: true, resolutionMode: 'via_group', delegationId: 2 },
    ],
  ])('a task delegated to %s', async (_name, delegations, expected) => {
    taskDelegation.findMany.mockResolvedValue(delegations);
    await expect(service.isEffectiveBeneficiary(1, 7)).resolves.toEqual(
      expected,
    );
  });

  it('gathers the people of every running delegation, once each', async () => {
    taskDelegation.findMany.mockResolvedValue([
      { targetUsers: [{ userId: 7 }], targetGroups: [] },
      { targetUsers: [{ userId: 8 }], targetGroups: [{ groupId: 3 }] },
    ]);
    userGroupMembership.findMany.mockResolvedValue([
      { userId: 8 },
      { userId: 9 },
    ]);
    await expect(service.getEffectiveBeneficiaryUserIds(1)).resolves.toEqual([
      7, 8, 9,
    ]);
  });
});
