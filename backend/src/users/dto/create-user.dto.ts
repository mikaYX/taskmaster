import {
  IsString,
  IsOptional,
  IsEmail,
  IsEnum,
  IsInt,
  IsBoolean,
  IsArray,
  ArrayMaxSize,
  MinLength,
  MaxLength,
} from 'class-validator';
import { IsStrongPassword, IsNotCommonPassword } from '../../common/validators';
import { UserRole } from '@prisma/client';

export class CreateUserDto {
  @IsString()
  @MinLength(3, { message: 'Username must be at least 3 characters' })
  @MaxLength(255)
  username!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  fullname?: string;

  @IsOptional()
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(255)
  email?: string;

  @IsString()
  @MaxLength(128, { message: 'Password too long' })
  @IsStrongPassword()
  @IsNotCommonPassword()
  password!: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsInt()
  siteId?: number;

  /** Every site of the account, the first one being its default (replaces `siteId`). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  siteIds?: number[];

  /** Groups the new account joins right away (they must belong to one of its sites). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  groupIds?: number[];

  /** Email the temporary credentials to the new user (needs an active email setup). */
  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;
}
