import { describe, expect, it } from 'vitest';
import { initialsOf } from './initials';

describe('initialsOf', () => {
    it.each([
        ['Amadou Diallo', 'AD'],
        ['Élodie Vasseur', 'ÉV'],
        ['Thomas Le Goff', 'TL'],
        ['Jean-Pierre Martin', 'JM'],
        ['amadou.diallo@demo.example.com', 'AD'],
        ['admin@example.com', 'AD'],
        ['Support', 'SU'],
        ['  TV (Atelier) ', 'TA'],
        ['', '?'],
        [null, '?'],
    ])('%s gives %s', (name, expected) => {
        expect(initialsOf(name)).toBe(expected);
    });
});
