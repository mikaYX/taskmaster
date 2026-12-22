import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import i18n from '@/lib/i18n';
import { getDateLocale } from './date-locale';

type Range = { startDate: string; endDate: string };

export const closureLength = ({ startDate, endDate }: Range) =>
    differenceInCalendarDays(parseISO(endDate), parseISO(startDate)) + 1;

/** "24 Dec 2026 to 1 Jan 2027", or one date for a single day. */
export function formatClosureDates(range: Range): string {
    const day = (value: string) => format(parseISO(value), 'PP', { locale: getDateLocale() });
    if (range.startDate === range.endDate) return day(range.startDate);
    return i18n.t('closures.range', { start: day(range.startDate), end: day(range.endDate) });
}
