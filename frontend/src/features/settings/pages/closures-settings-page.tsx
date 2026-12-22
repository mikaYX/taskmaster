import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
import { CalendarOff, CalendarX2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import type { Closure } from '@/api/closures';
import { useClosures, useCreateClosure, useRemoveClosure, useUpdateClosure } from '@/hooks/use-closures';
import { useGroups } from '@/hooks/use-groups';
import { useSites } from '@/hooks/use-sites';
import { closureLength, formatClosureDates } from '@/lib/closure-dates';
import { useAuthStore } from '@/stores/auth-store';
import { SettingsSection } from '../components/settings-section';

const STATES = ['current', 'upcoming', 'past'] as const;
const MAX_DAYS = 366;

/** Days gone by stay closed. On its first day a closure can still be moved or deleted whole. */
const hasPastDays = (closure: Closure) => closure.startDate < closure.today;

export function ClosuresSettingsPage() {
    const { t } = useTranslation();
    const { data: closures = [], isLoading, isError, refetch } = useClosures();
    /** 'new', the closure being edited, or null when the dialog is closed. */
    const [editing, setEditing] = useState<Closure | 'new' | null>(null);
    const [removing, setRemoving] = useState<Closure | null>(null);

    return (
        <SettingsSection
            icon={CalendarOff}
            title={t('closures.title')}
            description={t('closures.hint')}
            action={
                <Button size="sm" onClick={() => setEditing('new')}>
                    <Plus className="h-4 w-4" />
                    {/* Icon only on a phone: the full label would cover the title. */}
                    <span className="sr-only sm:not-sr-only">{t('closures.add')}</span>
                </Button>
            }
        >
            {isLoading ? (
                <Skeleton className="h-24 w-full" />
            ) : isError ? (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                    <p>{t('closures.loadFailed')}</p>
                    <Button variant="outline" size="sm" onClick={() => void refetch()}>
                        {t('closures.retry')}
                    </Button>
                </div>
            ) : closures.length === 0 ? (
                <div className="py-6 text-center">
                    <p className="font-medium">{t('closures.empty')}</p>
                    <p className="text-sm text-muted-foreground">{t('closures.emptyHint')}</p>
                </div>
            ) : (
                STATES.map((state) => {
                    const rows = closures.filter((closure) => closure.state === state);
                    if (state === 'past') rows.reverse();
                    return (
                        rows.length > 0 && (
                            <section key={state} aria-label={t(`closures.state.${state}`)} className="space-y-1">
                                <h4 className="text-sm font-medium text-muted-foreground">{t(`closures.state.${state}`)}</h4>
                                <ul className="divide-y">
                                    {rows.map((closure) => (
                                        <ClosureRow
                                            key={closure.id}
                                            closure={closure}
                                            onEdit={() => setEditing(closure)}
                                            onRemove={() => setRemoving(closure)}
                                        />
                                    ))}
                                </ul>
                            </section>
                        )
                    );
                })
            )}

            <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
                <DialogContent className="sm:max-w-md">
                    {editing && <ClosureForm closure={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
                </DialogContent>
            </Dialog>
            <RemoveDialog closure={removing} onClose={() => setRemoving(null)} />
        </SettingsSection>
    );
}

function ClosureRow({ closure, onEdit, onRemove }: { closure: Closure; onEdit: () => void; onRemove: () => void }) {
    const { t } = useTranslation();
    const { label, state } = closure;
    const place = closure.group ? `${closure.group.name} (${closure.group.siteName})` : (closure.site?.name ?? t('closures.allSites'));
    const ends = hasPastDays(closure);
    const removeLabel = ends ? t('closures.end', { label }) : t('closures.delete', { label });
    const RemoveIcon = ends ? CalendarX2 : Trash2;

    return (
        <li className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-medium">{label}</span>
                    <Badge variant="outline">{place}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                    {formatClosureDates(closure)} ({t('closures.days', { count: closureLength(closure) })})
                </p>
            </div>
            {closure.canManage && (
                <div className="flex shrink-0">
                    <Button variant="ghost" size="icon" aria-label={t('closures.edit', { label })} onClick={onEdit}>
                        <Pencil className="h-4 w-4" />
                    </Button>
                    {state !== 'past' && (
                        <Button variant="ghost" size="icon" aria-label={removeLabel} title={removeLabel} onClick={onRemove}>
                            <RemoveIcon className="h-4 w-4" />
                        </Button>
                    )}
                </div>
            )}
        </li>
    );
}

type Scope = 'all' | 'site' | 'team';

function ClosureForm({ closure, onClose }: { closure: Closure | null; onClose: () => void }) {
    const { t } = useTranslation();
    const isAdmin = useAuthStore((s) => s.role) === 'SUPER_ADMIN';
    const { data: sites = [] } = useSites();
    const { data: teams = [] } = useGroups(closure === null, true);
    const create = useCreateClosure();
    const update = useUpdateClosure();

    const [label, setLabel] = useState(closure?.label ?? '');
    const [startDate, setStartDate] = useState(closure?.startDate ?? '');
    const [endDate, setEndDate] = useState(closure?.endDate ?? '');
    const [scope, setScope] = useState<Scope>(isAdmin ? 'all' : 'team');
    const [siteId, setSiteId] = useState('');
    const [groupId, setGroupId] = useState('');

    const today = closure?.today ?? format(new Date(), 'yyyy-MM-dd');
    const isPast = closure?.state === 'past';
    const hasBegun = closure !== null && hasPastDays(closure);
    const datesChanged = startDate !== (closure?.startDate ?? '') || endDate !== (closure?.endDate ?? '');

    const problem = (() => {
        if (!datesChanged || !startDate || !endDate) return null;
        if (endDate < startDate) return t('closures.form.badRange');
        if (!hasBegun && startDate < today) return t('closures.form.badStart');
        if (endDate < today) return t('closures.form.badEnd');
        return closureLength({ startDate, endDate }) > MAX_DAYS ? t('closures.form.tooLong') : null;
    })();
    const hasScope = closure !== null || scope === 'all' || (scope === 'site' ? siteId !== '' : groupId !== '');
    const saving = create.isPending || update.isPending;
    const canSave = label.trim() !== '' && startDate !== '' && endDate !== '' && !problem && hasScope && !saving;

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!canSave) return;
        try {
            if (closure) {
                await update.mutateAsync({ id: closure.id, dto: { label: label.trim(), ...(datesChanged && { startDate, endDate }) } });
            } else {
                await create.mutateAsync({
                    label: label.trim(),
                    startDate,
                    endDate,
                    siteId: scope === 'site' ? Number(siteId) : undefined,
                    groupId: scope === 'team' ? Number(groupId) : undefined,
                });
            }
            toast.success(t(closure ? 'closures.updated' : 'closures.created'));
            onClose();
        } catch {
            toast.error(t('closures.saveFailed'));
        }
    };

    return (
        <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
                <DialogTitle>{t(closure ? 'closures.form.edit' : 'closures.form.create')}</DialogTitle>
                <DialogDescription>
                    {t(isPast ? 'closures.form.pastHint' : hasBegun ? 'closures.form.begunHint' : 'closures.form.description')}
                </DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
                <Label htmlFor="closure-label">{t('closures.form.label')}</Label>
                <Input
                    id="closure-label"
                    value={label}
                    maxLength={255}
                    autoFocus
                    placeholder={t('closures.form.labelPlaceholder')}
                    onChange={(event) => setLabel(event.target.value)}
                />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                    <Label htmlFor="closure-start">{t('closures.form.start')}</Label>
                    <DateInput
                        id="closure-start"
                        value={startDate}
                        disabled={hasBegun}
                        clearable={false}
                        onChange={(value) => {
                            setStartDate(value);
                            if (!endDate || endDate < value) setEndDate(value);
                        }}
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="closure-end">{t('closures.form.last')}</Label>
                    <DateInput id="closure-end" value={endDate} disabled={isPast} clearable={false} onChange={setEndDate} />
                </div>
            </div>
            {problem && (
                <p role="alert" className="text-sm text-destructive">
                    {problem}
                </p>
            )}

            {closure === null && (
                <>
                    {isAdmin && (
                        <div className="space-y-2">
                            <Label htmlFor="closure-scope">{t('closures.form.scope')}</Label>
                            <Select value={scope} onValueChange={(value) => setScope(value as Scope)}>
                                <SelectTrigger id="closure-scope" className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">{t('closures.form.scopeAll')}</SelectItem>
                                    <SelectItem value="site">{t('closures.form.scopeSite')}</SelectItem>
                                    <SelectItem value="team">{t('closures.form.scopeTeam')}</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                    {scope === 'site' && (
                        <Picker
                            id="closure-site"
                            label={t('closures.form.site')}
                            value={siteId}
                            onChange={setSiteId}
                            options={sites.map((site) => ({ id: site.id, name: site.name }))}
                        />
                    )}
                    {scope === 'team' &&
                        (teams.length === 0 ? (
                            <p className="text-sm text-muted-foreground">{t('closures.form.noTeam')}</p>
                        ) : (
                            <div className="space-y-2">
                                <Picker
                                    id="closure-team"
                                    label={t('closures.form.team')}
                                    value={groupId}
                                    onChange={setGroupId}
                                    options={teams.map((team) => ({
                                        id: team.id,
                                        name: team.site ? `${team.name} (${team.site.name})` : team.name,
                                    }))}
                                />
                                <p className="text-xs text-muted-foreground">{t('closures.form.teamHint')}</p>
                            </div>
                        ))}
                </>
            )}

            <DialogFooter>
                <Button type="button" variant="ghost" onClick={onClose}>
                    {t('common.cancel')}
                </Button>
                <Button type="submit" disabled={!canSave}>
                    {saving ? t('common.saving') : t(closure ? 'closures.form.save' : 'closures.add')}
                </Button>
            </DialogFooter>
        </form>
    );
}

function Picker(props: { id: string; label: string; value: string; onChange: (value: string) => void; options: { id: number; name: string }[] }) {
    return (
        <div className="space-y-2">
            <Label htmlFor={props.id}>{props.label}</Label>
            <Select value={props.value} onValueChange={props.onChange}>
                <SelectTrigger id={props.id} className="w-full">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {props.options.map((option) => (
                        <SelectItem key={option.id} value={String(option.id)}>
                            {option.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}

function RemoveDialog({ closure, onClose }: { closure: Closure | null; onClose: () => void }) {
    const { t } = useTranslation();
    const remove = useRemoveClosure();
    const ends = closure !== null && hasPastDays(closure);

    const confirm = async () => {
        if (!closure) return;
        try {
            const { ended } = await remove.mutateAsync(closure.id);
            toast.success(t(ended ? 'closures.ended' : 'closures.deleted'));
        } catch {
            toast.error(t('closures.deleteFailed'));
        }
    };

    return (
        <AlertDialog open={closure !== null} onOpenChange={(open) => !open && onClose()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t(ends ? 'closures.endTitle' : 'closures.deleteTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>{t(ends ? 'closures.endBody' : 'closures.deleteBody')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => void confirm()}>{t(ends ? 'closures.endAction' : 'closures.deleteAction')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
