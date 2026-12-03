import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { taskTemplatesApi } from '@/api/task-templates';
import { TaskTemplatesPage } from './templates-page';

vi.mock('@/api/task-templates', () => ({
    taskTemplatesApi: {
        findAll: vi.fn(async () => [{ id: 4, name: 'Ronde', taskName: 'Ronde du soir', description: 'd', periodicity: 'daily', checklistSteps: 0, hasProcedure: false, createdByName: 'a', canManage: false }]),
        deploy: vi.fn(async () => ({ created: 2 })),
    },
}));
vi.mock('@/hooks/use-sites', () => ({ useSites: () => ({ data: [{ id: 1, name: 'Nord' }, { id: 2, name: 'Sud' }] }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
afterEach(cleanup);

describe('TaskTemplatesPage', () => {
    it('deploys a template to the chosen sites', async () => {
        render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><TaskTemplatesPage /></MemoryRouter></QueryClientProvider>);
        fireEvent.click(await screen.findByRole('button', { name: 'taskTemplates.deploy' }));
        expect(screen.queryByRole('button', { name: 'taskTemplates.delete' })).toBeNull();
        fireEvent.click(screen.getByRole('checkbox', { name: 'taskTemplates.allSites' }));
        const buttons = screen.getAllByRole('button', { name: 'taskTemplates.deploy' });
        fireEvent.click(buttons[buttons.length - 1]);
        await waitFor(() => expect(taskTemplatesApi.deploy).toHaveBeenCalledWith(4, expect.objectContaining({ siteIds: [1, 2] })));
    });
});
