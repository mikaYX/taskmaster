import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { correctiveActionsApi } from '@/api/corrective-actions';
import type { ValidatorChoice } from '@/api/types';

export const actionValidationKey = (taskId: number) => ['tasks', taskId, 'action-validation'];

export const useTaskActionValidation = (taskId: number) =>
    useQuery({ queryKey: actionValidationKey(taskId), queryFn: () => correctiveActionsApi.taskValidation(taskId), enabled: !!taskId });

export const useSaveTaskActionValidation = () => {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({ taskId, choice }: { taskId: number; choice: ValidatorChoice }) => correctiveActionsApi.saveTaskValidation(taskId, choice),
        onSuccess: (_data, { taskId }) => client.invalidateQueries({ queryKey: actionValidationKey(taskId) }),
    });
};
