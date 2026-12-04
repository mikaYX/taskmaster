import { format, parseISO } from 'date-fns';
import { Check, Minus, TriangleAlert, Type, Hash, Camera, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Progress } from '@/components/ui/progress';
import { getDateLocale } from '@/lib/date-locale';
import { cn } from '@/lib/utils';
import type { BoardItem, ExecutionAnswerSnapshot } from '@/api/types';
import { photoIdsOf } from '@/lib/photo-answer';
import { EvidencePhoto } from './evidence-photo';

const KIND_ICON = { TEXT: Type, NUMBER: Hash, PHOTO: Camera } as const;
const TONE = {
    done: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    missed: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
    neutral: 'bg-muted text-muted-foreground',
};

/** Read-only summary of what was recorded when an occurrence was validated or failed. */
export function ExecutionReport({ item }: { item: BoardItem }) {
    const { t } = useTranslation();
    const records = item.executionRecord ?? [];
    const checks = records.filter(record => record.kind === 'CHECK');
    const done = checks.filter(record => record.value === true).length;
    const { validation } = item;

    const renderRecord = (record: ExecutionAnswerSnapshot) => {
        const isCheck = record.kind === 'CHECK';
        const checked = record.value === true;
        const tone = record.problem ? 'missed' : !isCheck ? 'neutral' : checked ? 'done' : record.required || record.conditional ? 'missed' : 'neutral';
        const [yes, no] = record.conditional ? ['execution.compliant', 'execution.nonCompliant'] : ['execution.checked', 'execution.unchecked'];
        const nested = records.some(other => other.id === record.parentId);
        const Icon = record.problem ? TriangleAlert : record.kind === 'CHECK' ? (checked ? Check : tone === 'missed' ? X : Minus) : KIND_ICON[record.kind];
        return <li key={record.id} className={cn('flex items-start gap-3 px-3 py-2.5', nested && 'pl-10')}>
            <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full', TONE[tone])}>
                <Icon aria-hidden="true" className="h-3 w-3" />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
                {/* A sub-step whose main step has no answer names it instead. */}
                {record.parentLabel && !nested && <p className="text-xs text-muted-foreground">{record.parentLabel}</p>}
                <p className={cn('text-sm leading-snug', isCheck && !checked && !record.conditional && 'text-muted-foreground')}>{record.label}</p>
                {record.problem && <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium', TONE.missed)}>{t('execution.problemFlagged')}</span>}
                {isCheck && record.value !== undefined && <span className={checked && !record.conditional ? 'sr-only' : cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium', TONE[tone])}>
                    {t(checked ? yes : no)}
                </span>}
                {(record.kind === 'TEXT' || record.kind === 'NUMBER') && record.value !== undefined && <p className="whitespace-pre-wrap break-words rounded-md bg-muted/60 px-2 py-1 text-sm font-medium">{String(record.value)}</p>}
                {record.kind === 'PHOTO' && <div className="flex flex-wrap gap-2">
                    {photoIdsOf(record.value).map((id, index, ids) => <EvidencePhoto key={id} taskId={item.taskId} id={id} label={ids.length > 1 ? `${record.label} (${index + 1}/${ids.length})` : record.label} />)}
                </div>}
            </div>
        </li>;
    };

    return <div className="space-y-4">
        {checks.length > 0 && <div className="space-y-2 rounded-xl border bg-card p-3">
            <p className="text-sm font-medium">{t('execution.progress', { done, total: checks.length })}</p>
            <Progress aria-label={t('execution.progress', { done, total: checks.length })} value={(done / checks.length) * 100} />
        </div>}
        <ul className="divide-y rounded-xl border bg-card">{records.map(renderRecord)}</ul>
        {validation && <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
                {t('execution.validatedBy', { name: validation.byUsername, date: format(parseISO(validation.validatedAt), 'PPp', { locale: getDateLocale() }) })}
            </p>
            {validation.comment && <p className="whitespace-pre-wrap break-words rounded-lg border-l-2 border-primary bg-muted/60 px-3 py-2 text-sm">{validation.comment}</p>}
        </div>}
    </div>;
}
