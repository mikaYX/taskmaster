import {
  IsArray,
  ArrayNotEmpty,
  IsEnum,
  IsString,
  IsOptional,
  IsInt,
  ArrayMaxSize,
  MaxLength,
} from 'class-validator';
import { Permission } from '../../auth/permissions.enum';

export class CreateApiKeyDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(Permission, {
    each: true,
    message: 'Each scope must be a valid Permission enum value',
  })
  scopes: Permission[];

  /** The sites the key may work on. */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  siteIds: number[];

  @IsString()
  @MaxLength(100) // the column
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(255) // the column
  description?: string;
}
