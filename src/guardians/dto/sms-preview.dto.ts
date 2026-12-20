import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * What an SMS would cost and who it reaches, before sending. Give at most one target, the same
 * as the send it previews: guardianIds (one guardian or a list), studentId (their primary
 * guardian), or classId (+ mode). No target: just the text's parts, for the character counter.
 */
export class SmsPreviewDto {
  @IsString()
  @MaxLength(5000)
  message!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  guardianIds?: string[];

  @IsOptional()
  @IsString()
  studentId?: string;

  @IsOptional()
  @IsUUID()
  classId?: string;

  @IsOptional()
  @IsIn(['primary', 'all'])
  mode?: 'primary' | 'all';
}
