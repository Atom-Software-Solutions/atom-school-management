import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

/**
 * Profile fields an admin (or the user themselves) may change. Deliberately no password, email
 * or role: a school admin could otherwise set the password of a person who also works at another
 * school and sign in as them there. Passwords change only through /auth/change-password (current
 * password required) or the reset-email flow; roles through PATCH /users/:id/membership.
 */
export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  firstName?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  lastName?: string;

  @IsOptional()
  @IsString()
  phone?: string;
}
