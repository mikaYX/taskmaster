import { MapPinOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useAuthStore } from '@/stores';

/** Tasks belong to a site: an account without one sees none, and is told why. */
export function NoSiteNotice() {
    const { t } = useTranslation();
    const { isAuthenticated, role, sites } = useAuthStore();
    if (!isAuthenticated || role === 'SUPER_ADMIN' || role === 'GUEST' || sites.length > 0) return null;

    return (
        <Alert className="mb-4">
            <MapPinOff className="h-4 w-4" />
            <AlertTitle>{t('sites.none.title')}</AlertTitle>
            <AlertDescription>{t('sites.none.description')}</AlertDescription>
        </Alert>
    );
}
