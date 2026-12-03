import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Min } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class AuditExportQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId: number;

  @Matches(DAY)
  startDate: string;

  @Matches(DAY)
  endDate: string;

  /** Language of the file. */
  @IsOptional()
  @IsIn(['fr', 'en'])
  lang?: 'fr' | 'en';
}
