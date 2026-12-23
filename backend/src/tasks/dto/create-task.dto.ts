import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, ValidateNested } from 'class-validator';
import { ChecklistStepDto } from './execution.dto';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsDateString,
  IsInt,
  IsArray,
  MaxLength,
  MinLength,
  IsIn,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsRRule, IsTimezone, IsHHmm } from './task.validators';
import { IsValidRecurrenceDate } from '../validators';

/**
 * DTO for creating a new task definition.
 */
export class CreateTaskDto {
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  name!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(50)
  periodicity!: string; // daily, weekly, monthly, cron

  @IsString()
  @MinLength(5)
  description!: string;

  @IsOptional()
  @IsString()
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  priority?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  project?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  category?: string;

  @IsOptional()
  @IsString()
  procedureUrl?: string;

  @ValidateIf((_o, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique((step: ChecklistStepDto) => step?.id)
  @ValidateNested({ each: true })
  @Type(() => ChecklistStepDto)
  executionChecklist?: ChecklistStepDto[];

  @IsDateString()
  @IsValidRecurrenceDate({
    message: 'Invalid start date for this recurrence type',
  })
  startDate!: string;

  @IsOptional()
  @IsDateString()
  @IsValidRecurrenceDate({
    message: 'Invalid due date for this recurrence type',
  })
  endDate?: string;

  @IsOptional()
  @IsBoolean()
  skipWeekends?: boolean;

  @IsOptional()
  @IsBoolean()
  skipHolidays?: boolean;

  @IsOptional()
  @IsBoolean()
  skipClosures?: boolean;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  userIds?: number[];

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  groupIds?: number[];

  @IsOptional()
  @IsIn(['ON_SCHEDULE', 'FROM_COMPLETION'])
  recurrenceMode?: string;

  @ValidateIf((o: any) => o.periodicity !== 'once' || !!o.rrule)
  @IsString()
  @IsRRule()
  rrule?: string;

  @IsOptional()
  @IsTimezone()
  timezone?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  dueOffset?: number;

  // Scheduling Windows V2
  @IsOptional()
  @IsBoolean()
  useGlobalWindowDefaults?: boolean;

  @ValidateIf((o: any) => o.useGlobalWindowDefaults === false)
  @IsString()
  @IsHHmm()
  windowStartTime?: string;

  @ValidateIf((o: any) => o.useGlobalWindowDefaults === false)
  @IsString()
  @IsHHmm()
  windowEndTime?: string;

  /**
   * If true, the scheduling engine will treat the selected days as a single continuous block
   * rather than separate daily occurrences. When evaluating overlap or next instances,
   * the cron/job will only trigger on the first day of the block, letting the active period
   * span until the end day without firing multiple distinct instances.
   */
  @IsOptional()
  @IsBoolean()
  isContinuousBlock?: boolean;

  /** Leaves the task out of the analytics and their reports; it still runs and notifies. */
  @IsOptional()
  @IsBoolean()
  excludeFromAnalytics?: boolean;
}
