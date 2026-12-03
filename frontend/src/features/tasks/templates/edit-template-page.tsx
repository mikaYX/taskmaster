import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { startOfDay } from 'date-fns';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { getErrorMessage } from '@/api/http';
import { taskTemplatesApi, type TaskTemplateDetails } from '@/api/task-templates';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useSettings } from '@/features/settings/hooks/use-settings';
import { buildEditTaskSchema, type CreateTaskFormValues } from '../schemas/task-creation.schema';
import { StepDefinition } from '../wizard/steps/step-definition';
import { StepScheduling } from '../wizard/steps/step-scheduling';
import { formToTemplate, templateToForm } from './template-form';

export function EditTemplatePage() {
    const { t } = useTranslation();
    const id = Number(useParams<{ id: string }>().id);
    const template = useQuery({
        queryKey: ['task-templates', id],
        queryFn: () => taskTemplatesApi.findOne(id),
        // The form is filled once: a background refetch must not wipe what is being typed.
        staleTime: Infinity,
        gcTime: 0,
    });

    if (template.isError) return <p role="alert" className="py-20 text-center text-sm text-destructive">{getErrorMessage(template.error, t('taskTemplates.loadFailed'))}</p>;
    if (!template.data) return <div className="mx-auto w-full max-w-4xl py-6"><Skeleton className="h-[420px] w-full rounded-xl" /></div>;
    return <TemplateForm template={template.data} />;
}

function TemplateForm({ template }: { template: TaskTemplateDetails }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const navigate = useNavigate();
    const { getSettingAsBool } = useSettings();
    const [name, setName] = useState(template.name);
    const today = useMemo(() => startOfDay(new Date()), []);
    const initial = useMemo(() => templateToForm(template.definition, today), [template, today]);
    const methods = useForm<CreateTaskFormValues>({
        // @ts-expect-error - Discriminated union type mismatch with RHF resolver
        resolver: zodResolver(buildEditTaskSchema({ startDate: today, endDate: today })),
        mode: 'onChange',
        defaultValues: initial,
    });
    useEffect(() => { void methods.trigger(); }, [methods]);
    const save = useMutation({
        mutationFn: (values: CreateTaskFormValues) => taskTemplatesApi.update(template.id, { name: name.trim(), definition: formToTemplate(values, initial) }),
        onSuccess: async () => {
            await client.invalidateQueries({ queryKey: ['task-templates'] });
            toast.success(t('taskTemplates.saved'));
            navigate('/task-definitions/templates');
        },
        onError: error => toast.error(getErrorMessage(error, t('taskTemplates.saveFailed'))),
    });
    const submit = methods.handleSubmit(
        values => save.mutate(values as unknown as CreateTaskFormValues),
        () => toast.error(t('taskEdit.toasts.invalidForm')),
    );

    return <div className="mx-auto w-full max-w-4xl space-y-6 pb-24 pt-4 sm:pt-6">
        <Button variant="ghost" size="sm" className="-ml-2 gap-2 text-muted-foreground" asChild><Link to="/task-definitions/templates"><ArrowLeft className="h-4 w-4" />{t('taskTemplates.backToList')}</Link></Button>
        <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
                <Label htmlFor="template-name">{t('taskTemplates.name')}</Label>
                <Input id="template-name" maxLength={255} value={name} disabled={save.isPending} onChange={event => setName(event.target.value)} />
            </div>
            <Button className="gap-2" disabled={save.isPending || name.trim().length < 3} onClick={() => { void submit(); }}>
                {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {t('taskTemplates.save')}
            </Button>
        </div>
        <p className="text-sm text-muted-foreground">{t('taskTemplates.editHint')}</p>
        <FormProvider {...methods}>
            <section className="rounded-xl border bg-card p-6 shadow-sm"><StepDefinition withoutProcedure /></section>
            <section className="rounded-xl border bg-card p-6 shadow-sm"><StepScheduling template fcEnabled={getSettingAsBool('FROM_COMPLETION_ENABLED')} /></section>
        </FormProvider>
    </div>;
}
