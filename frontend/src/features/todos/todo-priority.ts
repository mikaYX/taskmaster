import type { TodoPriority } from '@/api/todos';

/** Labels live in the locale files: `todos.priorities.<value>`. */
export const PRIORITY_VALUES: TodoPriority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

/** Dot color per priority; NORMAL shows nothing to keep the list quiet. */
export const PRIORITY_DOT: Record<TodoPriority, string | null> = {
    LOW: 'bg-sky-400',
    NORMAL: null,
    HIGH: 'bg-orange-500',
    URGENT: 'bg-red-600',
};

/** The circle to tick carries the priority; the flag next to the date says it in words. */
export const PRIORITY_CIRCLE: Record<TodoPriority, string> = {
    LOW: 'border-sky-400',
    NORMAL: 'border-muted-foreground/40',
    HIGH: 'border-orange-500 bg-orange-500/10 dark:bg-orange-500/10',
    URGENT: 'border-red-500 bg-red-500/15 dark:bg-red-500/15',
};

export const PRIORITY_TEXT: Record<TodoPriority, string> = {
    LOW: 'text-sky-600 dark:text-sky-400',
    NORMAL: 'text-muted-foreground',
    HIGH: 'text-orange-600 dark:text-orange-400',
    URGENT: 'text-red-600 dark:text-red-400',
};
