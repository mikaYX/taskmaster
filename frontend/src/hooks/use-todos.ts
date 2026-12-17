import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { todosApi, inboxApi, type CreateTodoDto, type CreateTodoTemplateDto, type DispatchTeam, type Todo, type TodoScope, type UpdateTodoDto } from '../api/todos';

/** Lists refresh by themselves, so a colleague ticking a collective todo shows up. */
const LIST_REFRESH_MS = 30_000;
/** The counters of the badges and the bell are cheap: a slower tick is enough. */
const COUNTER_REFRESH_MS = 60_000;

/**
 * Query keys. Everything lives under `['todos']` so a mutation can refresh the lists,
 * the counters and the history in one call; lists have their own sub-key so an
 * optimistic update never touches comments or counters.
 */
export const todoKeys = {
    all: ['todos'] as const,
    lists: ['todos', 'list'] as const,
    list: (scope?: TodoScope) => ['todos', 'list', scope] as const,
    summary: ['todos', 'summary'] as const,
    personalSummary: ['todos', 'summary', 'personal'] as const,
    mentionTargets: (id: number) => ['todos', 'detail', id, 'mention-targets'] as const,
    history: (scope: TodoScope | undefined, search: string) => ['todos', 'history', scope, search] as const,
    trash: ['todos', 'trash'] as const,
    templates: ['todos', 'templates'] as const,
    preferences: ['todos', 'preferences'] as const,
    dispatchTargets: ['todos', 'dispatch-targets'] as const,
    teams: ['todos', 'teams'] as const,
    comments: (id: number) => ['todos', 'detail', id, 'comments'] as const,
    attachments: (id: number) => ['todos', 'detail', id, 'attachments'] as const,
};

export function useTodos(scope?: TodoScope) {
    return useQuery({
        queryKey: todoKeys.list(scope),
        queryFn: () => todosApi.getAll(scope),
        refetchInterval: LIST_REFRESH_MS,
        // No point polling a tab nobody looks at; it refreshes on focus instead.
        refetchIntervalInBackground: false,
    });
}

/** What needs attention now: drives the badges and the reminder shown on opening. */
export function useTodoSummary(enabled = true, personal = false) {
    return useQuery({
        queryKey: personal ? todoKeys.personalSummary : todoKeys.summary,
        queryFn: () => todosApi.summary({ personal }),
        enabled,
        refetchInterval: COUNTER_REFRESH_MS,
        refetchIntervalInBackground: false,
    });
}

/** The teams the current user belongs to: a member creates collective todos for them. */
export function useMyTeams(enabled = true) {
    return useQuery<DispatchTeam[]>({
        queryKey: todoKeys.teams,
        queryFn: () => todosApi.teams(),
        enabled,
        staleTime: 5 * 60_000,
    });
}

/** The teams the current user leads: empty for anyone who does not lead one. */
export function useDispatchTargets(enabled = true) {
    return useQuery<DispatchTeam[]>({
        queryKey: todoKeys.dispatchTargets,
        queryFn: () => todosApi.dispatchTargets(),
        enabled,
        staleTime: 5 * 60_000,
    });
}

/** Every ticked todo, newest first, 30 at a time. */
export function useTodoHistory(scope: TodoScope | undefined, search: string, enabled: boolean) {
    return useInfiniteQuery({
        queryKey: todoKeys.history(scope, search),
        queryFn: ({ pageParam }) => todosApi.history({ scope, search, cursor: pageParam }),
        initialPageParam: null as number | null,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled,
    });
}

export function useCreateTodo() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (dto: CreateTodoDto) => todosApi.create(dto),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

