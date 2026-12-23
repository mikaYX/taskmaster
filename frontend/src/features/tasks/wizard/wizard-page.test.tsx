import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WizardPage from './wizard-page';

const api = vi.hoisted(() => ({ create: vi.fn(), saveTaskNotifications: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/api/tasks', () => ({ tasksApi: { create: api.create } }));
vi.mock('@/api/notifications', () => ({ notificationsApi: { saveTaskNotifications: api.saveTaskNotifications }, escalationApi: {} }));
vi.mock('@/features/settings/hooks/use-settings', () => ({ useSettings: () => ({ getSettingAsBool: () => false }) }));
vi.mock('./steps/step-definition', async () => {
    const { useFormContext } = await import('react-hook-form');
    return {
        StepDefinition: () => {
            const { setValue } = useFormContext();
            return <button type="button" onClick={() => {
                setValue('name', 'Ronde de nuit');
                setValue('description', 'Tour complet du site');
                setValue('startDate', new Date());
                setValue('notifications', [{ channelId: 1 }]);
            }}>fill</button>;
        },
    };
});
vi.mock('./steps/step-scheduling', () => ({ StepScheduling: () => <p>scheduling</p> }));
vi.mock('./steps/step-assignment', () => ({ StepAssignment: () => <p>assignment</p> }));
vi.mock('./steps/step-notifications', () => ({ StepNotifications: () => <p>notifications</p> }));
vi.mock('./steps/step-review', () => ({ StepReview: () => <p>review</p> }));

describe('WizardPage', () => {
    beforeEach(() => vi.clearAllMocks());

    it('creates the task once, whatever the number of clicks', async () => {
        let finish: () => void = () => undefined;
        api.create.mockResolvedValue({ id: 9 });
        api.saveTaskNotifications.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
        render(
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter initialEntries={['/new']}>
                    <Routes>
                        <Route path="/new" element={<WizardPage />} />
                        <Route path="/task-definitions" element={<p>list</p>} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.click(screen.getByText('fill'));
        for (const step of ['scheduling', 'assignment', 'notifications', 'review']) {
            fireEvent.click(screen.getByRole('button', { name: /Next/ }));
            await screen.findByText(step);
        }
        const create = screen.getByRole<HTMLButtonElement>('button', { name: /Create/ });
        fireEvent.click(create);
        // The task exists, its notifications are still being sent.
        await waitFor(() => expect(api.saveTaskNotifications).toHaveBeenCalled());
        expect(create.disabled).toBe(true);
        fireEvent.click(create);
        await act(async () => finish());
        await screen.findByText('list');
        expect(api.create).toHaveBeenCalledTimes(1);
    });
});
