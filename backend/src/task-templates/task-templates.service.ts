import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { extname } from 'node:path';
import { PrismaService } from '../prisma';
import { GlobalValidationPipe } from '../common/pipes/validation.pipe';
import { CreateTaskDto } from '../tasks/dto/create-task.dto';
import { ProcedureStorageService } from '../tasks/procedure-storage.service';
import { TasksService } from '../tasks/tasks.service';
import type {
  CreateTaskTemplateDto,
  DeployTaskTemplateDto,
  UpdateTaskTemplateDto,
} from './task-template.dto';
import {
  anchorRule,
  definitionOf,
  type TemplateDefinition,
} from './template-definition';

type Actor = { id: number; role: string };

@Injectable()
export class TaskTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly files: ProcedureStorageService,
  ) {}

  private canManage(template: { createdById: number | null }, actor: Actor) {
    return actor.role === 'SUPER_ADMIN' || template.createdById === actor.id;
  }

  private async editable(id: number, actor: Actor) {
    const template = await this.prisma.client.taskTemplate.findUnique({
      where: { id },
    });
    if (!template) throw new NotFoundException(`Template ${id} not found`);
    if (!this.canManage(template, actor)) {
      throw new ForbiddenException(
        'Only its author or a super admin can change a template',
      );
    }
    return template;
  }

  /** A name is taken: said as such rather than as a database error. */
  private async uniquelyNamed<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('A template already has this name');
      }
      throw error;
    }
  }

  async findOne(id: number, actor: Actor) {
    const template = await this.editable(id, actor);
    return {
      id: template.id,
      name: template.name,
      definition: template.definition as unknown as TemplateDefinition,
      hasProcedureFile: !!template.procedureFile,
    };
  }

  async update(id: number, dto: UpdateTaskTemplateDto, actor: Actor) {
    const template = await this.editable(id, actor);
    const definition = definitionOf({
      ...(template.definition as object),
      ...dto.definition,
    });
    // An edited template must stay deployable: checked like a task created today.
    const today = new Date().toISOString().slice(0, 10);
    await new GlobalValidationPipe().transform(
      {
        ...definition,
        startDate: today,
        rrule: definition.rrule
          ? anchorRule(definition.rrule, today)
          : undefined,
      },
      { type: 'body', metatype: CreateTaskDto },
    );
    await this.uniquelyNamed(() =>
      this.prisma.client.taskTemplate.update({
        where: { id },
        data: {
          name: dto.name,
          definition: definition as unknown as Prisma.InputJsonValue,
        },
      }),
    );
    return { id, name: dto.name };
  }

  private assertSites(siteIds: number[]) {
    if (this.prisma.isSuperAdmin()) return;
    const allowed = this.prisma.getUserSiteIds();
    if (!siteIds.every((siteId) => allowed.includes(siteId))) {
      throw new ForbiddenException('You do not have access to this site');
    }
  }

  async findAll(actor: Actor) {
    const templates = await this.prisma.client.taskTemplate.findMany({
      orderBy: { name: 'asc' },
    });
    return templates.map((template) => {
      const definition = template.definition as unknown as TemplateDefinition;
      return {
        id: template.id,
        name: template.name,
        taskName: definition.name,
        description: definition.description,
        periodicity: definition.periodicity,
        checklistSteps: definition.executionChecklist?.length ?? 0,
        hasProcedure: !!(template.procedureFile || definition.procedureUrl),
        createdByName: template.createdByName,
        canManage: this.canManage(template, actor),
      };
    });
  }

  async create(
    dto: CreateTaskTemplateDto,
    actor: Actor & { username: string },
  ) {
    const task = await this.prisma.client.task.findFirst({
      where: { id: dto.taskId, deletedAt: null },
    });
    if (!task) throw new NotFoundException(`Task ${dto.taskId} not found`);
    this.assertSites([task.siteId]);

    const source = task.procedureUrl?.startsWith('local:')
      ? task.procedureUrl.slice('local:'.length)
      : null;
    const created = await this.uniquelyNamed(() =>
      this.prisma.client.taskTemplate.create({
        data: {
          name: dto.name,
          definition: definitionOf(task) as unknown as Prisma.InputJsonValue,
          createdById: actor.id,
          createdByName: actor.username,
        },
      }),
    );
    if (source) {
      // The template keeps its own copy: the source task may change or go away.
      const file = `template-${created.id}_procedure${extname(source)}`;
      try {
        await this.files.copyFile(source, file);
        await this.prisma.client.taskTemplate.update({
          where: { id: created.id },
          data: { procedureFile: file },
        });
      } catch (error) {
        await this.files.deleteSpecificFile(file);
        await this.prisma.client.taskTemplate.delete({
          where: { id: created.id },
        });
        throw error;
      }
    }
    return { id: created.id, name: created.name };
  }

  /** Creates one task per site, or none at all. */
  async deploy(id: number, dto: DeployTaskTemplateDto) {
    this.assertSites(dto.siteIds);
    const template = await this.prisma.client.taskTemplate.findUnique({
      where: { id },
    });
    if (!template) throw new NotFoundException(`Template ${id} not found`);
    const sites = await this.prisma.client.site.findMany({
      where: { id: { in: dto.siteIds }, isActive: true },
      select: { id: true, timezone: true },
    });
    if (sites.length !== dto.siteIds.length) {
      throw new BadRequestException('Unknown or inactive site');
    }

    const definition = template.definition as unknown as TemplateDefinition;
    const pipe = new GlobalValidationPipe();
    // Every task is checked against today's creation rules before any is written.
    const drafts = await Promise.all(
      sites.map(async (site) => ({
        siteId: site.id,
        task: (await pipe.transform(
          {
            ...definition,
            startDate: dto.startDate,
            rrule: definition.rrule
              ? anchorRule(definition.rrule, dto.startDate)
              : undefined,
            // Same default as a new task: the site, else the person creating it.
            timezone: site.timezone ?? dto.timezone ?? definition.timezone,
          },
          { type: 'body', metatype: CreateTaskDto },
        )) as CreateTaskDto,
      })),
    );

    const copies: string[] = [];
    try {
      return await this.prisma.client.$transaction(
        async (tx) => {
          const deployed: { taskId: number; siteId: number }[] = [];
          for (const draft of drafts) {
            const task = await this.tasks.create(draft.task, {
              siteId: draft.siteId,
              tx,
            });
            if (template.procedureFile) {
              const file = `${task.id}_procedure${extname(template.procedureFile)}`;
              copies.push(file);
              await this.files.copyFile(template.procedureFile, file);
              await tx.task.update({
                where: { id: task.id },
                data: { procedureUrl: `local:${file}` },
              });
            }
            deployed.push({ taskId: task.id, siteId: draft.siteId });
          }
          return deployed;
        },
        { timeout: 30_000 },
      );
    } catch (error) {
      await Promise.all(
        copies.map((file) => this.files.deleteSpecificFile(file)),
      );
      throw error;
    }
  }

  async remove(id: number, actor: Actor) {
    const template = await this.editable(id, actor);
    await this.prisma.client.taskTemplate.delete({ where: { id } });
    if (template.procedureFile) {
      await this.files.deleteSpecificFile(template.procedureFile);
    }
    return template.name;
  }
}
