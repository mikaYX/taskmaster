import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { TrashedTodo } from '@/api/todos';
import { getErrorMessage } from '@/api/http';
import { useTodoTrash, useTrashAction } from '@/hooks/use-todos';

const DAY_MS = 24 * 60 * 60 * 1000;

interface TodoTrashDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Names the site of each todo, for someone who works on several. */
    showSite: boolean;
}

/** Deleted todos, private and collective together, until the server deletes them for good. */
export function TodoTrashDialog({ open, onOpenChange, showSite }: TodoTrashDialogProps) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            {/* Mounted with the dialog, so a half-confirmed deletion is forgotten on closing. */}
            <DialogContent className="sm:max-w-xl">{open && <TrashList showSite={showSite} />}</DialogContent>
        </Dialog>
    );
}

function TrashList({ showSite }: { showSite: boolean }) {
    const { t } = useTranslation();
    const trash = useTodoTrash(true);
    const restore = useTrashAction('restore');
    const purge = useTrashAction('purge');
    const [confirmId, setConfirmId] = useState<number | null>(null);
    const [openedAt] = useState(() => Date.now());

    const items = trash.data?.items ?? [];
    const retentionDays = trash.data?.retentionDays ?? 30;
    const busy = restore.isPending || purge.isPending;
    const daysLeft = (todo: TrashedTodo) =>
        Math.max(0, Math.ceil(retentionDays - (openedAt - new Date(todo.deletedAt).getTime()) / DAY_MS));
    const onError = (error: unknown) => toast.error(getErrorMessage(error, t('todos.trash.failed')));

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t('todos.trash.title')}</DialogTitle>
                <DialogDescription>{t('todos.trash.description', { count: retentionDays })}</DialogDescription>
            </DialogHeader>

            <div className="max-h-[55vh] overflow-y-auto">
                {trash.isLoading ? (
                    <div className="flex justify-center py-8">
                        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    </div>
                ) : trash.isError ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">{t('todos.trash.loadFailed')}</p>
                ) : items.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">{t('todos.trash.empty')}</p>
                ) : (
                    <ul className="divide-y">
                        {items.map((todo) => (
                            <li key={todo.id} className="flex items-center justify-between gap-3 py-2.5">
                                <span className="min-w-0 text-sm">
                                    <span className="block truncate font-medium">{todo.title}</span>
                                    <span className="block text-xs text-muted-foreground">
                                        {[
                                            todo.parent && t('todos.trash.subtaskOf', { title: todo.parent.title }),
                                            t(todo.scope === 'COLLECTIVE' ? 'todos.item.scopeCollective' : 'todos.item.scopePrivate'),
                                            showSite && todo.site?.name,
                                            t('todos.trash.daysLeft', { count: daysLeft(todo) }),
                                        ]
                                            .filter(Boolean)
                                            .join(', ')}
                                    </span>
                                </span>
                                <span className="flex shrink-0 gap-1">
                                    {confirmId === todo.id ? (
                                        <>
                                            <Button
                                                size="sm"
                                                variant="destructive"
                                                className="h-8 text-xs"
                                                autoFocus
                                                disabled={busy}
                                                onClick={() => purge.mutate(todo.id, { onError, onSettled: () => setConfirmId(null) })}
                                            >
                                                {t('todos.trash.confirmPurge')}
                                            </Button>
                                            <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setConfirmId(null)}>
                                                {t('common.cancel')}
                                            </Button>
                                        </>
                                    ) : (
                                        <>
                                            <Button
                                                size="sm"
                                                variant="outline"
                                                className="h-8 gap-1.5 text-xs"
                                                aria-label={t('todos.trash.restoreNamed', { title: todo.title })}
                                                disabled={busy}
                                                onClick={() =>
                                                    restore.mutate(todo.id, {
                                                        onSuccess: () => toast.success(t('todos.trash.restored')),
                                                        onError,
                                                    })
                                                }
                                            >
                                                <RotateCcw className="h-3.5 w-3.5" />
                                                {t('todos.trash.restore')}
                                            </Button>
                                            <Button
                                                size="icon"
                                                variant="ghost"
                                                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                                aria-label={t('todos.trash.purgeNamed', { title: todo.title })}
                                                title={t('todos.trash.purge')}
                                                disabled={busy}
                                                onClick={() => setConfirmId(todo.id)}
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </>
                                    )}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </>
    );
}
