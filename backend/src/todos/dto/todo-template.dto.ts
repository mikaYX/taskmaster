import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';
import { TodoPriority, TodoScope } from '@prisma/client';
import { MAX_SUBTASKS } from './create-todo.dto';

export class CreateTodoTemplateDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsEnum(TodoPriority)
  priority?: TodoPriority;

  /** PRIVATE = only me; COLLECTIVE = everyone on the site (managers only). */
  @IsOptional()
  @IsEnum(TodoScope)
  scope?: TodoScope;

  @IsArray()
  @ArrayMaxSize(MAX_SUBTASKS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(255, { each: true })
  subtasks: string[];

  /** One of the person's sites; without it, the one they work on. */
  @IsOptional()
  @IsInt()
  siteId?: number;
}

export class UpdateTodoTemplateDto extends PartialType(CreateTodoTemplateDto) {}
