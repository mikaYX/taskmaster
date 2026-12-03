import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowLeft, Copy, Pencil, Rocket, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { getErrorMessage } from '@/api/http';
import { taskTemplatesApi, type TaskTemplate } from '@/api/task-templates';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DeployTemplateDialog } from './deploy-template-dialog';

export function TaskTemplatesPage() {
    const { t } = useTranslation();
    const client = useQueryClient();
    const templates = useQuery({ queryKey: ['task-templates'], queryFn: taskTemplatesApi.findAll });
    const [deploying, setDeploying] = useState<TaskTemplate | null>(null);
    const [deleting, setDeleting] = useState<TaskTemplate | null>(null);
    const remove = useMutation({
        mutationFn: (id: number) => taskTemplatesApi.remove(id),
        onSuccess: async () => {
            await client.invalidateQueries({ queryKey: ['task-templates'] });
            toast.success(t('taskTemplates.deleted'));
        },
        onError: error => toast.error(getErrorMessage(error, t('taskTemplates.deleteFailed'))),
    });

    return <div className="mx-auto w-full max-w-6xl space-y-6 pb-24 pt-4 sm:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Copy className="h-6 w-6" /></div>
                <div>
                    <h1 className="text-2xl font-bold tracking-tight">{t('taskTemplates.title')}</h1>
                    <p className="text-sm text-muted-foreground">{t('taskTemplates.description')}</p>
                </div>
            </div>
            <Button variant="outline" className="gap-2" asChild><Link to="/task-definitions"><ArrowLeft className="h-4 w-4" />{t('taskTemplates.back')}</Link></Button>
        </div>
        {templates.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(templates.error, t('taskTemplates.loadFailed'))}</p>}
        {templates.data?.length === 0 && <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">{t('taskTemplates.empty')}</p>}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {templates.data?.map(template => <section key={template.id} className="flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-sm">
                <div>
                    <h2 className="font-semibold">{template.name}</h2>
                    <p className="text-sm">{template.taskName}</p>
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{template.description}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">{t(`taskTemplates.periodicity.${template.periodicity}`, { defaultValue: template.periodicity })}</Badge>
                    {template.checklistSteps > 0 && <Badge variant="outline">{t('taskTemplates.steps', { count: template.checklistSteps })}</Badge>}
                    {template.hasProcedure && <Badge variant="outline">{t('taskTemplates.procedure')}</Badge>}
                </div>
                <div className="mt-auto flex items-center justify-between gap-3 border-t pt-3">
                    <span className="truncate text-xs text-muted-foreground">{t('taskTemplates.author', { name: template.createdByName })}</span>
                    <div className="flex gap-2">
                        {template.canManage && <Button variant="ghost" size="icon" aria-label={t('taskTemplates.edit')} asChild><Link to={`/task-definitions/templates/${template.id}/edit`}><Pencil className="h-4 w-4" /></Link></Button>}
                        {template.canManage && <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('taskTemplates.delete')} onClick={() => setDeleting(template)}><Trash2 className="h-4 w-4" /></Button>}
                        <Button className="gap-2" onClick={() => setDeploying(template)}><Rocket className="h-4 w-4" />{t('taskTemplates.deploy')}</Button>
                    </div>
                </div>
            </section>)}
        </div>
        {deploying && <DeployTemplateDialog template={deploying} onClose={() => setDeploying(null)} />}
        <AlertDialog open={!!deleting} onOpenChange={open => { if (!open) setDeleting(null); }}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('taskTemplates.deleteTitle', { name: deleting?.name })}</AlertDialogTitle>
                    <AlertDialogDescription>{t('taskTemplates.deleteBody')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                    <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (deleting) remove.mutate(deleting.id); }}>{t('taskTemplates.delete')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    </div>;
}
