import { initialsOf } from '@/lib/initials';
import { useState } from 'react';
import { format } from 'date-fns';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, CheckCircle2, CircleDot, ClipboardList, Clock, Hourglass, Loader2, RotateCcw, Send, ShieldCheck, Undo2 } from 'lucide-react';
import { correctiveActionsApi } from '@/api/corrective-actions';
import { getErrorMessage } from '@/api/http';
import type { CorrectiveAction } from '@/api/types';
import { TargetPicker } from '@/components/target-picker';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { applyAssignment, assignmentSections } from '@/features/todos/todo-assignment';
import { getDateLocale } from '@/lib/date-locale';
import { cn } from '@/lib/utils';
import { validatorChoice } from '@/lib/validator-choice';

/** "2026-10-20…" → a short date in the app language. */
const shortDate = (iso: string) =>
    new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(getDateLocale().code, { day: 'numeric', month: 'short', year: 'numeric' });

const STATE_STYLE = {
    OPEN: { label: 'correctiveList.open', Icon: CircleDot, badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-400', bar: 'bg-amber-500' },
    PENDING: { label: 'correctiveList.pending', Icon: Hourglass, badge: 'bg-sky-500/10 text-sky-700 dark:text-sky-400', bar: 'bg-sky-500' },
    CLOSED: { label: 'correctiveList.closed', Icon: CheckCircle2, badge: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400', bar: 'bg-emerald-500' },
};

const nameOf = (person?: { username: string; fullname: string | null } | null) => person?.fullname || person?.username;

export function ActionCard({ action, canUpdate, onUpdated }: { action: CorrectiveAction; canUpdate: boolean; onUpdated: () => Promise<unknown> }) {
    const { t } = useTranslation();
    const [resolution, setResolution] = useState(action.resolution ?? '');
    const [refusing, setRefusing] = useState(false);
    const [changing, setChanging] = useState(false);
    const update = useMutation({
        mutationFn: (run: () => Promise<unknown>) => run(),
        onSuccess: async () => { setRefusing(false); setChanging(false); await onUpdated(); },
    });
    const isOpen = action.state === 'OPEN';
    const isPending = action.state === 'PENDING';
    const style = STATE_STYLE[action.state];
    const overdue = isOpen && action.dueDate && action.dueDate.slice(0, 10) < format(new Date(), 'yyyy-MM-dd');
    const assignee = action.assigneeGroup?.name ?? nameOf(action.assignee) ?? '';
    const validator = action.validatorGroup?.name ?? nameOf(action.validator);
    const history = action.history ?? [];
    const last = history[history.length - 1];
    const spinner = (Icon: typeof Send) => update.isPending ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Icon aria-hidden="true" className="h-4 w-4" />;

    return <article className="relative overflow-hidden rounded-xl border bg-card shadow-sm transition-shadow hover:shadow-md">
        <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', overdue ? 'bg-red-500' : style.bar)} />
        <div className="space-y-4 p-5 pl-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium', style.badge)}>
                            <style.Icon aria-hidden="true" className="h-3 w-3" />
                            {t(style.label)}
                        </span>
                        {overdue && <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2.5 py-0.5 text-xs font-semibold text-red-600 dark:text-red-400">
                            <AlertTriangle className="h-3 w-3" />
                            {t('execution.overdue')}
                        </span>}
                    </div>
                    <h2 className="break-words text-base font-semibold leading-snug">{action.title}</h2>
                </div>
                {action.state === 'CLOSED' && action.closedAt && <span className="text-xs text-muted-foreground">{t('correctiveList.closedOn', { date: shortDate(action.closedAt) })}</span>}
            </div>

            <ul className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <li className="flex min-w-0 items-center gap-2">
                    <span className="sr-only">{t('correctiveList.task')}</span>
                    <ClipboardList className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">
                        <Link className="font-medium text-primary hover:underline" to={`/task-definitions/${action.taskId}`}>{action.task.name}</Link>
                    </span>
                </li>
                <li className="flex items-center gap-2">
                    <span className="sr-only">{t('correctiveList.failedOn')}</span>
                    <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="text-muted-foreground">{t('correctiveList.failedOnValue', { date: shortDate(action.instanceDate) })}</span>
                </li>
                <li className="flex min-w-0 items-center gap-2">
                    <span className="sr-only">{t('execution.assignee')}</span>
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                        {initialsOf(assignee)}
                    </span>
                    <span className="truncate">{assignee}</span>
                </li>
                {action.dueDate && <li className="flex items-center gap-2">
                    <span className="sr-only">{t('correctiveList.due')}</span>
                    <Clock className={cn('h-4 w-4 shrink-0', overdue ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground')} />
                    <span className={cn(overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-muted-foreground')}>{t('correctiveList.dueValue', { date: shortDate(action.dueDate) })}</span>
                </li>}
                {action.needsValidation && <li className="flex min-w-0 flex-wrap items-center gap-2 sm:col-span-2">
                    <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className={cn(validator ? 'text-muted-foreground' : 'font-medium text-destructive')}>
                        {validator ? t('actionValidation.validatorValue', { name: validator }) : t('actionValidation.none')}
                    </span>
                    {action.canChangeValidator && <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setChanging(value => !value)}>{t('actionValidation.change')}</Button>}
                </li>}
            </ul>

            {changing && <ValidatorChange action={action} busy={update.isPending} onSave={target => update.mutate(() => correctiveActionsApi.setValidator(action.id, validatorChoice(target)))} />}

            {isOpen && last?.event === 'REJECTED' && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                <p className="mb-1 text-xs font-semibold text-rose-700 dark:text-rose-400">{t('actionValidation.refusedBy', { name: last.byName })}</p>
                <p className="whitespace-pre-wrap text-sm">{last.comment}</p>
            </div>}

            {canUpdate && !isPending && <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                <Label htmlFor={`resolution-${action.id}`} className="text-xs">{t('execution.resolution')}</Label>
                <Textarea
                    id={`resolution-${action.id}`}
                    value={resolution}
                    maxLength={2000}
                    rows={isOpen ? 3 : 2}
                    placeholder={isOpen ? t('correctiveList.resolutionPlaceholder') : undefined}
                    className="bg-background"
                    disabled={update.isPending}
                    onChange={event => setResolution(event.target.value)}
                />
                <div className="flex items-center justify-end">
                    <Button
                        variant={isOpen ? 'default' : 'outline'}
                        className="gap-2"
                        disabled={update.isPending || (isOpen && !resolution.trim())}
                        onClick={() => update.mutate(() => !isOpen ? correctiveActionsApi.update(action.id, 'OPEN', resolution)
                            : action.needsValidation ? correctiveActionsApi.submit(action.id, resolution)
                                : correctiveActionsApi.update(action.id, 'CLOSED', resolution))}
                    >
                        {spinner(!isOpen ? RotateCcw : action.needsValidation ? Send : CheckCircle2)}
                        {t(!isOpen ? 'execution.reopenAction' : action.needsValidation ? 'actionValidation.submit' : 'execution.closeAction')}
                    </Button>
                </div>
            </div>}

            {(isPending || !canUpdate) && action.resolution && <div className="rounded-lg border bg-muted/20 p-3">
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t('execution.resolution')}</p>
                <p className="whitespace-pre-wrap text-sm">{action.resolution}</p>
            </div>}

            {isPending && action.ownSubmission && <p className="rounded-lg bg-sky-500/10 px-3 py-2 text-xs">
                {t(action.validatorGroup ? 'actionValidation.ownSubmissionTeam' : 'actionValidation.ownSubmission')}
            </p>}

            {isPending && (action.canValidate || canUpdate) && <div className="flex flex-wrap justify-end gap-2">
                {canUpdate && <Button variant="ghost" className="gap-2" disabled={update.isPending} onClick={() => update.mutate(() => correctiveActionsApi.update(action.id, 'OPEN', action.resolution ?? undefined))}>
                    <Undo2 aria-hidden="true" className="h-4 w-4" />
                    {t('actionValidation.withdraw')}
                </Button>}
                {action.canValidate && <>
                    <Button variant="outline" className="gap-2 text-rose-600 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-400" disabled={update.isPending} aria-expanded={refusing} onClick={() => setRefusing(value => !value)}>
                        <RotateCcw aria-hidden="true" className="h-4 w-4" />
                        {t('actionValidation.refuse')}
                    </Button>
                    <Button className="gap-2" disabled={update.isPending} onClick={() => update.mutate(() => correctiveActionsApi.approve(action.id))}>
                        {spinner(CheckCircle2)}
                        {t('actionValidation.approve')}
                    </Button>
                </>}
            </div>}

            {isPending && refusing && action.canValidate && <RefusalForm action={action} busy={update.isPending} onRefuse={rejection => update.mutate(() => correctiveActionsApi.reject(action.id, rejection))} />}

            {history.length > 0 && <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer select-none font-medium">{t('actionValidation.history', { count: history.length })}</summary>
                <ol className="mt-2 space-y-1.5 border-l pl-3">
                    {history.map((entry, index) => <li key={index}>
                        <span className="font-medium text-foreground">{t(`actionValidation.event.${entry.event}`)}</span>
                        {' · '}{entry.byName}{' · '}{new Date(entry.at).toLocaleString(getDateLocale().code, { dateStyle: 'medium', timeStyle: 'short' })}
                        {entry.comment && <p className="whitespace-pre-wrap">{entry.comment}</p>}
                    </li>)}
                </ol>
            </details>}
            {update.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(update.error, t('execution.updateFailed'))}</p>}
        </div>
    </article>;
}

function ValidatorChange({ action, busy, onSave }: { action: CorrectiveAction; busy: boolean; onSave: (target: string) => void }) {
    const { t } = useTranslation();
    const [target, setTarget] = useState<string[]>([]);
    const options = useQuery({ queryKey: ['corrective-options', action.id], queryFn: () => correctiveActionsApi.options(action.id) });
    return <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/20 p-3">
        <div className="min-w-56 flex-1">
            <TargetPicker
                id={`validator-${action.id}`}
                sections={assignmentSections(t, options.data?.validators.groups, options.data?.validators.users)}
                value={target}
                onChange={setTarget}
                noneLabel={t('actionValidation.choose')}
                placeholder={t('actionValidation.choose')}
                ariaLabel={t('actionValidation.validator')}
            />
        </div>
        <Button size="sm" disabled={busy || !target[0]} onClick={() => onSave(target[0])}>{t('common.save')}</Button>
    </div>;
}

function RefusalForm({ action, busy, onRefuse }: { action: CorrectiveAction; busy: boolean; onRefuse: (rejection: Parameters<typeof correctiveActionsApi.reject>[1]) => void }) {
    const { t } = useTranslation();
    const [reason, setReason] = useState('');
    const [title, setTitle] = useState(action.title);
    const [dueDate, setDueDate] = useState(action.dueDate?.slice(0, 10) ?? '');
    // Empty keeps whoever has the action today.
    const [target, setTarget] = useState<string[]>([]);
    const options = useQuery({ queryKey: ['corrective-options', action.id], queryFn: () => correctiveActionsApi.options(action.id) });
    const refuse = () => {
        const { groupId, assigneeId } = applyAssignment(target);
        onRefuse({ reason: reason.trim(), title: title.trim(), dueDate, assigneeId: assigneeId ? Number(assigneeId) : undefined, assigneeGroupId: groupId ? Number(groupId) : undefined });
    };
    return <div className="space-y-2 rounded-lg border border-destructive/30 p-3">
        <Label htmlFor={`reason-${action.id}`}>{t('actionValidation.reason')}</Label>
        <Textarea id={`reason-${action.id}`} className="bg-background" maxLength={2000} rows={2} value={reason} onChange={event => setReason(event.target.value)} />
        <Label htmlFor={`title-${action.id}`}>{t('execution.actionTitle')}</Label>
        <Input id={`title-${action.id}`} maxLength={255} value={title} onChange={event => setTitle(event.target.value)} />
        <Label htmlFor={`due-${action.id}`}>{t('execution.dueDate')}</Label>
        <DateInput id={`due-${action.id}`} value={dueDate} onChange={setDueDate} />
        <Label htmlFor={`assignee-${action.id}`}>{t('execution.assignee')}</Label>
        <TargetPicker
            id={`assignee-${action.id}`}
            sections={assignmentSections(t, options.data?.assignees.groups, options.data?.assignees.users)}
            value={target}
            onChange={setTarget}
            noneLabel={t('actionValidation.keepAssignee')}
            placeholder={t('actionValidation.keepAssignee')}
            ariaLabel={t('execution.assignee')}
        />
        <div className="flex justify-end">
            <Button variant="destructive" disabled={busy || reason.trim().length < 3 || title.trim().length < 3} onClick={refuse}>{t('actionValidation.confirmRefusal')}</Button>
        </div>
    </div>;
}
