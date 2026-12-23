import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    useTodos,
    useCreateTodo,
    useUpdateTodo,
    useClearCompletedTodos,
    useReorderTodos,
    useTodoSummary,
    useDispatchTargets,
    useMyTeams,
} from '@/hooks/use-todos';
import { cn } from '@/lib/utils';
import { useGroups } from '@/hooks/use-groups';
import { TargetPicker } from '@/components/target-picker';
import { applyAssignment, assignmentSections } from './todo-assignment';
import { MemberSelect, TeamSelect } from './team-assignment';
import { useUsers } from '@/hooks/use-users';
import { useAuthStore } from '@/stores';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
    AlertTriangle,
    Building2,
    CalendarClock,
    CheckCircle2,
    ChevronDown,
    CircleDot,
    History,
    Info,
    LayoutTemplate,
    ListTodo,
    Loader2,
    Lock,
    Plus,
    Search,
    SlidersHorizontal,
    Trash2,
    User,
    X,
    Users,
} from 'lucide-react';
import type { Todo, TodoPriority, TodoTemplate } from '@/api/todos';
import { todosApi } from '@/api/todos';
import { getErrorMessage } from '@/api/http';
import { PRIORITY_CIRCLE, PRIORITY_DOT, PRIORITY_VALUES } from './todo-priority';
import { CompleteTodoDialog, type BlockedTodo } from './complete-todo-dialog';
import { daysUntilDue, todayInput } from './todo-due';
import { matchesSearch } from '@/features/directory/text';
import { useSiteStore } from '@/stores/site-store';
import { REMIND_OPTIONS, remindToSelect, selectToRemind } from './todo-schedule';
import { parseQuickAdd } from './todo-quick-add';
import { TodoQuickAddHelp } from './todo-quick-add-help';
import { usePublicBranding } from '@/hooks/use-public-branding';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { TodoEditDialog } from './todo-edit-dialog';
import { TodoDispatchDialog } from './todo-dispatch-dialog';
import { TodoItem, type TodoDragProps, type TodoMove } from './todo-item';
import { TodoDetailsSheet } from './todo-details-sheet';
import { TodoHistoryDialog } from './todo-history-dialog';
import { TodoTrashDialog } from './todo-trash-dialog';
import { TodoTemplatesDialog } from './todo-templates-dialog';
import { TodoReminderSettings } from './todo-reminder-settings';
import { useUndoableDelete } from './use-undoable-delete';
import { DeleteTodoDialog } from './delete-todo-dialog';
import { toast } from 'sonner';
import { DateInput } from '@/components/ui/date-input';
import { LoadError } from '@/components/load-error';

type TodoScope = 'PRIVATE' | 'COLLECTIVE';
type DueFilter = 'all' | 'overdue' | 'today' | 'week';

function matchesDueFilter(dueDate: string | null, filter: DueFilter) {
    if (filter === 'all') return true;
    if (!dueDate) return false;
    const days = daysUntilDue(dueDate);
    if (filter === 'overdue') return days < 0;
    if (filter === 'today') return days === 0;
    return days >= 0 && days < 7;
}

/** The "n" shortcut must not fire while typing in a field. */
const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

