import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  ValidateNested,
} from "class-validator";

export class ExplicitCorrectionShareDto {
  @ApiProperty()
  @IsString()
  participantId!: string;

  @ApiProperty({ description: "Signed minor-unit delta for this participant" })
  @IsString()
  @Matches(/^-?\d+$/)
  deltaMinor!: string;
}

export class OpenPeriodDto {
  @ApiProperty({ example: "2027-01" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodKey!: string;
}

export class ClosePeriodDto {
  @ApiPropertyOptional({ default: false, description: "Must be true if warnings exist in close checklist" })
  @IsOptional()
  @IsBoolean()
  acknowledgeWarnings?: boolean;

  @ApiPropertyOptional({ description: "Fingerprint from the reviewed close checklist" })
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  checklistVersion?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class ReopenPeriodDto {
  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  reason!: string;
}

export class CreatePeriodCorrectionDto {
  @ApiProperty({
    enum: ["EXPENSE", "PAYMENT", "CONTRIBUTION", "SETTLEMENT", "SALARY", "CORRECTION_REVERSAL"],
  })
  @IsIn(["EXPENSE", "PAYMENT", "CONTRIBUTION", "SETTLEMENT", "SALARY", "CORRECTION_REVERSAL"])
  referenceType!: string;

  @ApiProperty()
  @IsString()
  referenceId!: string;

  @ApiProperty({ description: "Signed minor-unit delta to propagate to active open period" })
  @IsString()
  @Matches(/^-?\d+$/)
  deltaMinor!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  description!: string;

  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  reason!: string;

  @ApiPropertyOptional({ description: "Target financial group ID (inferred automatically for EXPENSE references)" })
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiPropertyOptional({ description: "Optional explicit single participant ID for participant-specific corrections" })
  @IsOptional()
  @IsString()
  participantId?: string;

  @ApiPropertyOptional({
    type: [ExplicitCorrectionShareDto],
    description: "Optional explicit authorized participant allocation shares summing exactly to deltaMinor",
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExplicitCorrectionShareDto)
  explicitShares?: ExplicitCorrectionShareDto[];

  @ApiPropertyOptional({
    description: "Optional ID of an existing PeriodCorrection to reverse via an auditable compensating record (PD-06)",
  })
  @IsOptional()
  @IsString()
  reversesCorrectionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}
