import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsISO8601, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { AttendanceStatus } from '@prisma/client';

export class RegisterMarkDto {
  @IsUUID()
  studentId: string;

  @IsIn(Object.values(AttendanceStatus))
  status: AttendanceStatus;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class SaveRegisterDto {
  @IsUUID()
  classId: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date: string;

  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RegisterMarkDto)
  records: RegisterMarkDto[];

  /** The register's `version` from when it was loaded (null: not taken yet) */
  @IsOptional()
  @IsISO8601()
  version?: string | null;
}
