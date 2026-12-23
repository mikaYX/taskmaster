const KEY = 'taskmaster-return-path';

/** A path of this application: a full address, or one starting with `//`, would lead elsewhere. */
const isInternal = (path: string | null): path is string => !!path && /^\/(?![/\\])/.test(path);

/** Keeps the page that asked for a login, in this tab only. */
export function saveReturnPath(path: string): void {
    if (path === '/' || !isInternal(path) || /^\/(login|setup)\b/.test(path)) return;
    try {
        sessionStorage.setItem(KEY, path);
    } catch {
        // storage blocked: the login leads to the home page
    }
}

export function readReturnPath(): string {
    try {
        const path = sessionStorage.getItem(KEY);
        return isInternal(path) ? path : '/';
    } catch {
        return '/';
    }
}

export function clearReturnPath(): void {
    try {
        sessionStorage.removeItem(KEY);
    } catch {
        // nothing was kept
    }
}
