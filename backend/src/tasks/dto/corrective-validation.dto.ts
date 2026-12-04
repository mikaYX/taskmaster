import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trimmed = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

/** One person or one team; the service refuses both at once. */
export class ValidatorDto {
  @IsOptional() @IsInt() @Min(1) validatorId?: number;
  @IsOptional() @IsInt() @Min(1) validatorGroupId?: number;
}

export class SubmitActionDto {
  @trimmed @IsString() @MinLength(1) @MaxLength(2000) resolution: string;
}

/** A refusal gives its reason and may change what has to be done. */
export class RejectActionDto {
  @trimmed @IsString() @MinLength(3) @MaxLength(2000) reason: string;
  @IsOptional()
  @trimmed
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  title?: string;
  /** An empty string removes the due date. */
  @IsOptional()
  @Matches(/^(\d{4}-\d{2}-\d{2})?$/)
  dueDate?: string;
  @IsOptional() @IsInt() @Min(1) assigneeId?: number;
  @IsOptional() @IsInt() @Min(1) assigneeGroupId?: number;
}
