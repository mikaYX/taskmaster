import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { TodoActorService } from '../todos/todo-actor.service';
import { KanbanEnabledGuard } from './kanban-enabled.guard';
import { KanbanService } from './kanban.service';
import {
  CreateBoardDto,
  CreateCardDto,
  CreateColumnDto,
  DeleteColumnQueryDto,
  MoveCardDto,
  ReorderColumnsDto,
  UpdateBoardDto,
  UpdateCardDto,
  UpdateColumnDto,
} from './dto/kanban.dto';

@UseGuards(JwtAuthGuard, RolesGuard, KanbanEnabledGuard)
@Controller('kanban')
export class KanbanController {
  constructor(
    private readonly kanban: KanbanService,
    private readonly actors: TodoActorService,
  ) {}

  // Fixed paths first: `boards/:id` must not take them for an id.
  @Get('trash')
  async trash(@CurrentUser() user: JwtPayload) {
    return this.kanban.listTrash(await this.actors.of(user));
  }

  @Get('teams')
  async teams(@CurrentUser() user: JwtPayload) {
    return this.kanban.teamTargets(await this.actors.of(user));
  }

  @Get('boards')
  async boards(@CurrentUser() user: JwtPayload) {
    return this.kanban.listBoards(await this.actors.of(user));
  }

  @Post('boards')
  async createBoard(
    @Body() dto: CreateBoardDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.createBoard(dto, await this.actors.of(user));
  }

  @Get('boards/:id')
  async board(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.getBoard(id, await this.actors.of(user));
  }

  @Patch('boards/:id')
  async updateBoard(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateBoardDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.updateBoard(id, dto, await this.actors.of(user));
  }

  @Delete('boards/:id')
  async deleteBoard(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.deleteBoard(id, await this.actors.of(user));
  }

  @Post('boards/:id/restore')
  async restoreBoard(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.restoreBoard(id, await this.actors.of(user));
  }

  @Get('boards/:id/members')
  async members(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.members(id, await this.actors.of(user));
  }

  @Get('boards/:id/archive')
  async archive(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.listArchive(id, await this.actors.of(user));
  }

  @Post('boards/:id/columns')
  async addColumn(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateColumnDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.addColumn(id, dto, await this.actors.of(user));
  }

  @Patch('boards/:id/columns/reorder')
  async reorderColumns(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReorderColumnsDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.reorderColumns(id, dto.ids, await this.actors.of(user));
  }

  @Patch('columns/:id')
  async updateColumn(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateColumnDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.updateColumn(id, dto, await this.actors.of(user));
  }

  @Delete('columns/:id')
  async deleteColumn(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: DeleteColumnQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.deleteColumn(
      id,
      query.moveTo,
      await this.actors.of(user),
    );
  }

  @Post('cards')
  async createCard(
    @Body() dto: CreateCardDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.createCard(dto, await this.actors.of(user));
  }

  @Patch('cards/:id')
  async updateCard(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCardDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.updateCard(id, dto, await this.actors.of(user));
  }

  @Patch('cards/:id/move')
  async moveCard(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MoveCardDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.moveCard(id, dto, await this.actors.of(user));
  }

  @Post('cards/:id/archive')
  async archiveCard(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.archiveCard(id, await this.actors.of(user));
  }

  @Post('cards/:id/unarchive')
  async unarchiveCard(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.unarchiveCard(id, await this.actors.of(user));
  }

  @Post('cards/:id/restore')
  async restoreCard(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.restoreCard(id, await this.actors.of(user));
  }

  @Delete('cards/:id')
  async deleteCard(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.kanban.deleteCard(id, await this.actors.of(user));
  }
}
