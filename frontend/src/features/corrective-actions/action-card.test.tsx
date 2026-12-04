import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { correctiveActionsApi } from '@/api/corrective-actions';
import type { CorrectiveAction } from '@/api/types';
import { ActionCard } from './action-card';

vi.mock('@/api/corrective-actions', () => ({ correctiveActionsApi: { update: vi.fn(), submit: vi.fn(), approve: vi.fn(), reject: vi.fn(), options: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const base: CorrectiveAction = { id: 3, taskId: 1, instanceDate: '2026-12-01', title: 'Replace the seal', assigneeId: 1, assigneeGroupId: null, createdById: 1, dueDate: null, state: 'OPEN', resolution: null, closedAt: null, task: { name: 'Round', siteId: 1 }, assignee: { id: 1, username: 'bob', fullname: null }, assigneeGroup: null, canUpdate: true, needsValidation: true, validator: { id: 2, username: 'chief', fullname: null }, history: [] };
function show(action: Partial<CorrectiveAction> = {}) {
    const data = { ...base, ...action };
    render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><ActionCard action={data} canUpdate={data.canUpdate} onUpdated={async () => {}} /></QueryClientProvider></MemoryRouter>);
}
beforeEach(() => { vi.clearAllMocks(); vi.mocked(correctiveActionsApi.options).mockResolvedValue({ validators: { users: [], groups: [] }, assignees: { users: [], groups: [] } }); });
afterEach(cleanup);

describe('corrective action card', () => {
    it('submits for validation instead of closing', async () => {
        show();
        fireEvent.change(screen.getByRole('textbox', { name: 'execution.resolution' }), { target: { value: 'Done' } });
        fireEvent.click(screen.getByRole('button', { name: 'actionValidation.submit' }));
        await waitFor(() => expect(correctiveActionsApi.submit).toHaveBeenCalledWith(3, 'Done'));
        expect(screen.queryByRole('button', { name: 'execution.closeAction' })).toBeNull();
    });
    it('keeps closing directly an action without validator', async () => {
        show({ needsValidation: false });
        fireEvent.change(screen.getByRole('textbox', { name: 'execution.resolution' }), { target: { value: 'Done' } });
        fireEvent.click(screen.getByRole('button', { name: 'execution.closeAction' }));
        await waitFor(() => expect(correctiveActionsApi.update).toHaveBeenCalledWith(3, 'CLOSED', 'Done'));
    });
    it('shows a pending action as awaiting, with the decision for the validator only', async () => {
        show({ state: 'PENDING', resolution: 'Done', canUpdate: false });
        expect(screen.getByText('correctiveList.pending')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'actionValidation.approve' })).toBeNull();
        cleanup();
        show({ state: 'PENDING', resolution: 'Done', canUpdate: false, canValidate: true });
        fireEvent.click(screen.getByRole('button', { name: 'actionValidation.approve' }));
        await waitFor(() => expect(correctiveActionsApi.approve).toHaveBeenCalledWith(3));
    });
    it('tells a validator why their own submission cannot be approved by them', () => {
        show({ state: 'PENDING', resolution: 'Done', ownSubmission: true });
        expect(screen.getByText('actionValidation.ownSubmission')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'actionValidation.approve' })).toBeNull();
    });
    it('requires a reason to send an action back, and can change what to do', async () => {
        show({ state: 'PENDING', resolution: 'Done', canUpdate: false, canValidate: true });
        fireEvent.click(screen.getByRole('button', { name: 'actionValidation.refuse' }));
        const confirm = screen.getByRole('button', { name: 'actionValidation.confirmRefusal' }) as HTMLButtonElement;
        expect(confirm.disabled).toBe(true);
        fireEvent.change(screen.getByRole('textbox', { name: 'actionValidation.reason' }), { target: { value: 'Still leaking' } });
        fireEvent.change(screen.getByRole('textbox', { name: 'execution.actionTitle' }), { target: { value: 'Replace the pipe' } });
        fireEvent.click(confirm);
        await waitFor(() => expect(correctiveActionsApi.reject).toHaveBeenCalledWith(3, expect.objectContaining({ reason: 'Still leaking', title: 'Replace the pipe', dueDate: '' })));
    });
    it('puts the reason of the last refusal in sight', () => {
        show({ history: [{ event: 'REJECTED', byName: 'chief', at: '2026-12-02T10:00:00Z', comment: 'Still leaking' }] });
        expect(screen.getByText('actionValidation.refusedBy')).toBeDefined();
        expect(screen.getAllByText('Still leaking').length).toBeGreaterThan(0);
    });
});
