import {
  IsArray,
  ArrayNotEmpty,
  IsEnum,
  IsString,
  IsOptional,
  IsInt,
  ArrayMaxSize,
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
  name: string;

  @IsOptional()
  @IsString()
  description?: string;
}
