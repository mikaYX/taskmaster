/**
 * Copies a text, and rejects when nothing was copied. Browsers only offer the clipboard
 * API over HTTPS: an installation opened over plain HTTP goes through a selected field.
 */
export async function copyText(text: string): Promise<void> {
    if (navigator.clipboard) return navigator.clipboard.writeText(text);

    const focused = document.activeElement as HTMLElement | null;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;opacity:0';
    // Inside the open dialog, which takes the focus back from anything outside of it.
    (focused?.closest('[role="dialog"],[role="alertdialog"]') ?? document.body).append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    focused?.focus();
    if (!copied) throw new Error('The browser refused the copy');
}
