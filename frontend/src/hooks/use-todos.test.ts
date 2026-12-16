import { describe, expect, it } from 'vitest';
import type { Todo } from '@/api/todos';
import { reordered } from './use-todos';

const list = (...ids: number[]) => ids.map((id) => ({ id, position: 0 }) as Todo);

describe('reordered', () => {
    it('shows the new order at once, without moving the other priorities', () => {
        const next = reordered(list(1, 5, 2, 6, 3), [3, 1, 2]);

        expect(next.map((t) => t.id)).toEqual([3, 5, 1, 6, 2]);
        expect(next.map((t) => t.position)).toEqual([1, 0, 2, 0, 3]);
    });

    it('leaves a list that holds none of them as it is', () => {
        expect(reordered(list(8, 9), [1, 2]).map((t) => t.id)).toEqual([8, 9]);
    });
});
