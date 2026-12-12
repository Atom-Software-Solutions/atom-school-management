import { IsString, IsEmail, IsOptional } from 'class-validator';

/** No `from`: mail always goes out from Atom's configured sender, never one the caller chooses. */
export class SendEmailDto {
  @IsEmail()
  to: string;

  @IsString()
  subject: string;

  @IsString()
  @IsOptional()
  html?: string;

  @IsString()
  @IsOptional()
  text?: string;
}
