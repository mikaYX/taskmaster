import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { format, subDays } from 'date-fns';
import { analyticsApi } from '@/api/analytics';
import { getErrorMessage } from '@/api/http';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useSites } from '@/hooks/use-sites';
import { useSiteStore } from '@/stores/site-store';

/** One PDF of the proofs of a site over a chosen period, to hand to an auditor. */
export function AuditFileCard() {
    const { t, i18n } = useTranslation();
    const { data: sites = [] } = useSites();
    const currentSiteId = useSiteStore(state => state.currentSiteId);
    const [chosen, setChosen] = useState<number | null>(null);
    const [startDate, setStartDate] = useState(() => format(subDays(new Date(), 29), 'yyyy-MM-dd'));
    const [endDate, setEndDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
    const [busy, setBusy] = useState(false);
    const siteId = chosen ?? (sites.some(site => site.id === currentSiteId) ? currentSiteId : sites[0]?.id ?? null);
    const valid = siteId !== null && !!startDate && !!endDate && startDate <= endDate;

    const download = async () => {
        if (siteId === null) return;
        setBusy(true);
        try {
            await analyticsApi.exportAuditFile({ siteId, startDate, endDate, lang: i18n.language.startsWith('fr') ? 'fr' : 'en' });
        } catch (error) {
            toast.error(getErrorMessage(error, t('analytics.auditFile.failed')));
        } finally {
            setBusy(false);
        }
    };

    return <section className="flex flex-col gap-5 rounded-2xl border bg-card p-6 shadow-sm md:col-span-2">
        <div className="flex items-start gap-4">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-blue-500/12 text-blue-600 dark:text-blue-400">
                <ShieldCheck className="h-7 w-7" />
            </span>
            <div>
                <h3 className="text-lg font-semibold">{t('analytics.auditFile.title')}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{t('analytics.auditFile.description')}</p>
            </div>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-t pt-4">
            <div className="space-y-1">
                <Label htmlFor="audit-site">{t('analytics.auditFile.site')}</Label>
                <Select value={siteId === null ? '' : String(siteId)} onValueChange={value => setChosen(Number(value))}>
                    <SelectTrigger id="audit-site" className="w-56"><SelectValue /></SelectTrigger>
                    <SelectContent>{sites.map(site => <SelectItem key={site.id} value={String(site.id)}>{site.name}</SelectItem>)}</SelectContent>
                </Select>
            </div>
            <div className="space-y-1">
                <Label htmlFor="audit-start">{t('analytics.auditFile.from')}</Label>
                <DateInput id="audit-start" clearable={false} value={startDate} onChange={setStartDate} />
            </div>
            <div className="space-y-1">
                <Label htmlFor="audit-end">{t('analytics.auditFile.to')}</Label>
                <DateInput id="audit-end" clearable={false} value={endDate} onChange={setEndDate} />
            </div>
            <Button className="ml-auto gap-2" disabled={!valid || busy} onClick={() => { void download(); }}>
                <Download className="h-4 w-4" />
                {busy ? t('analytics.reports.exporting') : t('analytics.auditFile.download')}
            </Button>
        </div>
    </section>;
}
