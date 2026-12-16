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
import type { AskedDelete } from './use-undoable-delete';

/** "Are you sure?" before a todo goes to the trash; it can be restored for 30 days. */
export function DeleteTodoDialog({
    asked,
    onConfirm,
    onCancel,
}: {
    asked: AskedDelete | null;
    onConfirm: () => void;
    onCancel: () => void;
}) {
    const { t } = useTranslation();
    if (!asked) return null;
    const { todo, subtasks } = asked;
    return (
        <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
            <AlertDialogContent className="sm:max-w-md">
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('todos.confirmDelete.title')}</AlertDialogTitle>
                    <AlertDialogDescription className="break-words">
                        {subtasks > 0
                            ? t('todos.confirmDelete.descriptionWithSubtasks', { title: todo.title, count: subtasks })
                            : t('todos.confirmDelete.description', { title: todo.title })}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                    <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={onConfirm}
                    >
                        {t('common.delete')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
