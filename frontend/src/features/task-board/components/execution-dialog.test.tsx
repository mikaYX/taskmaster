import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tasksApi } from '@/api/tasks';
import { correctiveActionsApi } from '@/api/corrective-actions';
import { useAuthStore } from '@/stores/auth-store';
import { ExecutionDialog } from './execution-dialog';
import type { BoardItem } from '@/api/types';

vi.mock('@/api/tasks', () => ({ tasksApi: { setStatus: vi.fn(), uploadEvidence: vi.fn(), downloadEvidence: vi.fn(), executionAssignees: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/api/corrective-actions', () => ({ correctiveActionsApi: { taskValidation: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const clients: QueryClient[] = [];
const item: BoardItem = { taskId: 1, taskName: 'Panel check', instanceDate: '2026-10-16', originalDate: '2026-10-16', periodStart: '2026-10-16T08:00:00Z', periodEnd: '2026-10-16T18:00:00Z', status: 'RUNNING', periodicity: 'daily', isShifted: false, assignedUsers: [], assignedGroups: [], executionChecklist: [
    { id: 'check', label: 'Panel inspected', kind: 'CHECK', required: true },
    { id: 'measure', label: 'Temperature', kind: 'NUMBER', required: true },
] };
function show(overrides: Partial<BoardItem> = {}, status: 'SUCCESS' | 'FAILED' = 'SUCCESS', readOnly = false) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); clients.push(client);
    const onClose = vi.fn();
    render(<QueryClientProvider client={client}><ExecutionDialog item={{ ...item, ...overrides }} status={status} readOnly={readOnly} onClose={onClose} /></QueryClientProvider>);
    return onClose;
}
beforeEach(() => { vi.clearAllMocks(); vi.mocked(correctiveActionsApi.taskValidation).mockResolvedValue({ users: [{ id: 9, username: 'chief', fullname: null }], groups: [], imposed: null }); vi.mocked(tasksApi.setStatus).mockResolvedValue(undefined); });
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); });

