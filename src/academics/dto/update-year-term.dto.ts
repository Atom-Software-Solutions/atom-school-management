import { IsDateString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateYearTermDto {
  @ApiProperty({ example: '2026-02-02' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-04-24' })
  @IsDateString()
  endDate!: string;
}
