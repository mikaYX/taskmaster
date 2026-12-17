import { forwardRef, type CSSProperties, type HTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlignLeft, Archive, ArrowRightLeft, CalendarDays, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { KanbanCard, KanbanColumn } from '@/api/kanban';
import { cn } from '@/lib/utils';
import { PersonAvatar } from '../todos/person-avatar';
import { describeDue } from '../todos/todo-due';
import { PRIORITY_DOT } from '../todos/todo-priority';
import { cardKey } from './kanban-layout';

interface CardBodyProps extends HTMLAttributes<HTMLDivElement> {
    card: KanbanCard;
    /** A finished card is drawn quieter. */
    done: boolean;
    lifted?: boolean;
    ghost?: boolean;
    menu?: React.ReactNode;
}

/** The card as it looks, in a column or under the pointer while it is dragged. */
export const CardBody = forwardRef<HTMLDivElement, CardBodyProps>(function CardBody(
    { card, done, lifted = false, ghost = false, menu, className, ...rest },
    ref,
) {
    const { t } = useTranslation();
    const due = card.dueDate && !done ? describeDue(card.dueDate) : null;
    const dot = PRIORITY_DOT[card.priority];
    return (
        <div
            ref={ref}
            data-kanban-card
            className={cn(
                'group/card relative rounded-xl border bg-card p-3 pl-4 text-left shadow-sm outline-none transition-[box-shadow,transform,opacity] duration-150',
                'hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring',
                lifted && 'rotate-[1.5deg] scale-[1.03] cursor-grabbing border-primary/40 shadow-xl',
                ghost && 'opacity-30',
                done && 'bg-card/70',
                className,
            )}
            {...rest}
        >
            {dot && <span className={cn('absolute inset-y-2.5 left-1.5 w-1 rounded-full', dot)} aria-hidden="true" />}
            <div className="flex items-start gap-2">
                <p className={cn('min-w-0 flex-1 break-words text-sm font-medium leading-snug', done && 'text-muted-foreground line-through decoration-muted-foreground/40')}>
                    {card.title}
                </p>
                {menu}
            </div>
            {(card.description || due || card.assignee) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                    {card.description && <AlignLeft className="h-3.5 w-3.5" aria-label={t('kanban.card.hasDescription')} />}
                    {due && (
                        <span className={cn('inline-flex items-center gap-1', due.overdue && 'font-medium text-red-600 dark:text-red-400')}>
                            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                            {due.label}
                        </span>
                    )}
                    {card.assignee && (
                        <span className="ml-auto inline-flex items-center gap-1.5">
                            <PersonAvatar person={card.assignee} className="size-5" />
                        </span>
                    )}
                </div>
            )}
        </div>
    );
});

interface SortableCardProps {
    card: KanbanCard;
    column: KanbanColumn;
    /** The other columns of the board, for "Move to": the way to move on a phone. */
    otherColumns: KanbanColumn[];
    onOpen: (card: KanbanCard) => void;
    onMove: (card: KanbanCard, columnId: number) => void;
    onArchive: (card: KanbanCard) => void;
    onDelete: (card: KanbanCard) => void;
}

export function SortableCard({ card, column, otherColumns, onOpen, onMove, onArchive, onDelete }: SortableCardProps) {
    const { t } = useTranslation();
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
        id: cardKey(card.id),
        data: { type: 'card' },
    });
    const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
    return (
        <CardBody
            ref={setNodeRef}
            style={style}
            card={card}
            done={column.isDone}
            ghost={isDragging}
            className="cursor-grab touch-manipulation active:cursor-grabbing"
            {...attributes}
            {...listeners}
            onClick={() => onOpen(card)}
            onKeyDown={(event) => {
                // Space lifts the card for the keyboard sensor; Enter opens it.
                if (event.key === 'Enter') onOpen(card);
                else listeners?.onKeyDown?.(event);
            }}
            menu={
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={t('kanban.card.menu', { title: card.title })}
                            className="-mr-1 -mt-0.5 shrink-0 opacity-60 hover:opacity-100 focus-visible:opacity-100 group-hover/card:opacity-100"
                            onClick={(event) => event.stopPropagation()}
                            onPointerDown={(event) => event.stopPropagation()}
                            onKeyDown={(event) => event.stopPropagation()}
                        >
                            <MoreHorizontal />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                        <DropdownMenuItem onSelect={() => onOpen(card)}>
                            <Pencil /> {t('kanban.card.edit')}
                        </DropdownMenuItem>
                        {otherColumns.length > 0 && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuLabel className="flex items-center gap-2 text-xs text-muted-foreground">
                                    <ArrowRightLeft className="h-3.5 w-3.5" /> {t('kanban.card.moveTo')}
                                </DropdownMenuLabel>
                                {otherColumns.map((other) => (
                                    <DropdownMenuItem key={other.id} onSelect={() => onMove(card, other.id)}>
                                        {other.name}
                                    </DropdownMenuItem>
                                ))}
                            </>
                        )}
                        <DropdownMenuSeparator />
                        {column.isDone && (
                            <DropdownMenuItem onSelect={() => onArchive(card)}>
                                <Archive /> {t('kanban.card.archive')}
                            </DropdownMenuItem>
                        )}
                        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(card)}>
                            <Trash2 /> {t('kanban.card.delete')}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            }
        />
    );
}
