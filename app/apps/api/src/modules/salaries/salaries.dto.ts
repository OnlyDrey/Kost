import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

export class SalaryComponentDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty({ description: "Monthly minor-unit integer string (non-negative)" })
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ enum: ["ADDITION", "DEDUCTION"] })
  @IsIn(["ADDITION", "DEDUCTION"])
  kind!: "ADDITION" | "DEDUCTION";

  @ApiPropertyOptional({ enum: ["PRE_TAX", "POST_TAX"], default: "POST_TAX" })
  @IsOptional()
  @IsIn(["PRE_TAX", "POST_TAX"])
  taxTreatment?: "PRE_TAX" | "POST_TAX";
}

export class UpsertSalaryProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  jobTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  activeFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  activeTo?: string | null;
}

export class CreateSalaryVersionDto {
  @ApiProperty({ example: "2026-12-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  validFrom!: string;

  @ApiProperty({ enum: ["ANNUAL", "MONTHLY"], default: "ANNUAL" })
  @IsIn(["ANNUAL", "MONTHLY"])
  inputBasis!: "ANNUAL" | "MONTHLY";

  @ApiProperty({ description: "Signed integer minor-unit string (e.g. '72000000' for 720,000.00)" })
  @IsString()
  @Matches(/^\d+$/)
  inputAmountMinor!: string;

  @ApiProperty({ description: "Flat tax rate in basis points (e.g. 3100 = 31.00%)" })
  @IsInt()
  @Min(0)
  @Max(10000)
  taxPercentBps!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({
    description:
      "Explicit administrator confirmation required when an administrator modifies a member's salary.",
  })
  @IsOptional()
  @IsBoolean()
  adminConfirmed?: boolean;

  @ApiPropertyOptional({ type: [SalaryComponentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SalaryComponentDto)
  components?: SalaryComponentDto[];
}

export class UpsertSalaryActualDto {
  @ApiProperty({ example: "2026-12" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodKey!: string;

  @ApiProperty({ description: "Actual monthly net payout in minor units" })
  @IsString()
  @Matches(/^-?\d+$/)
  actualNetMinor!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class ConfirmExpiredSalaryBasisDto {
  @ApiProperty({ example: "2027-06-30", description: "Date through which the current salary basis is explicitly confirmed valid (PD-04)" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  confirmUntil!: string;

  @ApiProperty({ example: "Contract extended while awaiting new formal offer" })
  @IsString()
  reason!: string;
}
