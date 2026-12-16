import type { ReactNode } from 'react';
import { MapPin, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface ListToolbarProps {
    search: string;
    onSearchChange: (value: string) => void;
    searchLabel: string;
    sites: Array<{ id: number; name: string }>;
    /** 'all' or a site id. */
    site: string;
    onSiteChange: (value: string) => void;
    /** Buttons on the right. */
    children: ReactNode;
}

/** Search, site filter (only with several sites) and actions above a list. */
export function ListToolbar({ search, onSearchChange, searchLabel, sites, site, onSiteChange, children }: ListToolbarProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                    type="search"
                    value={search}
                    onChange={(e) => onSearchChange(e.target.value)}
                    placeholder={searchLabel}
                    aria-label={searchLabel}
                    className="pl-9"
                />
            </div>
            {sites.length > 1 && (
                <Select value={site} onValueChange={onSiteChange}>
                    <SelectTrigger className="w-44 [&>[data-slot=select-value]]:flex-1 [&>[data-slot=select-value]]:text-left" aria-label={t('userMgmt.page.filterBySite')}>
                        <MapPin className="h-4 w-4" />
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">{t('userMgmt.page.allSites')}</SelectItem>
                        {sites.map((s) => (
                            <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            <div className="flex flex-wrap gap-2">{children}</div>
        </div>
    );
}