describe('execution submission', () => {
    it('requires mandatory steps and accepts a zero measurement', async () => {
        const onClose = show();
        const save = screen.getByRole('button', { name: 'taskBoard.validate' });
        expect((save as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(screen.getByRole('checkbox', { name: /Panel inspected/ }));
        fireEvent.change(screen.getByRole('spinbutton', { name: /Temperature/ }), { target: { value: '0' } });
        fireEvent.click(save);
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
        expect(tasksApi.setStatus).toHaveBeenCalledWith(1, '2026-10-16', 'SUCCESS', undefined, { executionAnswers: [{ id: 'check', value: true }, { id: 'measure', value: 0 }] });
    });
    it('counts the required steps filled in', () => {
        show();
        const bar = () => screen.getByRole('progressbar').firstElementChild as HTMLElement;
        expect(bar().style.transform).toBe('translateX(-100%)');
        fireEvent.click(screen.getByRole('checkbox', { name: /Panel inspected/ }));
        expect(bar().style.transform).toBe('translateX(-50%)');
        expect(screen.getByPlaceholderText('execution.commentPlaceholder')).toBeDefined();
    });
    it('collects several photos on one step and lets one be removed', async () => {
        let count = 0;
        vi.mocked(tasksApi.uploadEvidence).mockImplementation(async () => ({ id: `evidence-${++count}` }) as never);
        const onClose = show({ executionChecklist: [{ id: 'shot', label: 'Gauge', kind: 'PHOTO', required: true }] });
        const save = () => screen.getByRole('button', { name: 'taskBoard.validate' }) as HTMLButtonElement;
        const file = (name: string) => new File(['x'], name, { type: 'image/png' });
        fireEvent.change(screen.getByLabelText('Gauge'), { target: { files: [file('a.png'), file('b.png')] } });
        await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
        await waitFor(() => expect(screen.getAllByRole('img')[0].getAttribute('src')).toBe('data:image/png;base64,eA=='));
        const remove = () => screen.getAllByRole('button', { name: 'execution.photoRemove' });
        fireEvent.click(remove()[0]);
        fireEvent.click(remove()[0]);
        expect(screen.queryByRole('img')).toBeNull();
        expect(save().disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Gauge'), { target: { files: [file('c.png')] } });
        await waitFor(() => expect(save().disabled).toBe(false));
        fireEvent.click(save());
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
        expect(tasksApi.setStatus).toHaveBeenCalledWith(1, '2026-10-16', 'SUCCESS', undefined, { executionAnswers: [{ id: 'shot', value: ['evidence-3'] }] });
    });
    it('shows a recorded photo as a thumbnail that opens in a new tab', async () => {
        URL.createObjectURL = vi.fn(() => 'blob:photo');
        URL.revokeObjectURL = vi.fn();
        vi.mocked(tasksApi.downloadEvidence).mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
        show({ executionRecord: [{ id: 'shot', label: 'Gauge', kind: 'PHOTO', required: true, value: 'evidence-1' }] }, 'SUCCESS', true);
        const link = await screen.findByTitle('execution.openPhoto');
        await waitFor(() => expect(link.getAttribute('href')).toBe('blob:photo'));
        expect(link.getAttribute('target')).toBe('_blank');
        await waitFor(() => expect(link.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,eA=='));
        expect(tasksApi.downloadEvidence).toHaveBeenCalledWith(1, 'evidence-1');
        cleanup();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
    });
    it('points out the problem on a failure and names the corrective action after it', async () => {
        show({ executionChecklist: [
            { id: 'files', label: 'Files', kind: 'CHECK', required: true, subStepsWhen: 'FAILED' },
            { id: 'run', label: 'Manual run', kind: 'CHECK', required: true, sub: true },
        ] }, 'FAILED');
        fireEvent.click(screen.getAllByRole('button', { name: 'execution.flagProblem' })[1]);
        fireEvent.click(screen.getByRole('checkbox', { name: 'execution.createCorrectiveAction' }));
        expect((screen.getByRole('textbox', { name: 'execution.actionTitle' }) as HTMLInputElement).value).toBe('Files › Manual run');
        fireEvent.click(screen.getByRole('button', { name: 'taskBoard.confirmFail' }));
        await waitFor(() => expect(tasksApi.setStatus).toHaveBeenCalled());
        expect(vi.mocked(tasksApi.setStatus).mock.calls[0][4]).toMatchObject({ problemStepIds: ['run'], correctiveAction: { title: 'Files › Manual run' } });
    });
    it('asks a chosen validator to approve the closing', async () => {
        show({ executionChecklist: [] }, 'FAILED');
        fireEvent.click(screen.getByRole('checkbox', { name: 'execution.createCorrectiveAction' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'execution.actionTitle' }), { target: { value: 'Replace panel' } });
        fireEvent.click(screen.getByRole('switch', { name: 'actionValidation.ask' }));
        const confirm = () => screen.getByRole('button', { name: 'taskBoard.confirmFail' }) as HTMLButtonElement;
        expect(confirm().disabled).toBe(true);
        fireEvent.click(screen.getByRole('combobox', { name: 'actionValidation.validator' }));
        fireEvent.click(await screen.findByText('chief'));
        fireEvent.click(confirm());
        await waitFor(() => expect(tasksApi.setStatus).toHaveBeenCalled());
        expect(vi.mocked(tasksApi.setStatus).mock.calls[0][4]?.correctiveAction).toMatchObject({ validatorId: 9 });
    });
    it('leaves nothing to choose when the task imposes its validator', async () => {
        vi.mocked(correctiveActionsApi.taskValidation).mockResolvedValue({ users: [], groups: [], imposed: { validatorId: 9, validatorGroupId: null, name: 'chief' } });
        show({ executionChecklist: [] }, 'FAILED');
        fireEvent.click(screen.getByRole('checkbox', { name: 'execution.createCorrectiveAction' }));
        expect(await screen.findByText('actionValidation.imposed')).toBeDefined();
        expect(screen.queryByRole('switch')).toBeNull();
    });
    it('retains entered answers when the server rejects the submission', async () => {
        vi.mocked(tasksApi.setStatus).mockRejectedValue(new Error('Window expired'));
        const onClose = show();
        fireEvent.click(screen.getByRole('checkbox', { name: /Panel inspected/ }));
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '12' } });
        fireEvent.click(screen.getByRole('button', { name: 'taskBoard.validate' }));
        await screen.findByRole('alert');
        expect(onClose).not.toHaveBeenCalled();
        expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('12');
    });
    it('sends an optional corrective action together with a failure', async () => {
        show({ executionChecklist: [] }, 'FAILED');
        fireEvent.click(screen.getByRole('checkbox', { name: 'execution.createCorrectiveAction' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'execution.actionTitle' }), { target: { value: 'Replace panel' } });
        fireEvent.click(screen.getByRole('button', { name: 'taskBoard.confirmFail' }));
        await waitFor(() => expect(tasksApi.setStatus).toHaveBeenCalled());
        expect(tasksApi.setStatus).toHaveBeenCalledWith(1, '2026-10-16', 'FAILED', undefined, { correctiveAction: { title: 'Replace panel', dueDate: undefined, assigneeId: undefined, assigneeGroupId: undefined } });
    });
    it('lets a manager hand the corrective action to a team', async () => {
        useAuthStore.setState({ role: 'MANAGER' });
        vi.mocked(tasksApi.executionAssignees).mockResolvedValue({ users: [{ id: 2, username: 'bob', fullname: null }], groups: [{ id: 7, name: 'Maintenance', memberCount: 3 }] });
        show({ executionChecklist: [] }, 'FAILED');
        fireEvent.click(screen.getByRole('checkbox', { name: 'execution.createCorrectiveAction' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'execution.actionTitle' }), { target: { value: 'Replace panel' } });
        fireEvent.click(screen.getByRole('combobox', { name: 'execution.assignee' }));
        fireEvent.click(await screen.findByText('Maintenance'));
        fireEvent.click(screen.getByRole('button', { name: 'taskBoard.confirmFail' }));
        await waitFor(() => expect(tasksApi.setStatus).toHaveBeenCalled());
        expect(tasksApi.setStatus).toHaveBeenCalledWith(1, '2026-10-16', 'FAILED', undefined, { correctiveAction: { title: 'Replace panel', dueDate: undefined, assigneeId: undefined, assigneeGroupId: 7 } });
        useAuthStore.setState({ role: null });
    });
    it('shows the historical labels from the saved record', () => {
        show({ executionRecord: [{ id: 'check', label: 'Original panel label', kind: 'CHECK', required: true, value: true }] }, 'SUCCESS', true);
        expect(screen.getByText('Original panel label')).toBeDefined();
        expect(screen.queryByText('Panel inspected')).toBeNull();
        expect(screen.queryByRole('button', { name: 'taskBoard.validate' })).toBeNull();
    });
    it('summarises the report and flags what was left undone', () => {
        show({ executionRecord: [
            { id: 'check', label: 'Panel inspected', kind: 'CHECK', required: true, value: true },
            { id: 'clean', label: 'Panel cleaned', kind: 'CHECK', required: false, value: false },
            { id: 'measure', label: 'Temperature', kind: 'NUMBER', required: true, value: 0 },
        ], validation: { byUserId: 2, byUsername: 'bob', validatedAt: '2026-10-16T09:00:00Z', comment: 'All fine' } }, 'SUCCESS', true);
        expect(screen.getByRole('progressbar', { name: 'execution.progress' })).toBeDefined();
        expect(screen.getByText('execution.unchecked')).toBeDefined();
        expect(screen.getByText('0')).toBeDefined();
        expect(screen.getByText('execution.validatedBy')).toBeDefined();
        expect(screen.getByText('All fine')).toBeDefined();
    });
    it('keeps the steps in the order of the task, optional ones included', () => {
        show({ executionChecklist: [
            { id: 'first', label: 'First', kind: 'CHECK', required: true },
            { id: 'second', label: 'Second', kind: 'CHECK', required: false },
            { id: 'third', label: 'Third', kind: 'CHECK', required: true },
        ] });
        expect(screen.getAllByRole('checkbox').map(box => box.id)).toEqual(['execution-first', 'execution-second', 'execution-third']);
    });
    it('reveals the sub-steps of a non-compliant step and only then requires them', async () => {
        const onClose = show({ executionChecklist: [
            { id: 'files', label: 'Files opened', kind: 'CHECK', required: true, subStepsWhen: 'FAILED' },
            { id: 'run', label: 'Run the job', kind: 'CHECK', required: true, sub: true },
        ] });
        const save = () => screen.getByRole('button', { name: 'taskBoard.validate' }) as HTMLButtonElement;
        const answer = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
        expect(save().disabled).toBe(true);
        expect(screen.queryByRole('checkbox', { name: 'Run the job' })).toBeNull();
        answer('execution.nonCompliant');
        expect(save().disabled).toBe(true);
        fireEvent.click(screen.getByRole('checkbox', { name: 'Run the job' }));
        expect(save().disabled).toBe(false);
        // Back to compliant: the sub-step disappears and its answer is not sent.
        answer('execution.compliant');
        expect(screen.queryByRole('checkbox', { name: 'Run the job' })).toBeNull();
        fireEvent.click(save());
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
        expect(tasksApi.setStatus).toHaveBeenCalledWith(1, '2026-10-16', 'SUCCESS', undefined, { executionAnswers: [{ id: 'files', value: true }] });
    });
    it('reports a non-compliance with its sub-steps', () => {
        show({ executionRecord: [
            { id: 'files', label: 'Files opened', kind: 'CHECK', required: true, value: false, conditional: true },
            { id: 'run', label: 'Run the job', kind: 'CHECK', required: true, value: true, sub: true, parentId: 'files', parentLabel: 'Files opened' },
            { id: 'note', label: 'Remark', kind: 'TEXT', required: false, value: 'ok', sub: true, parentId: 'gone', parentLabel: 'Unanswered step' },
        ] }, 'SUCCESS', true);
        expect(screen.getByText('execution.nonCompliant')).toBeDefined();
        expect(screen.getByText('Unanswered step')).toBeDefined();
        expect(screen.getAllByText('Files opened')).toHaveLength(1);
    });
    it('shows every step without requirement badges when reporting a failure', () => {
        show({ executionChecklist: [{ id: 'note', label: 'Remark', kind: 'TEXT', required: false }] }, 'FAILED');
        expect(screen.getByRole('textbox', { name: 'Remark' })).toBeDefined();
        expect(screen.queryByText('execution.optional')).toBeNull();
    });
});
