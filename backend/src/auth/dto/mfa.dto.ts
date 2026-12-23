import { IsString, IsNotEmpty, Length, MaxLength } from 'class-validator';

export class EnableMfaDto {
  @IsString()
  @IsNotEmpty()
  @Length(6, 6)
  token!: string;
}

export class DisableMfaDto {
  /** Password of a local account, code of the authenticator app, or recovery code. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  confirmation!: string;
}
