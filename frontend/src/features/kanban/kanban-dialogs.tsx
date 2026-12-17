import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, RotateCcw } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getErrorMessage } from '@/api/http';
import type { KanbanColumn } from '@/api/kanban';
import { useBoardArchive, useKanbanTrash, useRestoreBoard, useRestoreCard, useUnarchiveCard } from '@/hooks/use-kanban';

/** One name to type: a column, or a board. */
export function NameDialog({
    open,
    title,
    label,
    initial,
    submitLabel,
    onSubmit,
    onClose,
}: {
    open: boolean;
    title: string;
    label: string;
    initial: string;
    submitLabel: string;
    onSubmit: (name: string) => void;
    onClose: () => void;
}) {
    return (
        <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="sm:max-w-sm">
                {open && <NameForm title={title} label={label} initial={initial} submitLabel={submitLabel} onSubmit={onSubmit} onClose={onClose} />}
            </DialogContent>
        </Dialog>
    );
}

function NameForm({
    title,
    label,
    initial,
    submitLabel,
    onSubmit,
    onClose,
}: {
    title: string;
    label: string;
    initial: string;
    submitLabel: string;
    onSubmit: (name: string) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const [name, setName] = useState(initial);
    return (
        <form
            className="space-y-4"
            onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) onSubmit(name.trim());
            }}
        >
            <DialogHeader>
                <DialogTitle>{title}</DialogTitle>
                <DialogDescription className="sr-only">{label}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
                <Label htmlFor="kanban-name">{label}</Label>
                <Input id="kanban-name" value={name} maxLength={120} autoFocus onChange={(event) => setName(event.target.value)} />
            </div>
            <DialogFooter>
                <Button type="button" variant="ghost" onClick={onClose}>
                    {t('common.cancel')}
                </Button>
                <Button type="submit" disabled={!name.trim()}>
                    {submitLabel}
                </Button>
            </DialogFooter>
        </form>
    );
}

/** A column that holds cards cannot disappear before they have somewhere to go. */
export function DeleteColumnDialog({
    column,
    others,
    cardCount,
    onConfirm,
    onClose,
}: {
    column: KanbanColumn | null;
    others: KanbanColumn[];
    cardCount: number;
    onConfirm: (moveTo: number | undefined) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const [picked, setPicked] = useState<string | null>(null);
    if (!column) return null;
    // A destination is only needed when there is something to move.
    const target = picked ?? String(others[0]?.id ?? '');
    return (
        <AlertDialog open onOpenChange={(open) => !open && onClose()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('kanban.column.deleteTitle', { name: column.name })}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {cardCount > 0 ? t('kanban.column.deleteWithCards', { count: cardCount }) : t('kanban.column.deleteEmpty')}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                {cardCount > 0 && (
                    <div className="space-y-2">
                        <Label htmlFor="kanban-move-to">{t('kanban.column.moveCardsTo')}</Label>
                        <Select value={target} onValueChange={setPicked}>
                            <SelectTrigger id="kanban-move-to" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {others.map((other) => (
                                    <SelectItem key={other.id} value={String(other.id)}>
                                        {other.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                )}
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => onConfirm(cardCount > 0 ? Number(target) : undefined)}>
                        {t('kanban.column.delete')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

export function ConfirmDialog({
    open,
    title,
    description,
    confirmLabel,
    onConfirm,
    onClose,
}: {
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    return (
        <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    <AlertDialogDescription>{description}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

/** Cards finished for a week, put away by the server; they can come back. */
export function ArchiveDialog({ boardId, open, onOpenChange }: { boardId: number; open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useTranslation();
    const archive = useBoardArchive(boardId, open);
    const unarchive = useUnarchiveCard();
    const cards = archive.data ?? [];
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t('kanban.archive.title')}</DialogTitle>
                    <DialogDescription>{t('kanban.archive.description')}</DialogDescription>
                </DialogHeader>
                {archive.isLoading ? (
                    <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
                ) : cards.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">{t('kanban.archive.empty')}</p>
                ) : (
                    <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
                        {cards.map((card) => (
                            <li key={card.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                                <span className="min-w-0 flex-1 truncate text-sm">{card.title}</span>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={unarchive.isPending}
                                    onClick={() => unarchive.mutate(card.id, { onError: (error) => toast.error(getErrorMessage(error, t('kanban.errors.update'))) })}
                                >
                                    <RotateCcw /> {t('kanban.archive.restore')}
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
            </DialogContent>
        </Dialog>
    );
}

/** Deleted boards and cards, until the server deletes them for good. */
export function KanbanTrashDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useTranslation();
    const trash = useKanbanTrash(open);
    const restoreBoard = useRestoreBoard();
    const restoreCard = useRestoreCard();
    const boards = trash.data?.boards ?? [];
    const cards = trash.data?.cards ?? [];
    const fail = (error: unknown) => toast.error(getErrorMessage(error, t('kanban.errors.update')));
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t('kanban.trash.title')}</DialogTitle>
                    <DialogDescription>{t('kanban.trash.description')}</DialogDescription>
                </DialogHeader>
                {trash.isLoading ? (
                    <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
                ) : boards.length + cards.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">{t('kanban.trash.empty')}</p>
                ) : (
                    <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
                        {boards.map((board) => (
                            <li key={`b${board.id}`} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">{board.name}</span>
                                    <span className="text-xs text-muted-foreground">{t('kanban.trash.board')}</span>
                                </span>
                                <Button type="button" size="sm" variant="outline" disabled={restoreBoard.isPending} onClick={() => restoreBoard.mutate(board.id, { onError: fail })}>
                                    <RotateCcw /> {t('kanban.trash.restore')}
                                </Button>
                            </li>
                        ))}
                        {cards.map((card) => (
                            <li key={`c${card.id}`} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">{card.title}</span>
                                    <span className="text-xs text-muted-foreground">{t('kanban.trash.cardOf', { board: card.board.name })}</span>
                                </span>
                                <Button type="button" size="sm" variant="outline" disabled={restoreCard.isPending} onClick={() => restoreCard.mutate(card.id, { onError: fail })}>
                                    <RotateCcw /> {t('kanban.trash.restore')}
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
            </DialogContent>
        </Dialog>
    );
}
