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
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";

export class AllocationMemberDto {
  @ApiProperty()
  @IsString()
  participantId!: string;

  @ApiPropertyOptional({ description: "Percentage in basis points (10000 = 100.00%)" })
  @IsOptional()
  @IsInt()
  @Min(0)
  percentBps?: number;

  @ApiPropertyOptional({ description: "Fixed minor-unit integer string" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/)
  fixedAmountMinor?: string;

  @ApiPropertyOptional({ description: "Decimal string weight (e.g. '2.5')" })
  @IsOptional()
  @IsString()
  weight?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

export class CreateAllocationRuleDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiPropertyOptional({
    enum: ["GENERAL", "GROUP", "CATEGORY", "EXPENSE", "LOAN_TERM", "LOAN_DEBT"],
    default: "GENERAL",
  })
  @IsOptional()
  @IsIn(["GENERAL", "GROUP", "CATEGORY", "EXPENSE", "LOAN_TERM", "LOAN_DEBT"])
  scopeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiProperty({
    enum: [
      "EQUAL",
      "INCOME",
      "PERCENT",
      "FIXED",
      "SINGLE",
      "WEIGHT",
      "FIXED_PLUS_REMAINDER",
      "COMBINED",
    ],
  })
  @IsIn([
    "EQUAL",
    "INCOME",
    "PERCENT",
    "FIXED",
    "SINGLE",
    "WEIGHT",
    "FIXED_PLUS_REMAINDER",
    "COMBINED",
  ])
  method!:
    | "EQUAL"
    | "INCOME"
    | "PERCENT"
    | "FIXED"
    | "SINGLE"
    | "WEIGHT"
    | "FIXED_PLUS_REMAINDER"
    | "COMBINED";

  @ApiPropertyOptional({ enum: ["EQUAL", "INCOME", "PERCENT", "WEIGHT"] })
  @IsOptional()
  @IsIn(["EQUAL", "INCOME", "PERCENT", "WEIGHT"])
  remainderMethod?: "EQUAL" | "INCOME" | "PERCENT" | "WEIGHT";

  @ApiPropertyOptional({ example: "2026-12-01" })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom?: string;

  @ApiPropertyOptional({ type: [AllocationMemberDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllocationMemberDto)
  members?: AllocationMemberDto[];
}

export class CreateAllocationRuleVersionDto {
  @ApiProperty({ example: "2027-01-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;

  @ApiProperty({
    enum: [
      "EQUAL",
      "INCOME",
      "PERCENT",
      "FIXED",
      "SINGLE",
      "WEIGHT",
      "FIXED_PLUS_REMAINDER",
      "COMBINED",
    ],
  })
  @IsIn([
    "EQUAL",
    "INCOME",
    "PERCENT",
    "FIXED",
    "SINGLE",
    "WEIGHT",
    "FIXED_PLUS_REMAINDER",
    "COMBINED",
  ])
  method!:
    | "EQUAL"
    | "INCOME"
    | "PERCENT"
    | "FIXED"
    | "SINGLE"
    | "WEIGHT"
    | "FIXED_PLUS_REMAINDER"
    | "COMBINED";

  @ApiPropertyOptional({ enum: ["EQUAL", "INCOME", "PERCENT", "WEIGHT"] })
  @IsOptional()
  @IsIn(["EQUAL", "INCOME", "PERCENT", "WEIGHT"])
  remainderMethod?: "EQUAL" | "INCOME" | "PERCENT" | "WEIGHT";

  @ApiPropertyOptional({ type: [AllocationMemberDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllocationMemberDto)
  members?: AllocationMemberDto[];
}

export class PreviewAllocationDto {
  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty({ description: "Minor-unit amount string" })
  @IsString()
  @Matches(/^\d+$/)
  totalMinor!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  allocationRuleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  categoryId?: string;

  @ApiPropertyOptional({ example: "2026-12-15" })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  asOfDate?: string;
}
