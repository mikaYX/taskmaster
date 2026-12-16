/**
 * Two letters for an avatar: "Amadou Diallo" gives AD, "Thomas Le Goff" TL.
 * Without a full name, an identifier is read the same way: "amadou.diallo@site.fr" gives AD.
 */
export function initialsOf(name: string | null | undefined): string {
    const value = (name ?? '').trim();
    const words = (/\s/.test(value) ? value.split(/\s+/) : value.split('@')[0].split(/[._-]+/))
        .map((word) => word.match(/[\p{L}\p{N}].*/u)?.[0] ?? '')
        .filter(Boolean);
    if (words.length === 0) return '?';
    const letters = words.length === 1 ? [...words[0]].slice(0, 2) : words.slice(0, 2).map((word) => [...word][0]);
    return letters.join('').toUpperCase();
}
