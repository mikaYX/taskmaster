import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
    DndContext,
    DragOverlay,
    KeyboardSensor,
    MouseSensor,
    TouchSensor,
    closestCenter,
    getFirstCollision,
    pointerWithin,
    rectIntersection,
    useSensor,
    useSensors,
    type CollisionDetection,
    type DragEndEvent,
    type DragOverEvent,
    type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { Archive, Building2, Loader2, Lock, MoreHorizontal, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getErrorMessage } from '@/api/http';
import type { KanbanBoardSummary, KanbanCard, KanbanColumn } from '@/api/kanban';
import {
    useAddColumn,
    useArchiveCard,
    useBoard,
    useBoardMembers,
    useCreateCard,
    useDeleteBoard,
    useDeleteCard,
    useDeleteColumn,
    useMoveCard,
    useRenameBoard,
    useReorderColumns,
    useRestoreCard,
    useUpdateCard,
    useUpdateColumn,
} from '@/hooks/use-kanban';
import { CardBody } from './kanban-card';
import { KanbanCardDialog } from './kanban-card-dialog';
import { SortableColumn } from './kanban-column';
import { ArchiveDialog, ConfirmDialog, DeleteColumnDialog, NameDialog } from './kanban-dialogs';
import { cardKey, columnKey, containerOf, idOfKey, isCardKey, isColumnKey, layoutOf, withCardAt, type Layout } from './kanban-layout';

const SCOPE_ICON = { PRIVATE: Lock, TEAM: Users, SITE: Building2 } as const;

