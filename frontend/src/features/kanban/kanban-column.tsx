import { useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CheckCheck, GripVertical, MoreHorizontal, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { KanbanCard, KanbanColumn } from '@/api/kanban';
import { cn } from '@/lib/utils';
import { SortableCard } from './kanban-card';
import { columnKey } from './kanban-layout';

/** A card typed in a line: Enter adds it and stays open for the next one. */
function AddCard({ onAdd }: { onAdd: (title: string) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [title, setTitle] = useState('');
    const ref = useRef<HTMLInputElement>(null);

    if (!open) {
        return (
            <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-start gap-2 text-muted-foreground"
                onClick={() => setOpen(true)}
            >
                <Plus /> {t('kanban.card.add')}
            </Button>
        );
    }
    const submit = () => {
        const value = title.trim();
        if (value) onAdd(value);
        setTitle('');
        ref.current?.focus();
    };
    return (
        <form
            className="space-y-2"
            onSubmit={(event) => {
                event.preventDefault();
                submit();
            }}
        >
            <Input
                ref={ref}
                autoFocus
                value={title}
                maxLength={255}
                placeholder={t('kanban.card.titlePlaceholder')}
                aria-label={t('kanban.card.titlePlaceholder')}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        setOpen(false);
                        setTitle('');
                    }
                }}
            />
            <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={!title.trim()}>
                    {t('kanban.card.addSubmit')}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)} aria-label={t('common.cancel')}>
                    <X />
                </Button>
            </div>
        </form>
    );
}

interface SortableColumnProps {
    column: KanbanColumn;
    /** Cards in the order shown, which differs from the server's while one is being dragged. */
    cards: KanbanCard[];
    otherColumns: KanbanColumn[];
    canManage: boolean;
    onAddCard: (column: KanbanColumn, title: string) => void;
    onOpenCard: (card: KanbanCard) => void;
    onMoveCard: (card: KanbanCard, columnId: number) => void;
    onArchiveCard: (card: KanbanCard) => void;
    onDeleteCard: (card: KanbanCard) => void;
    onRename: (column: KanbanColumn) => void;
    onToggleDone: (column: KanbanColumn) => void;
    onDelete: (column: KanbanColumn) => void;
}

export function SortableColumn({
    column,
    cards,
    otherColumns,
    canManage,
    onAddCard,
    onOpenCard,
    onMoveCard,
    onArchiveCard,
    onDeleteCard,
    onRename,
    onToggleDone,
    onDelete,
}: SortableColumnProps) {
    const { t } = useTranslation();
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
        id: columnKey(column.id),
        data: { type: 'column' },
        disabled: { draggable: !canManage },
    });
    const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
    return (
        <section
            ref={setNodeRef}
            style={style}
            aria-label={column.name}
            className={cn(
                'flex max-h-full w-[82vw] shrink-0 snap-center flex-col rounded-2xl border bg-muted/40 sm:w-80 sm:snap-align-none',
                column.isDone && 'bg-emerald-500/[0.06]',
                isDragging && 'opacity-40',
            )}
        >
            <header className="flex items-center gap-1.5 px-3 pb-2 pt-3">
                {canManage && (
                    <button
                        type="button"
                        ref={setActivatorNodeRef}
                        {...attributes}
                        {...listeners}
                        aria-label={t('kanban.column.drag', { name: column.name })}
                        className="-ml-1.5 cursor-grab touch-none rounded p-1 text-muted-foreground/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                    >
                        <GripVertical className="h-4 w-4" />
                    </button>
                )}
                <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
                    <span className="truncate">{column.name}</span>
                    {column.isDone && <CheckCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label={t('kanban.column.doneMark')} />}
                </h3>
                <span className="rounded-full bg-background px-2 py-0.5 text-xs tabular-nums text-muted-foreground shadow-xs">{cards.length}</span>
                {canManage && (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button type="button" variant="ghost" size="icon-xs" className="ml-auto" aria-label={t('kanban.column.menu', { name: column.name })}>
                                <MoreHorizontal />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => onRename(column)}>
                                <Pencil /> {t('kanban.column.rename')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => onToggleDone(column)}>
                                <CheckCheck /> {column.isDone ? t('kanban.column.notDone') : t('kanban.column.markDone')}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" disabled={otherColumns.length === 0} onSelect={() => onDelete(column)}>
                                <Trash2 /> {t('kanban.column.delete')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </header>

            <SortableContext items={cards.map((card) => `card-${card.id}`)} strategy={verticalListSortingStrategy}>
                <div className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-1">
                    {cards.map((card) => (
                        <SortableCard
                            key={card.id}
                            card={card}
                            column={column}
                            otherColumns={otherColumns}
                            onOpen={onOpenCard}
                            onMove={onMoveCard}
                            onArchive={onArchiveCard}
                            onDelete={onDeleteCard}
                        />
                    ))}
                    {cards.length === 0 && (
                        <p className="rounded-xl border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">{t('kanban.column.empty')}</p>
                    )}
                </div>
            </SortableContext>

            <div className="p-2">
                <AddCard onAdd={(title) => onAddCard(column, title)} />
            </div>
        </section>
    );
}
