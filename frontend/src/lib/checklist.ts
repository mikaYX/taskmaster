import type { ChecklistStep } from '@/api/types';

/** Mirrors backend/src/tasks/checklist-structure.ts, which enforces the same rules. */
export interface DescribedStep {
    step: ChecklistStep;
    /** Set on sub-steps only. */
    parent?: ChecklistStep;
    /** Position shown to people: "3" for a main step, "3.1" for its first sub-step. */
    number: string;
    /** Main checkbox step answered "compliant / non-compliant", which reveals its sub-steps. */
    conditional: boolean;
    /** Sub-step that only applies when its parent is non-compliant. */
    onlyIfFailed: boolean;
}

const revealsOnFailure = (step: ChecklistStep) => step.kind === 'CHECK' && step.subStepsWhen === 'FAILED';

export function describeSteps(steps: ChecklistStep[]): DescribedStep[] {
    let main: ChecklistStep | undefined;
    let mainCount = 0;
    let subCount = 0;
    return steps.map((step, index) => {
        const parent = step.sub ? main : undefined;
        if (parent) subCount++;
        else {
            main = step;
            mainCount++;
            subCount = 0;
        }
        return {
            step,
            parent,
            number: parent ? `${mainCount}.${subCount}` : String(mainCount),
            conditional: !parent && revealsOnFailure(step) && !!steps[index + 1]?.sub,
            onlyIfFailed: !!parent && revealsOnFailure(parent),
        };
    });
}

/** Keeps a definition coherent: nothing above the first step, settings only where they apply. */
function normalize(steps: ChecklistStep[]): ChecklistStep[] {
    return steps.map((step, index) => {
        const next = { ...step };
        if (index === 0 || !next.sub) delete next.sub;
        if (next.sub || next.kind !== 'CHECK' || next.subStepsWhen !== 'FAILED') delete next.subStepsWhen;
        return next;
    });
}

/** Index after the last sub-step of the main step at `start`. */
function blockEnd(steps: ChecklistStep[], start: number): number {
    let end = start + 1;
    while (steps[end]?.sub) end++;
    return end;
}

export function updateStep(steps: ChecklistStep[], index: number, data: Partial<ChecklistStep>): ChecklistStep[] {
    return normalize(steps.map((step, i) => i === index ? { ...step, ...data } : step));
}

/** The sub-steps of a removed main step become main steps rather than moving to another one. */
export function removeStep(steps: ChecklistStep[], index: number): ChecklistStep[] {
    const end = steps[index].sub ? index + 1 : blockEnd(steps, index);
    return normalize([
        ...steps.slice(0, index),
        ...steps.slice(index + 1, end).map(step => ({ ...step, sub: false })),
        ...steps.slice(end),
    ]);
}

/**
 * Moves a step up or down. A main step travels with its sub-steps; a sub-step stays under its main
 * step. Returns null when the move is not possible.
 */
export function moveStep(steps: ChecklistStep[], index: number, direction: -1 | 1): ChecklistStep[] | null {
    if (steps[index].sub) {
        const other = index + direction;
        if (!steps[other]?.sub) return null;
        const next = [...steps];
        [next[index], next[other]] = [next[other], next[index]];
        return next;
    }
    const end = blockEnd(steps, index);
    let first = index;
    let middle = end;
    let last: number;
    if (direction === 1) {
        if (end >= steps.length) return null;
        last = blockEnd(steps, end);
    } else {
        if (index === 0) return null;
        first = index - 1;
        while (first > 0 && steps[first].sub) first--;
        middle = index;
        last = end;
    }
    return [...steps.slice(0, first), ...steps.slice(middle, last), ...steps.slice(first, middle), ...steps.slice(last)];
}
