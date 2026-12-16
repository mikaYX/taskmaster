import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
    ArrowDown,
    ArrowDownToLine,
    ArrowUp,
    ArrowUpToLine,
    Building2,
    CalendarDays,
    ChevronDown,
    Ellipsis,
    GripVertical,
    HandHelping,
    ListPlus,
    Lock,
    MessageSquare,
    MessageSquareDot,
    Pencil,
    Plus,
    Send,
    Trash2,
    UserMinus,
    Users,
} from 'lucide-react';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LinkedText } from '@/components/linked-text';
import { cn } from '@/lib/utils';
import type { Todo } from '@/api/todos';
import { describeDue } from './todo-due';
import { PRIORITY_CIRCLE } from './todo-priority';
import { PriorityFlag } from './priority-flag';
import { PersonAvatar } from './person-avatar';

export interface TodoItemActions {
    onToggle: (todo: Todo, checked: boolean) => void;
    onRename: (todo: Todo, title: string) => void;
    onEdit: (todo: Todo) => void;
    onDelete: (todo: Todo) => void;
    onAddSubtask: (parent: Todo, title: string) => void;
    onOpenDetails?: (todo: Todo) => void;
    /** Collective todos: take it, or give it back. */
    onTake?: (todo: Todo) => void;
    onRelease?: (todo: Todo) => void;
    /** A team lead hands the todo out (to a member, or back to the team). */
    onDispatch?: (todo: Todo) => void;
    canDispatch?: (todo: Todo) => boolean;
}

export type TodoMove = 'up' | 'down' | 'top' | 'bottom';

/** Native drag and drop state of one row, built by the page. */
export interface TodoDragProps {
    dragging: boolean;
    over: boolean;
    onDragStart: (e: React.DragEvent) => void;
    onDragEnd: () => void;
    onDragOver: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
    /** Without dragging: Alt + arrow up / down, or the menu shown on phones. */
    onMove: (move: TodoMove) => void;
    isFirst: boolean;
    isLast: boolean;
}

interface TodoItemProps extends TodoItemActions {
    todo: Todo;
    subtasks?: Todo[];
    /** Rename, edit, delete and add subtasks; ticking is open to everyone who sees the todo. */
    canManage: boolean;
    currentUserId?: number | null;
    /** Present when the row can be reordered by hand. */
    drag?: TodoDragProps;
    /** Names the site of the todo, for someone who works on several. */
    showSite?: boolean;
}

/** Moves inside one priority, in the order of the menu. */
const MOVES: { move: TodoMove; icon: typeof ArrowUp; up: boolean }[] = [
    { move: 'top', icon: ArrowUpToLine, up: true },
    { move: 'up', icon: ArrowUp, up: true },
    { move: 'down', icon: ArrowDown, up: false },
    { move: 'bottom', icon: ArrowDownToLine, up: false },
];

/** Shown on hover or focus; on phones these are in the "more" menu instead. */
const ACTION_BUTTON =
    'hidden h-8 w-8 text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 sm:inline-flex';

/** Past this many subtasks the segments would be too thin to count. */
const MAX_SEGMENTS = 10;

/** One segment per subtask, so what is left can be counted at a glance. */
function SubtaskProgress({ done, total }: { done: number; total: number }) {
    if (total > MAX_SEGMENTS) {
        return (
            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-foreground/10" aria-hidden="true">
                <span className="block h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(done / total) * 100}%` }} />
            </span>
        );
    }
    return (
        <span className="flex gap-0.5" aria-hidden="true">
            {Array.from({ length: total }, (_, index) => (
                <span
                    key={index}
                    className={cn('h-1.5 w-3 rounded-full transition-colors', index < done ? 'bg-emerald-500' : 'bg-foreground/10')}
                />
            ))}
        </span>
    );
}

