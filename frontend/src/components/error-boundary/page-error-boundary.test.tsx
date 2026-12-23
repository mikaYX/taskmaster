import { fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageErrorBoundary } from './page-error-boundary';

function Broken(): never { throw new Error('broken'); }

describe('PageErrorBoundary', () => {
    afterEach(() => vi.restoreAllMocks());

    it('leaves the error behind when another page is opened', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        render(
            <MemoryRouter initialEntries={['/a']}>
                <Link to="/b">open b</Link>
                <Routes>
                    <Route path="/a" element={<PageErrorBoundary context="A"><Broken /></PageErrorBoundary>} />
                    <Route path="/b" element={<PageErrorBoundary context="B"><p>PAGE B</p></PageErrorBoundary>} />
                </Routes>
            </MemoryRouter>,
        );
        expect(screen.queryByText('PAGE B')).toBeNull();
        fireEvent.click(screen.getByText('open b'));
        expect(screen.getByText('PAGE B')).toBeDefined();
    });

    it('names the page in the language of the screen', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        render(
            <MemoryRouter>
                <PageErrorBoundary context="nav.correctiveActions"><Broken /></PageErrorBoundary>
            </MemoryRouter>,
        );
        expect(screen.getByText('Context: Corrective actions')).toBeDefined();
    });
});
