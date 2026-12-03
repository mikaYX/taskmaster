import { describe, expect, it } from 'vitest';
import { formToTemplate, templateToForm } from './template-form';

const day = new Date(2026, 11, 3);
const definition = { name: 'Ronde', description: 'Vérifier', periodicity: 'custom', rrule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TH' };

describe('template form', () => {
    it('keeps a custom recurrence custom, and leaves the saved rule alone when untouched', () => {
        const initial = templateToForm(definition, day);
        expect(initial).toMatchObject({ periodicity: 'custom', customRuleType: 'selected_weekdays', byWeekday: [0, 3] });
        const saved = formToTemplate({ ...initial, name: 'Ronde de nuit' }, initial);
        expect(saved.name).toBe('Ronde de nuit');
        expect(saved).not.toHaveProperty('rrule');
        expect(saved).not.toHaveProperty('startDate');
        expect(saved).not.toHaveProperty('timezone');
    });

    it('sends the rule once the recurrence changes', () => {
        const initial = templateToForm(definition, day);
        expect(formToTemplate({ ...initial, byWeekday: [1] }, initial).rrule).toContain('BYDAY=TU');
    });
});
