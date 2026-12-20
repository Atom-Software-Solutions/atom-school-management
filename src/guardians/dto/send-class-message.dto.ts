import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class SendClassMessageDto {
  @IsUUID()
  classId!: string;

  /** Primary guardians only (default), or every guardian of each student */
  @IsOptional()
  @IsIn(['primary', 'all'])
  mode?: 'primary' | 'all';

  /** Email (default) or SMS (paid with message credits) */
  @IsOptional()
  @IsIn(['Email', 'SMS'])
  channel?: 'Email' | 'SMS';

  /** Needed for email; SMS has no subject */
  @ValidateIf((o: SendClassMessageDto) => o.channel !== 'SMS' || o.subject !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  subject?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  message!: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;
}
