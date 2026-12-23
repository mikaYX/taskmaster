import { subDays, subMonths, subWeeks, subYears } from 'date-fns';
import { IsValidRecurrenceDateConstraint } from './date-recurrence.validator';

describe('IsValidRecurrenceDateConstraint', () => {
  let validator: IsValidRecurrenceDateConstraint;

  beforeEach(() => {
    validator = new IsValidRecurrenceDateConstraint();
  });

  /** Today as the form sends it. */
  const todayText = () => new Date().toISOString().slice(0, 10);

  describe('DAILY recurrence', () => {
    afterEach(() => jest.useRealTimers());

    it('should accept today as startDate', () => {
      const today = todayText();
      const result = validator.validate(today, {
        object: { recurrence: 'DAILY', startDate: today },
      } as any);
      expect(result).toBe(true);
    });

    it.each([
      // 20:30 on the 10th in New York is already the 11th in UTC.
      ['America/New_York', '2026-06-11T00:30:00Z', '2026-06-10', true],
      ['America/New_York', '2026-06-11T00:30:00Z', '2026-06-09', false],
      // 00:30 on the 11th in Paris is still the 10th in UTC.
      ['Europe/Paris', '2026-06-10T22:30:00Z', '2026-06-11', true],
      ['Europe/Paris', '2026-06-10T22:30:00Z', '2026-06-10', false],
      [undefined, '2026-06-10T22:30:00Z', '2026-06-10', true],
      ['Nowhere/Land', '2026-06-10T22:30:00Z', '2026-06-10', true],
    ])(
      'reads today in the time zone of the task (%s, at %s, %s: %s)',
      (timezone, now, startDate, accepted) => {
        jest.useFakeTimers().setSystemTime(new Date(now));
        expect(
          validator.validate(startDate, {
            object: { periodicity: 'daily', startDate, timezone },
          } as any),
        ).toBe(accepted);
      },
    );

    it('leaves a date that cannot be read to its own validator', () => {
      expect(
        validator.validate('soon', {
          object: { periodicity: 'daily', startDate: 'soon' },
        } as any),
      ).toBe(true);
    });

    it('should reject yesterday as startDate', () => {
      const yesterday = subDays(new Date(), 1);
      const result = validator.validate(yesterday, {
        object: { recurrence: 'DAILY', startDate: yesterday },
      } as any);
      expect(result).toBe(false);
    });
  });

  describe('WEEKLY recurrence', () => {
    it('should accept this week as dueDate', () => {
      const thisWeek = new Date();
      const result = validator.validate(thisWeek, {
        object: { recurrence: 'WEEKLY', dueDate: thisWeek },
      } as any);
      expect(result).toBe(true);
    });

    it('should reject 2 weeks ago as dueDate', () => {
      const twoWeeksAgo = subWeeks(new Date(), 2);
      const result = validator.validate(twoWeeksAgo, {
        object: { recurrence: 'WEEKLY', dueDate: twoWeeksAgo },
      } as any);
      expect(result).toBe(false);
    });
  });

  describe('MONTHLY recurrence', () => {
    it('should accept this month as dueDate', () => {
      const thisMonth = new Date();
      const result = validator.validate(thisMonth, {
        object: { recurrence: 'MONTHLY', dueDate: thisMonth },
      } as any);
      expect(result).toBe(true);
    });

    it('should reject 2 months ago as dueDate', () => {
      const twoMonthsAgo = subMonths(new Date(), 2);
      const result = validator.validate(twoMonthsAgo, {
        object: { recurrence: 'MONTHLY', dueDate: twoMonthsAgo },
      } as any);
      expect(result).toBe(false);
    });
  });

  describe('YEARLY recurrence', () => {
    it('should accept this year as dueDate', () => {
      const thisYear = new Date();
      const result = validator.validate(thisYear, {
        object: { recurrence: 'YEARLY', dueDate: thisYear },
      } as any);
      expect(result).toBe(true);
    });

    it('should reject 2 years ago as dueDate', () => {
      const twoYearsAgo = subYears(new Date(), 2);
      const result = validator.validate(twoYearsAgo, {
        object: { recurrence: 'YEARLY', dueDate: twoYearsAgo },
      } as any);
      expect(result).toBe(false);
    });
  });

  describe('CUSTOM recurrence (CRON)', () => {
    it('should accept today as dueDate', () => {
      const today = todayText();
      const result = validator.validate(today, {
        object: { periodicity: 'CRON', dueDate: today },
      } as any);
      expect(result).toBe(true);
    });

    it('should reject yesterday as dueDate', () => {
      const yesterday = subDays(new Date(), 1);
      const result = validator.validate(yesterday, {
        object: { periodicity: 'CRON', dueDate: yesterday },
      } as any);
      expect(result).toBe(false);
    });
  });

  describe('Non-recurrent tasks', () => {
    it('should accept any date if periodicity is ONCE', () => {
      const yesterday = subDays(new Date(), 1);
      const result = validator.validate(yesterday, {
        object: { periodicity: 'ONCE', startDate: yesterday },
      } as any);
      expect(result).toBe(true);
    });

    it('should accept any date if no recurrence is provided', () => {
      const yesterday = subDays(new Date(), 1);
      const result = validator.validate(yesterday, {
        object: { startDate: yesterday },
      } as any);
      expect(result).toBe(true);
    });
  });
});
