import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ErrorBoundary } from './error-boundary';

/**
 * Boundary of a page: opening another page is enough to leave the error behind.
 * `context` is the translation key of the page's name.
 */
export function PageErrorBoundary({ context, children }: { context: string; children: ReactNode }) {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  return (
    <ErrorBoundary variant="section" context={t(context)} resetKey={pathname}>
      {children}
    </ErrorBoundary>
  );
}
