import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { format } from 'date-fns';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToday } from '@/hooks/use-today';
import { useTaskBoard } from './use-task-board';

const getBoard = vi.hoisted(() => vi.fn(async () => ({ items: [] })));
vi.mock('@/api/tasks', () => ({ tasksApi: { getBoard } }));

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
const day = (date: Date) => format(date, 'yyyy-MM-dd');
const nextMinute = () => act(async () => { await vi.advanceTimersByTimeAsync(61_000); });

describe('a page left open past midnight', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 2, 4, 23, 59, 30));
    });
    afterEach(() => vi.useRealTimers());

    it('moves the board to the new day', async () => {
        const { result } = renderHook(() => useTaskBoard(), { wrapper });
        expect(day(result.current.dateRange.start)).toBe('2026-03-04');
        await nextMinute();
        expect([result.current.dateRange.start, result.current.dateRange.end].map(day)).toEqual(['2026-03-05', '2026-03-05']);
        expect(getBoard).toHaveBeenLastCalledWith(new Date(2026, 2, 5).toISOString(), new Date(2026, 2, 5, 23, 59, 59, 999).toISOString(), undefined, undefined);
    });

    it('slides the last 7 days', async () => {
        const { result } = renderHook(() => useTaskBoard(), { wrapper });
        act(() => result.current.setDateRange({ start: new Date(2026, 1, 26), end: new Date(2026, 2, 4) }));
        await nextMinute();
        expect([result.current.dateRange.start, result.current.dateRange.end].map(day)).toEqual(['2026-02-27', '2026-03-05']);
    });

    it('keeps the dates picked by hand', async () => {
        const { result } = renderHook(() => useTaskBoard(), { wrapper });
        act(() => result.current.setDateRange({ start: new Date(2026, 2, 1), end: new Date(2026, 2, 3) }));
        await nextMinute();
        expect([result.current.dateRange.start, result.current.dateRange.end].map(day)).toEqual(['2026-03-01', '2026-03-03']);
    });

    it('catches up as soon as the computer wakes up', () => {
        const { result } = renderHook(() => useToday());
        vi.setSystemTime(new Date(2026, 2, 6, 8));
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(result.current).toBe('2026-03-06');
    });
});
