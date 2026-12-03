import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { IsTimezone } from '../tasks/dto/task.validators';

export class CreateTaskTemplateDto {
  @IsInt()
  @Min(1)
  taskId: number;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  name: string;
}

export class DeployTaskTemplateDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsInt({ each: true })
  siteIds: number[];

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate: string;

  /** Time zone of the person deploying, for the sites that set none. */
  @IsOptional()
  @IsTimezone()
  timezone?: string;
}

export class UpdateTaskTemplateDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  name: string;

  /** The fields that change; the others keep their saved value. */
  @IsObject()
  definition: Record<string, unknown>;
}