export function TodoItem({ todo, subtasks = [], canManage, currentUserId = null, drag, showSite = false, ...actions }: TodoItemProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [renaming, setRenaming] = useState(false);
    const [draftTitle, setDraftTitle] = useState('');
    const [newSubtask, setNewSubtask] = useState('');

    const isSubtask = todo.parentId !== null;
    const done = subtasks.filter((s) => s.isCompleted).length;
    const due = todo.dueDate ? describeDue(todo.dueDate, new Date(), todo.dueTime) : null;
    const assigneeName = todo.assignee ? todo.assignee.fullname || todo.assignee.username : null;
    const isCollective = todo.scope === 'COLLECTIVE' && !isSubtask;
    const mine = todo.assigneeId !== null && todo.assigneeId === currentUserId;
    const activity = (todo._count?.comments ?? 0) + (todo._count?.attachments ?? 0);
    const unreadComments = todo.unreadComments ?? 0;
    const completer = todo.completedBy?.fullname || todo.completedBy?.username;
    const siteName = showSite && !isSubtask ? todo.site?.name : undefined;
    const overdue = !!due?.overdue && !todo.isCompleted;
    const ScopeIcon = todo.scope === 'COLLECTIVE' ? Users : Lock;
    const scopeLabel = t(todo.scope === 'COLLECTIVE' ? 'todos.item.scopeCollective' : 'todos.item.scopePrivate');

    const canTake = isCollective && !todo.isCompleted && !todo.assigneeId && !!actions.onTake;
    const canRelease = isCollective && !todo.isCompleted && !!todo.assigneeId && (mine || canManage) && !!actions.onRelease;
    const canDispatch = isCollective && !todo.isCompleted && !canManage && !!actions.onDispatch && !!actions.canDispatch?.(todo);
    const canOpenSubtasks = !isSubtask && (subtasks.length > 0 || canManage);
    const detailsLabel = unreadComments > 0 ? t('todos.item.detailsUnread', { count: unreadComments }) : t('todos.item.details');

    const startRename = () => {
        if (!canManage) return;
        setDraftTitle(todo.title);
        setRenaming(true);
    };

    const commitRename = () => {
        setRenaming(false);
        const title = draftTitle.trim();
        if (title && title !== todo.title) actions.onRename(todo, title);
    };

    const submitSubtask = (e: React.FormEvent) => {
        e.preventDefault();
        const title = newSubtask.trim();
        if (!title) return;
        actions.onAddSubtask(todo, title);
        setNewSubtask('');
    };

    return (
        <div
            data-todo-row
            className={cn(
                !isSubtask &&
                    'rounded-2xl border border-border/50 bg-card text-card-foreground shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-border hover:shadow-md',
                !isSubtask && todo.isCompleted && 'bg-transparent shadow-none hover:shadow-none',
                drag?.dragging && 'opacity-40',
                drag?.over && 'ring-2 ring-primary',
            )}
            onDragOver={drag?.onDragOver}
            onDrop={drag?.onDrop}
        >
            <div
                className={cn(
                    'group relative flex items-start gap-3',
                    isSubtask ? 'rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60' : 'py-3 pl-4 pr-2 sm:pl-7 sm:pr-3',
                )}
            >
                {drag && (
                    <button
                        type="button"
                        draggable
                        aria-label={t('todos.item.dragHandle', { title: todo.title })}
                        title={t('todos.item.dragHint')}
                        className="absolute left-1.5 top-3.5 hidden cursor-grab touch-none text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 sm:block"
                        onDragStart={drag.onDragStart}
                        onDragEnd={drag.onDragEnd}
                        onKeyDown={(e) => {
                            if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                                e.preventDefault();
                                drag.onMove(e.key === 'ArrowUp' ? 'up' : 'down');
                            }
                        }}
                    >
                        <GripVertical className="h-4 w-4" />
                    </button>
                )}
                <Checkbox
                    className={cn(
                        'rounded-full border-2 transition-colors hover:border-emerald-500 data-[state=checked]:border-emerald-500 data-[state=checked]:bg-emerald-500 dark:data-[state=checked]:bg-emerald-500',
                        PRIORITY_CIRCLE[todo.priority],
                        isSubtask ? 'mt-0.5 size-[18px]' : 'size-[22px]',
                    )}
                    checked={todo.isCompleted}
                    aria-label={t('todos.item.complete', { title: todo.title })}
                    onCheckedChange={(checked) => actions.onToggle(todo, checked === true)}
                />
                <div className={cn('min-w-0 flex-1', isSubtask && 'sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-3')}>
                    {renaming ? (
                        <Input
                            autoFocus
                            value={draftTitle}
                            maxLength={255}
                            aria-label={t('todos.item.titleLabel')}
                            className="h-8"
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onBlur={commitRename}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename();
                                if (e.key === 'Escape') setRenaming(false);
                            }}
                        />
                    ) : (
                        <p
                            className={cn(
                                'break-words',
                                isSubtask ? 'text-sm leading-[22px]' : 'text-[15px] font-medium leading-[22px]',
                                todo.isCompleted && 'text-muted-foreground line-through decoration-muted-foreground/50',
                            )}
                            title={canManage ? t('todos.item.renameHint') : undefined}
                            onDoubleClick={startRename}
                        >
                            <LinkedText text={todo.title} />
                        </p>
                    )}

                    {todo.description && !renaming && (
                        <p className="mt-0.5 line-clamp-2 whitespace-pre-line break-words text-[13px] text-muted-foreground">
                            <LinkedText text={todo.description} />
                        </p>
                    )}

                    <div
                        className={cn(
                            'flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground',
                            !isSubtask && 'mt-1.5',
                        )}
                    >
                        {!todo.isCompleted && (
                            // Same width for every priority, so the rest of the line starts at the same place.
                            <PriorityFlag priority={todo.priority} showNormal={!isSubtask} className={cn(!isSubtask && 'sm:min-w-[4.75rem]')} />
                        )}
                        {due && (
                            <span
                                className={cn(
                                    'inline-flex items-center gap-1 whitespace-nowrap',
                                    overdue && 'font-medium text-red-600 dark:text-red-400',
                                )}
                            >
                                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                                {due.label}
                            </span>
                        )}
                        {assigneeName && todo.assignee && (
                            <span className={cn('inline-flex min-w-0 items-center gap-1.5', mine && 'font-medium text-primary')}>
                                <PersonAvatar person={todo.assignee} className="size-5" />
                                <span className="truncate">{mine ? t('todos.item.assignedToYou') : assigneeName}</span>
                            </span>
                        )}
                        {canTake && (
                            <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded-full border border-primary/30 px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => actions.onTake?.(todo)}
                            >
                                <HandHelping className="h-3.5 w-3.5" aria-hidden="true" />
                                {t('todos.item.take')}
                            </button>
                        )}
                        {canDispatch && (
                            <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded-full border border-primary/30 px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => actions.onDispatch?.(todo)}
                            >
                                <Send className="h-3 w-3" aria-hidden="true" />
                                {t('todos.dispatch.button')}
                            </button>
                        )}
                        {siteName && (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap" title={t('todos.item.site', { site: siteName })}>
                                <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {siteName}
                            </span>
                        )}
                        {!isSubtask && (
                            <span role="img" aria-label={scopeLabel} title={scopeLabel}>
                                <ScopeIcon
                                    className={cn(
                                        'h-3.5 w-3.5',
                                        todo.scope === 'COLLECTIVE' ? 'text-violet-600 dark:text-violet-300' : 'text-sky-600 dark:text-sky-300',
                                    )}
                                    aria-hidden="true"
                                />
                            </span>
                        )}
                        {canOpenSubtasks && subtasks.length > 0 && (
                            <button
                                type="button"
                                aria-expanded={expanded}
                                className="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 tabular-nums transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => setExpanded((v) => !v)}
                            >
                                <SubtaskProgress done={done} total={subtasks.length} />
                                <span>{`${done}/${subtasks.length}`}</span>
                                <span className="sr-only">{expanded ? t('todos.item.hideSubtasks') : t('todos.item.showSubtasks')}</span>
                                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
                            </button>
                        )}
                        {todo.isCompleted && completer && (
                            <span className="inline-flex items-center gap-1.5">
                                {todo.completedBy && <PersonAvatar person={todo.completedBy} className="size-5" />}
                                {t('todos.item.completedBy', { name: completer })}
                            </span>
                        )}
                    </div>
                </div>

                <div className={cn('flex shrink-0 items-center', isSubtask ? '-my-1' : '-my-0.5')}>
                    {canRelease && (
                        <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('todos.item.release')}
                            title={t('todos.item.release')}
                            className={cn(ACTION_BUTTON, 'hover:text-primary')}
                            onClick={() => actions.onRelease?.(todo)}
                        >
                            <UserMinus className="h-4 w-4" />
                        </Button>
                    )}
                    {canManage && (
                        <>
                            {!isSubtask && subtasks.length === 0 && (
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={t('todos.item.addSubtask')}
                                    title={t('todos.item.addSubtask')}
                                    aria-expanded={expanded}
                                    className={cn(ACTION_BUTTON, 'hover:text-primary')}
                                    onClick={() => setExpanded((v) => !v)}
                                >
                                    <ListPlus className="h-4 w-4" />
                                </Button>
                            )}
                            <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t('todos.item.edit')}
                                title={t('todos.item.edit')}
                                className={cn(ACTION_BUTTON, 'hover:text-primary')}
                                onClick={() => actions.onEdit(todo)}
                            >
                                <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t('todos.item.delete')}
                                title={t('todos.item.delete')}
                                className={cn(ACTION_BUTTON, 'hover:text-destructive')}
                                onClick={() => actions.onDelete(todo)}
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </>
                    )}
                    {!isSubtask && actions.onOpenDetails && (
                        <Button
                            variant="ghost"
                            size="sm"
                            aria-label={detailsLabel}
                            title={detailsLabel}
                            data-unread={unreadComments > 0 ? 'true' : undefined}
                            className={
                                unreadComments > 0
                                    ? 'h-8 gap-1 bg-amber-100 px-2 font-semibold text-amber-900 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-200 dark:hover:bg-amber-500/30'
                                    : cn(
                                          'h-8 gap-1 px-2 text-muted-foreground',
                                          activity === 0 &&
                                              'transition-opacity focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100',
                                      )
                            }
                            onClick={() => actions.onOpenDetails?.(todo)}
                        >
                            {/* a different icon and a number, not just a color, mark the unread state */}
                            {unreadComments > 0 ? <MessageSquareDot className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
                            {unreadComments > 0 ? (
                                <span className="text-xs">{t('todos.item.unreadCount', { count: unreadComments })}</span>
                            ) : (
                                activity > 0 && <span className="text-xs">{activity}</span>
                            )}
                        </Button>
                    )}
                    {(canManage || canRelease) && (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={t('todos.item.more', { title: todo.title })}
                                    className="h-8 w-8 text-muted-foreground sm:hidden"
                                >
                                    <Ellipsis className="h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                {canRelease && (
                                    <DropdownMenuItem onSelect={() => actions.onRelease?.(todo)}>
                                        <UserMinus className="h-4 w-4" />
                                        {t('todos.item.release')}
                                    </DropdownMenuItem>
                                )}
                                {canManage && (
                                    <>
                                        <DropdownMenuItem onSelect={() => actions.onEdit(todo)}>
                                            <Pencil className="h-4 w-4" />
                                            {t('todos.item.edit')}
                                        </DropdownMenuItem>
                                        {!isSubtask && (
                                            <DropdownMenuItem onSelect={() => setExpanded(true)}>
                                                <ListPlus className="h-4 w-4" />
                                                {t('todos.item.addSubtask')}
                                            </DropdownMenuItem>
                                        )}
                                        {/* A finger scrolls the page instead of dragging: the moves are here. */}
                                        {drag && (
                                            <>
                                                <DropdownMenuSeparator />
                                                {MOVES.map(({ move, icon: Icon, up }) => (
                                                    <DropdownMenuItem
                                                        key={move}
                                                        disabled={up ? drag.isFirst : drag.isLast}
                                                        onSelect={() => drag.onMove(move)}
                                                    >
                                                        <Icon className="h-4 w-4" />
                                                        {t(`todos.item.move.${move}`)}
                                                    </DropdownMenuItem>
                                                ))}
                                            </>
                                        )}
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem variant="destructive" onSelect={() => actions.onDelete(todo)}>
                                            <Trash2 className="h-4 w-4" />
                                            {t('todos.item.delete')}
                                        </DropdownMenuItem>
                                    </>
                                )}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </div>

            {!isSubtask && expanded && (
                // Under the title of the todo, so the two levels read as one list.
                <div className="animate-in fade-in-0 pb-2.5 pl-10 pr-2 duration-200 motion-reduce:animate-none sm:pl-[54px] sm:pr-3">
                    {subtasks.map((subtask) => (
                        <TodoItem key={subtask.id} todo={subtask} canManage={canManage} currentUserId={currentUserId} {...actions} />
                    ))}
                    {canManage && (
                        <form
                            onSubmit={submitSubtask}
                            className="flex h-9 items-center gap-3 rounded-lg px-2 transition-colors focus-within:bg-muted/60"
                        >
                            <Plus className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
                            <input
                                value={newSubtask}
                                maxLength={255}
                                placeholder={t('todos.item.newSubtaskPlaceholder')}
                                aria-label={t('todos.item.newSubtask')}
                                className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                                onChange={(e) => setNewSubtask(e.target.value)}
                            />
                            {newSubtask.trim() && (
                                <Button type="submit" size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary hover:text-primary">
                                    {t('todos.add')}
                                </Button>
                            )}
                        </form>
                    )}
                </div>
            )}
        </div>
    );
}
