const key = (userId: number) => `execution-optional-steps-open:${userId}`;

/**
 * Optional checklist steps are folded away until the person opens them. The choice is kept per
 * person on this browser; a storage that cannot be used just means they start folded.
 */
export function readOptionalStepsOpen(userId: number | null): boolean {
    if (userId === null) return false;
    try {
        return localStorage.getItem(key(userId)) === 'true';
    } catch {
        return false;
    }
}

export function writeOptionalStepsOpen(userId: number | null, open: boolean): void {
    if (userId === null) return;
    try {
        localStorage.setItem(key(userId), String(open));
    } catch {
        // The choice then only lasts while the dialog is open.
    }
}
