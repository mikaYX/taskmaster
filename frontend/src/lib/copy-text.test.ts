import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyText } from './copy-text';

describe('copyText', () => {
    const setClipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
    beforeEach(() => { document.body.innerHTML = ''; });
    afterEach(() => { setClipboard(undefined); Reflect.deleteProperty(document, 'execCommand'); });

    it('uses the clipboard of the browser', async () => {
        const writeText = vi.fn(async () => undefined);
        setClipboard({ writeText });
        await copyText('ABC');
        expect(writeText).toHaveBeenCalledWith('ABC');
    });

    it('copies over plain HTTP, from inside the open dialog', async () => {
        setClipboard(undefined);
        document.body.innerHTML = '<div role="dialog"><button>copy</button></div>';
        const button = document.querySelector('button')!;
        button.focus();
        const selected: string[] = [];
        Object.assign(document, { execCommand: () => {
            const area = document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!;
            selected.push(area.value.slice(area.selectionStart, area.selectionEnd));
            return true;
        } });
        await copyText('ABC\nDEF');
        expect(selected).toEqual(['ABC\nDEF']);
        expect(document.querySelector('textarea')).toBeNull();
        expect(document.activeElement).toBe(button);
    });

    it('says when nothing was copied', async () => {
        setClipboard(undefined);
        Object.assign(document, { execCommand: () => false });
        await expect(copyText('ABC')).rejects.toThrow();
    });
});
