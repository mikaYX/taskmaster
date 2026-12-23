import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
    DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertTriangle } from 'lucide-react';
import type { BoardItem, TaskStatusValue } from '@/api/types';

interface AdminStatusDialogProps {
    item: BoardItem | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onConfirm: (data: { taskId: number; date: string; status: TaskStatusValue; comment?: string }) => void;
}

export function AdminStatusDialog({ item, open, onOpenChange, onConfirm }: AdminStatusDialogProps) {
    const { t } = useTranslation();
    const [status, setStatus] = useState<TaskStatusValue>(item?.status ?? 'RUNNING');
    const [comment, setComment] = useState('');

    if (!item) return null;

    const handleConfirm = () => {
        onConfirm({ taskId: item.taskId, date: item.instanceDate, status, comment: comment || undefined });
        setComment('');
        onOpenChange(false);
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-[400px]">
                <DialogHeader>
                    <DialogTitle>{t('adminStatus.title')}</DialogTitle>
                    <DialogDescription>
                        {item.taskName} — {item.instanceDate}
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-2">
                    {item.status === 'FAILED' && item.validation?.comment && (
                        <Alert variant="destructive">
                            <AlertTriangle className="h-4 w-4" />
                            <AlertTitle className="text-sm font-semibold mb-1">{t('adminStatus.previousFailure')}</AlertTitle>
                            <AlertDescription className="text-xs">{item.validation.comment}</AlertDescription>
                        </Alert>
                    )}
                    <div className="space-y-2">
                        <Label>{t('adminStatus.newStatus')}</Label>
                        <Select value={status} onValueChange={(v) => setStatus(v as TaskStatusValue)}>
                            <SelectTrigger>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="RUNNING">{t('taskBoard.statusRunning')}</SelectItem>
                                <SelectItem value="SUCCESS">{t('taskBoard.statusSuccess')}</SelectItem>
                                <SelectItem value="FAILED">{t('taskBoard.statusFailed')}</SelectItem>
                                <SelectItem value="MISSING">{t('taskBoard.statusMissing')}</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-2">
                        <Label>{t('adminStatus.comment')}</Label>
                        <Textarea
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                            placeholder={t('adminStatus.commentPlaceholder')}
                            rows={3}
                        />
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        {t('common.cancel')}
                    </Button>
                    <Button onClick={handleConfirm}>
                        {t('adminStatus.confirm')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
