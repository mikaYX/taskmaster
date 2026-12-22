import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { closuresApi, type CreateClosureDto, type UpdateClosureDto } from '@/api/closures';

const closureKeys = { all: ['closures'] as const };

export function useClosures(enabled = true) {
    return useQuery({ queryKey: closureKeys.all, queryFn: () => closuresApi.list(), enabled });
}

/** A closure moves occurrences on the board, in the previews and in the figures: everything is read again. */
function useRefreshing<TVars, TData>(mutationFn: (vars: TVars) => Promise<TData>) {
    const client = useQueryClient();
    return useMutation({ mutationFn, onSuccess: () => client.invalidateQueries() });
}

export const useCreateClosure = () => useRefreshing((dto: CreateClosureDto) => closuresApi.create(dto));
export const useUpdateClosure = () =>
    useRefreshing(({ id, dto }: { id: number; dto: UpdateClosureDto }) => closuresApi.update(id, dto));
export const useRemoveClosure = () => useRefreshing((id: number) => closuresApi.remove(id));
