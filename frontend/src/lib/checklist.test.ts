import { describe, expect, it } from 'vitest';
import type { ChecklistStep } from '@/api/types';
import { describeSteps, moveStep, removeStep, updateStep } from './checklist';

const step = (id: string, extra: Partial<ChecklistStep> = {}): ChecklistStep => ({ id, label: id, kind: 'CHECK', required: true, ...extra });
const steps = [step('a'), step('b', { subStepsWhen: 'FAILED' }), step('b1', { sub: true }), step('b2', { sub: true }), step('c')];
const ids = (list: ChecklistStep[] | null) => list?.map(item => item.id).join(' ');

describe('checklist hierarchy', () => {
    it('numbers the steps and knows which ones depend on a non-compliance', () => {
        const described = describeSteps(steps);
        expect(described.map(item => item.number)).toEqual(['1', '2', '2.1', '2.2', '3']);
        expect(described[1].conditional).toBe(true);
        expect(described[2]).toMatchObject({ onlyIfFailed: true, parent: steps[1] });
        expect(described[4].parent).toBeUndefined();
    });
    it('moves a main step together with its sub-steps', () => {
        expect(ids(moveStep(steps, 1, -1))).toBe('b b1 b2 a c');
        expect(ids(moveStep(steps, 1, 1))).toBe('a c b b1 b2');
        expect(ids(moveStep(steps, 4, -1))).toBe('a c b b1 b2');
        expect(moveStep(steps, 0, -1)).toBeNull();
        expect(moveStep(steps, 4, 1)).toBeNull();
    });
    it('keeps a sub-step under its main step', () => {
        expect(ids(moveStep(steps, 2, 1))).toBe('a b b2 b1 c');
        expect(moveStep(steps, 2, -1)).toBeNull();
        expect(moveStep(steps, 3, 1)).toBeNull();
    });
    it('promotes the sub-steps of a removed main step', () => {
        const next = removeStep(steps, 1);
        expect(ids(next)).toBe('a b1 b2 c');
        expect(next.some(item => item.sub)).toBe(false);
    });
    it('drops the settings that no longer apply', () => {
        expect(updateStep(steps, 1, { kind: 'TEXT' })[1].subStepsWhen).toBeUndefined();
        expect(updateStep(steps, 1, { sub: true })[1]).not.toHaveProperty('subStepsWhen');
        expect(updateStep(steps, 0, { sub: true })[0]).not.toHaveProperty('sub');
    });
});
