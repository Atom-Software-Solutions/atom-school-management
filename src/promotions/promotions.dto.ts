import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';

export class PromotionDecisionDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsIn(['PROMOTE', 'RETAIN', 'COMPLETE'])
  action!: 'PROMOTE' | 'RETAIN' | 'COMPLETE';
}

export class ApplyPromotionsDto {
  @IsString()
  @IsNotEmpty()
  fromYearId!: string;

  @IsString()
  @IsNotEmpty()
  fromDefinitionId!: string;

  /** Needed when anyone is promoted or retained */
  @IsOptional()
  @IsString()
  toYearId?: string;

  /** When the moves take effect (start of the new class, or the completion date) */
  @IsDateString()
  actionDate!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one student' })
  @ValidateNested({ each: true })
  @Type(() => PromotionDecisionDto)
  decisions!: PromotionDecisionDto[];
}

export class UndoMoveDto {
  @IsString()
  @IsNotEmpty()
  fromEnrollmentId!: string;

  @IsOptional()
  @IsString()
  toEnrollmentId?: string;
}

export class UndoPromotionsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UndoMoveDto)
  moves!: UndoMoveDto[];
}
