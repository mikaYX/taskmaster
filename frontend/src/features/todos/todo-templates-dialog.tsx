import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { TodoPriority, TodoTemplate } from '@/api/todos';
import type { UserSite } from '@/api/types';
import { getErrorMessage } from '@/api/http';
import { useDeleteTodoTemplate, useSaveTodoTemplate, useTodoTemplates } from '@/hooks/use-todos';
import { PRIORITY_VALUES } from './todo-priority';

/** Same limits as the server. */
const MAX_SUBTASKS = 50;
const MAX_TITLE = 255;

interface TodoTemplatesDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Managers may share a template with a whole site, and change the shared ones. */
    canShare: boolean;
    sites: UserSite[];
    defaultSiteId: number | null;
    onUse: (template: TodoTemplate) => void;
}

/** Ready-made checklists: using one fills the creation form of the page. */
export function TodoTemplatesDialog({ open, onOpenChange, ...props }: TodoTemplatesDialogProps) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            {/* Mounted with the dialog, so it always opens on the list. */}
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">{open && <Templates {...props} />}</DialogContent>
        </Dialog>
    );
}

function Templates({ canShare, sites, defaultSiteId, onUse }: Omit<TodoTemplatesDialogProps, 'open' | 'onOpenChange'>) {
    const { t } = useTranslation();
    const templates = useTodoTemplates(true);
    const remove = useDeleteTodoTemplate();
    const [editing, setEditing] = useState<TodoTemplate | 'new' | null>(null);
    const [confirmId, setConfirmId] = useState<number | null>(null);

    if (editing !== null) {
        return (
            <TemplateForm
                template={editing === 'new' ? null : editing}
                canShare={canShare}
                sites={sites}
                defaultSiteId={defaultSiteId}
                onDone={() => setEditing(null)}
            />
        );
    }

    const items = templates.data ?? [];
    const audience = (template: TodoTemplate) =>
        template.scope === 'PRIVATE'
            ? t('todos.templates.onlyMe')
            : t('todos.templates.forSite', { site: template.site?.name ?? '' });

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t('todos.templates.title')}</DialogTitle>
                <DialogDescription>{t('todos.templates.description')}</DialogDescription>
            </DialogHeader>

            {templates.isLoading ? (
                <div className="flex justify-center py-8">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
            ) : templates.isError ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{t('todos.templates.loadFailed')}</p>
            ) : items.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{t('todos.templates.empty')}</p>
            ) : (
                <ul className="divide-y">
                    {items.map((template) => (
                        <li key={template.id} className="flex items-center justify-between gap-3 py-2.5">
                            <span className="min-w-0 text-sm">
                                <span className="block truncate font-medium">{template.title}</span>
                                <span className="block text-xs text-muted-foreground">
                                    {t('todos.templates.subtaskCount', { count: template.subtasks.length })}, {audience(template)}
                                </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                                {confirmId === template.id ? (
                                    <>
                                        <Button
                                            size="sm"
                                            variant="destructive"
                                            className="h-8 text-xs"
                                            autoFocus
                                            disabled={remove.isPending}
                                            onClick={() =>
                                                remove.mutate(template.id, {
                                                    onError: (error) => toast.error(getErrorMessage(error, t('todos.templates.deleteFailed'))),
                                                    onSettled: () => setConfirmId(null),
                                                })
                                            }
                                        >
                                            {t('common.delete')}
                                        </Button>
                                        <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setConfirmId(null)}>
                                            {t('common.cancel')}
                                        </Button>
                                    </>
                                ) : (
                                    <>
                                        <Button
                                            size="sm"
                                            className="h-8 text-xs"
                                            aria-label={t('todos.templates.useNamed', { title: template.title })}
                                            onClick={() => onUse(template)}
                                        >
                                            {t('todos.templates.use')}
                                        </Button>
                                        {(template.scope === 'PRIVATE' || canShare) && (
                                            <>
                                                <Button
                                                    size="icon"
                                                    variant="ghost"
                                                    className="h-8 w-8 text-muted-foreground hover:text-primary"
                                                    aria-label={t('todos.templates.editNamed', { title: template.title })}
                                                    onClick={() => setEditing(template)}
                                                >
                                                    <Pencil className="h-4 w-4" />
                                                </Button>
                                                <Button
                                                    size="icon"
                                                    variant="ghost"
                                                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                                    aria-label={t('todos.templates.deleteNamed', { title: template.title })}
                                                    onClick={() => setConfirmId(template.id)}
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </>
                                        )}
                                    </>
                                )}
                            </span>
                        </li>
                    ))}
                </ul>
            )}

            <DialogFooter>
                <Button variant="outline" className="gap-2" onClick={() => setEditing('new')}>
                    <Plus className="h-4 w-4" />
                    {t('todos.templates.create')}
                </Button>
            </DialogFooter>
        </>
    );
}

