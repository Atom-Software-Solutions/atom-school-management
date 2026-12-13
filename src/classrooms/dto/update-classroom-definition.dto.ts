import { IsString, IsOptional, IsBoolean, IsInt, Min, MaxLength, IsNotEmpty } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateStreamDto {
  @ApiProperty({ description: "The stream's own name; the full name becomes '<class> <stream>'", example: 'East' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  streamName!: string;
}

export class UpdateClassroomDefinitionDto {
  @ApiPropertyOptional({
    description: 'Classroom definition name',
    example: 'Primary 1',
  })
  @IsString()
  @IsOptional()
  name?: string;

  @ApiPropertyOptional({
    description: 'Classroom level (e.g., "Primary", "Secondary", "Nursery")',
    example: 'Primary',
  })
  @IsString()
  @IsOptional()
  level?: string;

  @ApiPropertyOptional({
    description: 'Archive status',
    example: false,
  })
  @IsBoolean()
  @IsOptional()
  isArchived?: boolean;

  @ApiPropertyOptional({
    description: 'Ordinal used for ordering classrooms (lower = earlier year)',
    example: 1,
  })
  @IsInt()
  @Min(0)
  @IsOptional()
  ordinal?: number;

  @ApiPropertyOptional({ description: "Streams only: the stream's own name ('East')", example: 'East' })
  @IsString()
  @IsOptional()
  @MaxLength(30)
  streamName?: string;
}
