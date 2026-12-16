import { useTranslation } from 'react-i18next';

interface ProgressRingProps {
    /** Share of the occurrences reported on, shown in the middle. */
    percentage: number;
    done: number;
    missed: number;
    total: number;
    size?: number;
    strokeWidth?: number;
}

/** Green for what was done, orange for what was missed; the empty part is what can still be done. */
export function ProgressRing({ percentage, done, missed, total, size = 150, strokeWidth = 12 }: ProgressRingProps) {
    const { t } = useTranslation();
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const doneLength = total > 0 ? (done / total) * circumference : circumference;
    const missedLength = total > 0 ? (missed / total) * circumference : 0;
    const circle = { cx: size / 2, cy: size / 2, r: radius, fill: 'none', strokeWidth };
    const arc = 'transition-[stroke-dasharray,stroke-dashoffset] duration-1000 ease-out motion-reduce:transition-none';

    return (
        <div
            role="img"
            aria-label={t('taskBoard.progressSummary', { done, missed, total })}
            className="relative inline-flex items-center justify-center shrink-0"
            style={{ width: size, height: size }}
        >
            <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
                <circle {...circle} className="stroke-muted/40" />
                {doneLength > 0 && (
                    <circle
                        {...circle}
                        data-testid="ring-done"
                        strokeDasharray={`${doneLength} ${circumference}`}
                        className={`stroke-emerald-500 ${arc}`}
                    />
                )}
                {missedLength > 0 && (
                    <circle
                        {...circle}
                        data-testid="ring-missed"
                        strokeDasharray={`${missedLength} ${circumference}`}
                        strokeDashoffset={-doneLength}
                        className={`stroke-orange-500 ${arc}`}
                    />
                )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className={`${size < 64 ? 'text-xs' : size < 88 ? 'text-base' : size < 120 ? 'text-2xl' : 'text-4xl'} font-bold tracking-tight text-foreground`}>{percentage}%</span>
            </div>
        </div>
    );
}
