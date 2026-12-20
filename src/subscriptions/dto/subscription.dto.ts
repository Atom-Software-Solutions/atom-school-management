import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

export class CreatePlanDto {
  @ApiProperty({ example: 'STANDARD_TERM' })
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'code must be 2-40 uppercase letters, digits or underscores' })
  code!: string;

  @ApiProperty({ example: 'Standard (per term)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ example: '250000.00', description: 'Decimal string, up to 2 places' })
  @Matches(AMOUNT, { message: 'price must be a positive amount with at most 2 decimal places' })
  price!: string;

  @ApiPropertyOptional({ example: 'UGX' })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiProperty({ example: 4, description: 'Months per paid period: 1, 4 (term) or 12' })
  @IsInt()
  @IsIn([1, 3, 4, 6, 12])
  interval_months!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sort_order?: number;

  @ApiPropertyOptional({ example: 3000, description: 'Message credits added each month' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  monthly_message_credits?: number;

  @ApiPropertyOptional({ example: 1500, nullable: true, description: 'Ask Atom questions per month for the whole school; null = no cap' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  monthly_chat_questions?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Student cap; null = unlimited' })
  @IsOptional()
  @IsInt()
  @Min(1)
  max_students?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  feature_whatsapp?: boolean;

  @ApiPropertyOptional({ description: 'Ask Atom can answer from school data' })
  @IsOptional()
  @IsBoolean()
  feature_assistant_data?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  priority_support?: boolean;
}

/** Code is immutable once created; deactivate instead of deleting. */
export class UpdatePlanDto extends PartialType(CreatePlanDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateSubscriptionSettingsDto {
  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  trial_days?: number;

  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  grace_days?: number;
}

export class ExtendTrialDto {
  @ApiProperty({ example: 14, description: 'Days added to the current trial end (or to now, if it has ended)' })
  @IsInt()
  @Min(1)
  @Max(180)
  days!: number;

  @ApiProperty({ example: 'Onboarding took longer than expected' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export const MANUAL_PAYMENT_METHODS = ['BANK_TRANSFER', 'CASH', 'MOBILE_MONEY', 'CHEQUE', 'OTHER'] as const;

/** Support records a payment received outside the app. */
export class RecordManualPaymentDto {
  @ApiProperty({ description: 'The plan paid for (its price and interval are snapshotted on the payment)' })
  @IsString()
  @IsNotEmpty()
  planId!: string;

  @ApiPropertyOptional({ example: 1, description: 'How many billing periods this pays for (default 1)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  periods?: number;

  @ApiProperty({ example: 'BANK_TRANSFER', enum: MANUAL_PAYMENT_METHODS })
  @IsIn(MANUAL_PAYMENT_METHODS as unknown as string[])
  method!: (typeof MANUAL_PAYMENT_METHODS)[number];

  @ApiProperty({ example: 'Stanbic slip 004512', description: 'Receipt, bank or transaction reference. Recording the same reference twice is refused.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  reference!: string;

  @ApiPropertyOptional({ example: '750000.00', description: 'Amount received; defaults to the plan price × periods' })
  @IsOptional()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'amount must be a number with up to 2 decimals' })
  amount?: string;

  @ApiProperty({ example: 'Paid by the bursar at the office; confirmed with finance' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note!: string;
}

export class AdjustCreditsDto {
  @ApiProperty({ example: 500, description: 'Credits to add (positive) or take away (negative)' })
  @IsInt()
  @Min(-1_000_000)
  @Max(1_000_000)
  amount!: number;

  @ApiProperty({ example: 'Goodwill credit after the SMS outage on 3 Dec' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

/** Support changes a paying school's plan. An upgrade with something to pay needs the payment details. */
export class ChangePlanDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  planId!: string;

  @ApiPropertyOptional({ enum: MANUAL_PAYMENT_METHODS, description: 'Upgrade: how the difference was paid' })
  @IsOptional()
  @IsIn(MANUAL_PAYMENT_METHODS as unknown as string[])
  method?: (typeof MANUAL_PAYMENT_METHODS)[number];

  @ApiPropertyOptional({ description: 'Upgrade: receipt, bank or transaction reference' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  reference?: string;

  @ApiPropertyOptional({ example: '125000.00', description: 'Upgrade: amount received; defaults to the quoted difference' })
  @IsOptional()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'amount must be a number with up to 2 decimals' })
  amount?: string;

  @ApiProperty({ example: 'School asked to move to Premium; paid the difference by bank transfer' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note!: string;
}
