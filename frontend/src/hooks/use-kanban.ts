import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { kanbanApi, type CardFields, type CreateBoardDto, type KanbanBoard } from '../api/kanban';

/** A board is shared with colleagues: it refreshes by itself while the tab is on screen. */
const BOARD_REFRESH_MS = 10_000;

export const kanbanKeys = {
    all: ['kanban'] as const,
    boards: ['kanban', 'boards'] as const,
    board: (id: number) => ['kanban', 'board', id] as const,
    members: (id: number) => ['kanban', 'board', id, 'members'] as const,
    archive: (id: number) => ['kanban', 'board', id, 'archive'] as const,
    teams: ['kanban', 'teams'] as const,
    trash: ['kanban', 'trash'] as const,
};

export function useBoards() {
    return useQuery({ queryKey: kanbanKeys.boards, queryFn: () => kanbanApi.boards() });
}

export function useBoard(id: number | null) {
    return useQuery({
        queryKey: kanbanKeys.board(id ?? 0),
        queryFn: () => kanbanApi.board(id as number),
        enabled: id !== null,
        refetchInterval: BOARD_REFRESH_MS,
        refetchIntervalInBackground: false,
    });
}

export function useBoardMembers(id: number | null) {
    return useQuery({
        queryKey: kanbanKeys.members(id ?? 0),
        queryFn: () => kanbanApi.members(id as number),
        enabled: id !== null,
        staleTime: 5 * 60_000,
    });
}

export function useBoardArchive(id: number | null, enabled: boolean) {
    return useQuery({
        queryKey: kanbanKeys.archive(id ?? 0),
        queryFn: () => kanbanApi.archive(id as number),
        enabled: enabled && id !== null,
    });
}

export function useKanbanTeams(enabled = true) {
    return useQuery({ queryKey: kanbanKeys.teams, queryFn: () => kanbanApi.teams(), enabled, staleTime: 5 * 60_000 });
}

export function useKanbanTrash(enabled: boolean) {
    return useQuery({ queryKey: kanbanKeys.trash, queryFn: () => kanbanApi.trash(), enabled });
}

/** What changed may sit on several screens: the lists, the board, its archive, the trash. */
const refresh = (client: QueryClient) => client.invalidateQueries({ queryKey: kanbanKeys.all });

function useRefreshing<TVars, TData>(fn: (vars: TVars) => Promise<TData>) {
    const client = useQueryClient();
    return useMutation({ mutationFn: fn, onSuccess: () => refresh(client) });
}

export const useCreateBoard = () => useRefreshing((dto: CreateBoardDto) => kanbanApi.createBoard(dto));
export const useRenameBoard = () => useRefreshing((v: { id: number; name: string }) => kanbanApi.renameBoard(v.id, v.name));
export const useDeleteBoard = () => useRefreshing((id: number) => kanbanApi.deleteBoard(id));
export const useRestoreBoard = () => useRefreshing((id: number) => kanbanApi.restoreBoard(id));

export const useAddColumn = () =>
    useRefreshing((v: { boardId: number; name: string; isDone?: boolean }) => kanbanApi.addColumn(v.boardId, v.name, v.isDone));
export const useUpdateColumn = () =>
    useRefreshing((v: { id: number; name?: string; isDone?: boolean }) => kanbanApi.updateColumn(v.id, { name: v.name, isDone: v.isDone }));
export const useDeleteColumn = () => useRefreshing((v: { id: number; moveTo?: number }) => kanbanApi.deleteColumn(v.id, v.moveTo));

export const useCreateCard = () => useRefreshing((v: { columnId: number; fields: CardFields }) => kanbanApi.createCard(v.columnId, v.fields));
export const useUpdateCard = () => useRefreshing((v: { id: number; fields: Partial<CardFields> }) => kanbanApi.updateCard(v.id, v.fields));
export const useArchiveCard = () => useRefreshing((id: number) => kanbanApi.archiveCard(id));
export const useUnarchiveCard = () => useRefreshing((id: number) => kanbanApi.unarchiveCard(id));
export const useDeleteCard = () => useRefreshing((id: number) => kanbanApi.deleteCard(id));
export const useRestoreCard = () => useRefreshing((id: number) => kanbanApi.restoreCard(id));

/** The same board with the columns in another order. */
export function reorderedColumns(board: KanbanBoard, ids: number[]): KanbanBoard {
    const byId = new Map(board.columns.map((column) => [column.id, column]));
    return { ...board, columns: ids.map((id) => byId.get(id)).filter((c) => c !== undefined) };
}

/** The same board with a card put at a place of a column, as the server will. */
export function movedCard(board: KanbanBoard, cardId: number, columnId: number, index: number): KanbanBoard {
    const card = board.columns.flatMap((column) => column.cards).find((c) => c.id === cardId);
    if (!card) return board;
    const target = board.columns.find((column) => column.id === columnId);
    if (!target) return board;
    return {
        ...board,
        columns: board.columns.map((column) => {
            const rest = column.cards.filter((c) => c.id !== cardId);
            if (column.id !== columnId) return { ...column, cards: rest };
            const next = [...rest];
            next.splice(Math.min(index, next.length), 0, {
                ...card,
                columnId,
                completedAt: target.isDone ? (card.completedAt ?? new Date().toISOString()) : null,
            });
            return { ...column, cards: next.map((c, position) => ({ ...c, position })) };
        }),
    };
}

/** Moves and column reorders show at once, and come back if the server refuses. */
export function useMoveCard() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (v: { boardId: number; cardId: number; columnId: number; index: number }) =>
            kanbanApi.moveCard(v.cardId, v.columnId, v.index),
        onMutate: async (v) => {
            await client.cancelQueries({ queryKey: kanbanKeys.board(v.boardId) });
            const previous = client.getQueryData<KanbanBoard>(kanbanKeys.board(v.boardId));
            if (previous) client.setQueryData(kanbanKeys.board(v.boardId), movedCard(previous, v.cardId, v.columnId, v.index));
            return { previous };
        },
        onError: (_error, v, context) => {
            if (context?.previous) client.setQueryData(kanbanKeys.board(v.boardId), context.previous);
        },
        onSettled: () => refresh(client),
    });
}

export function useReorderColumns() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (v: { boardId: number; ids: number[] }) => kanbanApi.reorderColumns(v.boardId, v.ids),
        onMutate: async (v) => {
            await client.cancelQueries({ queryKey: kanbanKeys.board(v.boardId) });
            const previous = client.getQueryData<KanbanBoard>(kanbanKeys.board(v.boardId));
            if (previous) client.setQueryData(kanbanKeys.board(v.boardId), reorderedColumns(previous, v.ids));
            return { previous };
        },
        onError: (_error, v, context) => {
            if (context?.previous) client.setQueryData(kanbanKeys.board(v.boardId), context.previous);
        },
        onSettled: () => refresh(client),
    });
}
