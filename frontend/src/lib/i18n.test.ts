import { afterEach, describe, expect, it } from 'vitest';
import i18n from './i18n';

describe('language of the page', () => {
    afterEach(async () => { await i18n.changeLanguage('en'); });

    it('follows the language in use', async () => {
        await i18n.changeLanguage('fr');
        expect(document.documentElement.lang).toBe('fr');
        await i18n.changeLanguage('en');
        expect(document.documentElement.lang).toBe('en');
    });
});
