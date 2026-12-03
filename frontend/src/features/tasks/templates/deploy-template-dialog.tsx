import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { getErrorMessage } from '@/api/http';
import { taskTemplatesApi, type TaskTemplate } from '@/api/task-templates';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DateInput } from '@/components/ui/date-input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useSites } from '@/hooks/use-sites';

export function DeployTemplateDialog({ template, onClose }: { template: TaskTemplate; onClose: () => void }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const { data: allSites = [] } = useSites();
    const sites = allSites.filter(site => site.isActive !== false);
    const [selected, setSelected] = useState<number[]>([]);
    const [startDate, setStartDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
    const allSelected = sites.length > 0 && selected.length === sites.length;
    const deploy = useMutation({
        mutationFn: () => taskTemplatesApi.deploy(template.id, { siteIds: selected, startDate, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        onSuccess: async ({ created }) => {
            await Promise.all([client.invalidateQueries({ queryKey: ['tasks'] }), client.invalidateQueries({ queryKey: ['task-board'] })]);
            toast.success(t('taskTemplates.deployed', { count: created }));
            onClose();
        },
        onError: error => toast.error(getErrorMessage(error, t('taskTemplates.deployFailed'))),
    });

    return <Dialog open onOpenChange={open => { if (!open && !deploy.isPending) onClose(); }}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle>{t('taskTemplates.deployTitle', { name: template.name })}</DialogTitle>
                <DialogDescription>{t('taskTemplates.deployHint')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
                <Label htmlFor="template-start">{t('taskTemplates.startDate')}</Label>
                <DateInput id="template-start" clearable={false} value={startDate} onChange={setStartDate} />
            </div>
            <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium">{t('taskTemplates.sites')}</legend>
                <Label className="flex items-center gap-2 border-b pb-2">
                    <Checkbox checked={allSelected} onCheckedChange={checked => setSelected(checked === true ? sites.map(site => site.id) : [])} />
                    {t('taskTemplates.allSites')}
                </Label>
                <div className="max-h-56 space-y-2 overflow-y-auto">
                    {sites.map(site => <Label key={site.id} className="flex items-center gap-2 font-normal">
                        <Checkbox checked={selected.includes(site.id)} onCheckedChange={checked => setSelected(current => checked === true ? [...current, site.id] : current.filter(id => id !== site.id))} />
                        {site.name}
                    </Label>)}
                </div>
            </fieldset>
            <DialogFooter>
                <Button variant="outline" disabled={deploy.isPending} onClick={onClose}>{t('common.cancel')}</Button>
                <Button disabled={deploy.isPending || !selected.length || !startDate} onClick={() => deploy.mutate()}>{t('taskTemplates.deploy')}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
