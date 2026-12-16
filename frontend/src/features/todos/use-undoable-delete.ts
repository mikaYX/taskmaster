import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { Todo } from '@/api/todos';
import { getErrorMessage } from '@/api/http';
import { useDeleteTodo } from '@/hooks/use-todos';

const UNDO_DELAY_MS = 5000;

/** A deletion waiting for the answer of the person. */
export interface AskedDelete {
    todo: Todo;
    /** Subtasks that go to the trash with it. */
    subtasks: number;
}

/**
 * Deleting a todo asks first, to avoid an accident. Once confirmed, it hides for five
 * seconds with an "Undo" button; the real DELETE only goes out afterwards, and puts it in
 * the trash. Shared by the todo page and the floating button.
 */
export function useUndoableDelete() {
    const { t } = useTranslation();
    const deleteTodo = useDeleteTodo();
    const [pendingIds, setPendingIds] = useState<number[]>([]);
    const [asked, setAsked] = useState<AskedDelete | null>(null);

    const requestDelete = (todo: Todo, subtasks = 0) => setAsked({ todo, subtasks });

    const confirmDelete = () => {
        if (!asked) return;
        setAsked(null);
        startDelete(asked.todo);
    };

    const startDelete = (todo: Todo) => {
        let undone = false;
        let committed = false;
        const unhide = () => setPendingIds((ids) => ids.filter((id) => id !== todo.id));
        const commit = () => {
            if (undone || committed) return;
            committed = true;
            deleteTodo.mutate(todo.id, {
                onSettled: unhide,
                onError: (error) => toast.error(getErrorMessage(error, t('todos.errors.delete'))),
            });
        };

        setPendingIds((ids) => [...ids, todo.id]);
        toast(t('todos.toasts.deleted'), {
            description: todo.title,
            duration: UNDO_DELAY_MS,
            action: {
                label: t('todos.toasts.undo'),
                onClick: () => {
                    undone = true;
                    unhide();
                },
            },
            onAutoClose: commit,
            onDismiss: commit,
        });
    };

    return { pendingIds, requestDelete, confirmation: { asked, onConfirm: confirmDelete, onCancel: () => setAsked(null) } };
}
