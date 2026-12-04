import { BadRequestException } from '@nestjs/common';
import { describeSteps } from './checklist-structure';
import { ChecklistStepDto, ExecutionAnswerDto } from './dto/execution.dto';
import { isPhotoAnswer } from './photo-answer';

export interface ExecutionAnswerSnapshot {
  id: string;
  label: string;
  kind: ChecklistStepDto['kind'];
  required: boolean;
  /** Absent on a step only pointed out as a problem. */
  value?: string | number | boolean | string[];
  problem?: true;
  /** Set on sub-steps: the main step they belonged to, which may have no answer. */
  parentId?: string;
  parentLabel?: string;
  /** Set on a step answered "compliant / non-compliant". */
  conditional?: true;
}

export function prepareExecutionRecord(
  checklist: unknown,
  answers: ExecutionAnswerDto[] | undefined,
  status: string,
  problemStepIds: string[] = [],
): ExecutionAnswerSnapshot[] | undefined {
  const steps = Array.isArray(checklist)
    ? (checklist as ChecklistStepDto[])
    : [];
  const problems = new Set(problemStepIds);
  if (problems.size && status !== 'FAILED') {
    throw new BadRequestException('Only a failure can point out a problem');
  }
  if (problemStepIds.some((id) => !steps.some((step) => step.id === id))) {
    throw new BadRequestException('Unknown or duplicate checklist step');
  }
  if (!steps.length && !answers?.length) return undefined;
  if (answers === undefined && !problems.size && status !== 'SUCCESS') {
    return undefined;
  }
  const byId = new Map<string, unknown>();
  for (const answer of answers ?? []) {
    if (byId.has(answer.id) || !steps.some((step) => step.id === answer.id)) {
      throw new BadRequestException('Unknown or duplicate checklist step');
    }
    byId.set(answer.id, answer.value);
  }
  return describeSteps(steps).flatMap(
    ({ step, parent, conditional, onlyIfFailed }) => {
      // Sub-steps that do not apply are neither required nor recorded. A failure
      // keeps them all: any of them may be where it went wrong.
      if (
        status !== 'FAILED' &&
        onlyIfFailed &&
        byId.get(parent!.id) !== false
      ) {
        return [];
      }
      const value = byId.get(step.id);
      const absent =
        value === undefined ||
        value === null ||
        value === '' ||
        (Array.isArray(value) && !value.length);
      // "Non-compliant" is an answer: its sub-steps then carry the requirement.
      const unticked = step.kind === 'CHECK' && !conditional && value !== true;
      if (status === 'SUCCESS' && step.required && (absent || unticked)) {
        throw new BadRequestException(
          `Required checklist step is incomplete: ${step.label}`,
        );
      }
      const problem = problems.has(step.id);
      if (absent && !problem) return [];
      const valid =
        step.kind === 'CHECK'
          ? typeof value === 'boolean'
          : step.kind === 'NUMBER'
            ? typeof value === 'number' && Number.isFinite(value)
            : step.kind === 'PHOTO'
              ? isPhotoAnswer(value)
              : typeof value === 'string' &&
                value.trim().length > 0 &&
                value.length <= 2000;
      if (!absent && !valid)
        throw new BadRequestException(
          `Invalid answer for checklist step: ${step.label}`,
        );
      return [
        {
          id: step.id,
          label: step.label,
          kind: step.kind,
          required: step.required,
          ...(!absent && { value: value as ExecutionAnswerSnapshot['value'] }),
          ...(problem && { problem: true as const }),
          ...(parent && { parentId: parent.id, parentLabel: parent.label }),
          ...(conditional && { conditional }),
        },
      ];
    },
  );
}
