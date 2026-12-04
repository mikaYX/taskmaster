import { format } from 'date-fns';
import { Input } from '@/components/ui/input';
import { useDebounce } from '@/hooks/use-debounce';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
    AlertTriangle,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    CircleDot,
    Hourglass,
    Search,
    ShieldCheck,
    User,
} from 'lucide-react';
import { correctiveActionsApi } from '@/api/corrective-actions';
import { getErrorMessage } from '@/api/http';
import type { CorrectiveActionState } from '@/api/types';
import { useAuthStore } from '@/stores/auth-store';
import { useSiteStore } from '@/stores/site-store';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { ActionCard } from './action-card';

export default function CorrectiveActionsPage() {
    const userId = useAuthStore(state => state.userId);
    const siteId = useSiteStore(state => state.currentSiteId);
    return <ActionsWorkspace key={`${userId}:${siteId}`} />;
}

function ActionsWorkspace() {
    const { t } = useTranslation();
    const client = useQueryClient();
    const siteId = useSiteStore(state => state.currentSiteId);
    const { userId } = useAuthStore();
    const [filter, setFilter] = useState<CorrectiveActionState>('OPEN');
    const [search, setSearch] = useState('');
    const [mine, setMine] = useState(false);
    const [overdueOnly, setOverdueOnly] = useState(false);
    const [page, setPage] = useState(1);
    const query = useDebounce(search, 300);
    const today = format(new Date(), 'yyyy-MM-dd');
    const actions = useQuery({
        queryKey: ['corrective-actions', userId, siteId, filter, query, mine, overdueOnly, today, page],
        queryFn: () => correctiveActionsApi.search({ page, state: filter, search: query || undefined, mine: mine ? 'true' : undefined, overdueBefore: overdueOnly && filter === 'OPEN' ? today : undefined }),
        refetchOnWindowFocus: true, refetchInterval: 60000,
    });
    const pages = actions.data ? Math.max(1, Math.ceil(actions.data.total / actions.data.pageSize)) : 1;

    const toggle = (pressed: boolean, onClick: () => void, Icon: typeof User, label: string) => (
        <Button
            type="button"
            variant={pressed ? 'default' : 'outline'}
            role="checkbox"
            aria-checked={pressed}
            className="gap-2"
            onClick={onClick}
        >
            <Icon className="h-4 w-4" />
            {label}
        </Button>
    );

    return <div className="mx-auto w-full max-w-5xl space-y-6 pb-24 pt-4 sm:pt-6">
        {/* ========== HEADER ========== */}
        <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
                <h1 className="text-2xl font-bold tracking-tight">{t('execution.correctiveActions')}</h1>
                <p className="max-w-2xl text-sm text-muted-foreground">{t('execution.correctiveDescription')}</p>
            </div>
        </div>

        {/* ========== STATE TABS ========== */}
        <div role="group" aria-label={t('correctiveList.stateLabel')} className="inline-flex rounded-xl border bg-muted/40 p-1">
            {(['OPEN', 'PENDING', 'CLOSED'] as const).map(state => {
                const Icon = state === 'OPEN' ? CircleDot : state === 'PENDING' ? Hourglass : CheckCircle2;
                const active = filter === state;
                return <button
                    key={state}
                    type="button"
                    aria-pressed={active}
                    onClick={() => { setFilter(state); setPage(1); }}
                    className={cn(
                        'inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-all',
                        active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                    )}
                >
                    <Icon className={cn('h-4 w-4', active && (state === 'OPEN' ? 'text-amber-500' : state === 'PENDING' ? 'text-sky-500' : 'text-emerald-500'))} />
                    {t(`execution.state.${state}`)}
                    {active && actions.data && (
                        <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold tabular-nums text-muted-foreground">{actions.data.total}</span>
                    )}
                </button>;
            })}
        </div>

        {/* ========== TOOLBAR ========== */}
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-3 shadow-sm sm:flex-row sm:items-center">
            <div className="relative flex-1">
                <Label htmlFor="action-search" className="sr-only">{t('execution.search')}</Label>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                    id="action-search"
                    value={search}
                    maxLength={100}
                    placeholder={t('execution.search')}
                    className="pl-9"
                    onChange={event => { setSearch(event.target.value); setPage(1); }}
                />
            </div>
            <div className="flex flex-wrap gap-2">
                {toggle(mine, () => { setMine(value => !value); setPage(1); }, User, t(filter === 'PENDING' ? 'actionValidation.onlyMine' : 'execution.onlyMine'))}
                {filter === 'OPEN' && toggle(overdueOnly, () => { setOverdueOnly(value => !value); setPage(1); }, AlertTriangle, t('execution.onlyOverdue'))}
            </div>
        </div>

        {/* ========== LIST ========== */}
        {actions.isPending && <div role="status" aria-label={t('common.loading')} className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-36 w-full rounded-xl" />)}
        </div>}
        {actions.isError && <div role="alert" className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {getErrorMessage(actions.error, t('execution.loadFailed'))}
        </div>}

        {actions.data && actions.data.items.length > 0 && <div className="space-y-3">
            {actions.data.items.map(action => <ActionCard key={action.id} action={action} canUpdate={action.canUpdate} onUpdated={async () => { setPage(1); await client.invalidateQueries({ queryKey: ['corrective-actions'] }); }} />)}
        </div>}

        {actions.data && actions.data.items.length === 0 && <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 px-6 py-14 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-7 w-7" />
            </div>
            <p className="text-sm text-muted-foreground">{t('execution.noActions')}</p>
        </div>}

        {actions.data && <nav aria-label={t('execution.pagination')} className="flex items-center justify-between gap-3">
            <Button variant="outline" size="sm" className="gap-1" disabled={page === 1 || actions.isFetching} onClick={() => setPage(value => value - 1)}>
                <ChevronLeft className="h-4 w-4" />
                {t('common.previous')}
            </Button>
            <p role="status" className="text-sm text-muted-foreground">{t('execution.pageSummary', { page, pages, total: actions.data.total })}</p>
            <Button variant="outline" size="sm" className="gap-1" disabled={page * actions.data.pageSize >= actions.data.total || actions.isFetching} onClick={() => setPage(value => value + 1)}>
                {t('common.next')}
                <ChevronRight className="h-4 w-4" />
            </Button>
        </nav>}
    </div>;
}
