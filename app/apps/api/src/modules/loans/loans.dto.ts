import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";

export class UpdateLoanDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  vendorId?: string | null;
}

export class UpdateCreditCardDto extends UpdateLoanDto {
  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  creditLimitMinor!: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100000)
  nominalRateBps!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay!: number;
}

export class CreateLoanDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({
    enum: ["MORTGAGE", "CAR", "CONSUMER", "REFINANCED", "STUDENT", "CREDIT_CARD_DEBT", "PRIVATE", "OTHER"],
  })
  @IsIn(["MORTGAGE", "CAR", "CONSUMER", "REFINANCED", "STUDENT", "CREDIT_CARD_DEBT", "PRIVATE", "OTHER"])
  loanType!: string;

  @ApiProperty({
    enum: ["ANNUITY", "SERIAL", "INTEREST_FREE", "INTEREST_ONLY", "STANDALONE"],
  })
  @IsIn(["ANNUITY", "SERIAL", "INTEREST_FREE", "INTEREST_ONLY", "STANDALONE"])
  repaymentModel!: "ANNUITY" | "SERIAL" | "INTEREST_FREE" | "INTEREST_ONLY" | "STANDALONE";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lenderVendorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lenderName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accountRef?: string;

  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty({ description: "Original principal in minor units" })
  @IsString()
  @Matches(/^\d+$/)
  originalPrincipalMinor!: string;

  @ApiPropertyOptional({ description: "Current actual balance in minor units (defaults to original)" })
  @IsOptional()
  @Matches(/^\d+$/)
  currentActualBalanceMinor?: string;

  @ApiProperty({ description: "Nominal annual interest rate in bps (e.g. 510 = 5.10%)" })
  @IsInt()
  @Min(0)
  @Max(100000)
  nominalRateBps!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  effectiveRateBps?: number;

  @ApiPropertyOptional({ description: "Optional explicit scheduled term amount (minor units)" })
  @IsOptional()
  @Matches(/^\d+$/)
  scheduledTermMinor?: string;

  @ApiPropertyOptional({ default: "0" })
  @IsOptional()
  @Matches(/^\d+$/)
  termFeeMinor?: string;

  @ApiPropertyOptional({ default: 15 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number;

  @ApiProperty({ example: "2026-12-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @ApiProperty({ example: 240 })
  @IsInt()
  @Min(1)
  @Max(600)
  remainingMonths!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  termAllocationRuleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  debtAllocationRuleId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  borrowerParticipantIds?: string[];
}

export class LoanRateChangeDto {
  @ApiProperty({ example: "2027-01-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100000)
  nominalRateBps!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  effectiveRateBps?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d+$/)
  termFeeMinor?: string;

  @ApiPropertyOptional({ enum: ["SHORTEN_TERM", "ADJUST_PAYMENT"], default: "ADJUST_PAYMENT" })
  @IsOptional()
  @IsIn(["SHORTEN_TERM", "ADJUST_PAYMENT"])
  adjustmentMode?: "SHORTEN_TERM" | "ADJUST_PAYMENT";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class LoanDeferralDto {
  @ApiProperty({ example: "2027-01-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @ApiProperty({ example: 3 })
  @IsInt()
  @Min(1)
  @Max(36)
  months!: number;

  @ApiProperty({ enum: ["INTEREST_ONLY", "CAPITALIZED_INTEREST"] })
  @IsIn(["INTEREST_ONLY", "CAPITALIZED_INTEREST"])
  mode!: "INTEREST_ONLY" | "CAPITALIZED_INTEREST";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class LoanExtraRepaymentDto {
  @ApiProperty({ description: "Extra principal amount in minor units" })
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ example: "2026-12-20" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveDate!: string;

  @ApiPropertyOptional({ enum: ["SHORTEN_TERM", "ADJUST_PAYMENT"], default: "SHORTEN_TERM" })
  @IsOptional()
  @IsIn(["SHORTEN_TERM", "ADJUST_PAYMENT"])
  adjustmentMode?: "SHORTEN_TERM" | "ADJUST_PAYMENT";

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  createLinkedExpense?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class LoanReconcileDto {
  @ApiProperty({ description: "Actual verified balance from lender in minor units" })
  @IsString()
  @Matches(/^\d+$/)
  actualBalanceMinor!: string;

  @ApiProperty({ example: "2026-12-20" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveDate!: string;

  @ApiProperty({ minLength: 3 })
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class RefinanceDebtInputDto {
  @ApiProperty()
  @IsString()
  label!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  oldLoanId?: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ description: "Map of participantId -> basis points summing to 10000" })
  @IsObject()
  ownershipBps!: Record<string, number>;
}

export class RefinancePreviewDto {
  @ApiProperty({ type: [RefinanceDebtInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RefinanceDebtInputDto)
  oldDebts!: RefinanceDebtInputDto[];

  @ApiPropertyOptional({ default: "0" })
  @IsOptional()
  @Matches(/^\d+$/)
  feeMinor?: string;

  @ApiPropertyOptional({ enum: ["RESULTING_SPLIT", "OVERRIDE"], default: "RESULTING_SPLIT" })
  @IsOptional()
  @IsIn(["RESULTING_SPLIT", "OVERRIDE"])
  feeAllocationMode?: "RESULTING_SPLIT" | "OVERRIDE";

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  feeOverrideBps?: Record<string, number>;
}

export class ExecuteRefinanceDto extends RefinancePreviewDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  newLoanName!: string;

  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty({ enum: ["ANNUITY", "SERIAL", "INTEREST_FREE", "INTEREST_ONLY", "STANDALONE"], default: "ANNUITY" })
  @IsIn(["ANNUITY", "SERIAL", "INTEREST_FREE", "INTEREST_ONLY", "STANDALONE"])
  repaymentModel!: "ANNUITY" | "SERIAL" | "INTEREST_FREE" | "INTEREST_ONLY" | "STANDALONE";

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100000)
  nominalRateBps!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(600)
  remainingMonths!: number;

  @ApiProperty({ example: "2027-01-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @ApiPropertyOptional({ default: 15 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number;

  @ApiPropertyOptional({ default: "0" })
  @IsOptional()
  @Matches(/^\d+$/)
  termFeeMinor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lenderName?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      "PD-10 explicit opt-in: atomically close the referenced old loans as REFINANCED while preserving full history.",
  })
  @IsOptional()
  @IsBoolean()
  closeOldLoans?: boolean;

  @ApiPropertyOptional({
    description: "Optional idempotency key to prevent duplicate refinancing execution.",
  })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class CreateCreditCardDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  vendorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  creditLimitMinor!: string;

  @ApiPropertyOptional({ default: "0" })
  @IsOptional()
  @Matches(/^\d+$/)
  carriedDebtMinor?: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  nominalRateBps?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  allocationRuleId?: string;
}

export class CreditCardDebtRepaymentDto {
  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ example: "2026-12-20" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  paymentDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreatePrivateLoanDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ enum: ["LENT", "BORROWED"] })
  @IsIn(["LENT", "BORROWED"])
  direction!: "LENT" | "BORROWED";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  counterpartyParticipantId?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  counterpartyName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  purpose?: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  initialPrincipalMinor!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d+$/)
  remainingPrincipalMinor?: string;

  @ApiProperty({ example: "2026-12-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  loanDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate?: string;
}

export class PrivateLoanRepaymentDto {
  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ example: "2026-12-20" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  paymentDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CloseLoanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class CreateCreditCardInvoiceDto {
  @ApiProperty({ example: "2026-12-24" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate!: string;

  @ApiPropertyOptional({ enum: ["CONFIRMED", "ESTIMATED", "UNKNOWN"], default: "ESTIMATED" })
  @IsOptional()
  @IsIn(["CONFIRMED", "ESTIMATED", "UNKNOWN"])
  amountState?: "CONFIRMED" | "ESTIMATED" | "UNKNOWN";

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d+$/)
  finalAmountMinor?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d+$/)
  expectedAmountMinor?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}
