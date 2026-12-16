import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TodoScope } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { TodoActor } from './todo-actor.service';
import {
  CreateTodoTemplateDto,
  UpdateTodoTemplateDto,
} from './dto/todo-template.dto';

const INCLUDE = {
  site: { select: { id: true, name: true } },
} satisfies Prisma.TodoTemplateInclude;

const isManager = (role: string) =>
  role === 'MANAGER' || role === 'ADMIN' || role === 'SUPER_ADMIN';

/**
 * Ready-made checklists. A template only fills the creation form: the todo made from it
 * is an ordinary one, and changing the template later does not touch it.
 */
@Injectable()
export class TodoTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  list(actor: TodoActor) {
    return this.prisma.client.todoTemplate.findMany({
      where: {
        OR: [
          { scope: TodoScope.PRIVATE, userId: actor.userId },
          {
            scope: TodoScope.COLLECTIVE,
            ...(actor.siteIds === null
              ? {}
              : { siteId: { in: actor.siteIds } }),
          },
        ],
      },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      include: INCLUDE,
    });
  }

  create(dto: CreateTodoTemplateDto, actor: TodoActor) {
    const scope = dto.scope ?? TodoScope.PRIVATE;
    this.assertCanShare(scope, actor);
    const siteId = dto.siteId ?? actor.siteId;
    if (siteId === undefined) {
      throw new BadRequestException('Choose a site for this template');
    }
    this.assertOwnSite(siteId, actor);
    return this.prisma.client.todoTemplate.create({
      data: {
        title: dto.title,
        description: dto.description || null,
        priority: dto.priority,
        subtasks: dto.subtasks,
        scope,
        siteId,
        userId: actor.userId,
      },
      include: INCLUDE,
    });
  }

  async update(id: number, dto: UpdateTodoTemplateDto, actor: TodoActor) {
    const template = await this.assertCanChange(id, actor);
    const scope = dto.scope ?? template.scope;
    this.assertCanShare(scope, actor);
    if (dto.siteId !== undefined && dto.siteId !== template.siteId) {
      this.assertOwnSite(dto.siteId, actor);
    }
    return this.prisma.client.todoTemplate.update({
      where: { id },
      data: {
        title: dto.title,
        description:
          dto.description !== undefined ? dto.description || null : undefined,
        priority: dto.priority,
        subtasks: dto.subtasks,
        scope,
        siteId: dto.siteId,
        // "Only me" is the person who picks it, not the one who wrote the shared template.
        userId: scope === TodoScope.PRIVATE ? actor.userId : undefined,
      },
      include: INCLUDE,
    });
  }

  async remove(id: number, actor: TodoActor) {
    await this.assertCanChange(id, actor);
    await this.prisma.client.todoTemplate.delete({ where: { id } });
    return { success: true };
  }

  private assertCanShare(scope: TodoScope, actor: TodoActor) {
    if (scope === TodoScope.COLLECTIVE && !isManager(actor.role)) {
      throw new ForbiddenException(
        'You need MANAGER or above role to share a template with a site',
      );
    }
  }

  private assertOwnSite(siteId: number, actor: TodoActor) {
    if (actor.siteIds !== null && !actor.siteIds.includes(siteId)) {
      throw new NotFoundException(`Site with ID ${siteId} not found`);
    }
  }

  /** Private: its owner. Shared: the managers of its site. */
  private async assertCanChange(id: number, actor: TodoActor) {
    const template = await this.prisma.client.todoTemplate.findUnique({
      where: { id },
    });
    const visible =
      template &&
      (template.scope === TodoScope.PRIVATE
        ? template.userId === actor.userId
        : actor.siteIds === null || actor.siteIds.includes(template.siteId));
    if (!visible) {
      throw new NotFoundException(`Template with ID ${id} not found`);
    }
    if (template.scope === TodoScope.COLLECTIVE && !isManager(actor.role)) {
      throw new ForbiddenException(
        'You need MANAGER or above role to change a shared template',
      );
    }
    return template;
  }
}
