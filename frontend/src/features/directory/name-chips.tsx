import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface NameChipsProps {
    names: string[];
    /** Shown when there is no name. */
    empty: string;
    /** Accessible name of the "+2" button. */
    moreLabel: string;
    max?: number;
    chipClassName?: string;
}

const CHIP = 'inline-block max-w-36 truncate rounded-md px-2 py-0.5 text-xs font-medium';

/** A few names side by side; the others open from a "+2" button. */
export function NameChips({ names, empty, moreLabel, max = 2, chipClassName = 'bg-muted text-foreground' }: NameChipsProps) {
    if (names.length === 0) return <span className="text-xs text-muted-foreground">{empty}</span>;
    const hidden = names.slice(max);
    return (
        <div className="flex flex-wrap items-center gap-1">
            {names.slice(0, max).map((name) => (
                <span key={name} title={name} className={cn(CHIP, chipClassName)}>{name}</span>
            ))}
            {hidden.length > 0 && (
                <Popover>
                    <PopoverTrigger
                        aria-label={moreLabel}
                        className="rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        +{hidden.length}
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-auto max-w-64 p-3">
                        <ul className="space-y-1 text-sm">
                            {names.map((name) => <li key={name}>{name}</li>)}
                        </ul>
                    </PopoverContent>
                </Popover>
            )}
        </div>
    );
}
