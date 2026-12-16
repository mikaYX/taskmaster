import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Patch,
  Param,
  ParseArrayPipe,
  ParseIntPipe,
  ParseUUIDPipe,
  Delete,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  StreamableFile,
  Header,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { TodosService } from './todos.service';
import { TodoActorService } from './todo-actor.service';
import { TodoEnabledGuard } from './todo-enabled.guard';
import { CreateTodoDto } from './dto/create-todo.dto';
import { UpdateTodoDto } from './dto/update-todo.dto';
import {
  CreateTodoCommentDto,
  MarkCommentsReadDto,
  ReorderTodosDto,
  UpdateTodoCommentDto,
  UpdateTodoPreferencesDto,
} from './dto/todo-extras.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { PushService } from '../notifications/push.service';
import { TodoScope } from '@prisma/client';

@UseGuards(JwtAuthGuard, RolesGuard, TodoEnabledGuard)
@Controller('todos')
export class TodosController {
  constructor(
    private readonly todosService: TodosService,
    private readonly actors: TodoActorService,
    private readonly push: PushService,
  ) {}

  private parseScope(scope?: string): 'PRIVATE' | 'COLLECTIVE' | undefined {
    if (scope === undefined || scope === '') return undefined;
    if (scope !== TodoScope.PRIVATE && scope !== TodoScope.COLLECTIVE) {
      throw new BadRequestException('scope must be PRIVATE or COLLECTIVE');
    }
    return scope;
  }

