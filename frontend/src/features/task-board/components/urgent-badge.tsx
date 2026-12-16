import { differenceInSeconds } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

/** Under this many minutes the badge turns from amber to red. */
const CRITICAL_MINUTES = 15;

/** Minutes left on a task that closes within the hour. Only the dot moves, and it stays still when the system asks for less motion. */
export function UrgentBadge({ end, now, short = false, className }: { end: Date; now: Date; /** Minutes only, for narrow screens. */ short?: boolean; className?: string }) {
    const { t } = useTranslation();
    const minutes = Math.max(1, Math.ceil(differenceInSeconds(end, now) / 60));
    const critical = minutes <= CRITICAL_MINUTES;
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full py-0.5 pl-1.5 pr-2 font-sans text-[11px] font-semibold tabular-nums ring-1 ring-inset',
                critical
                    ? 'bg-red-500/10 text-red-700 ring-red-500/30 dark:text-red-400'
                    : 'bg-amber-500/10 text-amber-700 ring-amber-500/30 dark:text-amber-400',
                className,
            )}
        >
            <PulseDot className={critical ? 'bg-red-500' : 'bg-amber-500'} />
            {short ? (
                <>
                    <span aria-hidden="true">{minutes} min</span>
                    <span className="sr-only">{t('taskBoard.urgentIn', { n: minutes })}</span>
                </>
            ) : (
                t('taskBoard.urgentIn', { n: minutes })
            )}
        </span>
    );
}

export function PulseDot({ className }: { className?: string }) {
    return (
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            <span className={cn('absolute inset-0 rounded-full opacity-75 motion-safe:animate-ping motion-reduce:hidden', className)} />
            <span className={cn('relative h-2 w-2 rounded-full', className)} />
        </span>
    );
}
