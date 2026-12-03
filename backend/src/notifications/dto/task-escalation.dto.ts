import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export const MAX_ESCALATION_DELAY_HOURS = 720;

export class SaveTaskEscalationDto {
  @IsBoolean()
  enabled: boolean;

  @ValidateIf((dto: SaveTaskEscalationDto) => dto.enabled)
  @IsInt()
  @Min(1)
  @Max(MAX_ESCALATION_DELAY_HOURS)
  delayHours?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  emailUserIds?: number[];

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  emailGroupIds?: number[];

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @IsEmail({}, { each: true })
  emailCustom?: string[];

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  channelIds?: number[];
}