  @Get()
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query('scope') scope?: string,
  ) {
    return this.todosService.findAll(
      await this.actors.of(user),
      this.parseScope(scope),
    );
  }

  /** The teams the current user leads, with their members (empty for anyone else). */
  @Get('dispatch-targets')
  dispatchTargets(@CurrentUser() user: JwtPayload) {
    return this.todosService.dispatchTargets(user.sub);
  }

  /** What needs attention now (badges and the opening reminder). */
  @Get('summary')
  async summary(
    @CurrentUser() user: JwtPayload,
    @Query('scope') scope?: string,
  ) {
    if (scope !== undefined && scope !== '' && scope !== 'personal') {
      throw new BadRequestException('scope must be personal');
    }
    return this.todosService.summary(await this.actors.of(user), new Date(), {
      personal: scope === 'personal',
    });
  }

  /** Ticked todos beyond the 24-hour list, searchable and paged. */
  @Get('history')
  async history(
    @CurrentUser() user: JwtPayload,
    @Query('scope') scope?: string,
    @Query('search') search?: string,
    @Query('cursor') cursor?: string,
    @Query('take') take?: string,
  ) {
    return this.todosService.history(
      await this.actors.of(user),
      this.parseScope(scope),
      {
        search,
        cursor: cursor ? Number(cursor) || undefined : undefined,
        take: take ? Number(take) || undefined : undefined,
      },
    );
  }

  @Get('preferences')
  async preferences(@CurrentUser() user: JwtPayload) {
    return {
      ...(await this.todosService.getPreferences(user.sub)),
      pushAvailable: this.push.isEnabled(),
      pushDevices: await this.push.countForUser(user.sub),
    };
  }

  @Put('preferences')
  async updatePreferences(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateTodoPreferencesDto,
  ) {
    return {
      ...(await this.todosService.updatePreferences(user.sub, dto)),
      pushAvailable: this.push.isEnabled(),
      pushDevices: await this.push.countForUser(user.sub),
    };
  }

  @Post()
  async create(
    @Body() createTodoDto: CreateTodoDto,
    @CurrentUser() user: JwtPayload,
  ) {
    if (createTodoDto.scope === TodoScope.COLLECTIVE) {
      if (
        user.role !== 'MANAGER' &&
        user.role !== 'ADMIN' &&
        user.role !== 'SUPER_ADMIN'
      ) {
        throw new ForbiddenException(
          'Only managers and administrators can create collective todos',
        );
      }
    }
    return this.todosService.create(createTodoDto, await this.actors.of(user));
  }

  /** Must stay above `:id` so "completed" is not read as an id. */
  @Delete('completed')
  async clearCompleted(
    @Query('scope') scope: string,
    @Query('ids', new ParseArrayPipe({ items: Number, optional: true }))
    ids: number[] | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    if (scope !== TodoScope.PRIVATE && scope !== TodoScope.COLLECTIVE) {
      throw new BadRequestException('scope must be PRIVATE or COLLECTIVE');
    }
    return this.todosService.clearCompleted(
      scope,
      await this.actors.of(user),
      ids,
    );
  }

  /** Deleted todos that can still be restored. Must stay above `:id`. */
  @Get('trash')
  async trash(@CurrentUser() user: JwtPayload) {
    return this.todosService.listTrash(await this.actors.of(user));
  }

  /** Must stay above `:id`. */
  @Patch('reorder')
  async reorder(@Body() dto: ReorderTodosDto, @CurrentUser() user: JwtPayload) {
    return this.todosService.reorder(dto.ids, await this.actors.of(user));
  }

  /** One todo, under the same access rules as the lists (even a ticked one). */
  @Get(':id')
  async findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.findOne(id, await this.actors.of(user));
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateTodoDto: UpdateTodoDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.update(
      id,
      updateTodoDto,
      await this.actors.of(user),
    );
  }

  /** Moves it to the trash. */
  @Delete(':id')
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.remove(id, await this.actors.of(user));
  }

  @Post(':id/restore')
  async restore(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.restore(id, await this.actors.of(user));
  }

  /** Deletes a todo of the trash for good. */
  @Delete('trash/:id')
  async purge(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.purge(id, await this.actors.of(user));
  }

  // ---- Comments ----

  @Get(':id/comments')
  async comments(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.listComments(id, await this.actors.of(user));
  }

  @Post(':id/comments')
  async addComment(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateTodoCommentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.addComment(id, dto, await this.actors.of(user));
  }

  @Get(':id/mention-targets')
  async mentionTargets(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.mentionTargets(id, await this.actors.of(user));
  }

  /** Called once the comments were really displayed, never by a plain list request. */
  @Post(':id/comments/read')
  async markCommentsRead(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MarkCommentsReadDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.markCommentsRead(
      id,
      dto.upToCommentId,
      await this.actors.of(user),
    );
  }

  @Patch(':id/comments/:commentId')
  async updateComment(
    @Param('id', ParseIntPipe) id: number,
    @Param('commentId', ParseIntPipe) commentId: number,
    @Body() dto: UpdateTodoCommentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.updateComment(
      id,
      commentId,
      dto,
      await this.actors.of(user),
    );
  }

  @Delete(':id/comments/:commentId')
  async deleteComment(
    @Param('id', ParseIntPipe) id: number,
    @Param('commentId', ParseIntPipe) commentId: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.deleteComment(
      id,
      commentId,
      await this.actors.of(user),
    );
  }

  // ---- Attachments ----

  @Get(':id/attachments')
  async attachments(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.listAttachments(id, await this.actors.of(user));
  }

  @Post(':id/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async addAttachment(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.todosService.addAttachment(
      id,
      file,
      await this.actors.of(user),
    );
  }

  @Get(':id/attachments/:attachmentId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async downloadAttachment(
    @Param('id', ParseIntPipe) id: number,
    @Param('attachmentId', new ParseUUIDPipe({ version: '4' }))
    attachmentId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    const file = await this.todosService.downloadAttachment(
      id,
      attachmentId,
      await this.actors.of(user),
    );
    // The name was cleaned when stored; encoding keeps any accent safe in the header.
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.size,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    });
  }

  @Delete(':id/attachments/:attachmentId')
  async deleteAttachment(
    @Param('id', ParseIntPipe) id: number,
    @Param('attachmentId', new ParseUUIDPipe({ version: '4' }))
    attachmentId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.todosService.deleteAttachment(
      id,
      attachmentId,
      await this.actors.of(user),
    );
  }
}
