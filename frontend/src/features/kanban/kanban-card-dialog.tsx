import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DateInput } from '@/components/ui/date-input';
import type { CardFields, KanbanCard } from '@/api/kanban';
import type { TodoPerson, TodoPriority } from '@/api/types';
import { PRIORITY_VALUES } from '../todos/todo-priority';

/** Radix selects cannot hold an empty value. */
const NOBODY = 'nobody';

interface Props {
    card: KanbanCard | null;
    members: TodoPerson[];
    saving?: boolean;
    onSave: (id: number, fields: Partial<CardFields>) => void;
    onClose: () => void;
}

export function KanbanCardDialog({ card, ...props }: Props) {
    if (!card) return null;
    // Keyed so the form starts from the card being edited, without syncing state in an effect.
    return <CardForm key={card.id} card={card} {...props} />;
}

function CardForm({ card, members, saving = false, onSave, onClose }: Omit<Props, 'card'> & { card: KanbanCard }) {
    const { t } = useTranslation();
    const [title, setTitle] = useState(card.title);
    const [description, setDescription] = useState(card.description ?? '');
    const [priority, setPriority] = useState<TodoPriority>(card.priority);
    const [dueDate, setDueDate] = useState(card.dueDate ? card.dueDate.slice(0, 10) : '');
    const [assigneeId, setAssigneeId] = useState(card.assigneeId === null ? NOBODY : String(card.assigneeId));

    const canSave = title.trim().length > 0 && !saving;
    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (!canSave) return;
        const fields: Partial<CardFields> = {};
        if (title.trim() !== card.title) fields.title = title.trim();
        if (description.trim() !== (card.description ?? '')) fields.description = description.trim() || null;
        if (priority !== card.priority) fields.priority = priority;
        if (dueDate !== (card.dueDate ? card.dueDate.slice(0, 10) : '')) fields.dueDate = dueDate || null;
        const nextAssignee = assigneeId === NOBODY ? null : Number(assigneeId);
        if (nextAssignee !== card.assigneeId) fields.assigneeId = nextAssignee;
        if (Object.keys(fields).length === 0) onClose();
        else onSave(card.id, fields);
    };

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[460px]">
                <form onSubmit={submit} className="space-y-4">
                    <DialogHeader>
                        <DialogTitle>{t('kanban.card.dialogTitle')}</DialogTitle>
                        <DialogDescription>{t('kanban.card.dialogDescription')}</DialogDescription>
                    </DialogHeader>

                    <div className="space-y-2">
                        <Label htmlFor="kanban-card-title">{t('kanban.card.titleField')}</Label>
                        <Input id="kanban-card-title" value={title} maxLength={255} autoFocus onChange={(e) => setTitle(e.target.value)} />
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="kanban-card-description">{t('kanban.card.descriptionField')}</Label>
                        <Textarea
                            id="kanban-card-description"
                            value={description}
                            maxLength={5000}
                            rows={4}
                            onChange={(e) => setDescription(e.target.value)}
                        />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor="kanban-card-priority">{t('kanban.card.priorityField')}</Label>
                            <Select value={priority} onValueChange={(value) => setPriority(value as TodoPriority)}>
                                <SelectTrigger id="kanban-card-priority" className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {PRIORITY_VALUES.map((value) => (
                                        <SelectItem key={value} value={value}>
                                            {t(`todos.priorities.${value}`)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="kanban-card-due">{t('kanban.card.dueField')}</Label>
                            <DateInput id="kanban-card-due" value={dueDate} onChange={setDueDate} />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="kanban-card-assignee">{t('kanban.card.assigneeField')}</Label>
                        <Select value={assigneeId} onValueChange={setAssigneeId}>
                            <SelectTrigger id="kanban-card-assignee" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={NOBODY}>{t('kanban.card.nobody')}</SelectItem>
                                {members.map((member) => (
                                    <SelectItem key={member.id} value={String(member.id)}>
                                        {member.fullname || member.username}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={onClose}>
                            {t('common.cancel')}
                        </Button>
                        <Button type="submit" disabled={!canSave}>
                            {saving ? t('common.saving') : t('common.save')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
