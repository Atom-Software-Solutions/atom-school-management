import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class DeletionReasonDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class RestoreDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  /** Support ticket the request came in on, e.g. 1042 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ticketNumber?: number;
}

export class ChangeRoleDto {
  /** Role at the current school */
  @IsIn(['TEACHER', 'BURSAR', 'SCHOOL_ADMIN'])
  role!: 'TEACHER' | 'BURSAR' | 'SCHOOL_ADMIN';
}