function TodosPageContent() {
    const { t } = useTranslation();
    const [activeTab, setActiveTab] = useState<TodoScope>('PRIVATE');
    const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
    const [newTitle, setNewTitle] = useState('');
    const [newDueDate, setNewDueDate] = useState('');
    const [newPriority, setNewPriority] = useState<TodoPriority>('NORMAL');
    const [showOptions, setShowOptions] = useState(false);
    const [newNotes, setNewNotes] = useState('');
    const [newDueTime, setNewDueTime] = useState('');
    const [newRemind, setNewRemind] = useState('default');
    // One choice: a team, a person, or nothing (the whole site, nobody in particular).
    const [newTarget, setNewTarget] = useState<string[]>([]);
    // Subtasks typed in the composer, created together with their parent.
    const [newSubtasks, setNewSubtasks] = useState<string[]>([]);
    const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
    // The composer stays one line until it is used, so the list keeps the room.
    const [composerFocused, setComposerFocused] = useState(false);
    const [search, setSearch] = useState('');
    const [dueFilter, setDueFilter] = useState<DueFilter>('all');
    const [mineOnly, setMineOnly] = useState(false);
    const [priorityFilter, setPriorityFilter] = useState<'all' | TodoPriority>('all');
    const [historyOpen, setHistoryOpen] = useState(false);
    const [trashOpen, setTrashOpen] = useState(false);
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const [siteFilter, setSiteFilter] = useState<string>('all');
    const [pickedSiteId, setPickedSiteId] = useState<number | null>(null);
    const [detailsId, setDetailsId] = useState<number | null>(null);
    // A todo opened from a link (bell, email, push): fetched by id, so it opens even when the lists do not show it.
    const [linkedTodo, setLinkedTodo] = useState<Todo | null>(null);
    const [focusCommentId, setFocusCommentId] = useState<number | null>(null);
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const openedFromLink = useRef(false);
    const [dragId, setDragId] = useState<number | null>(null);
    const [overId, setOverId] = useState<number | null>(null);
    const newTitleRef = useRef<HTMLInputElement>(null);

    const role = useAuthStore((state) => state.role);
    const userId = useAuthStore((state) => state.userId);
    // Everyone sees the collective todos of their groups and can tick them; only managers manage them.
    const isManager = role === 'MANAGER' || role === 'ADMIN' || role === 'SUPER_ADMIN';
    const canManage = activeTab === 'PRIVATE' || isManager;

    const privateList = useTodos('PRIVATE');
    const collectiveList = useTodos('COLLECTIVE');
    const { data: privateTodos } = privateList;
    const { data: collectiveTodos } = collectiveList;
    const { data: todos, isLoading, isLoadingError, refetch } = activeTab === 'PRIVATE' ? privateList : collectiveList;
    // The todolist gathers every site of the person; the header only says where a new todo goes.
    const sites = useAuthStore((state) => state.sites) ?? [];
    const headerSiteId = useSiteStore((state) => state.currentSiteId);
    const multiSite = sites.length > 1;
    const newSiteId = pickedSiteId ?? headerSiteId ?? (sites.find((s) => s.isDefault) ?? sites[0])?.siteId ?? null;
    // A member can create collective todos for their own teams (or a person of them), never for the whole site.
    const { data: myTeams = [] } = useMyTeams(!isManager);
    const canCreateCollective = isManager || myTeams.length > 0;
    const teamMode = activeTab === 'COLLECTIVE' && !isManager;
    const [pickedTeamId, setPickedTeamId] = useState('');
    const [newMemberId, setNewMemberId] = useState('');
    const newTeam = myTeams.find((team) => String(team.id) === pickedTeamId) ?? myTeams[0];
    const ownsTeamTodo = (todo: Todo) =>
        todo.scope === 'COLLECTIVE' && todo.userId === userId && todo.groupId !== null && myTeams.some((team) => team.id === todo.groupId);
    const canEdit = (todo: Todo) => todo.scope === 'PRIVATE' || isManager || ownsTeamTodo(todo);
    const canCompose = canManage || (activeTab === 'COLLECTIVE' && canCreateCollective);
    const { data: allGroups } = useGroups(isManager, true);
    const groupsOf = (siteId?: number | null) => (multiSite && siteId ? allGroups?.filter((g) => g.siteId === siteId) : allGroups);
    // A team lead who is not a manager can still hand the todos of their team out.
    const { data: ledTeams = [] } = useDispatchTargets(activeTab === 'COLLECTIVE' && !isManager);
    const [todoToDispatch, setTodoToDispatch] = useState<Todo | null>(null);
    const { data: allUsers } = useUsers(false, false, isManager);
    const usersOf = (siteId?: number | null) =>
        multiSite && siteId ? allUsers?.filter((u) => u.sites?.some((s) => s.siteId === siteId)) : allUsers;

    const createTodo = useCreateTodo();
    const updateTodo = useUpdateTodo();
    const clearCompleted = useClearCompletedTodos();
    const reorderTodos = useReorderTodos();
    const { data: summary } = useTodoSummary();
    const { pendingIds, requestDelete, confirmation } = useUndoableDelete();
    const [todoToEdit, setTodoToEdit] = useState<Todo | null>(null);
    const [blocked, setBlocked] = useState<BlockedTodo | null>(null);

    const fail = (fallbackKey: string) => (error: unknown) => toast.error(getErrorMessage(error, t(fallbackKey)));

    // "n" jumps to the new-task field.
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'n' || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
            if (!newTitleRef.current) return;
            e.preventDefault();
            newTitleRef.current.focus();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    const resetForm = () => {
        setNewTitle('');
        setNewDueDate('');
        setNewPriority('NORMAL');
        setNewNotes('');
        setNewDueTime('');
        setNewRemind('default');
        setNewTarget([]);
        setNewSubtasks([]);
        setNewSubtaskTitle('');
        setPickedSiteId(null);
        setPickedTeamId('');
        setNewMemberId('');
    };

    /** A template only fills the form: everything can still be changed before adding. */
    const applyTemplate = (template: TodoTemplate) => {
        setTemplatesOpen(false);
        // Shared with a site: a collective todo, which can be assigned. Only managers create those.
        if (!canCreateCollective) setActiveTab('PRIVATE');
        else if (template.scope === 'COLLECTIVE') setActiveTab('COLLECTIVE');
        setNewTitle(template.title);
        setNewNotes(template.description ?? '');
        setNewPriority(template.priority);
        setNewSubtasks(template.subtasks);
        setNewSubtaskTitle('');
        setNewTarget([]);
        if (template.scope === 'COLLECTIVE') setPickedSiteId(template.siteId);
        setShowOptions(true);
    };

    const addPendingSubtask = () => {
        const title = newSubtaskTitle.trim();
        if (!title) return;
        setNewSubtasks((list) => [...list, title]);
        setNewSubtaskTitle('');
    };

    const handleAddTodo = (e: React.FormEvent) => {
        e.preventDefault();
        // "Appeler @demain @14h30 !urgent": what the sentence says wins over the fields.
        const quick = parseQuickAdd(newTitle);
        if (!quick.title) return;

        const assignment = applyAssignment(newTarget);
        const remind = selectToRemind(newRemind);
        const time = quick.dueTime ?? (newDueTime || undefined);
        // A time or a reminder without a date means today.
        const dueDate = quick.dueDate ?? (newDueDate || (time || remind !== null ? todayInput() : undefined));
        const dueTime = dueDate ? time : undefined;

        // A subtask still being typed when the form is sent is kept, not lost.
        const pendingSubtasks = [...newSubtasks, newSubtaskTitle.trim()].filter(Boolean);

        createTodo.mutate(
            {
                title: quick.title,
                scope: activeTab,
                dueDate,
                dueTime,
                priority: quick.priority ?? newPriority,
                description: newNotes.trim() || undefined,
                remindBeforeMinutes: dueDate && remind !== null ? remind : undefined,
                assigneeId: teamMode
                    ? newMemberId ? Number(newMemberId) : undefined
                    : activeTab === 'COLLECTIVE' && assignment.assigneeId ? Number(assignment.assigneeId) : undefined,
                groupId: teamMode
                    ? newTeam?.id
                    : activeTab === 'COLLECTIVE' && assignment.groupId ? Number(assignment.groupId) : undefined,
                siteId: teamMode
                    ? newTeam?.siteId ?? undefined
                    : multiSite && newSiteId !== null ? newSiteId : undefined,
                subtasks: pendingSubtasks.length > 0 ? pendingSubtasks : undefined,
            },
            {
                onSuccess: resetForm,
                onError: fail('todos.errors.create'),
            },
        );
    };

    const filtersActive = search.trim() !== '' || dueFilter !== 'all' || priorityFilter !== 'all' || mineOnly || siteFilter !== 'all' || (activeTab === 'COLLECTIVE' && selectedGroupId !== 'all');

    const visible = useMemo(() => {
        const all = (todos ?? []).filter((t) => !pendingIds.includes(t.id));
        const subtasksOf = new Map<number, Todo[]>();
        for (const t of all) {
            if (t.parentId !== null) subtasksOf.set(t.parentId, [...(subtasksOf.get(t.parentId) ?? []), t]);
        }
        const topLevel = all.filter((t) => {
            if (t.parentId !== null) return false;
            if (activeTab === 'COLLECTIVE' && selectedGroupId !== 'all' && t.groupId !== Number(selectedGroupId)) {
                return false;
            }
            if (siteFilter !== 'all' && t.siteId !== Number(siteFilter)) return false;
            if (mineOnly && t.assigneeId !== userId) return false;
            if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
            if (!matchesDueFilter(t.dueDate, dueFilter)) return false;
            // A match on a subtask keeps its parent in the list.
            return (
                matchesSearch(search, t.title, t.description) ||
                (subtasksOf.get(t.id) ?? []).some((s) => matchesSearch(search, s.title, s.description))
            );
        });
        return {
            subtasksOf,
            active: topLevel.filter((t) => !t.isCompleted),
            completed: topLevel.filter((t) => t.isCompleted),
        };
    }, [todos, pendingIds, search, dueFilter, priorityFilter, mineOnly, userId, activeTab, selectedGroupId, siteFilter]);

    const handleClearCompleted = () => {
        // Only what is on screen: the filters narrow it, like the list.
        clearCompleted.mutate({ scope: activeTab, ids: visible.completed.map((todo) => todo.id) }, {
            onSuccess: ({ count }) => toast.success(t('todos.toasts.cleared', { count })),
            onError: fail('todos.errors.delete'),
        });
    };

    const openCount = (list?: Todo[]) => (list ?? []).filter((t) => t.parentId === null && !t.isCompleted).length;

    const detailsTodo =
        detailsId === null
            ? null
            : ((todos ?? []).find((t) => t.id === detailsId) ?? (linkedTodo?.id === detailsId ? linkedTodo : null));

    const closeDetails = () => {
        setDetailsId(null);
        setLinkedTodo(null);
        setFocusCommentId(null);
        openedFromLink.current = false;
        if (searchParams.has('todoId') || searchParams.has('commentId')) {
            const next = new URLSearchParams(searchParams);
            next.delete('todoId');
            next.delete('commentId');
            setSearchParams(next, { replace: true });
        }
    };

    // Each arrival on a link (also the same link again, or a reload) opens that todo.
    // Going back to a URL without a target closes the panel the link had opened.
    useEffect(() => {
        const raw = searchParams.get('todoId');
        const id = raw !== null && /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null;
        if (id === null) {
            if (raw !== null) toast.error(t('todos.details.notFound'));
            if (openedFromLink.current) {
                openedFromLink.current = false;
                setDetailsId(null);
                setLinkedTodo(null);
                setFocusCommentId(null);
            }
            return;
        }
        const rawComment = searchParams.get('commentId');
        let cancelled = false;
        todosApi
            .getOne(id)
            .then((todo) => {
                if (cancelled) return;
                openedFromLink.current = true;
                setActiveTab(todo.scope);
                setLinkedTodo(todo);
                setDetailsId(todo.id);
                setFocusCommentId(rawComment && /^[1-9]\d{0,9}$/.test(rawComment) ? Number(rawComment) : null);
            })
            .catch(() => {
                if (cancelled) return;
                // Same message whether it does not exist or is not allowed: nothing is revealed.
                toast.error(t('todos.details.notFound'));
                const next = new URLSearchParams(searchParams);
                next.delete('todoId');
                next.delete('commentId');
                setSearchParams(next, { replace: true });
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.key]);

    /** Manual order only means something inside one priority, on the unfiltered list. */
    const canReorder = canManage && !filtersActive;

    const moveWithinPriority = (dragged: Todo, target: Todo) => {
        if (dragged.id === target.id || dragged.priority !== target.priority) return;
        const group = visible.active.filter((t) => t.priority === dragged.priority).map((t) => t.id);
        const from = group.indexOf(dragged.id);
        const to = group.indexOf(target.id);
        if (from < 0 || to < 0) return;
        group.splice(from, 1);
        group.splice(to, 0, dragged.id);
        reorderTodos.mutate(group, { onError: fail('todos.errors.reorder') });
    };

    const samePriority = (todo: Todo) => visible.active.filter((t) => t.priority === todo.priority);

    const moveBy = (todo: Todo, move: TodoMove) => {
        const group = samePriority(todo);
        const index = group.findIndex((t) => t.id === todo.id);
        const target = { up: index - 1, down: index + 1, top: 0, bottom: group.length - 1 }[move];
        if (group[target]) moveWithinPriority(todo, group[target]);
    };

    const dragPropsFor = (todo: Todo): TodoDragProps | undefined => {
        if (!canReorder || todo.isCompleted) return undefined;
        const dragged = visible.active.find((t) => t.id === dragId);
        const group = samePriority(todo);
        const sameGroup = dragged !== undefined && dragged.priority === todo.priority;
        return {
            dragging: dragId === todo.id,
            over: overId === todo.id && sameGroup && dragId !== todo.id,
            onDragStart: (e) => {
                setDragId(todo.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(todo.id));
                const row = (e.currentTarget as HTMLElement).closest('[data-todo-row]');
                if (row) e.dataTransfer.setDragImage(row, 16, 16);
            },
            onDragEnd: () => {
                setDragId(null);
                setOverId(null);
            },
            onDragOver: (e) => {
                if (dragId === null || !sameGroup) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setOverId(todo.id);
            },
            onDrop: (e) => {
                e.preventDefault();
                if (dragged && sameGroup) moveWithinPriority(dragged, todo);
                setDragId(null);
                setOverId(null);
            },
            onMove: (move) => moveBy(todo, move),
            isFirst: group[0]?.id === todo.id,
            isLast: group[group.length - 1]?.id === todo.id,
        };
    };

    const renderItem = (todo: Todo) => (
        <TodoItem
            key={todo.id}
            todo={todo}
            subtasks={visible.subtasksOf.get(todo.id)}
            canManage={canEdit(todo)}
            currentUserId={userId}
            drag={dragPropsFor(todo)}
            showSite={multiSite}
            onToggle={(t, checked) => {
                const open = (visible.subtasksOf.get(t.id) ?? []).filter((s) => !s.isCompleted);
                if (checked && open.length > 0) setBlocked({ todo: t, open });
                else updateTodo.mutate({ id: t.id, dto: { isCompleted: checked } }, { onError: fail('todos.errors.update') });
            }}
            onRename={(t, title) => updateTodo.mutate({ id: t.id, dto: { title } }, { onError: fail('todos.errors.update') })}
            onEdit={setTodoToEdit}
            onDelete={(t) => requestDelete(t, visible.subtasksOf.get(t.id)?.length ?? 0)}
            onAddSubtask={(parent, title) => createTodo.mutate({ title, parentId: parent.id }, { onError: fail('todos.errors.create') })}
            onOpenDetails={(t) => setDetailsId(t.id)}
            onTake={(t) =>
                userId !== null &&
                updateTodo.mutate({ id: t.id, dto: { assigneeId: userId } }, { onError: fail('todos.errors.update') })
            }
            onRelease={(t) =>
                updateTodo.mutate({ id: t.id, dto: { assigneeId: null } }, { onError: fail('todos.errors.update') })
            }
            onDispatch={setTodoToDispatch}
            canDispatch={(t) =>
                ledTeams.length > 0 &&
                t.parentId === null &&
                ((userId !== null && t.assigneeId === userId) || (t.groupId !== null && ledTeams.some((team) => team.id === t.groupId)))
            }
        />
    );

    const composerOpen =
        composerFocused ||
        showOptions ||
        newTitle.trim() !== '' ||
        newDueDate !== '' ||
        newPriority !== 'NORMAL' ||
        newSubtasks.length > 0;

    const renderComposer = () => (
        <form
            onSubmit={handleAddTodo}
            onFocus={() => setComposerFocused(true)}
            onBlur={(e) => {
                // Select and date pickers open in a portal: moving focus there is still "inside".
                const next = e.relatedTarget as HTMLElement | null;
                if (next && (e.currentTarget.contains(next) || next.closest('[data-radix-popper-content-wrapper]'))) return;
                setComposerFocused(false);
            }}
            className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs transition-all duration-200 focus-within:border-primary/40 focus-within:shadow-md"
        >
            <div className="flex items-center gap-2 px-3">
                <Plus className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <Input
                    ref={newTitleRef}
                    placeholder={t('todos.newTaskPlaceholder')}
                    aria-label={t('todos.newTask')}
                    value={newTitle}
                    className="h-12 border-0 bg-transparent px-1 text-base shadow-none focus-visible:ring-0 dark:bg-transparent"
                    onChange={(e) => setNewTitle(e.target.value)}
                />
                <TodoQuickAddHelp />
            </div>
            {composerOpen && (
                <div className="flex flex-wrap items-center gap-2 border-t bg-muted/30 px-3 py-2">
                    <DateInput
                        aria-label={t('todos.dueDate')}
                        value={newDueDate}
                        className="h-8 w-[10.5rem] gap-1.5 bg-background px-2.5 text-xs"
                        onChange={setNewDueDate}
                    />
                    <Select value={newPriority} onValueChange={(v) => setNewPriority(v as TodoPriority)}>
                        <SelectTrigger size="sm" aria-label={t('todos.priority')} className="h-8 w-[8.5rem] bg-background text-xs">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {PRIORITY_VALUES.map((value) => (
                                <SelectItem key={value} value={value}>
                                    <span className="flex items-center gap-2">
                                        <span className={cn('h-2 w-2 rounded-full', PRIORITY_DOT[value] ?? 'bg-muted-foreground/40')} />
                                        {t(`todos.priorities.${value}`)}
                                    </span>
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {canCreateCollective && (
                        <Select value={activeTab} onValueChange={(v) => setActiveTab(v as TodoScope)}>
                            <SelectTrigger size="sm" aria-label={t('todos.newScope')} className="h-8 bg-background text-xs">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="PRIVATE">{t('todos.item.scopePrivate')}</SelectItem>
                                <SelectItem value="COLLECTIVE">{t('todos.item.scopeCollective')}</SelectItem>
                            </SelectContent>
                        </Select>
                    )}
                    {teamMode && newTeam && (
                        <TeamSelect
                            compact
                            teams={myTeams}
                            sites={sites}
                            value={String(newTeam.id)}
                            onChange={(next) => {
                                setPickedTeamId(next);
                                setNewMemberId('');
                            }}
                        />
                    )}
                    {!teamMode && multiSite && newSiteId !== null && (
                        <Select
                            value={String(newSiteId)}
                            onValueChange={(v) => {
                                setPickedSiteId(Number(v));
                                // The team or person picked belongs to the other site.
                                setNewTarget([]);
                            }}
                        >
                            <SelectTrigger size="sm" aria-label={t('todos.newSite')} className="h-8 max-w-[11rem] bg-background text-xs">
                                <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {sites.map((site) => (
                                    <SelectItem key={site.siteId} value={String(site.siteId)}>{site.siteName}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )}
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-expanded={showOptions}
                        className={cn('h-8 gap-1.5 text-xs text-muted-foreground', showOptions && 'bg-accent text-foreground')}
                        onClick={() => setShowOptions((v) => !v)}
                    >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        {t('todos.options.toggle')}
                    </Button>
                    <Button type="submit" size="sm" className="ml-auto h-8 gap-1.5" disabled={createTodo.isPending || !newTitle.trim()}>
                        {createTodo.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                        {t('todos.add')}
                    </Button>
                </div>
            )}

            {showOptions && (
                <div className="grid gap-3 border-t p-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <Label htmlFor="todo-new-time" className="text-xs">{t('todos.dialog.dueTime')}</Label>
                        <Input
                            id="todo-new-time"
                            type="time"
                            value={newDueTime}
                            aria-describedby="todo-new-time-help"
                            onChange={(e) => setNewDueTime(e.target.value)}
                        />
                        <p id="todo-new-time-help" className="text-[11px] text-muted-foreground">
                            {t('todos.dialog.dueTimeHelp')}
                        </p>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="todo-new-remind" className="text-xs">{t('todos.dialog.remind')}</Label>
                        <Select value={newRemind} onValueChange={setNewRemind}>
                            <SelectTrigger id="todo-new-remind" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {REMIND_OPTIONS.map((option) => (
                                    <SelectItem key={option.key} value={remindToSelect(option.value)}>
                                        {t(`todos.remind.${option.key}`)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    {!newDueDate && (newDueTime || newRemind !== 'default') && (
                        <p className="text-[11px] text-muted-foreground sm:col-span-2">{t('todos.options.noDateHint')}</p>
                    )}
                    {teamMode && newTeam && (
                        <div className="space-y-1.5 sm:col-span-2">
                            <Label htmlFor="todo-new-member" className="text-xs">{t('todos.dialog.assignTo')}</Label>
                            <MemberSelect id="todo-new-member" team={newTeam} value={newMemberId} onChange={setNewMemberId} />
                        </div>
                    )}
                    {activeTab === 'COLLECTIVE' && isManager && (
                        <div className="space-y-1.5 sm:col-span-2">
                            <Label htmlFor="todo-new-target" className="text-xs">{t('todos.dialog.assignTo')}</Label>
                            <TargetPicker
                                id="todo-new-target"
                                sections={assignmentSections(t, groupsOf(newSiteId), usersOf(newSiteId))}
                                value={newTarget}
                                onChange={setNewTarget}
                                noneLabel={t('todos.dialog.wholeSiteNobody')}
                                placeholder={t('todos.dialog.assignToPlaceholder')}
                                ariaLabel={t('todos.dialog.assignTo')}
                            />
                            {newTarget[0]?.startsWith('group:') && (
                                <p className="text-[11px] text-muted-foreground">{t('todos.dialog.assignToTeamHint')}</p>
                            )}
                        </div>
                    )}
                    <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="todo-new-subtask" className="text-xs">{t('todos.options.subtasks')}</Label>
                        {newSubtasks.length > 0 && (
                            <ul className="space-y-1">
                                {newSubtasks.map((title, index) => (
                                    <li key={`${index}-${title}`} className="flex items-center gap-2 rounded-md bg-background px-2 py-1 text-sm">
                                        <span className="min-w-0 flex-1 truncate">{title}</span>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="h-6 w-6 text-muted-foreground"
                                            aria-label={t('todos.options.removeSubtask', { title })}
                                            onClick={() => setNewSubtasks((list) => list.filter((_, i) => i !== index))}
                                        >
                                            <X className="h-3.5 w-3.5" />
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="flex gap-2">
                            <Input
                                id="todo-new-subtask"
                                value={newSubtaskTitle}
                                maxLength={255}
                                placeholder={t('todos.options.subtaskPlaceholder')}
                                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                                onKeyDown={(e) => {
                                    // Enter adds the subtask instead of sending the whole form.
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        addPendingSubtask();
                                    }
                                }}
                            />
                            <Button type="button" variant="outline" size="icon" aria-label={t('todos.options.addSubtask')} disabled={!newSubtaskTitle.trim()} onClick={addPendingSubtask}>
                                <Plus className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="todo-new-notes" className="text-xs">{t('todos.dialog.notes')}</Label>
                        <Textarea
                            id="todo-new-notes"
                            rows={2}
                            maxLength={2000}
                            value={newNotes}
                            onChange={(e) => setNewNotes(e.target.value)}
                        />
                    </div>
                </div>
            )}
        </form>
    );

    const renderFilters = () => (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-48">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                    type="search"
                    aria-label={t('todos.searchLabel')}
                    placeholder={t('todos.search')}
                    value={search}
                    className="pl-9"
                    onChange={(e) => setSearch(e.target.value)}
                />
            </div>
            <Select value={dueFilter} onValueChange={(v) => setDueFilter(v as DueFilter)}>
                <SelectTrigger aria-label={t('todos.dueFilterLabel')} className="w-full sm:w-44">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">{t('todos.filters.all')}</SelectItem>
                    <SelectItem value="overdue">{t('todos.filters.overdue')}</SelectItem>
                    <SelectItem value="today">{t('todos.filters.today')}</SelectItem>
                    <SelectItem value="week">{t('todos.filters.week')}</SelectItem>
                </SelectContent>
            </Select>
            <Select value={priorityFilter} onValueChange={(v) => setPriorityFilter(v as 'all' | TodoPriority)}>
                <SelectTrigger aria-label={t('todos.priorityFilterLabel')} className="w-full sm:w-44">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">{t('todos.filters.allPriorities')}</SelectItem>
                    {[...PRIORITY_VALUES].reverse().map((value) => (
                        <SelectItem key={value} value={value}>
                            <span className="flex items-center gap-2">
                                <span className={cn('h-2 w-2 rounded-full', PRIORITY_DOT[value] ?? 'bg-muted-foreground/40')} />
                                {t(`todos.priorities.${value}`)}
                            </span>
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {multiSite && (
                <Select
                    value={siteFilter}
                    onValueChange={(v) => {
                        setSiteFilter(v);
                        setSelectedGroupId('all');
                    }}
                >
                    <SelectTrigger aria-label={t('todos.siteFilterLabel')} className="w-full sm:w-44">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">{t('todos.filters.allSites')}</SelectItem>
                        {sites.map((site) => (
                            <SelectItem key={site.siteId} value={String(site.siteId)}>{site.siteName}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            {activeTab === 'COLLECTIVE' && isManager && (
                <Select value={selectedGroupId} onValueChange={setSelectedGroupId}>
                    <SelectTrigger aria-label={t('todos.selectGroup')} className="w-full sm:w-44">
                        <SelectValue placeholder={t('todos.selectGroup')} />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">{t('todos.wholeSite')}</SelectItem>
                        {groupsOf(siteFilter === 'all' ? null : Number(siteFilter))?.map((g) => (
                            <SelectItem key={g.id} value={g.id.toString()}>
                                {g.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            {activeTab === 'COLLECTIVE' && (
                <Button
                    type="button"
                    variant={mineOnly ? 'default' : 'outline'}
                    aria-pressed={mineOnly}
                    className="gap-2"
                    onClick={() => setMineOnly((v) => !v)}
                >
                    <User className="h-4 w-4" />
                    {t('todos.filters.mine')}
                </Button>
            )}
        </div>
    );

    const renderList = () =>
        isLoading ? (
            <div className="space-y-2">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
            </div>
        ) : isLoadingError ? (
            <LoadError onRetry={refetch} />
        ) : (
            <div className="space-y-6">
                {visible.active.length === 0 && visible.completed.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 px-6 py-14 text-center">
                        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                            <ListTodo className="h-7 w-7 text-primary" />
                        </div>
                        <h3 className="text-base font-semibold">{t('todos.emptyTitle')}</h3>
                        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                            {canCompose ? t('todos.emptyCanAdd') : t('todos.emptyReadOnly')}
                        </p>
                    </div>
                ) : (
                    <div className="space-y-2">{visible.active.map(renderItem)}</div>
                )}

                {visible.completed.length > 0 && (
                    <Collapsible className="overflow-hidden rounded-2xl border border-border/60 bg-card/50 transition-colors data-[state=open]:bg-muted/20">
                        <div className="flex items-center justify-between gap-2 pr-2">
                            <CollapsibleTrigger className="group/completed flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                </span>
                                <span className="min-w-0">
                                    <span className="flex items-center gap-2 text-sm font-semibold">
                                        {t('todos.completedTitle')}
                                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                                            {visible.completed.length}
                                        </span>
                                    </span>
                                    <span className="block truncate text-xs text-muted-foreground">{t('todos.completedHint')}</span>
                                </span>
                                <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/completed:rotate-180" />
                            </CollapsibleTrigger>
                            {canManage && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 gap-1.5 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                    disabled={clearCompleted.isPending}
                                    onClick={handleClearCompleted}
                                >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    {t('todos.clearCompleted')}
                                </Button>
                            )}
                        </div>
                        <CollapsibleContent className="space-y-2 border-t border-border/60 px-3 py-3">{visible.completed.map(renderItem)}</CollapsibleContent>
                    </Collapsible>
                )}
            </div>
        );

    const renderTabContent = () => (
        <div className="space-y-4">
            {renderFilters()}
            {renderList()}
        </div>
    );

    // The counters add up both tabs, so a tile must open the tab that holds what it counts.
    const dueOpenCount = (list: Todo[] | undefined, filter: DueFilter) =>
        (list ?? []).filter((todo) => !todo.isCompleted && todo.parentId === null && matchesDueFilter(todo.dueDate, filter)).length;
    const showTabHolding = (filter: DueFilter) => {
        const current = activeTab === 'PRIVATE' ? privateTodos : collectiveTodos;
        const other = activeTab === 'PRIVATE' ? collectiveTodos : privateTodos;
        if (dueOpenCount(current, filter) === 0 && dueOpenCount(other, filter) > 0) {
            setActiveTab(activeTab === 'PRIVATE' ? 'COLLECTIVE' : 'PRIVATE');
        }
    };

    const statCards: { key: string; icon: typeof AlertTriangle; value: number; tone: string; active: boolean; onClick: () => void }[] = [
        {
            key: 'overdue',
            icon: AlertTriangle,
            value: summary?.overdue ?? 0,
            tone: 'text-red-600 bg-red-500/10 dark:text-red-400',
            active: dueFilter === 'overdue',
            onClick: () => {
                if (dueFilter !== 'overdue') showTabHolding('overdue');
                setDueFilter((f) => (f === 'overdue' ? 'all' : 'overdue'));
            },
        },
        {
            key: 'today',
            icon: CalendarClock,
            value: summary?.dueToday ?? 0,
            tone: 'text-amber-600 bg-amber-500/10 dark:text-amber-400',
            active: dueFilter === 'today',
            onClick: () => {
                if (dueFilter !== 'today') showTabHolding('today');
                setDueFilter((f) => (f === 'today' ? 'all' : 'today'));
            },
        },
        {
            key: 'open',
            icon: CircleDot,
            value: summary?.open ?? 0,
            tone: 'text-primary bg-primary/10',
            active: false,
            onClick: () => {
                showTabHolding('all');
                setDueFilter('all');
                setMineOnly(false);
                setSearch('');
                setSelectedGroupId('all');
                setSiteFilter('all');
            },
        },
        {
            key: 'mine',
            icon: User,
            value: summary?.mine ?? 0,
            tone: 'text-violet-600 bg-violet-500/10 dark:text-violet-400',
            active: mineOnly,
            onClick: () => {
                setActiveTab('COLLECTIVE');
                setMineOnly((v) => !v);
            },
        },
    ];

    return (
        <div className="mx-auto w-full max-w-4xl space-y-6 pb-24 pt-4 sm:pt-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                        <ListTodo className="h-6 w-6" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight">{t('nav.todoList')}</h1>
                        <p className="text-sm text-muted-foreground">{t('todos.subtitle')}</p>
                    </div>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" className="gap-2" onClick={() => setTemplatesOpen(true)}>
                        <LayoutTemplate className="h-4 w-4" />
                        {t('todos.templates.button')}
                    </Button>
                    <Button variant="outline" size="sm" className="gap-2" onClick={() => setHistoryOpen(true)}>
                        <History className="h-4 w-4" />
                        {t('todos.history.button')}
                    </Button>
                    <Button variant="outline" size="sm" className="gap-2" onClick={() => setTrashOpen(true)}>
                        <Trash2 className="h-4 w-4" />
                        {t('todos.trash.button')}
                    </Button>
                    <Popover>
                        <PopoverTrigger asChild>
                            <Button variant="outline" size="icon" className="h-8 w-8" aria-label={t('todos.legend.button')} title={t('todos.legend.button')}>
                                <Info className="h-4 w-4" />
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-72 space-y-3 text-sm">
                            <div>
                                <p className="mb-2 font-semibold">{t('todos.legend.priorityTitle')}</p>
                                <ul className="space-y-1.5">
                                    {[...PRIORITY_VALUES].reverse().map((value) => (
                                        <li key={value} className="flex items-center gap-2.5">
                                            <span className={cn('h-4 w-4 rounded-full border-2', PRIORITY_CIRCLE[value])} aria-hidden="true" />
                                            <span className="font-medium">{t(`todos.priorities.${value}`)}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                            <div className="border-t pt-3">
                                <p className="mb-2 font-semibold">{t('todos.legend.scopeTitle')}</p>
                                <ul className="space-y-1.5">
                                    <li className="flex items-center gap-2.5">
                                        <Lock className="h-4 w-4 text-sky-600 dark:text-sky-300" aria-hidden="true" />
                                        {t('todos.item.scopePrivate')}
                                    </li>
                                    <li className="flex items-center gap-2.5">
                                        <Users className="h-4 w-4 text-violet-600 dark:text-violet-300" aria-hidden="true" />
                                        {t('todos.item.scopeCollective')}
                                    </li>
                                </ul>
                            </div>
                        </PopoverContent>
                    </Popover>
                    <TodoReminderSettings />
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {statCards.map(({ key, icon: Icon, value, tone, active, onClick }) => (
                    <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={onClick}
                        className={cn(
                            'flex items-center gap-3 rounded-xl border bg-card p-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            active && 'border-primary ring-1 ring-primary',
                        )}
                    >
                        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', tone)}>
                            <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                            <span className="block text-xl font-semibold leading-none tabular-nums">{value}</span>
                            <span className="mt-1 block truncate text-xs text-muted-foreground">{t(`todos.stats.${key}`)}</span>
                        </span>
                    </button>
                ))}
            </div>

            {/* Above the tabs: it creates in the tab that is open (private, or collective for managers). */}
            {canCompose && renderComposer()}

            <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as TodoScope)} className="gap-4">
                <TabsList className="h-auto w-full gap-1 rounded-2xl border border-border/60 bg-muted/40 p-1.5 backdrop-blur">
                    {([
                        // Same icons as on each todo.
                        {
                            value: 'PRIVATE',
                            icon: Lock,
                            label: t('todos.tabs.private'),
                            count: openCount(privateTodos),
                            tone: 'group-data-[state=active]/tab:bg-sky-500/15 group-data-[state=active]/tab:text-sky-600 dark:group-data-[state=active]/tab:text-sky-300',
                        },
                        {
                            value: 'COLLECTIVE',
                            icon: Users,
                            label: t('todos.tabs.collective'),
                            count: openCount(collectiveTodos),
                            tone: 'group-data-[state=active]/tab:bg-violet-500/15 group-data-[state=active]/tab:text-violet-600 dark:group-data-[state=active]/tab:text-violet-300',
                        },
                    ] as const).map(({ value, icon: Icon, label, count, tone }) => (
                        <TabsTrigger
                            key={value}
                            value={value}
                            className="group/tab h-11 gap-2.5 rounded-xl px-4 text-sm transition-all duration-200 data-[state=active]:bg-card data-[state=active]:shadow-md dark:data-[state=active]:border-border/60 dark:data-[state=active]:bg-card"
                        >
                            <span className={cn('flex h-7 w-7 items-center justify-center rounded-lg transition-colors', tone)}>
                                <Icon className="h-4 w-4" />
                            </span>
                            {label}
                            <span className="min-w-6 rounded-full bg-muted-foreground/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums transition-colors group-data-[state=active]/tab:bg-primary group-data-[state=active]/tab:text-primary-foreground">
                                {count}
                            </span>
                        </TabsTrigger>
                    ))}
                </TabsList>

                <TabsContent value="PRIVATE">{renderTabContent()}</TabsContent>
                <TabsContent value="COLLECTIVE">{renderTabContent()}</TabsContent>
            </Tabs>

            <DeleteTodoDialog {...confirmation} />

            <CompleteTodoDialog
                blocked={blocked}
                onCompleteAll={({ id }) =>
                    updateTodo.mutate(
                        { id, dto: { isCompleted: true, completeSubtasks: true } },
                        { onError: fail('todos.errors.update') },
                    )
                }
                onClose={() => setBlocked(null)}
            />

            <TodoDispatchDialog
                todo={todoToDispatch}
                teams={ledTeams}
                saving={updateTodo.isPending}
                onSave={(id, dto) =>
                    updateTodo.mutate({ id, dto }, { onSuccess: () => setTodoToDispatch(null), onError: fail('todos.errors.update') })
                }
                onClose={() => setTodoToDispatch(null)}
            />

            <TodoEditDialog
                todo={todoToEdit}
                groupsOf={isManager ? groupsOf : undefined}
                assigneesOf={isManager ? usersOf : undefined}
                sites={todoToEdit?.scope === 'COLLECTIVE' && !isManager ? [] : sites}
                canShare={isManager}
                teams={todoToEdit && !isManager && ownsTeamTodo(todoToEdit) ? myTeams : undefined}
                saving={updateTodo.isPending}
                onSave={(id, dto) =>
                    updateTodo.mutate({ id, dto }, { onSuccess: () => setTodoToEdit(null), onError: fail('todos.errors.update') })
                }
                onClose={() => setTodoToEdit(null)}
            />

            <TodoDetailsSheet
                todo={detailsTodo}
                currentUserId={userId}
                isManager={isManager}
                focusCommentId={focusCommentId}
                onClose={closeDetails}
            />

            <TodoHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} scope={activeTab} />
            <TodoTrashDialog open={trashOpen} onOpenChange={setTrashOpen} showSite={multiSite} />
            <TodoTemplatesDialog
                open={templatesOpen}
                onOpenChange={setTemplatesOpen}
                canShare={isManager}
                sites={sites}
                defaultSiteId={newSiteId}
                onUse={applyTemplate}
            />
        </div>
    );
}

export function TodosPage() {
    // Public allowlist: /api/settings is SUPER_ADMIN-only, which hid the page from every other role.
    const { getSettingAsBool, isLoading: isLoadingSettings } = usePublicBranding();
    const isEnabled = getSettingAsBool('addons.todolist.enabled');

    if (isLoadingSettings) {
        return (
            <div className="flex h-[400px] items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    if (!isEnabled) {
        return <Navigate to="/" replace />;
    }

    return <TodosPageContent />;
}
