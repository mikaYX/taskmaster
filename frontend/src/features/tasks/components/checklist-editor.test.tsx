import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChecklistEditor } from './checklist-editor';
import type { ChecklistStep } from '@/api/types';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
function Editor() {
    const [steps, setSteps] = useState<ChecklistStep[]>([]);
    return <><ChecklistEditor value={steps} onChange={setSteps} /><output data-testid="definition">{JSON.stringify(steps)}</output></>;
}
// jsdom lacks it, and the Radix select calls it when its list opens.
Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);
describe('optional checklist definition', () => {
    it('adds and configures a step with a stable identifier, then removes it', () => {
        render(<Editor />);
        fireEvent.click(screen.getByRole('button', { name: 'execution.addStep' }));
        const first = JSON.parse(screen.getByTestId('definition').textContent!)[0];
        expect(first.id).toMatch(/^[a-f0-9]{32}$/);
        fireEvent.change(screen.getByRole('textbox', { name: 'execution.stepLabel' }), { target: { value: 'Temperature' } });
        fireEvent.keyDown(screen.getByRole('combobox', { name: 'execution.stepKind' }), { key: 'ArrowDown' });
        fireEvent.click(screen.getByRole('option', { name: 'execution.kind.NUMBER' }));
        fireEvent.click(screen.getByRole('switch', { name: 'execution.required' }));
        expect(JSON.parse(screen.getByTestId('definition').textContent!)).toEqual([{ ...first, label: 'Temperature', kind: 'NUMBER', required: false }]);
        fireEvent.click(screen.getByRole('button', { name: 'execution.removeStep' }));
        expect(screen.getByTestId('definition').textContent).toBe('[]');
    });
    it('turns a step into a sub-step shown only on non-compliance, and moves them together', () => {
        render(<Editor />);
        const add = () => fireEvent.click(screen.getByRole('button', { name: 'execution.addStep' }));
        const definition = () => JSON.parse(screen.getByTestId('definition').textContent!) as ChecklistStep[];
        add(); add(); add();
        const ids = definition().map(step => step.id);
        const indent = screen.getAllByRole('button', { name: 'execution.indentStep' });
        expect((indent[0] as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(indent[2]);
        fireEvent.click(screen.getByRole('button', { name: 'execution.subStepsIfFailed' }));
        expect(definition()[1].subStepsWhen).toBe('FAILED');
        expect(definition()[2].sub).toBe(true);
        fireEvent.click(screen.getAllByRole('button', { name: 'execution.moveUp' })[1]);
        expect(definition().map(step => step.id)).toEqual([ids[1], ids[2], ids[0]]);
    });
});
