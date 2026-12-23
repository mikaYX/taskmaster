import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';
import { ApiError } from '@/api/http';
import { EditTaskPage } from './edit-task-page';

const api = vi.hoisted(() => ({
    getById: vi.fn(), update: vi.fn(), uploadProcedure: vi.fn(),
    getTaskNotifications: vi.fn(), saveTaskNotifications: vi.fn(), getChannels: vi.fn(),
    getEscalation: vi.fn(), saveEscalation: vi.fn(),
    taskValidation: vi.fn(), saveTaskValidation: vi.fn(),
    getSettings: vi.fn(),
    assignUsers: vi.fn(), unassignUsers: vi.fn(), assignGroups: vi.fn(), unassignGroups: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/api/tasks', () => ({
    tasksApi: {
        getById: api.getById, update: api.update, uploadProcedure: api.uploadProcedure,
        assignUsers: api.assignUsers, unassignUsers: api.unassignUsers, assignGroups: api.assignGroups, unassignGroups: api.unassignGroups,
    },
}));
vi.mock('@/api/notifications', () => ({
    notificationsApi: { getChannels: api.getChannels, getTaskNotifications: api.getTaskNotifications, saveTaskNotifications: api.saveTaskNotifications },
    escalationApi: { get: api.getEscalation, save: api.saveEscalation },
}));
vi.mock('@/api/corrective-actions', () => ({ correctiveActionsApi: { taskValidation: api.taskValidation, saveTaskValidation: api.saveTaskValidation } }));
vi.mock('@/api/settings', () => ({ settingsApi: { getAll: api.getSettings, getEmailConfigStatus: async () => ({}) } }));
vi.mock('@/stores/auth-store', () => ({ useIsAuthenticated: () => true, useIsSuperAdmin: () => false }));
vi.mock('@/api/users', () => ({ usersApi: { getAll: async () => [] } }));
vi.mock('@/api/groups', () => ({ groupsApi: { getAll: async () => [] } }));
vi.mock('./wizard/steps/step-definition', async () => {
    const { useFormContext } = await import('react-hook-form');
    return {
        StepDefinition: () => {
            const { register, setValue } = useFormContext();
            return <><button type="button" onClick={() => setValue('startDate', new Date(2090, 10, 3))}>pick 3 November</button><button type="button" onClick={() => { setValue('periodicity', 'custom'); setValue('customRuleType', 'every_x_days'); }}>make it custom</button><input aria-label="name" {...register('name')} /><input aria-label="interval" type="number" {...register('interval', { setValueAs: (value: string) => (value ? Number(value) : undefined) })} /></>;
        },
    };
});
vi.mock('./wizard/steps/step-scheduling', () => ({ StepScheduling: () => null }));
vi.mock('./wizard/steps/step-assignment', async () => {
    const { useFormContext } = await import('react-hook-form');
    return {
        StepAssignment: () => {
            const { setValue } = useFormContext();
            return <button type="button" onClick={() => setValue('userIds', [3])}>give it to person 3</button>;
        },
    };
});

const task = {
    id: 1, name: 'Ronde', description: 'Tour du site', priority: 'MEDIUM', periodicity: 'daily',
    startDate: '2026-10-27', rrule: 'FREQ=DAILY;INTERVAL=3', recurrenceMode: 'FROM_COMPLETION',
    useGlobalWindowDefaults: true, skipWeekends: false, skipHolidays: false, timezone: 'Europe/Paris',
    assignedUserIds: [], assignedGroupIds: [], executionChecklist: [],
};
const channelRow = { channelId: 1, notifyOnFailed: true, notifyOnMissing: true, notifyOnReminder: false, reminderOffsetMinutes: 60, emailUserIds: [], emailGroupIds: [], emailCustom: [] };

