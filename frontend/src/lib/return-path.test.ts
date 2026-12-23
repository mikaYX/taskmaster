import { beforeEach, describe, expect, it } from 'vitest';
import { clearReturnPath, readReturnPath, saveReturnPath } from './return-path';

describe('page asked for before the login', () => {
    beforeEach(() => sessionStorage.clear());

    it('gives the page back until it is cleared', () => {
        saveReturnPath('/todos?todo=4');
        expect(readReturnPath()).toBe('/todos?todo=4');
        clearReturnPath();
        expect(readReturnPath()).toBe('/');
    });

    it.each(['https://elsewhere.test', '//elsewhere.test', '/\\elsewhere.test', 'javascript:alert(1)', '/login', '/setup', '/', ''])('refuses %s', path => {
        saveReturnPath(path);
        expect(readReturnPath()).toBe('/');
    });

    it('does not trust what the storage holds', () => {
        sessionStorage.setItem('taskmaster-return-path', '//elsewhere.test');
        expect(readReturnPath()).toBe('/');
    });
});
