import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class SendClassMessageDto {
    @IsUUID()
    classId!: string;

    /** Primary guardians only (default), or every guardian of each student */
    @IsOptional()
    @IsIn(['primary', 'all'])
    mode?: 'primary' | 'all';

    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    subject!: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(5000)
    message!: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    category?: string;
}
