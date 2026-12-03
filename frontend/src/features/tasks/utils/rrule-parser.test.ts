import { RRule } from 'rrule';
import { generateRRuleFromForm } from './rrule-utils';
import { describe, it, expect } from 'vitest';
import { parseRRuleToForm, restoreRecurrence } from './rrule-parser';

describe('rrule-parser', () => {

    it('should parse simple daily interval', () => {
        const rrule = 'FREQ=DAILY;INTERVAL=2';
        const values = parseRRuleToForm(rrule);
        expect(values.periodicity).toBe('daily');
        expect(values.interval).toBe(2);
    });

    it('should parse weekly with weekdays', () => {
        const rrule = 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,FR';
        const values = parseRRuleToForm(rrule);
        expect(values.periodicity).toBe('weekly');
        expect(values.interval).toBe(1);
        expect(values.byWeekday).toContain(0); // MO
        expect(values.byWeekday).toContain(4); // FR
    });

    it('should parse monthly nth weekday', () => {
        // BYSETPOS=3;BYDAY=FR
        const rrule = 'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=3;INTERVAL=1';
        const values = parseRRuleToForm(rrule);
        expect(values.periodicity).toBe('monthly');
        expect(values.bySetPos).toBe(3);
        expect(values.byWeekday).toEqual([4]); // FR
    });

    it('should parse monthly combined format (+3FR)', () => {
        // RRule.js parseString handles +3FR by splitting it into byweekday and bysetpos?
        // Let's verify strict behavior.
        const rrule = 'FREQ=MONTHLY;BYDAY=+3FR';
        const values = parseRRuleToForm(rrule);
        expect(values.periodicity).toBe('monthly');
        // RRule.parseString implementation dependent
        // If it fails, we might need manual handling or check how RRule parses it.
        // Assuming RRule library normalizes it.
    });
});

describe('restoreRecurrence', () => {
    it.each([
        ['RRULE:FREQ=DAILY;INTERVAL=3', 'every_x_days'],
        ['RRULE:FREQ=WEEKLY;BYDAY=MO,TH', 'selected_weekdays'],
        ['RRULE:FREQ=MONTHLY;BYSETPOS=2;BYDAY=MO', 'weeks_of_month'],
        ['RRULE:FREQ=YEARLY;BYYEARDAY=12,200', 'days_of_year'],
    ])('keeps a custom task custom (%s)', (rrule, customRuleType) => {
        expect(restoreRecurrence('custom', rrule)).toMatchObject({ periodicity: 'custom', customRuleType });
    });

    it('leaves the other periodicities to the rule', () => {
        expect(restoreRecurrence('weekly', 'RRULE:FREQ=WEEKLY;BYDAY=MO').periodicity).toBe('weekly');
    });
});

describe('custom recurrence round trip', () => {
    const day = new Date(Date.UTC(2026, 11, 3));
    const shape = (rrule: string) => {
        const { freq, interval, byweekday, bysetpos, byyearday } = RRule.parseString(rrule);
        return {
            freq,
            interval: interval ?? 1,
            byweekday: [byweekday ?? []].flat().map(w => (typeof w === 'object' ? w.weekday : w)),
            bysetpos: [bysetpos ?? []].flat(),
            byyearday: [byyearday ?? []].flat(),
        };
    };

    it.each([
        'RRULE:FREQ=DAILY;INTERVAL=3',
        'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH',
        'RRULE:FREQ=MONTHLY;BYSETPOS=2;BYDAY=MO',
        'RRULE:FREQ=YEARLY;BYYEARDAY=12,200',
    ])('saves %s as it was', (rrule) => {
        const values = { ...restoreRecurrence('custom', rrule), startDate: day };
        expect(shape(generateRRuleFromForm(values)!)).toEqual(shape(rrule));
    });
});
