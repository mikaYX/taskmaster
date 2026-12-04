import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma';

export interface ValidatorChoice {
  validatorId?: number | null;
  validatorGroupId?: number | null;
}

/** People who may approve for a site: its managers, and super admins. */
export const validatorUsersWhere = (siteId: number): Prisma.UserWhereInput => ({
  deletedAt: null,
  OR: [
    { role: 'SUPER_ADMIN' },
    { role: 'MANAGER', sites: { some: { siteId } } },
  ],
});

export async function assertValidator(
  prisma: PrismaService,
  siteId: number,
  { validatorId, validatorGroupId }: ValidatorChoice,
): Promise<void> {
  if (!validatorId === !validatorGroupId) {
    throw new BadRequestException('Choose one validator: a person or a team');
  }
  const found = validatorId
    ? await prisma.client.user.findFirst({
        where: { id: validatorId, ...validatorUsersWhere(siteId) },
        select: { id: true },
      })
    : await prisma.client.group.findFirst({
        where: { id: validatorGroupId!, siteId, deletedAt: null },
        select: { id: true },
      });
  if (!found) {
    throw new BadRequestException(
      'The validator must be a manager or a team of the task site',
    );
  }
}

/**
 * Validation of a corrective action about to be created. The task's own setting wins over
 * whatever the person reporting the failure sent.
 */
export async function resolveNewValidation(
  prisma: PrismaService,
  task: { id: number; siteId: number },
  requested: ValidatorChoice,
  assignee: { assigneeId?: number | null; assigneeGroupId?: number | null },
): Promise<
  ({ needsValidation: true } & ValidatorChoice) | Record<string, never>
> {
  const imposed = await prisma.client.taskActionValidation.findUnique({
    where: { taskId: task.id },
  });
  if (imposed) {
    // A validator who has left never blocks the report: a manager names another one.
    return {
      needsValidation: true,
      validatorId: imposed.validatorId,
      validatorGroupId: imposed.validatorGroupId,
    };
  }
  const { validatorId, validatorGroupId } = requested;
  if (!validatorId && !validatorGroupId) return {};
  await assertValidator(prisma, task.siteId, requested);
  if (
    (validatorId && validatorId === assignee.assigneeId) ||
    (validatorGroupId && validatorGroupId === assignee.assigneeGroupId)
  ) {
    throw new BadRequestException(
      'The validator must differ from the person or team doing the action',
    );
  }
  return { needsValidation: true, validatorId, validatorGroupId };
}
