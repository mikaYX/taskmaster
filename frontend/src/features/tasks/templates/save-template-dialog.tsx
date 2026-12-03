import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { getErrorMessage } from '@/api/http';
import { taskTemplatesApi } from '@/api/task-templates';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function SaveTemplateDialog({ task, onClose }: { task: { id: number; name: string }; onClose: () => void }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [name, setName] = useState(task.name);
    const save = useMutation({
        mutationFn: () => taskTemplatesApi.create({ taskId: task.id, name: name.trim() }),
        onSuccess: async () => {
            await client.invalidateQueries({ queryKey: ['task-templates'] });
            toast.success(t('taskTemplates.saved'));
            onClose();
        },
        onError: error => toast.error(getErrorMessage(error, t('taskTemplates.saveFailed'))),
    });

    return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle>{t('taskTemplates.saveTitle')}</DialogTitle>
                <DialogDescription>{t('taskTemplates.notCopied')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
                <Label htmlFor="template-name">{t('taskTemplates.name')}</Label>
                <Input id="template-name" maxLength={255} value={name} disabled={save.isPending} onChange={event => setName(event.target.value)} />
            </div>
            <DialogFooter>
                <Button variant="outline" disabled={save.isPending} onClick={onClose}>{t('common.cancel')}</Button>
                <Button disabled={save.isPending || name.trim().length < 3} onClick={() => save.mutate()}>{t('taskTemplates.save')}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
