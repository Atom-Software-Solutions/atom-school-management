import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, Matches, MinLength, ValidateIf } from 'class-validator';

export class UpdateSchoolDto {
  @IsString()
  @IsOptional()
  @MinLength(3, { message: 'Name must be at least 3 characters' })
  name?: string;

  @IsEmail({}, { message: 'Invalid email address' })
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  @Matches(/^\+?\d{10,}$/, {
    message: 'Phone number must be at least 10 digits and can start with +.',
  })
  phone?: string;

  @IsString()
  @IsOptional()
  // Empty clears the address
  @ValidateIf((_, v) => v !== '')
  @MinLength(3, { message: 'Address must be at least 3 characters' })
  address?: string;

  /** An image uploaded through Atom (see uploads), or empty to remove the logo */
  @IsString()
  @IsOptional()
  logoUrl?: string;

  @IsString()
  @IsOptional()
  @MinLength(3, { message: 'Currency must be at least 3 characters' })
  currency?: string;

  @IsString()
  @IsOptional()
  @MinLength(3, { message: 'Time zone must be at least 3 characters' })
  timeZone?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  /** The school splits classes into streams (S1 East, S1 West): set by the School Admin */
  @IsBoolean()
  @IsOptional()
  usesStreams?: boolean;

  /** Staff chat ("My Chats") on/off for this school: set by the School Admin */
  @IsBoolean()
  @IsOptional()
  chatsEnabled?: boolean;

  /** Attendance (daily class registers) on/off for this school: set by the School Admin */
  @IsBoolean()
  @IsOptional()
  attendanceEnabled?: boolean;

  /** Billing module on/off for this school: SUPER_ADMIN only */
  @IsBoolean()
  @IsOptional()
  billingEnabled?: boolean;

  @IsString()
  @IsOptional()
  // Empty clears the motto
  @ValidateIf((_, v) => v !== '')
  @MinLength(3, { message: 'Motto must be at least 3 characters' })
  motto?: string;

  @IsEnum(['PRIMARY_SCHOOL', 'SECONDARY_SCHOOL', 'UNIVERSITY'] as const, {
    message: 'institutionType must be one of PRIMARY_SCHOOL, SECONDARY_SCHOOL, UNIVERSITY',
  })
  @IsOptional()
  institutionType?: 'PRIMARY_SCHOOL' | 'SECONDARY_SCHOOL' | 'UNIVERSITY';
}
