import { http } from './http';
import type { CorrectiveAction, CorrectiveActionState, ExecutionAssignees, TaskActionValidation, ValidatorCandidates, ValidatorChoice } from './types';

export interface RejectCorrectiveAction extends Partial<{ assigneeId: number; assigneeGroupId: number }> {
    reason: string;
    title?: string;
    /** An empty string removes the due date. */
    dueDate?: string;
}

export const correctiveActionsApi = {
    search: (filters: { page: number; state: CorrectiveActionState; search?: string; mine?: string; overdueBefore?: string }) =>
        http.get<{ items: CorrectiveAction[]; total: number; page: number; pageSize: number }>('/corrective-actions/search', { params: filters }),
    list: () => http.get<CorrectiveAction[]>('/corrective-actions'),
    update: (id: number, state: 'OPEN' | 'CLOSED', resolution?: string) => http.patch<CorrectiveAction>(`/corrective-actions/${id}`, { state, resolution }),

    // Validation of the closing
    submit: (id: number, resolution: string) => http.post<{ id: number }>(`/corrective-actions/${id}/submit`, { resolution }),
    approve: (id: number) => http.post<{ id: number }>(`/corrective-actions/${id}/approve`),
    reject: (id: number, rejection: RejectCorrectiveAction) => http.post<{ id: number }>(`/corrective-actions/${id}/reject`, rejection),
    setValidator: (id: number, choice: ValidatorChoice) => http.put<{ id: number }>(`/corrective-actions/${id}/validator`, choice),
    options: (id: number) => http.get<{ validators: ValidatorCandidates; assignees: ExecutionAssignees }>(`/corrective-actions/${id}/options`),
    /** Candidates of the current site, for a task not created yet. */
    validators: () => http.get<ValidatorCandidates>('/corrective-actions/validators'),
    taskValidation: (taskId: number) => http.get<TaskActionValidation>(`/tasks/${taskId}/action-validation`),
    saveTaskValidation: (taskId: number, choice: ValidatorChoice) => http.put<{ enabled: boolean }>(`/tasks/${taskId}/action-validation`, choice),
};
