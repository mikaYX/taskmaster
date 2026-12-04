import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class ChecklistStepDto {
  @IsString() @Matches(/^[a-zA-Z0-9_-]{1,64}$/) id: string;
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  label: string;
  @IsIn(['CHECK', 'TEXT', 'NUMBER', 'PHOTO']) kind:
    'CHECK' | 'TEXT' | 'NUMBER' | 'PHOTO';
  @IsBoolean() required: boolean;
  /** Sub-step of the closest main step above it (one level only). */
  @IsOptional() @IsBoolean() sub?: boolean;
  /** On a main checkbox step: show its sub-steps always, or only when non-compliant. */
  @IsOptional() @IsIn(['ALWAYS', 'FAILED']) subStepsWhen?: 'ALWAYS' | 'FAILED';
}

export class ExecutionAnswerDto {
  @IsString() @Matches(/^[a-zA-Z0-9_-]{1,64}$/) id: string;
  // Validated against the configured step kind before persistence.
  @Allow() value: unknown;
}

export class CorrectiveActionDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  title: string;
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate?: string;
  @IsOptional() @IsInt() @Min(1) assigneeId?: number;
  /** A team takes the action together; mutually exclusive with `assigneeId`. */
  @IsOptional() @IsInt() @Min(1) assigneeGroupId?: number;
  /** Who approves the closing; ignored when the task imposes its own validator. */
  @IsOptional() @IsInt() @Min(1) validatorId?: number;
  @IsOptional() @IsInt() @Min(1) validatorGroupId?: number;
}

export class ExecutionSubmissionDto {
  /** Steps pointed out as the cause of a failure. */
  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @Matches(/^[a-zA-Z0-9_-]{1,64}$/, { each: true })
  problemStepIds?: string[];

  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique((answer: ExecutionAnswerDto) => answer?.id)
  @ValidateNested({ each: true })
  @Type(() => ExecutionAnswerDto)
  executionAnswers?: ExecutionAnswerDto[];

  @ValidateIf((_o, value) => value !== undefined)
  @ValidateNested()
  @Type(() => CorrectiveActionDto)
  correctiveAction?: CorrectiveActionDto;
}
