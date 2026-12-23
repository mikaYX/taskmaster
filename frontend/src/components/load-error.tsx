import { useTranslation } from 'react-i18next';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface LoadErrorProps {
    onRetry: () => unknown;
    retrying?: boolean;
    className?: string;
}

/** Takes the place of data that could not be read: an outage must not look like an empty list. */
export function LoadError({ onRetry, retrying = false, className }: LoadErrorProps) {
    const { t } = useTranslation();
    return (
        <div role="alert" className={cn('flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive', className)}>
            <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
            <p className="min-w-0 flex-1">{t('common.errorLoading')}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void onRetry()} disabled={retrying}>
                {t('common.tryAgain')}
            </Button>
        </div>
    );
}
