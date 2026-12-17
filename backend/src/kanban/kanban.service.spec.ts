import { canManage, canView } from './kanban.service';
import type { TodoActor } from '../todos/todo-actor.service';

const actor = (over: Partial<TodoActor> = {}): TodoActor => ({
  userId: 1,
  role: 'USER',
  siteIds: [10],
  siteId: 10,
  groupIds: [],
  ...over,
});
const board = (over = {}) => ({
  scope: 'PRIVATE' as const,
  userId: 1,
  siteId: 10,
  groupId: null as number | null,
  ...over,
});

describe('kanban access', () => {
  it('a private board is its owner’s, even for a manager', () => {
    expect(canView(board(), actor())).toBe(true);
    expect(canView(board(), actor({ userId: 2, role: 'ADMIN' }))).toBe(false);
    expect(canManage(board(), actor({ userId: 2, role: 'ADMIN' }))).toBe(false);
  });

  it('a team board is seen by the team, its creator and the managers of the site', () => {
    const team = board({ scope: 'TEAM', userId: 9, groupId: 5 });
    expect(canView(team, actor({ groupIds: [5] }))).toBe(true);
    expect(canView(team, actor({ groupIds: [6] }))).toBe(false);
    expect(canView(team, actor({ role: 'MANAGER' }))).toBe(true);
    expect(canView(team, actor({ userId: 9 }))).toBe(true);
    expect(canView(team, actor({ groupIds: [5], siteIds: [11] }))).toBe(false);
  });

  it('only the creator and managers shape a shared board', () => {
    const team = board({ scope: 'TEAM', userId: 9, groupId: 5 });
    expect(canManage(team, actor({ groupIds: [5] }))).toBe(false);
    expect(canManage(team, actor({ userId: 9 }))).toBe(true);
    expect(canManage(team, actor({ role: 'MANAGER' }))).toBe(true);
    expect(canManage(team, actor({ role: 'MANAGER', siteIds: [11] }))).toBe(
      false,
    );
  });

  it('a site board is seen by everyone on the site, and by no one elsewhere', () => {
    const site = board({ scope: 'SITE', userId: 9 });
    expect(canView(site, actor())).toBe(true);
    expect(canView(site, actor({ siteIds: [11] }))).toBe(false);
    expect(canView(site, actor({ siteIds: null }))).toBe(true);
  });
});
