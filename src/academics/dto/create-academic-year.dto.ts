import {
  IsString,
  IsNotEmpty,
  IsDateString,
  IsUUID,
  MinLength,
  IsOptional,
  IsArray,
  ArrayMinSize,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class YearTermDatesDto {
  @ApiProperty({ description: 'Template term ID', example: 'uuid-of-template-term' })
  @IsUUID()
  termId!: string;

  @ApiProperty({ example: '2026-02-02' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-04-24' })
  @IsDateString()
  endDate!: string;
}

export class CreateAcademicYearDto {
  @ApiProperty({
    description: 'Academic year name',
    example: '2024-2025',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(3, { message: 'Academic year name must be at least 3 characters' })
  name!: string;

  @ApiPropertyOptional({
    description: "Each template term's dates. The year runs from the first term's start to the last term's end. Every template term must be listed.",
    type: [YearTermDatesDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => YearTermDatesDto)
  terms?: YearTermDatesDto[];

  @ApiPropertyOptional({
    description: 'Deprecated: used only when terms is not sent; the year is then split evenly into its terms.',
    example: '2024-09-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    description: 'Deprecated: used only when terms is not sent.',
    example: '2025-06-30T23:59:59.999Z',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiProperty({
    description: 'Term template ID to use for this academic year',
    example: 'uuid-of-term-template',
  })
  @IsUUID()
  @IsNotEmpty()
  termTemplateId!: string;
}
