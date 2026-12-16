import { UserRole } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsInt,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/**
 * DTO for updating an existing user.
 * All fields are optional.
 */
export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fullname?: string;

  @IsOptional()
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @IsEnum(UserRole, { message: 'Role must be ADMIN or USER' })
  role?: UserRole;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  avatarUrl?: string;

  /**
   * Sites the account is attached to (replaces the current list). A manager
   * only changes the sites they manage; the other sites are kept.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  siteIds?: number[];

  /**
   * Groups of the account (replaces the current list). New ones must belong to
   * one of its sites; a manager only changes the groups of their own sites.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  groupIds?: number[];
}
