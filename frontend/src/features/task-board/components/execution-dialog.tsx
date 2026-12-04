import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { tasksApi } from '@/api/tasks';
import { correctiveActionsApi } from '@/api/corrective-actions';
import { Switch } from '@/components/ui/switch';
import { actionValidationKey } from '@/hooks/use-action-validation';
import { validatorChoice } from '@/lib/validator-choice';
import { getErrorMessage } from '@/api/http';
import { useAuthStore } from '@/stores/auth-store';
import type { BoardItem, ExecutionSubmission, ExecutionValue } from '@/api/types';
import { MAX_PHOTOS_PER_STEP, photoIdsOf } from '@/lib/photo-answer';
import { DateInput } from '@/components/ui/date-input';
import { TargetPicker } from '@/components/target-picker';
import { applyAssignment, assignmentSections } from '@/features/todos/todo-assignment';
import { ExecutionReport } from './execution-report';
import { ExecutionStepField } from './execution-step-field';
import { describeSteps, type DescribedStep } from '@/lib/checklist';
import { cn } from '@/lib/utils';

export function ExecutionDialog({ item, status, onClose, readOnly = false }: {
    item: BoardItem; status: 'SUCCESS' | 'FAILED'; onClose: () => void; readOnly?: boolean;
}) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const role = useAuthStore(state => state.role);
    const canAssign = ['ADMIN', 'SUPER_ADMIN', 'MANAGER'].includes(role ?? '');
    const steps = readOnly ? [] : (item.executionChecklist ?? []);
    const [values, setValues] = useState<Record<string, ExecutionValue>>({});
    // The files just uploaded, by evidence identifier, for their thumbnails.
    const [files, setFiles] = useState<Record<string, File>>({});
    const [comment, setComment] = useState('');
    const [createAction, setCreateAction] = useState(false);
    // Until something is typed, the title follows the steps pointed out as a problem.
    const [typedTitle, setActionTitle] = useState<string | null>(null);
    const [problems, setProblems] = useState<string[]>([]);
    const [dueDate, setDueDate] = useState('');
    // Empty means the person submitting; otherwise `user:<id>` or `group:<id>`.
    const [target, setTarget] = useState<string[]>([]);
    const [uploading, setUploading] = useState(false);
    const [askValidation, setAskValidation] = useState(false);
    const [validator, setValidator] = useState<string[]>([]);
    const validation = useQuery({ queryKey: actionValidationKey(item.taskId), queryFn: () => correctiveActionsApi.taskValidation(item.taskId), enabled: createAction });
    // The task may impose its validator: nothing is then left to choose.
    const imposed = validation.data?.imposed;
    const missingValidator = !imposed && askValidation && !validator[0];
    const assignees = useQuery({ queryKey: ['execution-assignees', item.taskId], queryFn: () => tasksApi.executionAssignees(item.taskId), enabled: createAction && canAssign });
    const save = useMutation({
        mutationKey: ['task-execution', item.taskId, item.instanceDate],
        mutationFn: (submission: ExecutionSubmission) => tasksApi.setStatus(item.taskId, item.instanceDate, status, comment || undefined, submission),
        onSuccess: async () => {
            await Promise.all([client.invalidateQueries({ queryKey: ['task-board'] }), client.invalidateQueries({ queryKey: ['corrective-actions'] }), client.invalidateQueries({ queryKey: ['analytics'] })]);
            toast.success(t('taskBoard.overrideSuccess'));
            onClose();
        },
        onError: error => toast.error(getErrorMessage(error, t('taskBoard.overrideError'))),
    });
    const busy = save.isPending || uploading;
    // A sub-step that depends on a non-compliance only exists once its main step is answered so.
    const failing = !readOnly && status === 'FAILED';
    const described = describeSteps(steps);
    // On a failure every sub-step is shown, so that the right one can be pointed out.
    const visible = described.filter(({ parent, onlyIfFailed }) => failing || !onlyIfFailed || values[parent!.id] === false);
    const suggestedTitle = described.filter(({ step }) => problems.includes(step.id))
        .map(({ step, parent }) => parent ? `${parent.label} › ${step.label}` : step.label).join(' ; ');
    const actionTitle = typedTitle ?? (suggestedTitle.length > 255 ? `${suggestedTitle.slice(0, 254)}…` : suggestedTitle);
    const isFilled = ({ step, conditional }: DescribedStep) => {
        const value = values[step.id];
        if (step.kind !== 'CHECK') return value !== undefined && String(value).trim() !== '';
        return conditional ? value !== undefined : value === true;
    };
    const requiredSteps = visible.filter(({ step }) => step.required);
    const filledRequired = requiredSteps.filter(isFilled).length;
    const complete = status === 'FAILED' || filledRequired === requiredSteps.length;
    const submit = () => {
        const submission: ExecutionSubmission = {};
        if (steps.length) submission.executionAnswers = visible.filter(({ step }) => values[step.id] !== undefined && values[step.id] !== '').map(({ step }) => ({ id: step.id, value: values[step.id] }));
        if (failing && problems.length) submission.problemStepIds = problems;
        if (createAction) {
            const { groupId, assigneeId } = applyAssignment(target);
            submission.correctiveAction = { title: actionTitle.trim(), dueDate: dueDate || undefined, assigneeId: assigneeId ? Number(assigneeId) : undefined, assigneeGroupId: groupId ? Number(groupId) : undefined, ...(!imposed && askValidation ? validatorChoice(validator[0]) : {}) };
        }
        save.mutate(submission);
    };
    const upload = async (stepId: string, selected: File[]) => {
        const room = MAX_PHOTOS_PER_STEP - photoIdsOf(values[stepId]).length;
        if (selected.length > room) toast.error(t('execution.photoTooMany', { max: MAX_PHOTOS_PER_STEP }));
        setUploading(true);
        try {
            // One at a time, so that those already saved are kept if a later one fails.
            for (const file of selected.slice(0, room)) {
                if (file.size > 5 * 1024 * 1024) { toast.error(t('execution.photoLimit')); continue; }
                const evidence = await tasksApi.uploadEvidence(item.taskId, item.instanceDate, file);
                setFiles(current => ({ ...current, [evidence.id]: file }));
                setValues(current => ({ ...current, [stepId]: [...photoIdsOf(current[stepId]), evidence.id] }));
            }
        } catch (error) { toast.error(getErrorMessage(error, t('execution.uploadFailed'))); }
        finally { setUploading(false); }
    };
    const removePhoto = (stepId: string, id: string) => setValues(current => {
        const { [stepId]: previous, ...others } = current;
        const kept = photoIdsOf(previous).filter(other => other !== id);
        return kept.length ? { ...others, [stepId]: kept } : others;
    });
    // Required and optional steps are only told apart where it matters: while validating a success.
    const distinguish = !readOnly && status === 'SUCCESS';
    const progress = t('execution.requiredProgress', { done: filledRequired, total: requiredSteps.length });
    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-xl">
            <DialogHeader>
                <DialogTitle>{readOnly ? t('execution.report') : status === 'FAILED' ? t('taskBoard.failDialogTitle') : t('execution.complete')}</DialogTitle>
                <DialogDescription>{item.taskName} · {item.instanceDate}</DialogDescription>
            </DialogHeader>
            {distinguish && requiredSteps.length > 0 && <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">{progress}</p>
                <Progress aria-label={progress} value={(filledRequired / requiredSteps.length) * 100} />
            </div>}
            {failing && steps.length > 0 && <p className="text-xs text-muted-foreground">{t('execution.problemHint')}</p>}
            {/* Only this area scrolls, so the title and the actions stay in view. */}
            <div className="-mr-4 -ml-1 min-h-0 flex-1 space-y-2.5 overflow-y-auto py-1 pr-4 pl-1">
                {readOnly && <ExecutionReport item={item} />}
                {visible.map(entry => {
                    const { step, parent, conditional } = entry;
                    return <div key={step.id} className={cn(parent && 'ml-4 border-l-2 pl-3')}>
                        <ExecutionStepField step={step} value={values[step.id]} filled={isFilled(entry)} conditional={conditional} distinguish={distinguish} disabled={busy} files={files}
                            onChange={value => setValues(current => ({ ...current, [step.id]: value }))} onFiles={selected => { void upload(step.id, selected); }} onRemovePhoto={id => removePhoto(step.id, id)}
                            problem={problems.includes(step.id)} onToggleProblem={failing ? () => setProblems(current => current.includes(step.id) ? current.filter(id => id !== step.id) : [...current, step.id]) : undefined} />
                    </div>;
                })}
                {!readOnly && <>
                    <Label htmlFor="execution-comment" className="block pt-3">{t('execution.comment')}</Label>
                    <Textarea id="execution-comment" placeholder={t(status === 'FAILED' ? 'taskBoard.failCommentPlaceholder' : 'execution.commentPlaceholder')} maxLength={2000} disabled={busy} value={comment} onChange={event => setComment(event.target.value)} />
                    {status === 'FAILED' && <div className="rounded-lg border p-4 space-y-3">
                        <Label className="flex items-center gap-2"><Checkbox checked={createAction} disabled={busy} onCheckedChange={checked => setCreateAction(checked === true)} />{t('execution.createCorrectiveAction')}</Label>
                        {createAction && <>
                            <Label htmlFor="action-title">{t('execution.actionTitle')}</Label>
                            <Input id="action-title" maxLength={255} disabled={busy} value={actionTitle} onChange={event => setActionTitle(event.target.value)} />
                            <Label htmlFor="action-due">{t('execution.dueDate')}</Label>
                            <DateInput id="action-due" disabled={busy} value={dueDate} onChange={setDueDate} />
                            {canAssign && <><Label htmlFor="action-assignee">{t('execution.assignee')}</Label>
                                <TargetPicker
                                    id="action-assignee"
                                    sections={assignmentSections(t, assignees.data?.groups, assignees.data?.users)}
                                    value={target}
                                    onChange={setTarget}
                                    noneLabel={t('execution.myself')}
                                    placeholder={t('execution.myself')}
                                    ariaLabel={t('execution.assignee')}
                                />
                                {target[0]?.startsWith('group:') && <p className="text-xs text-muted-foreground">{t('execution.assigneeTeamHint')}</p>}
                            </>}
                            {imposed ? <p className="rounded-md bg-muted/60 px-3 py-2 text-xs">{t('actionValidation.imposed', { name: imposed.name ?? t('actionValidation.none') })}</p> : <>
                                <Label className="flex items-center gap-2"><Switch checked={askValidation} disabled={busy} onCheckedChange={setAskValidation} />{t('actionValidation.ask')}</Label>
                                {askValidation && <TargetPicker
                                    id="action-validator"
                                    sections={assignmentSections(t, validation.data?.groups, validation.data?.users)}
                                    value={validator}
                                    onChange={setValidator}
                                    noneLabel={t('actionValidation.choose')}
                                    placeholder={t('actionValidation.choose')}
                                    ariaLabel={t('actionValidation.validator')}
                                />}
                            </>}
                        </>}
                    </div>}
                </>}
                {save.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(save.error, t('taskBoard.overrideError'))}</p>}
            </div>
            <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={onClose}>{readOnly ? t('common.close') : t('common.cancel')}</Button>
                {!readOnly && <Button disabled={busy || !complete || (createAction && (actionTitle.trim().length < 3 || missingValidator))} variant={status === 'FAILED' ? 'destructive' : 'default'} onClick={submit}>{save.isPending ? t('execution.saving') : status === 'FAILED' ? t('taskBoard.confirmFail') : t('taskBoard.validate')}</Button>}
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
