import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

export class MarkDto {
  @ApiProperty() @IsUUID() studentId!: string;

  /** The mark; null clears the student's mark for this assessment */
  @ApiProperty({ nullable: true, example: 42.5 })
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  score!: number | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
}

/** Enter or correct marks for one assessment: each mark is created, updated or cleared */
export class SaveMarksDto {
  @ApiProperty() @IsUUID() @IsNotEmpty() assessmentId!: string;

  @ApiProperty({ type: [MarkDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MarkDto)
  marks!: MarkDto[];
}
