import type { ValidatorChoice } from '@/api/types';
import { applyAssignment } from '@/features/todos/todo-assignment';

/** `user:<id>` or `group:<id>`, as the picker gives it, to what the API expects. */
export function validatorChoice(target: string | undefined): ValidatorChoice {
    const { groupId, assigneeId } = applyAssignment(target ? [target] : []);
    return { validatorId: assigneeId ? Number(assigneeId) : undefined, validatorGroupId: groupId ? Number(groupId) : undefined };
}
