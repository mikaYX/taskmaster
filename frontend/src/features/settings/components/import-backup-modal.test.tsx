import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportBackupModal } from './import-backup-modal';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe('choosing the backup file', () => {
    it.each(['Enter', ' '])('opens the file picker from the keyboard (%j)', (key) => {
        render(<ImportBackupModal open onOpenChange={vi.fn()} onSuccess={vi.fn()} />);
        const input = document.querySelector('input[type="file"]') as HTMLInputElement;
        const open = vi.spyOn(input, 'click').mockImplementation(() => {});
        const zone = screen.getByRole('button', { name: /importBackupModal\.clickToUpload/ });
        expect(zone.getAttribute('tabindex')).toBe('0');
        fireEvent.keyDown(zone, { key });
        expect(open).toHaveBeenCalledTimes(1);
    });
});
