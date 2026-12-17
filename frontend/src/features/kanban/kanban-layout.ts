import type { KanbanBoard } from '@/api/kanban';

/** Draggable ids carry their kind: a card and a column may share a number. */
export const cardKey = (id: number) => `card-${id}`;
export const columnKey = (id: number) => `col-${id}`;
export const isColumnKey = (key: unknown): key is string => typeof key === 'string' && key.startsWith('col-');
export const isCardKey = (key: unknown): key is string => typeof key === 'string' && key.startsWith('card-');
export const idOfKey = (key: string) => Number(key.slice(key.indexOf('-') + 1));

/** Card keys of every column, in the order of the board. */
export type Layout = Record<string, string[]>;

export function layoutOf(board: KanbanBoard): Layout {
    return Object.fromEntries(board.columns.map((column) => [columnKey(column.id), column.cards.map((card) => cardKey(card.id))]));
}

/** The column that holds a card key, or that is the key itself. */
export function containerOf(layout: Layout, key: string): string | undefined {
    if (key in layout) return key;
    return Object.keys(layout).find((column) => layout[column].includes(key));
}

/** The card moved to a column, at an index (the end when it is past the last card). */
export function withCardAt(layout: Layout, key: string, column: string, index: number): Layout {
    const next: Layout = {};
    for (const [name, keys] of Object.entries(layout)) next[name] = keys.filter((k) => k !== key);
    const target = next[column] ?? [];
    target.splice(Math.max(0, Math.min(index, target.length)), 0, key);
    next[column] = target;
    return next;
}
