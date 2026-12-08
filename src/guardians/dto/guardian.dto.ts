import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, ValidateNested } from 'class-validator';

/** Blank contact fields mean "none" (so an empty email box isn't an invalid email). */
const blankToUndefined = ({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value;
/** Phones are stored without spaces or dashes: "+256 701-234 567" -> "+256701234567". */
const normalisePhone = ({ value }: { value: unknown }) =>
    typeof value === 'string' ? (value.replace(/[\s-]/g, '') || undefined) : value;
const PHONE = /^\+?\d{10,15}$/;
const PHONE_MESSAGE = 'Phone must be 10 to 15 digits, optionally starting with +';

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
    @IsOptional()
    @IsString()
    firstName?: string;

    @IsOptional()
    @IsString()
    lastName?: string;

    @Transform(blankToUndefined)
    @IsOptional()
    @IsEmail({}, { message: 'Enter a valid email address, or leave it blank' })
    email?: string;

    @Transform(normalisePhone)
    @IsOptional()
    @Matches(PHONE, { message: PHONE_MESSAGE })
    phone?: string;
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
