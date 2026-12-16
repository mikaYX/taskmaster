import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface FormDialogContentProps {
    /** Avatar or icon beside the title. */
    leading: ReactNode;
    title: string;
    description: string;
    children: ReactNode;
}

/** Wide dialog whose title and buttons stay in place while the form scrolls. */
export function FormDialogContent({ leading, title, description, children }: FormDialogContentProps) {
    return (
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
            <DialogHeader className="flex-row items-center gap-3 border-b px-6 py-4 text-left">
                {leading}
                <div className="min-w-0 space-y-1 pr-6">
                    <DialogTitle className="truncate leading-tight">{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </div>
            </DialogHeader>
            {children}
        </DialogContent>
    );
}

interface FormDialogFooterProps {
    onCancel: () => void;
    submitLabel: string;
    pending: boolean;
}

export function FormDialogFooter({ onCancel, submitLabel, pending }: FormDialogFooterProps) {
    const { t } = useTranslation();
    return (
        <div className="flex shrink-0 justify-end gap-2 border-t bg-muted/30 px-6 py-3">
            <Button type="button" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={pending}>{pending ? t('common.saving') : submitLabel}</Button>
        </div>
    );
}
