/**
 * Opens every list and every settings page while the server is failing: each must say
 * so and offer to try again, never show an empty list or a form filled with defaults.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/theme-provider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAuthStore } from '@/stores/auth-store';
import { TasksPage } from '@/features/tasks';
import { TasksArchivePage } from '@/features/tasks/pages/tasks-archive-page';
import { UsersList } from '@/features/users/users-page';
import { GroupsList } from '@/features/groups/groups-page';
import { KanbanPage } from '@/features/kanban/kanban-page';
import { TodosPage } from '@/features/todos/todos-page';
import { AnalyticsPage } from '@/features/analytics';
import { AuditLogPage } from '@/features/admin/pages/audit-log-page';
import { ApiKeysSettingsPage } from '@/features/settings/pages/api-keys-settings-page';
import { AuthSettingsPage } from '@/features/settings/pages/auth-settings-page';
import { BackupSettingsPage } from '@/features/settings/pages/backup-settings-page';
import { EmailSettingsPage } from '@/features/settings/pages/email-settings-page';
import { ExportSettingsPage } from '@/features/settings/pages/export-settings-page';
import { GeneralSettingsPage } from '@/features/settings/pages/general-settings-page';
import { NotificationsSettingsPage } from '@/features/settings/pages/notifications-settings-page';
import { PersonalizationSettingsPage } from '@/features/settings/pages/personalization-settings-page';
import { SchedulerSettingsPage } from '@/features/settings/pages/scheduler-settings-page';
import { SitesSettingsPage } from '@/features/settings/pages/sites-settings-page';
import { TodoNotificationsSettingsPage } from '@/features/settings/pages/todo-notifications-settings-page';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }) }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const server = vi.fn<(url: string) => Response>();

function open(Page: ComponentType) {
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <ThemeProvider><MemoryRouter><TooltipProvider><Page /></TooltipProvider></MemoryRouter></ThemeProvider>
        </QueryClientProvider>,
    );
}

describe('pages opened while the server is failing', () => {
    beforeEach(() => {
        localStorage.clear();
        useAuthStore.setState({ isAuthenticated: true, isLoading: false, userId: 1, role: 'SUPER_ADMIN', sites: [], groups: [], permissions: [] });
        // The two optional pages stay enabled, otherwise they send back to the board.
        server.mockImplementation(url => url.includes('/settings/public/branding')
            ? json(200, { 'addons.kanban.enabled': true, 'addons.todolist.enabled': true })
            : json(500, { message: 'down' }));
        vi.stubGlobal('fetch', vi.fn(async (url: string) => server(String(url))));
        vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
        vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        useAuthStore.getState().clearSession();
    });

    it.each<[string, ComponentType]>([
        ['tasks', TasksPage], ['archive', TasksArchivePage], ['users', UsersList], ['groups', GroupsList],
        ['kanban', KanbanPage], ['todos', TodosPage], ['analytics', AnalyticsPage], ['audit log', AuditLogPage],
        ['sites', SitesSettingsPage], ['API keys', ApiKeysSettingsPage], ['channels', NotificationsSettingsPage],
    ])('%s: says so and tries again', async (_name, Page) => {
        open(Page);
        const [retry] = await screen.findAllByRole('button', { name: 'Try again' });
        const calls = vi.mocked(fetch).mock.calls.length;
        fireEvent.click(retry);
        await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(calls));
    });

    it.each<[string, ComponentType]>([
        ['general', GeneralSettingsPage], ['login', AuthSettingsPage], ['e-mail', EmailSettingsPage],
        ['appearance', PersonalizationSettingsPage], ['scheduler', SchedulerSettingsPage], ['exports', ExportSettingsPage],
        ['backups', BackupSettingsPage], ['todo channels', TodoNotificationsSettingsPage],
    ])('%s settings: nothing can be saved', async (_name, Page) => {
        open(Page);
        await screen.findByRole('button', { name: 'Try again' });
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(screen.queryAllByRole('switch')).toHaveLength(0);
    });

    it('keeps the exports open to a role that may not read the settings', async () => {
        server.mockImplementation(() => json(403, { message: 'Forbidden' }));
        open(ExportSettingsPage);
        await waitFor(() => expect(screen.getAllByRole('button').length).toBeGreaterThan(1));
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    });
});