function TemplateForm({
    template,
    canShare,
    sites,
    defaultSiteId,
    onDone,
}: {
    template: TodoTemplate | null;
    canShare: boolean;
    sites: UserSite[];
    defaultSiteId: number | null;
    onDone: () => void;
}) {
    const { t } = useTranslation();
    const save = useSaveTodoTemplate();
    const [title, setTitle] = useState(template?.title ?? '');
    const [notes, setNotes] = useState(template?.description ?? '');
    const [priority, setPriority] = useState<TodoPriority>(template?.priority ?? 'NORMAL');
    const [lines, setLines] = useState(template?.subtasks.join('\n') ?? '');
    /** "me", or the id of the site it is shared with. */
    const [audience, setAudience] = useState(template?.scope === 'COLLECTIVE' ? String(template.siteId) : 'me');

    const subtasks = lines
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    const problem =
        subtasks.length > MAX_SUBTASKS
            ? t('todos.templates.tooMany', { max: MAX_SUBTASKS })
            : subtasks.some((line) => line.length > MAX_TITLE)
              ? t('todos.templates.lineTooLong', { max: MAX_TITLE })
              : null;

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!title.trim() || problem || save.isPending) return;
        const shared = audience !== 'me';
        save.mutate(
            {
                id: template?.id ?? null,
                dto: {
                    title: title.trim(),
                    description: notes.trim(),
                    priority,
                    subtasks,
                    scope: shared ? 'COLLECTIVE' : 'PRIVATE',
                    siteId: shared ? Number(audience) : (template?.siteId ?? defaultSiteId ?? undefined),
                },
            },
            {
                onSuccess: onDone,
                onError: (error) => toast.error(getErrorMessage(error, t('todos.templates.saveFailed'))),
            },
        );
    };

    return (
        <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
                <DialogTitle>{t(template ? 'todos.templates.editTitle' : 'todos.templates.create')}</DialogTitle>
                <DialogDescription>{t('todos.templates.formDescription')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
                <Label htmlFor="template-title">{t('todos.dialog.titleField')}</Label>
                <Input
                    id="template-title"
                    autoFocus
                    value={title}
                    maxLength={MAX_TITLE}
                    placeholder={t('todos.templates.titlePlaceholder')}
                    onChange={(e) => setTitle(e.target.value)}
                />
            </div>
            <div className="space-y-2">
                <Label htmlFor="template-lines">{t('todos.options.subtasks')}</Label>
                <Textarea
                    id="template-lines"
                    rows={7}
                    value={lines}
                    aria-describedby="template-lines-help"
                    aria-invalid={problem !== null}
                    onChange={(e) => setLines(e.target.value)}
                />
                <p id="template-lines-help" className={problem ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                    {problem ?? t('todos.templates.linesHelp')}
                </p>
            </div>
            <div className="space-y-2">
                <Label htmlFor="template-notes">{t('todos.dialog.notes')}</Label>
                <Textarea id="template-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                    <Label htmlFor="template-priority">{t('todos.dialog.priority')}</Label>
                    <Select value={priority} onValueChange={(v) => setPriority(v as TodoPriority)}>
                        <SelectTrigger id="template-priority" className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {PRIORITY_VALUES.map((value) => (
                                <SelectItem key={value} value={value}>{t(`todos.priorities.${value}`)}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {canShare && sites.length > 0 && (
                    <div className="space-y-2">
                        <Label htmlFor="template-audience">{t('todos.templates.audience')}</Label>
                        <Select value={audience} onValueChange={setAudience}>
                            <SelectTrigger id="template-audience" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="me">{t('todos.templates.onlyMe')}</SelectItem>
                                {sites.map((site) => (
                                    <SelectItem key={site.siteId} value={String(site.siteId)}>
                                        {t('todos.templates.forSite', { site: site.siteName })}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                )}
            </div>
            <DialogFooter>
                <Button type="button" variant="ghost" onClick={onDone}>{t('common.cancel')}</Button>
                <Button type="submit" disabled={!title.trim() || problem !== null || save.isPending}>
                    {save.isPending ? t('common.saving') : t('common.save')}
                </Button>
            </DialogFooter>
        </form>
    );
}
