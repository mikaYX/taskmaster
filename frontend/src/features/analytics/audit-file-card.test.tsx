import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyticsApi } from '@/api/analytics';
import { AuditFileCard } from './audit-file-card';

vi.mock('@/api/analytics', () => ({ analyticsApi: { exportAuditFile: vi.fn() } }));
vi.mock('@/hooks/use-sites', () => ({ useSites: () => ({ data: [{ id: 3, name: 'Nord' }] }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
afterEach(cleanup);

describe('AuditFileCard', () => {
    it('downloads the file of an explicit site over the last 30 days', async () => {
        render(<AuditFileCard />);
        fireEvent.click(screen.getByRole('button', { name: 'analytics.auditFile.download' }));
        await waitFor(() => expect(analyticsApi.exportAuditFile).toHaveBeenCalled());
        expect(vi.mocked(analyticsApi.exportAuditFile).mock.calls[0][0]).toMatchObject({ siteId: 3, lang: 'fr' });
    });
});
