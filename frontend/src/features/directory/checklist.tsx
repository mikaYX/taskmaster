import { useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { matchesSearch } from './text';

export interface ChecklistOption {
    id: number;
    label: string;
    /** Second line (an email address for instance); searched too. */
    detail?: string;
    leading?: ReactNode;
}

export interface ChecklistSection {
    key: string | number;
    /** Heading, shown when there are several sections. */
    label?: string;
    options: ChecklistOption[];
}

interface ChecklistProps {
    label: string;
    sections: ChecklistSection[];
    selected: number[];
    onChange: (ids: number[]) => void;
    /** Shown when there is nothing to choose from. */
    empty: string;
    hint?: string;
    error?: string;
    className?: string;
}

/** From this many choices on, a search field is worth its space. */
const SEARCH_FROM = 7;

/** Multiple choice always in view: no menu to open, the search only appears for long lists. */
export function Checklist({ label, sections, selected, onChange, empty, hint, error, className }: ChecklistProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');

    const total = sections.reduce((n, section) => n + section.options.length, 0);
    const searchable = total >= SEARCH_FROM;
    const visible = sections
        .map((section) => ({
            ...section,
            options: searchable && query ? section.options.filter((o) => matchesSearch(query, o.label, o.detail)) : section.options,
        }))
        .filter((section) => section.options.length > 0);

    return (
        <div className={cn('flex min-w-0 flex-col gap-2', className)} role="group" aria-label={label}>
            <div className="flex items-baseline justify-between gap-2">
                <span className={cn('text-sm font-medium', error && 'text-destructive')}>{label}</span>
                {selected.length > 0 && (
                    <span className="text-xs text-muted-foreground">{t('directory.selected', { n: selected.length })}</span>
                )}
            </div>
            <div className={cn('flex h-52 flex-col overflow-hidden rounded-lg border bg-card', error && 'border-destructive')}>
                {searchable && (
                    <div className="relative border-b">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <input
                            type="search"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            // Enter would submit the surrounding form.
                            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
                            placeholder={t('directory.search')}
                            aria-label={`${t('directory.search')} (${label})`}
                            className="h-9 w-full bg-transparent pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:bg-muted/40"
                        />
                    </div>
                )}
                <div className="flex-1 overflow-y-auto p-1">
                    {visible.length === 0 ? (
                        <p className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
                            {total === 0 ? empty : t('directory.noMatch')}
                        </p>
                    ) : (
                        visible.map((section) => (
                            <div key={section.key}>
                                {sections.length > 1 && section.label && (
                                    <p className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{section.label}</p>
                                )}
                                {section.options.map((option) => {
                                    const checked = selected.includes(option.id);
                                    return (
                                        <label
                                            key={option.id}
                                            className={cn(
                                                'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted',
                                                checked && 'bg-primary/5',
                                            )}
                                        >
                                            <Checkbox
                                                checked={checked}
                                                onCheckedChange={(next) =>
                                                    onChange(next === true ? [...selected, option.id] : selected.filter((id) => id !== option.id))
                                                }
                                            />
                                            {option.leading}
                                            <span className="min-w-0">
                                                <span className="block truncate">{option.label}</span>
                                                {option.detail && <span className="block truncate text-xs text-muted-foreground">{option.detail}</span>}
                                            </span>
                                        </label>
                                    );
                                })}
                            </div>
                        ))
                    )}
                </div>
            </div>
            {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
    );
}
