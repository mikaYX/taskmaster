import { useTranslation } from 'react-i18next';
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
import type { Todo } from '@/api/todos';

/** Enough to recognise what is left; the rest is counted. */
const SHOWN = 5;

export interface BlockedTodo {
    todo: Todo;
    /** Its subtasks still to do. */
    open: Todo[];
}

/** A todo is done when its subtasks are: this says what is left, and can tick it all. */
export function CompleteTodoDialog({
    blocked,
    onCompleteAll,
    onClose,
}: {
    blocked: BlockedTodo | null;
    onCompleteAll: (todo: Todo) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    if (!blocked) return null;
    const { todo, open } = blocked;
    return (
        <AlertDialog open onOpenChange={(next) => !next && onClose()}>
            <AlertDialogContent className="sm:max-w-md">
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('todos.complete.title', { count: open.length })}</AlertDialogTitle>
                    <AlertDialogDescription>{t('todos.complete.description', { title: todo.title })}</AlertDialogDescription>
                </AlertDialogHeader>
                <ul className="space-y-2 text-sm">
                    {open.slice(0, SHOWN).map((subtask) => (
                        <li key={subtask.id} className="flex items-start gap-2.5">
                            <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-muted-foreground/50" aria-hidden="true" />
                            <span className="min-w-0 break-words">{subtask.title}</span>
                        </li>
                    ))}
                    {open.length > SHOWN && (
                        <li className="pl-[26px] text-muted-foreground">{t('todos.complete.more', { count: open.length - SHOWN })}</li>
                    )}
                </ul>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => onCompleteAll(todo)}>{t('todos.complete.all')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