/** A board: its columns side by side, cards that move by hand, mouse, finger or keyboard. */
export function BoardView({ summary, onDeleted }: { summary: KanbanBoardSummary; onDeleted: () => void }) {
    const { t } = useTranslation();
    const boardId = summary.id;
    const { data: board, isLoading, isError } = useBoard(boardId);
    const { data: members = [] } = useBoardMembers(boardId);

    const createCard = useCreateCard();
    const updateCard = useUpdateCard();
    const moveCard = useMoveCard();
    const archiveCard = useArchiveCard();
    const deleteCard = useDeleteCard();
    const restoreCard = useRestoreCard();
    const addColumn = useAddColumn();
    const updateColumn = useUpdateColumn();
    const deleteColumn = useDeleteColumn();
    const reorderColumns = useReorderColumns();
    const renameBoard = useRenameBoard();
    const deleteBoard = useDeleteBoard();

    const fail = (error: unknown) => toast.error(getErrorMessage(error, t('kanban.errors.update')));

    // While a card is held, the columns show where it would land; the server hears of it on the drop.
    const [draft, setDraft] = useState<Layout | null>(null);
    const [active, setActive] = useState<{ key: string; type: 'card' | 'column' } | null>(null);
    const [cardToEdit, setCardToEdit] = useState<KanbanCard | null>(null);
    const [columnToRename, setColumnToRename] = useState<KanbanColumn | null>(null);
    const [columnToDelete, setColumnToDelete] = useState<KanbanColumn | null>(null);
    const [addingColumn, setAddingColumn] = useState(false);
    const [renamingBoard, setRenamingBoard] = useState(false);
    const [deletingBoard, setDeletingBoard] = useState(false);
    const [archiveOpen, setArchiveOpen] = useState(false);

    const base = useMemo(() => (board ? layoutOf(board) : {}), [board]);
    const layout = draft ?? base;
    const cardsByKey = useMemo(
        () => new Map((board?.columns ?? []).flatMap((column) => column.cards).map((card) => [cardKey(card.id), card])),
        [board],
    );

    const sensors = useSensors(
        useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
        // A short press lifts a card; a swipe still scrolls the columns.
        useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );

    const collisionDetection: CollisionDetection = (args) => {
        if (active?.type === 'column') {
            return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => isColumnKey(c.id)) });
        }
        const hits = pointerWithin(args);
        const found = hits.length > 0 ? hits : rectIntersection(args);
        let overId = getFirstCollision(found, 'id');
        if (overId !== null && isColumnKey(overId)) {
            // Over a column: the nearest card of that column, or the column itself when it is empty.
            const inside = layout[String(overId)] ?? [];
            if (inside.length > 0) {
                overId =
                    closestCenter({
                        ...args,
                        droppableContainers: args.droppableContainers.filter((c) => c.id !== overId && inside.includes(String(c.id))),
                    })[0]?.id ?? overId;
            }
        }
        return overId === null ? [] : [{ id: overId }];
    };

    const handleDragStart = ({ active: dragged }: DragStartEvent) => {
        const key = String(dragged.id);
        setActive({ key, type: isColumnKey(key) ? 'column' : 'card' });
    };

    const handleDragOver = ({ active: dragged, over }: DragOverEvent) => {
        if (!over || !isCardKey(dragged.id)) return;
        const key = String(dragged.id);
        const overKey = String(over.id);
        const current = draft ?? base;
        const from = containerOf(current, key);
        const to = containerOf(current, overKey);
        if (!from || !to || from === to) return;
        let index = current[to].length;
        if (!isColumnKey(overKey)) {
            const translated = dragged.rect.current.translated;
            const below = translated !== null && translated.top > over.rect.top + over.rect.height / 2;
            index = current[to].indexOf(overKey) + (below ? 1 : 0);
        }
        setDraft(withCardAt(current, key, to, index));
    };

    const handleDragEnd = ({ active: dragged, over }: DragEndEvent) => {
        const key = String(dragged.id);
        setActive(null);
        if (!board) return;

        if (isColumnKey(key)) {
            setDraft(null);
            if (!over || !isColumnKey(over.id) || over.id === dragged.id) return;
            const ids = board.columns.map((column) => columnKey(column.id));
            const next = arrayMove(ids, ids.indexOf(key), ids.indexOf(String(over.id))).map(idOfKey);
            reorderColumns.mutate({ boardId, ids: next }, { onError: fail });
            return;
        }

        let now = draft ?? base;
        const container = containerOf(now, key);
        const overKey = over ? String(over.id) : null;
        if (container && overKey && isCardKey(overKey) && overKey !== key && containerOf(now, overKey) === container) {
            const from = now[container].indexOf(key);
            const to = now[container].indexOf(overKey);
            if (from !== to) now = { ...now, [container]: arrayMove(now[container], from, to) };
        }
        const finalColumn = containerOf(now, key);
        const original = containerOf(base, key);
        if (!finalColumn || !original) return setDraft(null);
        const index = now[finalColumn].indexOf(key);
        if (finalColumn === original && index === base[original].indexOf(key)) return setDraft(null);

        // The layout stays on screen until the server's answer is in: no flash of the old order.
        setDraft(now);
        moveCard.mutate(
            { boardId, cardId: idOfKey(key), columnId: idOfKey(finalColumn), index },
            { onError: fail, onSettled: () => setDraft(null) },
        );
    };

    const handleDragCancel = () => {
        setActive(null);
        setDraft(null);
    };

    const deleteWithUndo = (card: KanbanCard) =>
        deleteCard.mutate(card.id, {
            onError: fail,
            onSuccess: () =>
                toast.success(t('kanban.toasts.cardDeleted'), {
                    action: { label: t('kanban.toasts.undo'), onClick: () => restoreCard.mutate(card.id, { onError: fail }) },
                }),
        });

    if (isLoading) {
        return (
            <div className="flex h-64 items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }
    if (isError || !board) {
        return <p className="py-16 text-center text-sm text-muted-foreground">{t('kanban.errors.load')}</p>;
    }

    const ScopeIcon = SCOPE_ICON[board.scope];
    const canManage = board.canManage;
    const activeCard = active?.type === 'card' ? cardsByKey.get(active.key) : undefined;
    const activeColumn = activeCard ? board.columns.find((column) => column.cards.some((card) => card.id === activeCard.id)) : undefined;
    const cardsIn = (column: KanbanColumn) =>
        (layout[columnKey(column.id)] ?? []).map((key) => cardsByKey.get(key)).filter((card): card is KanbanCard => card !== undefined);

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold">
                    <ScopeIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{board.name}</span>
                </h2>
                <span className="text-xs text-muted-foreground">
                    {board.scope === 'TEAM' && board.group ? board.group.name : board.scope === 'SITE' ? board.site?.name : t('kanban.scope.PRIVATE')}
                </span>
                <div className="ml-auto flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setArchiveOpen(true)}>
                        <Archive /> {t('kanban.archive.button')}
                    </Button>
                    {canManage && (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button type="button" variant="outline" size="icon-sm" aria-label={t('kanban.board.menu')}>
                                    <MoreHorizontal />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem onSelect={() => setRenamingBoard(true)}>
                                    <Pencil /> {t('kanban.board.rename')}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem variant="destructive" onSelect={() => setDeletingBoard(true)}>
                                    <Trash2 /> {t('kanban.board.delete')}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </div>

            <DndContext
                sensors={sensors}
                collisionDetection={collisionDetection}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
            >
                <SortableContext items={board.columns.map((column) => columnKey(column.id))} strategy={horizontalListSortingStrategy}>
                    <div className="-mx-4 flex h-[calc(100dvh-17rem)] min-h-[26rem] snap-x snap-mandatory items-start gap-3 overflow-x-auto px-4 pb-3 sm:mx-0 sm:snap-none sm:px-0">
                        {board.columns.map((column) => (
                            <SortableColumn
                                key={column.id}
                                column={column}
                                cards={cardsIn(column)}
                                otherColumns={board.columns.filter((other) => other.id !== column.id)}
                                canManage={canManage}
                                onAddCard={(target, title) =>
                                    createCard.mutate({ columnId: target.id, fields: { title } }, { onError: fail })
                                }
                                onOpenCard={setCardToEdit}
                                onMoveCard={(card, columnId) =>
                                    moveCard.mutate({ boardId, cardId: card.id, columnId, index: Number.MAX_SAFE_INTEGER }, { onError: fail })
                                }
                                onArchiveCard={(card) => archiveCard.mutate(card.id, { onError: fail })}
                                onDeleteCard={deleteWithUndo}
                                onRename={setColumnToRename}
                                onToggleDone={(target) => updateColumn.mutate({ id: target.id, isDone: !target.isDone }, { onError: fail })}
                                onDelete={setColumnToDelete}
                            />
                        ))}
                        {canManage && (
                            <Button
                                type="button"
                                variant="outline"
                                className="h-12 w-[82vw] shrink-0 snap-center justify-start gap-2 rounded-2xl border-dashed text-muted-foreground sm:w-72"
                                onClick={() => setAddingColumn(true)}
                            >
                                <Plus /> {t('kanban.column.add')}
                            </Button>
                        )}
                    </div>
                </SortableContext>
                <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
                    {activeCard && activeColumn ? <CardBody card={activeCard} done={activeColumn.isDone} lifted /> : null}
                </DragOverlay>
            </DndContext>

            <KanbanCardDialog
                card={cardToEdit}
                members={members}
                saving={updateCard.isPending}
                onSave={(id, fields) => updateCard.mutate({ id, fields }, { onSuccess: () => setCardToEdit(null), onError: fail })}
                onClose={() => setCardToEdit(null)}
            />

            <NameDialog
                open={addingColumn}
                title={t('kanban.column.add')}
                label={t('kanban.column.nameField')}
                initial=""
                submitLabel={t('kanban.column.addSubmit')}
                onSubmit={(name) => addColumn.mutate({ boardId, name }, { onSuccess: () => setAddingColumn(false), onError: fail })}
                onClose={() => setAddingColumn(false)}
            />
            <NameDialog
                open={columnToRename !== null}
                title={t('kanban.column.rename')}
                label={t('kanban.column.nameField')}
                initial={columnToRename?.name ?? ''}
                submitLabel={t('common.save')}
                onSubmit={(name) =>
                    columnToRename &&
                    updateColumn.mutate({ id: columnToRename.id, name }, { onSuccess: () => setColumnToRename(null), onError: fail })
                }
                onClose={() => setColumnToRename(null)}
            />
            <NameDialog
                open={renamingBoard}
                title={t('kanban.board.rename')}
                label={t('kanban.board.nameField')}
                initial={board.name}
                submitLabel={t('common.save')}
                onSubmit={(name) => renameBoard.mutate({ id: boardId, name }, { onSuccess: () => setRenamingBoard(false), onError: fail })}
                onClose={() => setRenamingBoard(false)}
            />
            <DeleteColumnDialog
                column={columnToDelete}
                others={board.columns.filter((other) => other.id !== columnToDelete?.id)}
                cardCount={columnToDelete?.cards.length ?? 0}
                onConfirm={(moveTo) =>
                    columnToDelete &&
                    deleteColumn.mutate({ id: columnToDelete.id, moveTo }, { onSuccess: () => setColumnToDelete(null), onError: fail })
                }
                onClose={() => setColumnToDelete(null)}
            />
            <ConfirmDialog
                open={deletingBoard}
                title={t('kanban.board.deleteTitle', { name: board.name })}
                description={t('kanban.board.deleteDescription')}
                confirmLabel={t('kanban.board.delete')}
                onConfirm={() => {
                    setDeletingBoard(false);
                    deleteBoard.mutate(boardId, { onSuccess: onDeleted, onError: fail });
                }}
                onClose={() => setDeletingBoard(false)}
            />
            <ArchiveDialog boardId={boardId} open={archiveOpen} onOpenChange={setArchiveOpen} />
        </div>
    );
}
