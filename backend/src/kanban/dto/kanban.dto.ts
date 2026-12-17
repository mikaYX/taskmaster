import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { KanbanScope, TodoPriority } from '@prisma/client';

export const MAX_COLUMNS = 20;

export class CreateBoardDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  /** PRIVATE = only me; TEAM = the members of `groupId`; SITE = everyone on the site (managers only). */
  @IsOptional()
  @IsEnum(KanbanScope)
  scope?: KanbanScope;

  @IsOptional()
  @IsInt()
  siteId?: number;

  @IsOptional()
  @IsInt()
  groupId?: number;

  /** Names of the columns; the last one is the done column. Three default ones when omitted. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_COLUMNS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(120, { each: true })
  columns?: string[];
}

export class UpdateBoardDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;
}

export class CreateColumnDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsBoolean()
  isDone?: boolean;
}

export class UpdateColumnDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isDone?: boolean;
}

export class DeleteColumnQueryDto {
  /** Where the cards of the deleted column go; required when it holds some. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  moveTo?: number;
}

export class ReorderColumnsDto {
  @IsArray()
  @ArrayMaxSize(MAX_COLUMNS)
  @IsInt({ each: true })
  ids: number[];
}

export class CreateCardDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title: string;

  @IsInt()
  columnId: number;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsEnum(TodoPriority)
  priority?: TodoPriority;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @IsInt()
  assigneeId?: number | null;
}

export class UpdateCardDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string | null;

  @IsOptional()
  @IsEnum(TodoPriority)
  priority?: TodoPriority;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @IsInt()
  assigneeId?: number | null;
}

export class MoveCardDto {
  @IsInt()
  columnId: number;

  /** Place in the column, from the top (0 = first). */
  @IsInt()
  @Min(0)
  index: number;
}
