/** Lower case without accents, so that "helene" finds "Hélène". */
export const normalizeText = (value: string | null | undefined) =>
    (value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/** Whether every word of the query is found in one of the values. */
export function matchesSearch(query: string, ...values: Array<string | null | undefined>): boolean {
    const haystack = values.map(normalizeText).join(' ');
    return normalizeText(query).split(/\s+/).every((word) => haystack.includes(word));
}

export const personName = (person: { fullname?: string | null; username: string }) => person.fullname || person.username;
