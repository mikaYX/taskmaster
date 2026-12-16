import { describeDue, todayInput } from './todo-due';
import i18n from '@/lib/i18n';

beforeAll(async () => {
    await i18n.changeLanguage('fr');
});

const now = new Date(2026, 9, 19, 15);

describe('describeDue', () => {
    it('says today and tomorrow in words', () => {
        expect(describeDue('2026-10-19T00:00:00.000Z', now)).toEqual({ label: "Aujourd'hui", overdue: false });
        expect(describeDue('2026-10-20T00:00:00.000Z', now)).toEqual({ label: 'Demain', overdue: false });
    });

    it('counts the days for the coming week', () => {
        expect(describeDue('2026-10-23T00:00:00.000Z', now)).toEqual({ label: 'Dans 4 j', overdue: false });
    });

    it('flags overdue todos with the number of days late', () => {
        expect(describeDue('2026-10-17T00:00:00.000Z', now)).toEqual({ label: 'En retard de 2 j', overdue: true });
    });

    it.each([0, 1, 12, 23])('is due today at %i h on the clock of the person, whatever their timezone', (hour) => {
        expect(describeDue('2026-10-19T00:00:00.000Z', new Date(2026, 9, 19, hour, 30))).toEqual({
            label: "Aujourd'hui",
            overdue: false,
        });
        expect(todayInput(new Date(2026, 9, 19, hour, 30))).toBe('2026-10-19');
    });

    it('falls back to a short date beyond a week', () => {
        const { label, overdue } = describeDue('2026-11-02T00:00:00.000Z', now);
        expect(overdue).toBe(false);
        expect(label).toMatch(/2/);
    });

    it('follows the app language', async () => {
        await i18n.changeLanguage('en');
        try {
            expect(describeDue('2026-10-19T00:00:00.000Z', now).label).toBe('Today');
            expect(describeDue('2026-10-17T00:00:00.000Z', now).label).toBe('Late by 2 d');
        } finally {
            await i18n.changeLanguage('fr');
        }
    });
});
