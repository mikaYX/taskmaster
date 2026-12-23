import {
  IsString,
  IsOptional,
  IsArray,
  IsEnum,
  IsDateString,
  IsInt,
  ArrayNotEmpty,
  MinLength,
  MaxLength,
  ArrayMaxSize,
} from 'class-validator';
import { Permission } from '../permissions.enum';

export class CreateApiKeyDto {
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255) // the column
  description?: string;

  @IsArray()
  @ArrayMaxSize(50)
  @IsEnum(Permission, { each: true })
  scopes!: string[];

  /** The sites the key may work on. */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  siteIds!: number[];

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