function open(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={['/task-definitions/1/edit']}>
                <Routes>
                    <Route path="/task-definitions/:id/edit" element={<EditTaskPage />} />
                    <Route path="/task-definitions/:id" element={<p>details</p>} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return client;
}
const nameField = async () => await screen.findByLabelText<HTMLInputElement>('name');
const save = async () => {
    fireEvent.click(screen.getAllByRole('button', { name: 'Enregistrer les modifications' })[0]);
    await waitFor(() => expect(api.update).toHaveBeenCalled());
    return api.update.mock.calls[0][1];
};

describe('EditTaskPage - keeps what it does not know', () => {
    beforeAll(async () => { await i18n.changeLanguage('fr'); });
    beforeEach(() => {
        vi.clearAllMocks();
        api.getById.mockResolvedValue(task);
        api.update.mockResolvedValue(task);
        api.getTaskNotifications.mockResolvedValue([channelRow]);
        api.saveTaskNotifications.mockResolvedValue([channelRow]);
        api.getChannels.mockResolvedValue([{ id: 1, name: 'SMTP', type: 'EMAIL', enabled: true }]);
        api.getEscalation.mockResolvedValue({ enabled: false, delayHours: 24, emailUserIds: [], emailGroupIds: [], emailCustom: [], channelIds: [] });
        api.saveEscalation.mockResolvedValue({});
        api.taskValidation.mockResolvedValue({ users: [], groups: [], imposed: null });
        api.saveTaskValidation.mockResolvedValue({});
        api.getSettings.mockResolvedValue([{ key: 'FROM_COMPLETION_ENABLED', value: true }]);
    });

    it('leaves the recurrence mode alone when the settings cannot be read', async () => {
        api.getSettings.mockRejectedValue(new ApiError(403, 'Forbidden'));
        open();
        await nameField();
        expect(await save()).not.toHaveProperty('recurrenceMode');
    });

    it('sends the recurrence mode when it can be chosen', async () => {
        open();
        await nameField();
        await waitFor(() => expect(api.getSettings).toHaveBeenCalled());
        expect((await save()).recurrenceMode).toBe('FROM_COMPLETION');
    });

    // The form shows this rule as "every day": writing it back would add the weekend.
    it('leaves a rule the form cannot show alone when the recurrence is not touched', async () => {
        api.getById.mockResolvedValue({ ...task, recurrenceMode: 'ON_SCHEDULE', rrule: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR' });
        open();
        fireEvent.change(await nameField(), { target: { value: 'Ronde du soir' } });
        const sent = await save();
        expect(sent.name).toBe('Ronde du soir');
        expect(sent).not.toHaveProperty('rrule');
    });

    it('leaves it alone when only the start date is changed', async () => {
        api.getById.mockResolvedValue({ ...task, recurrenceMode: 'ON_SCHEDULE', rrule: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR' });
        open();
        await nameField();
        fireEvent.click(screen.getByRole('button', { name: 'pick 3 November' }));
        const sent = await save();
        expect(sent.startDate).toBe('2090-11-03');
        expect(sent).not.toHaveProperty('rrule');
    });

    it('sends the rule when the recurrence is changed', async () => {
        open();
        await nameField();
        fireEvent.change(screen.getByLabelText('interval'), { target: { value: '5' } });
        expect((await save()).rrule).toContain('FREQ=DAILY;INTERVAL=5');
    });

    it('sends the rule with another periodicity, even when it reads the same', async () => {
        open();
        await nameField();
        fireEvent.click(screen.getByRole('button', { name: 'make it custom' }));
        const sent = await save();
        expect(sent.periodicity).toBe('custom');
        expect(sent.rrule).toContain('FREQ=DAILY;INTERVAL=3');
    });

    it('gives a rule to a task that has none', async () => {
        api.getById.mockResolvedValue({ ...task, rrule: null });
        open();
        await nameField();
        expect((await save()).rrule).toContain('FREQ=DAILY;INTERVAL=1');
    });

    it('does not touch the notifications it could not load', async () => {
        api.getTaskNotifications.mockRejectedValue(new ApiError(500, 'down'));
        open();
        await nameField();
        await save();
        await screen.findByText('details');
        expect(api.saveTaskNotifications).not.toHaveBeenCalled();
    });

    it('offers to load the notifications again instead of an empty form', async () => {
        api.getTaskNotifications.mockRejectedValueOnce(new ApiError(500, 'down'));
        open();
        await nameField();
        const user = userEvent.setup();
        await user.click(screen.getByRole('tab', { name: /Notifications/ }));
        await screen.findByRole('alert');
        expect(screen.getByRole<HTMLButtonElement>('button', { name: /Enregistrer les notifications/ }).disabled).toBe(true);

        await user.click(screen.getByRole('button', { name: 'Réessayer' }));
        await waitFor(() => expect(screen.getAllByRole('switch')[0].getAttribute('aria-checked')).toBe('true'));
        await user.click(screen.getByRole('button', { name: /Enregistrer les notifications/ }));
        await waitFor(() => expect(api.saveTaskNotifications).toHaveBeenCalledWith(1, { notifications: [channelRow] }));
    });

    it('keeps what is being typed when the data is read again', async () => {
        let finish: (rows: unknown[]) => void = () => undefined;
        api.getTaskNotifications.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        const client = open();
        fireEvent.change(await nameField(), { target: { value: 'Ronde du soir' } });

        await act(async () => { finish([channelRow]); });
        expect((await nameField()).value).toBe('Ronde du soir');

        api.getById.mockResolvedValue({ ...task, description: 'changed elsewhere' });
        await act(async () => { await client.invalidateQueries({ queryKey: ['tasks'] }); });
        expect((await nameField()).value).toBe('Ronde du soir');
        expect((await save()).name).toBe('Ronde du soir');
        await waitFor(() => expect(api.saveTaskNotifications).toHaveBeenCalledWith(1, { notifications: [channelRow] }));
    });

    it('starts from the current task, not from an outdated copy', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        client.setQueryData(['tasks', 'detail', 1], { ...task, name: 'Ancien nom' }, { updatedAt: Date.now() - 3_600_000 });
        open(client);
        expect((await nameField()).value).toBe('Ronde');
    });
});

describe('EditTaskPage - assignments', () => {
    beforeAll(async () => { await i18n.changeLanguage('fr'); });
    beforeEach(() => {
        vi.clearAllMocks();
        api.getById.mockResolvedValue({ ...task, recurrenceMode: 'ON_SCHEDULE', assignedUserIds: [2], assignedGroupIds: [5] });
        api.update.mockResolvedValue(task);
        api.getTaskNotifications.mockResolvedValue([channelRow]);
        api.saveTaskNotifications.mockResolvedValue([channelRow]);
        api.getChannels.mockResolvedValue([]);
        api.getEscalation.mockResolvedValue({ enabled: false, delayHours: 24, emailUserIds: [], emailGroupIds: [], emailCustom: [], channelIds: [] });
        api.saveEscalation.mockResolvedValue({});
        api.taskValidation.mockResolvedValue({ users: [], groups: [], imposed: null });
        api.saveTaskValidation.mockResolvedValue({});
        api.getSettings.mockResolvedValue([]);
    });

    it('saves what was changed in the assignment tab, and only that', async () => {
        open();
        await nameField();
        await userEvent.click(screen.getByRole('tab', { name: /Affectation/ }));
        await userEvent.click(screen.getByRole('button', { name: 'give it to person 3' }));
        await save();
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(api.assignUsers).toHaveBeenCalledWith(1, { ids: [3] });
        expect(api.unassignUsers).toHaveBeenCalledWith(1, { ids: [2] });
        expect(api.assignGroups).not.toHaveBeenCalled();
        expect(api.unassignGroups).not.toHaveBeenCalled();
    });

    it('leaves the assignments alone when the tab is not touched', async () => {
        open();
        await nameField();
        await save();
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        for (const call of [api.assignUsers, api.unassignUsers, api.assignGroups, api.unassignGroups]) {
            expect(call).not.toHaveBeenCalled();
        }
    });
});
