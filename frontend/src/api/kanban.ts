import { http } from './http';
import type { TodoPerson, TodoPriority } from './types';

export type KanbanScope = 'PRIVATE' | 'TEAM' | 'SITE';

export interface KanbanCard {
    id: number;
    boardId: number;
    columnId: number;
    title: string;
    description: string | null;
    priority: TodoPriority;
    /** ISO date-time, stored at UTC midnight of the chosen day. */
    dueDate: string | null;
    assigneeId: number | null;
    assignee?: TodoPerson | null;
    createdById: number;
    position: number;
    completedAt: string | null;
    archivedAt: string | null;
    deletedAt: string | null;
}

export interface KanbanColumn {
    id: number;
    boardId: number;
    name: string;
    position: number;
    isDone: boolean;
    cards: KanbanCard[];
}

export interface KanbanBoardSummary {
    id: number;
    name: string;
    scope: KanbanScope;
    userId: number;
    siteId: number;
    groupId: number | null;
    site?: { id: number; name: string };
    group?: { id: number; name: string } | null;
    canManage: boolean;
    _count: { cards: number };
}

export interface KanbanBoard extends Omit<KanbanBoardSummary, '_count'> {
    columns: KanbanColumn[];
}

export interface KanbanTeam {
    id: number;
    name: string;
    siteId: number;
}

export interface KanbanTrash {
    boards: Array<Pick<KanbanBoardSummary, 'id' | 'name' | 'scope'> & { deletedAt: string; site?: { id: number; name: string } }>;
    cards: Array<KanbanCard & { board: { id: number; name: string } }>;
}

export interface CreateBoardDto {
    name: string;
    scope?: KanbanScope;
    siteId?: number;
    groupId?: number;
    columns?: string[];
}

export interface CardFields {
    title: string;
    description?: string | null;
    priority?: TodoPriority;
    dueDate?: string | null;
    assigneeId?: number | null;
}

export const kanbanApi = {
    boards: async () => await http.get<KanbanBoardSummary[]>('/kanban/boards'),
    board: async (id: number) => await http.get<KanbanBoard>(`/kanban/boards/${id}`),
    teams: async () => await http.get<KanbanTeam[]>('/kanban/teams'),
    members: async (id: number) => await http.get<TodoPerson[]>(`/kanban/boards/${id}/members`),
    archive: async (id: number) => await http.get<KanbanCard[]>(`/kanban/boards/${id}/archive`),
    trash: async () => await http.get<KanbanTrash>('/kanban/trash'),

    createBoard: async (dto: CreateBoardDto) => await http.post<KanbanBoard>('/kanban/boards', dto),
    renameBoard: async (id: number, name: string) => await http.patch<KanbanBoard>(`/kanban/boards/${id}`, { name }),
    deleteBoard: async (id: number) => await http.delete<{ id: number }>(`/kanban/boards/${id}`),
    restoreBoard: async (id: number) => await http.post<KanbanBoard>(`/kanban/boards/${id}/restore`),

    addColumn: async (boardId: number, name: string, isDone = false) =>
        await http.post<KanbanColumn>(`/kanban/boards/${boardId}/columns`, { name, isDone }),
    updateColumn: async (id: number, dto: { name?: string; isDone?: boolean }) =>
        await http.patch<KanbanColumn>(`/kanban/columns/${id}`, dto),
    deleteColumn: async (id: number, moveTo?: number) =>
        await http.delete<{ id: number }>(`/kanban/columns/${id}${moveTo === undefined ? '' : `?moveTo=${moveTo}`}`),
    reorderColumns: async (boardId: number, ids: number[]) =>
        await http.patch<{ ids: number[] }>(`/kanban/boards/${boardId}/columns/reorder`, { ids }),

    createCard: async (columnId: number, fields: CardFields) =>
        await http.post<KanbanCard>('/kanban/cards', { columnId, ...fields }),
    updateCard: async (id: number, fields: Partial<CardFields>) => await http.patch<KanbanCard>(`/kanban/cards/${id}`, fields),
    moveCard: async (id: number, columnId: number, index: number) =>
        await http.patch<KanbanCard>(`/kanban/cards/${id}/move`, { columnId, index }),
    archiveCard: async (id: number) => await http.post<KanbanCard>(`/kanban/cards/${id}/archive`),
    unarchiveCard: async (id: number) => await http.post<KanbanCard>(`/kanban/cards/${id}/unarchive`),
    deleteCard: async (id: number) => await http.delete<{ id: number }>(`/kanban/cards/${id}`),
    restoreCard: async (id: number) => await http.post<KanbanCard>(`/kanban/cards/${id}/restore`),
};
