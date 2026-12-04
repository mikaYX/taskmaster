/** The part of a checklist step that places it in the hierarchy (one level only). */
export interface StructuredStep {
  id: string;
  kind: string;
  /** Sub-step of the closest main step above it. */
  sub?: boolean;
  /** On a main checkbox step: when its sub-steps apply. Absent means always. */
  subStepsWhen?: 'ALWAYS' | 'FAILED';
}

export interface DescribedStep<T extends StructuredStep> {
  step: T;
  /** Set on sub-steps only. A flagged step with nothing above it is a main step. */
  parent?: T;
  /** Main checkbox step answered "compliant / non-compliant", which reveals its sub-steps. */
  conditional: boolean;
  /** Sub-step that only applies when its parent is non-compliant. */
  onlyIfFailed: boolean;
}

/** Only a checkbox step can hide its sub-steps until it is found non-compliant. */
const revealsOnFailure = (step: StructuredStep) =>
  step.kind === 'CHECK' && step.subStepsWhen === 'FAILED';

export function describeSteps<T extends StructuredStep>(
  steps: T[],
): DescribedStep<T>[] {
  let main: T | undefined;
  return steps.map((step, index) => {
    const parent = step.sub ? main : undefined;
    if (!parent) main = step;
    return {
      step,
      parent,
      conditional: !parent && revealsOnFailure(step) && !!steps[index + 1]?.sub,
      onlyIfFailed: !!parent && revealsOnFailure(parent),
    };
  });
}
