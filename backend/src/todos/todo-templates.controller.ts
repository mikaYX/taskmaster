import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { TodoActorService } from './todo-actor.service';
import { TodoEnabledGuard } from './todo-enabled.guard';
import { TodoTemplatesService } from './todo-templates.service';
import {
  CreateTodoTemplateDto,
  UpdateTodoTemplateDto,
} from './dto/todo-template.dto';

/** Registered before TodosController, whose `todos/:id` would take "templates" for an id. */
@UseGuards(JwtAuthGuard, RolesGuard, TodoEnabledGuard)
@Controller('todos/templates')
export class TodoTemplatesController {
  constructor(
    private readonly templates: TodoTemplatesService,
    private readonly actors: TodoActorService,
  ) {}

  @Get()
  async list(@CurrentUser() user: JwtPayload) {
    return this.templates.list(await this.actors.of(user));
  }

  @Post()
  async create(
    @Body() dto: CreateTodoTemplateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.templates.create(dto, await this.actors.of(user));
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTodoTemplateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.templates.update(id, dto, await this.actors.of(user));
  }

  @Delete(':id')
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.templates.remove(id, await this.actors.of(user));
  }
}
