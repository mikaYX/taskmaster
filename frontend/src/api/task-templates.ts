import { http } from './http';
import type { UpdateTaskDto } from './types';

export interface TaskTemplate {
    id: number;
    name: string;
    taskName: string;
    description: string;
    periodicity: string;
    checklistSteps: number;
    hasProcedure: boolean;
    createdByName: string;
    canManage: boolean;
}

export interface TaskTemplateDetails {
    id: number;
    name: string;
    definition: UpdateTaskDto;
    hasProcedureFile: boolean;
}

export const taskTemplatesApi = {
    findOne: (id: number) => http.get<TaskTemplateDetails>(`/task-templates/${id}`),
    update: (id: number, dto: { name: string; definition: UpdateTaskDto }) => http.put<{ id: number; name: string }>(`/task-templates/${id}`, dto),
    findAll: () => http.get<TaskTemplate[]>('/task-templates'),
    create: (dto: { taskId: number; name: string }) => http.post<{ id: number; name: string }>('/task-templates', dto),
    deploy: (id: number, dto: { siteIds: number[]; startDate: string; timezone?: string }) => http.post<{ created: number }>(`/task-templates/${id}/deploy`, dto),
    remove: (id: number) => http.delete<void>(`/task-templates/${id}`),
};
