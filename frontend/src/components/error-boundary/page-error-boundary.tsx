import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ErrorBoundary } from './error-boundary';

/** Boundary of a page: opening another page is enough to leave the error behind. */
export function PageErrorBoundary({ context, children }: { context: string; children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary variant="section" context={context} resetKey={pathname}>
      {children}
    </ErrorBoundary>
  );
}
