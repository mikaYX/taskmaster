import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LinkedText } from './linked-text';

describe('LinkedText', () => {
    it('links web addresses without the punctuation around them', () => {
        const { container } = render(<p><LinkedText text="See https://example.com/a?b=1, then (http://example.org)." /></p>);
        expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a?b=1', 'http://example.org']);
        expect(container.textContent).toBe('See https://example.com/a?b=1, then (http://example.org).');
    });

    it('leaves other schemes as text', () => {
        render(<LinkedText text="javascript:alert(1) ftp://example.com" />);
        expect(screen.queryByRole('link')).toBeNull();
    });
});
