import { useAuthStore } from '@/stores/auth-store';
import { useSiteStore } from '@/stores/site-store';
import { useState, useCallback, useRef } from 'react';
import { isBefore, parseISO, startOfDay } from 'date-fns';
import { useQuery, useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { tasksApi } from '@/api/tasks';
import type { BoardItem, TaskStatusValue } from '@/api/types';
import { ApiError } from '@/api/http';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { useToday } from '@/hooks/use-today';
import { resolveViewRange, snapshotViewRange } from './lib/board-views';
import { bucketOf, clampDateRange, loadTaskBoardPreferences, saveTaskBoardPreferences } from './lib/task-board-utils';

export function useTaskBoard(filters: { filterUserId?: number; filterGroupId?: number; searchQuery?: string; refetchInterval?: number } = {}) {
    const queryClient = useQueryClient();
    const userId = useAuthStore(state => state.userId);
    const siteId = useSiteStore(state => state.currentSiteId);
    const { t } = useTranslation();
    const pending = useRef(new Set<string>());
    const pendingStatuses = useMutationState({
        filters: { mutationKey: ['task-board-status', userId, siteId], status: 'pending' },
        select: mutation => mutation.state.variables as { taskId: number; date: string },
    });

    // Lazy init from localStorage
    const [prefs] = useState(() => loadTaskBoardPreferences());

    const [dateRange, setDateRangeInternal] = useState(prefs.dateRange);

    // A new day started: "today" and "last N days" follow it, dates picked by hand stay.
    const today = useToday();
    const [rangeDay, setRangeDay] = useState(today);
    if (rangeDay !== today) {
        setRangeDay(today);
        setDateRangeInternal(resolveViewRange(snapshotViewRange(dateRange, parseISO(rangeDay))));
    }
    const [showCompleted, setShowCompletedInternal] = useState(prefs.showCompleted);

    // Track manual preference separately to handle "return from history" scenario
    const [manualShowCompleted, setManualShowCompleted] = useState(prefs.showCompleted);

    const setDateRange = useCallback((newRange: { start: Date; end: Date }) => {
        const clamped = clampDateRange(newRange);
        setDateRangeInternal(clamped);

        // Smart Toggle logic: If fully past, force showCompleted = true
        // If returning to current, restore manual preference
        const isPast = isBefore(clamped.end, startOfDay(new Date()));

        if (isPast) {
            setShowCompletedInternal(true);
            saveTaskBoardPreferences({ dateRange: clamped, showCompleted: true });
        } else {
            setShowCompletedInternal(manualShowCompleted);
            saveTaskBoardPreferences({ dateRange: clamped, showCompleted: manualShowCompleted });
        }
    }, [manualShowCompleted]);

    const setShowCompleted = useCallback((show: boolean) => {
        setShowCompletedInternal(show);
        setManualShowCompleted(show); // Update preference
        saveTaskBoardPreferences({ showCompleted: show });
    }, []);

    const { data: responseData, isLoading, error, dataUpdatedAt, isFetching, isRefetchError } = useQuery({
        queryKey: ['task-board', userId, siteId, dateRange.start.toISOString(), dateRange.end.toISOString(), filters.filterUserId, filters.filterGroupId],
        queryFn: () => tasksApi.getBoard(dateRange.start.toISOString(), dateRange.end.toISOString(), filters.filterUserId, filters.filterGroupId),
        placeholderData: (previousData, previousQuery) => previousQuery?.queryKey[1] === userId && previousQuery?.queryKey[2] === siteId ? previousData : undefined,
        refetchInterval: filters.refetchInterval ?? 60000,
        staleTime: 0,
        refetchOnWindowFocus: true,
    });

    const statusMutation = useMutation({
        mutationKey: ['task-board-status', userId, siteId],
        mutationFn: ({ taskId, date, status, comment }: { taskId: number; date: string; status: TaskStatusValue; comment?: string }) =>
            tasksApi.setStatus(taskId, date, status, comment),
        onSuccess: async () => {
            await Promise.all([queryClient.invalidateQueries({ queryKey: ['task-board'] }), queryClient.invalidateQueries({ queryKey: ['analytics'] })]);
            toast.success(t('taskBoard.overrideSuccess'));
        },
        onSettled: (_data, _error, variables) => {
            pending.current.delete(`${variables.taskId}-${variables.date}`);
        },
        onError: (error: unknown) => {
            let message = t('taskBoard.overrideError');
            if (error instanceof ApiError && error.data && typeof error.data === 'object') {
                const d = error.data as { message?: string; errors?: Record<string, string[]> };
                if (d.message) message = d.message;
                if (d.errors && Object.keys(d.errors).length > 0) {
                    const details = Object.entries(d.errors).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((m) => `${k}: ${m}`));
                    message = details.join(' ');
                }
            }
            toast.error(message);
        }
    });

    const updateStatus = (data: { taskId: number; date: string; status: TaskStatusValue; comment?: string }) => {
        const key = `${data.taskId}-${data.date}`;
        if (pending.current.has(key)) return;
        pending.current.add(key);
        statusMutation.mutate(data);
    };

    const now = new Date();

    const buckets = {
        pastDue: [] as BoardItem[],
        today: [] as BoardItem[],
        upcoming: [] as BoardItem[],
        completed: [] as BoardItem[],
        missed: [] as BoardItem[],
    };

    const boardItems = responseData?.items;

    if (boardItems) {
        boardItems.forEach(item => {
            if (filters.searchQuery && !item.taskName?.toLowerCase().includes(filters.searchQuery.toLowerCase())) {
                return;
            }

            buckets[bucketOf(item, now)].push(item);
        });
    }

    return {
        items: boardItems,
        buckets,
        isLoading,
        error,
        dateRange,
        setDateRange,
        showCompleted,
        setShowCompleted,
        updateStatus,
        isItemUpdating: (taskId: number, date: string) => pendingStatuses.some(item => item.taskId === taskId && item.date === date),
        dataUpdatedAt,
        isFetching,
        isRefetchError,
        isUpdating: statusMutation.isPending,
    };
}
