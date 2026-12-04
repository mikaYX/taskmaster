import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Camera, Hash, IndentDecrease, IndentIncrease, ListChecks, Plus, SquareCheck, Trash2, Type } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { describeSteps, moveStep, removeStep, updateStep } from '@/lib/checklist';
import { cn } from '@/lib/utils';
import type { ChecklistStep } from '@/api/types';

const KIND_ICONS = { CHECK: SquareCheck, TEXT: Type, NUMBER: Hash, PHOTO: Camera } as const;
const KINDS = Object.keys(KIND_ICONS) as ChecklistStep['kind'][];

function RowButton({ label, title, className, children, ...props }: { label: string; title: string; className?: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
    return <Button type="button" variant="ghost" size="icon" className={cn('h-8 w-7 text-muted-foreground', className)} aria-label={label} title={title} {...props}>{children}</Button>;
}

export function ChecklistEditor({ value, onChange }: { value: ChecklistStep[]; onChange: (value: ChecklistStep[]) => void }) {
    const { t } = useTranslation();
    const update = (index: number, data: Partial<ChecklistStep>) => onChange(updateStep(value, index, data));
    const add = () => onChange([...value, { id: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''), label: '', kind: 'CHECK', required: true }]);
    return <section className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <ListChecks aria-hidden="true" className="h-5 w-5" />
            </span>
            <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                    <h3 className="font-semibold leading-tight">{t('execution.checklist')}</h3>
                    {value.length > 0 && <Badge variant="secondary">{value.length}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">{t('execution.optionalDescription')}</p>
            </div>
        </div>
        {value.length > 0 && <ol className="divide-y rounded-lg border">
            {describeSteps(value).map(({ step, number, parent }, index) => {
                const up = moveStep(value, index, -1);
                const down = moveStep(value, index, 1);
                const named = { number: index + 1 };
                return <li key={step.id} className={cn('px-2 py-1.5 transition-colors focus-within:bg-muted/40 hover:bg-muted/40', parent && 'pl-9')}>
                    <div className="flex flex-wrap items-start gap-2">
                        <span aria-hidden="true" className={cn('mt-1 flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1 text-xs font-medium tabular-nums text-muted-foreground', parent ? 'border' : 'bg-muted')}>{number}</span>
                        <div className="min-w-48 flex-1">
                            {/* Grows with long labels so they stay readable; a label remains a single line of text. */}
                            <Textarea rows={1} className="field-sizing-content min-h-8 resize-none border-transparent bg-transparent px-2 py-1.5 leading-5 shadow-none hover:border-input aria-invalid:border-destructive dark:bg-transparent" aria-label={t('execution.stepLabel', named)} aria-invalid={!step.label.trim()} maxLength={255} value={step.label} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => update(index, { label: event.target.value.replace(/[\r\n]+/g, ' ') })} />
                            {!step.label.trim() && <p className="px-2 pt-0.5 text-xs text-destructive">{t('execution.labelRequired')}</p>}
                        </div>
                        <Select value={step.kind} onValueChange={kind => update(index, { kind: kind as ChecklistStep['kind'] })}>
                            <SelectTrigger size="sm" className="w-40 gap-1 px-2" aria-label={t('execution.stepKind', named)}><SelectValue /></SelectTrigger>
                            <SelectContent>
                                {KINDS.map(kind => { const Icon = KIND_ICONS[kind]; return <SelectItem key={kind} value={kind}><Icon aria-hidden="true" />{t(`execution.kind.${kind}`)}</SelectItem>; })}
                            </SelectContent>
                        </Select>
                        <Label className="flex h-8 w-28 cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground has-[[data-state=checked]]:text-foreground">
                            <Switch checked={step.required} onCheckedChange={required => update(index, { required })} />
                            {t('execution.required')}
                        </Label>
                        <div className="flex">
                            <RowButton label={t('execution.moveUp', named)} title={t('execution.moveUpTitle')} disabled={!up} onClick={() => up && onChange(up)}><ArrowUp aria-hidden="true" /></RowButton>
                            <RowButton label={t('execution.moveDown', named)} title={t('execution.moveDownTitle')} disabled={!down} onClick={() => down && onChange(down)}><ArrowDown aria-hidden="true" /></RowButton>
                            <RowButton label={t(step.sub ? 'execution.outdentStep' : 'execution.indentStep', named)} title={t(step.sub ? 'execution.outdentTitle' : 'execution.indentTitle')} disabled={index === 0} onClick={() => update(index, { sub: !step.sub })}>
                                {step.sub ? <IndentDecrease aria-hidden="true" /> : <IndentIncrease aria-hidden="true" />}
                            </RowButton>
                            <RowButton label={t('execution.removeStep', named)} title={t('common.delete')} className="hover:bg-destructive/10 hover:text-destructive" onClick={() => onChange(removeStep(value, index))}><Trash2 aria-hidden="true" /></RowButton>
                        </div>
                    </div>
                    {!parent && step.kind === 'CHECK' && value[index + 1]?.sub && <div className="flex flex-wrap items-center gap-2 pb-1 pl-8 pt-1.5">
                        <span className="text-xs text-muted-foreground">{t('execution.subStepsShown')}</span>
                        <SegmentedControl
                            ariaLabel={t('execution.subStepsShownOf', named)}
                            className="[&_button]:h-6 [&_button]:px-3 [&_button]:text-xs"
                            options={[{ value: 'ALWAYS', label: t('execution.subStepsAlways') }, { value: 'FAILED', label: t('execution.subStepsIfFailed') }]}
                            value={step.subStepsWhen ?? 'ALWAYS'}
                            onChange={subStepsWhen => update(index, { subStepsWhen })}
                        />
                    </div>}
                </li>;
            })}
        </ol>}
        <Button type="button" variant="outline" className="w-full gap-2 border-dashed" disabled={value.length >= 50} onClick={add}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            {t('execution.addStep')}
        </Button>
    </section>;
}
