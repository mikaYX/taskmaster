import { Flag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TodoPriority } from '@/api/todos';
import { cn } from '@/lib/utils';
import { PRIORITY_TEXT } from './todo-priority';

interface PriorityFlagProps {
    priority: TodoPriority;
    /** Says "Normal" too, so that every todo of a list starts its line the same way. */
    showNormal?: boolean;
    className?: string;
}

/** Names the priority in words; a normal one shows nothing unless asked, to keep a list quiet. */
export function PriorityFlag({ priority, showNormal = false, className }: PriorityFlagProps) {
    const { t } = useTranslation();
    if (priority === 'NORMAL' && !showNormal) return null;
    return (
        <span className={cn('inline-flex items-center gap-1 whitespace-nowrap font-medium', PRIORITY_TEXT[priority], className)}>
            <Flag className={cn('h-3 w-3', priority !== 'NORMAL' && 'fill-current')} aria-hidden="true" />
            {t(`todos.priorities.${priority}`)}
        </span>
    );
}
