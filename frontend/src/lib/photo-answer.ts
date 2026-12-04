import type { ExecutionValue } from '@/api/types';

/** Mirrors backend/src/tasks/photo-answer.ts, which enforces the same limit. */
export const MAX_PHOTOS_PER_STEP = 10;

export function photoIdsOf(value: ExecutionValue | undefined): string[] {
    if (value === undefined || value === '') return [];
    return Array.isArray(value) ? value : [String(value)];
}
