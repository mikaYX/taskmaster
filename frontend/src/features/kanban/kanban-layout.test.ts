import { describe, expect, it } from 'vitest';
import { containerOf, idOfKey, isCardKey, isColumnKey, withCardAt, type Layout } from './kanban-layout';

const layout: Layout = { 'col-1': ['card-1', 'card-2'], 'col-2': ['card-3'] };

describe('kanban layout', () => {
    it('tells cards from columns and reads their ids', () => {
        expect(isCardKey('card-4')).toBe(true);
        expect(isColumnKey('card-4')).toBe(false);
        expect(isColumnKey('col-4')).toBe(true);
        expect(idOfKey('card-12')).toBe(12);
    });

    it('finds the column of a card, or the column itself', () => {
        expect(containerOf(layout, 'card-3')).toBe('col-2');
        expect(containerOf(layout, 'col-1')).toBe('col-1');
        expect(containerOf(layout, 'card-99')).toBeUndefined();
    });

    it('moves a card to another column at a place', () => {
        expect(withCardAt(layout, 'card-1', 'col-2', 0)).toEqual({ 'col-1': ['card-2'], 'col-2': ['card-1', 'card-3'] });
        expect(withCardAt(layout, 'card-1', 'col-2', 9)['col-2']).toEqual(['card-3', 'card-1']);
    });

    it('reorders inside a column', () => {
        expect(withCardAt(layout, 'card-1', 'col-1', 1)['col-1']).toEqual(['card-2', 'card-1']);
    });

    it('does not change the layout it receives', () => {
        withCardAt(layout, 'card-1', 'col-2', 0);
        expect(layout['col-1']).toEqual(['card-1', 'card-2']);
    });
});
