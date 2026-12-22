import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** No site and no team: every site. */
export class CreateClosureDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  label: string;

  @Matches(DAY)
  startDate: string;

  @Matches(DAY)
  endDate: string;

  @IsOptional()
  @IsInt()
  siteId?: number | null;

  @IsOptional()
  @IsInt()
  groupId?: number | null;
}

/** The scope is chosen once: another scope is another closure. */
export class UpdateClosureDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  label?: string;

  @IsOptional()
  @Matches(DAY)
  startDate?: string;

  @IsOptional()
  @Matches(DAY)
  endDate?: string;
}
