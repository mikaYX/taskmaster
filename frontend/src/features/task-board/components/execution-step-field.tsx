import { Camera, Check, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import type { ChecklistStep, ExecutionValue } from '@/api/types';
import { MAX_PHOTOS_PER_STEP, photoIdsOf } from '@/lib/photo-answer';
import { LocalPhoto } from './local-photo';

interface ExecutionStepFieldProps {
    step: ChecklistStep;
    value: ExecutionValue | undefined;
    filled: boolean;
    /** Answered "compliant / non-compliant" rather than ticked. */
    conditional: boolean;
    /** Tell required and optional steps apart (only while validating a success). */
    distinguish: boolean;
    disabled: boolean;
    /** The files just uploaded, by evidence identifier. */
    files: Record<string, File>;
    onChange: (value: ExecutionValue) => void;
    onFiles: (files: File[]) => void;
    onRemovePhoto: (id: string) => void;
    problem: boolean;
    /** Given on a failure only: points this step out as the cause. */
    onToggleProblem?: () => void;
}

/** One checklist step of the validation form, as a card that turns green once filled in. */
export function ExecutionStepField({ step, value, filled, conditional, distinguish, disabled, files, onChange, onFiles, onRemovePhoto, problem, onToggleProblem }: ExecutionStepFieldProps) {
    const { t } = useTranslation();
    const id = `execution-${step.id}`;
    const requirementId = `${id}-requirement`;
    const field = { id, disabled, 'aria-required': distinguish && step.required, 'aria-describedby': distinguish ? requirementId : undefined };
    const isCheck = step.kind === 'CHECK' && !conditional;
    const failed = conditional && value === false;
    const photos = step.kind === 'PHOTO' ? photoIdsOf(value) : [];
    return <div className={cn('relative rounded-xl border bg-card p-3 transition-colors', isCheck && 'hover:border-primary/50', filled && !failed && !problem && 'border-emerald-500/40 bg-emerald-500/5', (failed || problem) && 'border-rose-500/40 bg-rose-500/5')}>
        <div className="flex items-center gap-3">
            {isCheck && <Checkbox {...field} className="relative z-10 size-5 rounded-md border-muted-foreground/50 data-[state=checked]:border-emerald-600 data-[state=checked]:bg-emerald-600 data-[state=checked]:text-white dark:data-[state=checked]:bg-emerald-600" checked={value === true} onCheckedChange={checked => onChange(checked === true)} />}
            {/* On a checkbox step the label is stretched over the card, so the whole card toggles it. */}
            {conditional
                ? <p id={`${id}-label`} className="min-w-0 flex-1 text-[15px] font-medium leading-snug">{step.label}</p>
                : <Label htmlFor={id} className={cn('min-w-0 flex-1 text-[15px] leading-snug', isCheck && 'cursor-pointer after:absolute after:inset-0')}>{step.label}</Label>}
            {distinguish && <span id={requirementId} className={cn('shrink-0 text-xs', step.required && !filled ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>
                {t(step.required ? 'execution.required' : 'execution.optional')}
            </span>}
            {filled && !isCheck && !conditional && <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
            {onToggleProblem && <Button type="button" variant="ghost" size="sm" disabled={disabled} aria-pressed={problem} aria-label={t('execution.flagProblem', { label: step.label })}
                className={cn('relative h-7 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground', problem && 'bg-rose-600 text-white hover:bg-rose-600 hover:text-white dark:hover:bg-rose-600')} onClick={onToggleProblem}>
                <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5" />
                {t(problem ? 'execution.problemFlagged' : 'execution.problemHere')}
            </Button>}
        </div>
        {conditional && <div role="group" aria-labelledby={`${id}-label`} aria-describedby={field['aria-describedby']} className="mt-2 grid grid-cols-2 gap-2">
            {([[true, 'execution.compliant', Check, 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-600 hover:text-white dark:bg-emerald-600 dark:hover:bg-emerald-600'], [false, 'execution.nonCompliant', X, 'border-rose-600 bg-rose-600 text-white hover:bg-rose-600 hover:text-white dark:bg-rose-600 dark:hover:bg-rose-600']] as const).map(([answer, label, Icon, active]) =>
                <Button key={label} type="button" variant="outline" disabled={disabled} aria-pressed={value === answer} className={cn('gap-2', value === answer && active)} onClick={() => onChange(answer)}>
                    <Icon aria-hidden="true" className="h-4 w-4" />
                    {t(label)}
                </Button>)}
        </div>}
        {photos.length > 0 && <ul className="mt-2 flex flex-wrap gap-2">
            {photos.map((photoId, index) => {
                const named = { label: step.label, number: index + 1 };
                return <li key={photoId} className="relative">
                    {files[photoId] && <LocalPhoto file={files[photoId]} alt={t('execution.photoPreview', named)} />}
                    <Button type="button" variant="secondary" size="icon" disabled={disabled} className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full border shadow-sm hover:bg-destructive hover:text-white" aria-label={t('execution.photoRemove', named)} onClick={() => onRemovePhoto(photoId)}>
                        <X aria-hidden="true" className="h-3 w-3" />
                    </Button>
                </li>;
            })}
        </ul>}
        {step.kind === 'PHOTO' ? photos.length < MAX_PHOTOS_PER_STEP && <div className="relative mt-2 flex items-center gap-3 rounded-lg border border-dashed p-3 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 hover:border-primary/60">
            <Camera aria-hidden="true" className="h-5 w-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
                <p className="text-sm font-medium">{t(photos.length ? 'execution.addAnotherPhoto' : 'execution.addPhoto')}</p>
                <p className="text-xs text-muted-foreground">{t('execution.photoLimit')}</p>
            </div>
            {/* Transparent but on top: keeps the native picker, keyboard access and drag and drop. */}
            <Input {...field} type="file" multiple accept="image/png,image/jpeg,image/webp" className="absolute inset-0 h-full cursor-pointer opacity-0" onChange={event => {
                onFiles(Array.from(event.target.files ?? []));
                // So that the same file can be picked again after being removed.
                event.target.value = '';
            }} />
        </div>
            : step.kind !== 'CHECK' && <Input {...field} type={step.kind === 'NUMBER' ? 'number' : 'text'} step={step.kind === 'NUMBER' ? 'any' : undefined} className={cn('mt-2 h-10', step.kind === 'NUMBER' && '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none')} maxLength={2000} value={String(value ?? '')} onChange={event => onChange(step.kind === 'NUMBER' && event.target.value !== '' ? Number(event.target.value) : event.target.value)} />}
    </div>;
}
