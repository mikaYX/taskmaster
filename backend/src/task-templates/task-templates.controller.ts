import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, Roles, RolesGuard } from '../auth';
import { CompositeAuthGuard } from '../auth/guards/composite-auth.guard';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { AuditService } from '../audit/audit.service';
import {
  AuditAction,
  type AuditActionType,
  AuditCategory,
} from '../audit/audit.constants';
import {
  CreateTaskTemplateDto,
  DeployTaskTemplateDto,
  UpdateTaskTemplateDto,
} from './task-template.dto';
import { TaskTemplatesService } from './task-templates.service';

@Controller('task-templates')
@UseGuards(CompositeAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN', 'MANAGER')
export class TaskTemplatesController {
  constructor(
    private readonly templates: TaskTemplatesService,
    private readonly audit: AuditService,
  ) {}

  private actor(user: JwtPayload) {
    return { id: user.sub, role: user.role, username: user.username };
  }

  private log(
    user: JwtPayload,
    action: AuditActionType,
    target: string,
    details: Record<string, unknown>,
  ) {
    return this.audit.log({
      action,
      actorId: user.sub,
      actorName: user.username,
      target,
      category: AuditCategory.TASK,
      details,
    });
  }

  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.templates.findAll(this.actor(user));
  }

  @Post()
  async create(
    @Body() dto: CreateTaskTemplateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const template = await this.templates.create(dto, this.actor(user));
    await this.log(
      user,
      AuditAction.TASK_TEMPLATE_CREATED,
      `Task:${dto.taskId}`,
      { templateId: template.id, name: template.name },
    );
    return template;
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.templates.findOne(id, this.actor(user));
  }

  @Put(':id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTaskTemplateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const template = await this.templates.update(id, dto, this.actor(user));
    await this.log(
      user,
      AuditAction.TASK_TEMPLATE_UPDATED,
      `TaskTemplate:${id}`,
      { name: template.name },
    );
    return template;
  }

  @Post(':id/deploy')
  async deploy(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DeployTaskTemplateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const deployed = await this.templates.deploy(id, dto);
    // One entry per task, so each shows in the audit file of its site.
    for (const { taskId, siteId } of deployed) {
      await this.log(
        user,
        AuditAction.TASK_TEMPLATE_DEPLOYED,
        `Task:${taskId}`,
        { templateId: id, siteId, startDate: dto.startDate },
      );
    }
    return { created: deployed.length };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    const name = await this.templates.remove(id, this.actor(user));
    await this.log(
      user,
      AuditAction.TASK_TEMPLATE_DELETED,
      `TaskTemplate:${id}`,
      {
        name,
      },
    );
  }
}
