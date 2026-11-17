import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

export class CreatePlanDto {
  @ApiProperty({ example: 'STANDARD_TERM' })
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'code must be 2-40 uppercase letters, digits or underscores' })
  code!: string;

  @ApiProperty({ example: 'Standard (per term)' })
  @IsString() @IsNotEmpty() @MaxLength(100)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(500)
  description?: string;

  @ApiProperty({ example: '250000.00', description: 'Decimal string, up to 2 places' })
  @Matches(AMOUNT, { message: 'price must be a positive amount with at most 2 decimal places' })
  price!: string;

  @ApiPropertyOptional({ example: 'UGX' })
  @IsOptional() @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiProperty({ example: 4, description: 'Months per paid period: 1, 4 (term) or 12' })
  @IsInt() @IsIn([1, 3, 4, 6, 12])
  interval_months!: number;

  @ApiPropertyOptional()
  @IsOptional() @IsInt() @Min(0)
  sort_order?: number;
}

/** Code is immutable once created; deactivate instead of deleting. */
export class UpdatePlanDto extends PartialType(CreatePlanDto) {
  @ApiPropertyOptional()
  @IsOptional() @IsBoolean()
  is_active?: boolean;
}

export class UpdateSubscriptionSettingsDto {
  @ApiPropertyOptional({ example: 30 })
  @IsOptional() @IsInt() @Min(0) @Max(365)
  trial_days?: number;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional() @IsInt() @Min(0) @Max(90)
  grace_days?: number;
}

export class ExtendTrialDto {
  @ApiProperty({ example: 14, description: 'Days added to the current trial end (or to now, if it has ended)' })
  @IsInt() @Min(1) @Max(180)
  days!: number;

  @ApiProperty({ example: 'Onboarding took longer than expected' })
  @IsString() @IsNotEmpty() @MaxLength(500)
  reason!: string;
}
