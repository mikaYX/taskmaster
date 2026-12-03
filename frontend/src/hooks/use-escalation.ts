import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { escalationApi, type TaskEscalationDto } from '@/api/notifications';

const key = (taskId: number) => ['tasks', taskId, 'escalation'];

export const useTaskEscalation = (taskId: number) =>
    useQuery({ queryKey: key(taskId), queryFn: () => escalationApi.get(taskId), enabled: !!taskId });

export const useSaveTaskEscalation = () => {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({ taskId, escalation }: { taskId: number; escalation: TaskEscalationDto }) =>
            escalationApi.save(taskId, escalation),
        onSuccess: (data, { taskId }) => client.setQueryData(key(taskId), data),
    });
};