export function useUpdateTodo() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: ({ id, dto }: { id: number; dto: UpdateTodoDto }) =>
            todosApi.update(id, dto),
        // Optimistic: the checkbox flips immediately, rolled back if the server refuses.
        onMutate: async ({ id, dto }) => {
            await queryClient.cancelQueries({ queryKey: todoKeys.lists });
            const previous = queryClient.getQueriesData<Todo[]>({ queryKey: todoKeys.lists });
            queryClient.setQueriesData<Todo[]>({ queryKey: todoKeys.lists }, (todos) =>
                todos?.map((t) =>
                    t.id === id
                        ? {
                              ...t,
                              ...(dto.title !== undefined && { title: dto.title }),
                              ...(dto.priority !== undefined && { priority: dto.priority }),
                              ...(dto.isCompleted !== undefined && { isCompleted: dto.isCompleted }),
                          }
                        : dto.completeSubtasks && t.parentId === id
                          ? { ...t, isCompleted: true }
                          : t,
                ),
            );
            return { previous };
        },
        onError: (_err, _vars, context) => {
            context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

/** The same list with `ids` in their new order, in the places those todos already held. */
export function reordered(todos: Todo[], ids: number[]): Todo[] {
    const byId = new Map(todos.map((t) => [t.id, t]));
    const next = ids.filter((id) => byId.has(id));
    let index = 0;
    return todos.map((t) => {
        if (!ids.includes(t.id)) return t;
        const moved = byId.get(next[index])!;
        index += 1;
        return { ...moved, position: index };
    });
}

/** Saves the manual order of one priority group (ids top to bottom). */
export function useReorderTodos() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (ids: number[]) => todosApi.reorder(ids),
        onMutate: async (ids) => {
            await queryClient.cancelQueries({ queryKey: todoKeys.lists });
            const previous = queryClient.getQueriesData<Todo[]>({ queryKey: todoKeys.lists });
            queryClient.setQueriesData<Todo[]>({ queryKey: todoKeys.lists }, (todos) =>
                todos && reordered(todos, ids),
            );
            return { previous };
        },
        onError: (_err, _vars, context) => {
            context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

export function useClearCompletedTodos() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: ({ scope, ids }: { scope: TodoScope; ids: number[] }) => todosApi.clearCompleted(scope, ids),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

export function useDeleteTodo() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: number) => todosApi.remove(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

/** Deleted todos that can still be restored. */
export function useTodoTrash(enabled: boolean) {
    return useQuery({ queryKey: todoKeys.trash, queryFn: () => todosApi.trash(), enabled });
}

/** Restores a todo of the trash, or deletes it for good. */
export function useTrashAction(action: 'restore' | 'purge') {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: number) => todosApi[action](id),
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

export function useTodoTemplates(enabled: boolean) {
    return useQuery({ queryKey: todoKeys.templates, queryFn: () => todosApi.templates(), enabled });
}

/** Creates a template, or changes the one whose id is given. */
export function useSaveTodoTemplate() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: ({ id, dto }: { id: number | null; dto: CreateTodoTemplateDto }) =>
            id === null ? todosApi.createTemplate(dto) : todosApi.updateTemplate(id, dto),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.templates });
        },
    });
}

export function useDeleteTodoTemplate() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (id: number) => todosApi.removeTemplate(id),
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.templates });
        },
    });
}

export function useTodoPreferences(enabled = true) {
    return useQuery({
        queryKey: todoKeys.preferences,
        queryFn: () => todosApi.getPreferences(),
        enabled,
    });
}

export function useUpdateTodoPreferences() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (dto: Parameters<typeof todosApi.updatePreferences>[0]) => todosApi.updatePreferences(dto),
        onSuccess: (data) => {
            queryClient.setQueryData(todoKeys.preferences, data);
        },
    });
}

export function useTodoComments(id: number | null) {
    return useQuery({
        queryKey: todoKeys.comments(id ?? 0),
        queryFn: () => todosApi.comments(id!),
        enabled: id !== null,
        // A colleague's answer shows up while the panel is open (no WebSocket needed).
        refetchInterval: id === null ? false : 15_000,
        refetchIntervalInBackground: false,
    });
}

/** The people and teams the @ list may offer; only loaded once someone types @. */
export function useMentionTargets(id: number, enabled: boolean) {
    return useQuery({
        queryKey: todoKeys.mentionTargets(id),
        queryFn: () => todosApi.mentionTargets(id),
        enabled,
        staleTime: 60_000,
    });
}

/**
 * Tells the server which comments were really displayed. It only refreshes the lists and the
 * counters once the server confirmed: the unread mark stays until then.
 */
export function useMarkCommentsRead(id: number) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (upToCommentId: number) => todosApi.markCommentsRead(id, upToCommentId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.lists });
            queryClient.invalidateQueries({ queryKey: ['todos', 'history'] });
        },
    });
}

export function useAddTodoComment(id: number) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (dto: { body: string; parentId?: number; mentions?: string[] }) => todosApi.addComment(id, dto),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

export function useUpdateTodoComment(id: number) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: ({ commentId, ...dto }: { commentId: number; body: string; mentions?: string[] }) =>
            todosApi.updateComment(id, commentId, dto),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.comments(id) });
        },
    });
}

export function useDeleteTodoComment(id: number) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (commentId: number) => todosApi.deleteComment(id, commentId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

export function useTodoAttachments(id: number | null) {
    return useQuery({
        queryKey: todoKeys.attachments(id ?? 0),
        queryFn: () => todosApi.attachments(id!),
        enabled: id !== null,
    });
}

export function useAddTodoAttachment(id: number) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (file: File) => todosApi.addAttachment(id, file),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

export function useDeleteTodoAttachment(id: number) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (attachmentId: string) => todosApi.deleteAttachment(id, attachmentId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: todoKeys.all });
        },
    });
}

/** The bell: the latest notifications and how many are unread. */
export function useInbox(enabled = true) {
    return useQuery({
        queryKey: ['inbox'],
        queryFn: () => inboxApi.list(),
        enabled,
        refetchInterval: COUNTER_REFRESH_MS,
        refetchIntervalInBackground: false,
    });
}

export function useMarkInboxRead() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (id: number | 'all') => {
            if (id === 'all') await inboxApi.markAllRead();
            else await inboxApi.markRead(id);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['inbox'] });
        },
    });
}
