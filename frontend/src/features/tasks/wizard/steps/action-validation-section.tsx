import { useFormContext } from "react-hook-form";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ShieldCheck } from "lucide-react";
import { correctiveActionsApi } from "@/api/corrective-actions";
import { actionValidationKey } from "@/hooks/use-action-validation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TargetPicker } from "@/components/target-picker";
import { assignmentSections } from "@/features/todos/todo-assignment";
import type { CreateTaskFormValues } from "../../schemas/task-creation.schema";

/** Imposes the approval of the corrective actions raised on this task. */
export function ActionValidationSection() {
    const { t } = useTranslation();
    const taskId = Number(useParams().id) || 0;
    const { watch, setValue } = useFormContext<CreateTaskFormValues>();
    const value = watch("actionValidation") ?? { enabled: false, target: "" };
    const update = (change: Partial<typeof value>) => setValue("actionValidation", { ...value, ...change }, { shouldDirty: true });
    // An existing task has its own site; a new one goes to the current site.
    const existing = useQuery({ queryKey: actionValidationKey(taskId), queryFn: () => correctiveActionsApi.taskValidation(taskId), enabled: value.enabled && !!taskId });
    const fresh = useQuery({ queryKey: ['corrective-validators'], queryFn: () => correctiveActionsApi.validators(), enabled: value.enabled && !taskId });
    const candidates = taskId ? existing.data : fresh.data;

    return <Card className={`border-2 transition-colors ${value.enabled ? 'border-primary' : 'border-transparent dark:border-border'}`}>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <div className="flex items-center space-x-3">
                <ShieldCheck aria-hidden="true" className="h-5 w-5 text-emerald-500" />
                <div>
                    <CardTitle className="text-base">{t('actionValidation.title')}</CardTitle>
                    <CardDescription className="text-xs">{t('actionValidation.description')}</CardDescription>
                </div>
            </div>
            <Switch aria-label={t('actionValidation.title')} checked={value.enabled} onCheckedChange={enabled => update({ enabled })} />
        </CardHeader>
        {value.enabled && <CardContent className="space-y-2 border-t pt-4">
            <Label htmlFor="task-validator">{t('actionValidation.validator')}</Label>
            <TargetPicker
                id="task-validator"
                sections={assignmentSections(t, candidates?.groups, candidates?.users)}
                value={value.target ? [value.target] : []}
                onChange={next => update({ target: next[0] ?? '' })}
                placeholder={t('actionValidation.choose')}
                noneLabel={t('actionValidation.choose')}
                ariaLabel={t('actionValidation.validator')}
            />
            {!value.target && <p role="alert" className="text-sm text-destructive">{t('actionValidation.required')}</p>}
        </CardContent>}
    </Card>;
}
