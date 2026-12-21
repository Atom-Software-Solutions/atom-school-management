import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, ValidateNested } from 'class-validator';
import { E164, toE164 } from '../../sms/phone.logic';

/** Blank contact fields mean "none" (so an empty email box isn't an invalid email). */
const blankToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value;
/**
 * Phones are stored in E.164 so SMS can reach them: "0701 234-567" and "+256 701 234 567"
 * both become "+256701234567". Anything that can't be a number is kept as typed and fails PHONE.
 */
const normalisePhone = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  if (!value.trim()) return undefined;
  return toE164(value) ?? value.trim();
};
/** Editing: a blank field removes it (null); a missing field leaves it as it is (undefined). */
const blankToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value;
const normalisePhoneOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  if (!value.trim()) return null;
  return toE164(value) ?? value.trim();
};
const PHONE = E164;
const PHONE_MESSAGE = 'Enter a phone number like 0701234567 or +256701234567';

export class StudentRelationDto {
  @IsString()
  @IsNotEmpty()
  id!: string;

  @IsOptional()
  @IsString()
  relation?: string;

  @IsOptional()
  @IsBoolean()
  is_primary?: boolean;
}

export class CreateGuardianDto {
  @IsString()
  @IsNotEmpty()
  firstName!: string;

  @IsString()
  @IsNotEmpty()
  lastName!: string;

  @Transform(blankToUndefined)
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address, or leave it blank' })
  email?: string;

  @Transform(normalisePhone)
  @IsOptional()
  @Matches(PHONE, { message: PHONE_MESSAGE })
  phone?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'students array must be non-empty' })
  @ValidateNested({ each: true })
  @Type(() => StudentRelationDto)
  students!: StudentRelationDto[];
}

export class UpdateGuardianDto {
  /** The guardian asked not to get SMS from the school (true) or agreed again (false) */
  @IsOptional()
  @IsBoolean()
  smsOptOut?: boolean;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  /** Blank removes the email */
  @Transform(blankToNull)
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address, or leave it blank' })
  email?: string | null;

  /** Blank removes the phone */
  @Transform(normalisePhoneOrNull)
  @IsOptional()
  @Matches(PHONE, { message: PHONE_MESSAGE })
  phone?: string | null;
}

export class AddGuardianToStudentDto {
  @IsString()
  @IsNotEmpty()
  firstName!: string;

  @IsString()
  @IsNotEmpty()
  lastName!: string;

  @Transform(blankToUndefined)
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address, or leave it blank' })
  email?: string;

  @Transform(normalisePhone)
  @IsOptional()
  @Matches(PHONE, { message: PHONE_MESSAGE })
  phone?: string;

  @IsOptional()
  @IsString()
  relation?: string;

  @IsOptional()
  @IsBoolean()
  is_primary?: boolean;
}
