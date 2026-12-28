import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class CreateExpensePaymentDto {
  @ApiProperty({ description: "Payment amount in integer minor units" })
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ example: "2026-12-15" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  paymentDate!: string;

  @ApiPropertyOptional({ description: "Payer participant ID (defaults to current user)" })
  @IsOptional()
  @IsString()
  payerParticipantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentMethodId?: string;

  @ApiPropertyOptional({ description: "Required for partial payments on loan-linked installments (BR-OPEN-03)" })
  @IsOptional()
  @Matches(/^\d+$/)
  loanPrincipalMinor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d+$/)
  loanInterestMinor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d+$/)
  loanFeeMinor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      "PD-01 explicit opt-in: atomically record a linked group contribution for the specified payer.",
  })
  @IsOptional()
  @IsBoolean()
  creditAsContribution?: boolean;

  @ApiPropertyOptional({
    example: "2026-12",
    description:
      "Required to pay a bill of a closed month: the open month the payment is booked in. The closed statement is not changed.",
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/)
  accountingPeriodKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class ReversePaymentDto {
  @ApiProperty({ minLength: 3 })
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class CreateContributionDto {
  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiPropertyOptional({ description: "Defaults to current participant" })
  @IsOptional()
  @IsString()
  participantId?: string;

  @ApiProperty({ example: "2026-12" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodKey!: string;

  @ApiProperty({ description: "Positive integer minor-unit string" })
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ example: "2026-12-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  contributionDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class CreateCoverageAttributionDto {
  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty({ example: "2026-12" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodKey!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  expenseId?: string;

  @ApiProperty()
  @IsString()
  coveredByParticipantId!: string;

  @ApiProperty()
  @IsString()
  coveredForParticipantId!: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ChangeCoverProposalDto extends PartialType(OmitType(CreateCoverageAttributionDto, ["groupId"] as const)) {
  @ApiProperty({ description: "The version being changed" })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ConfirmCoverProposalDto {
  @ApiProperty({ description: "The version the person has seen. A later change needs a new confirmation" })
  @IsInt()
  @Min(1)
  version!: number;
}

export class CloseCoverProposalDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateSettlementDto {
  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty({ example: "2026-12" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodKey!: string;

  @ApiProperty()
  @IsString()
  fromParticipantId!: string;

  @ApiProperty()
  @IsString()
  toParticipantId!: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiProperty({ example: "2026-12-20" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  settlementDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class ApproveSettlementDto {
  @ApiPropertyOptional({ description: "Required when acting as proxy for a non-login participant" })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({
    description: "Required to confirm a settlement left pending in a closed month: the open month it is booked in",
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/)
  accountingPeriodKey?: string;
}

export class CreateBalanceAdjustmentDto {
  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty()
  @IsString()
  participantId!: string;

  @ApiProperty({ example: "2026-12" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodKey!: string;

  @ApiProperty({ description: "Signed minor-unit delta string (e.g. '-5000' or '5000')" })
  @IsString()
  @Matches(/^-?\d+$/)
  adjustmentMinor!: string;

  @ApiProperty({ minLength: 3 })
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class CreateRepaymentPlanDto {
  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty()
  @IsString()
  fromParticipantId!: string;

  @ApiProperty()
  @IsString()
  toParticipantId!: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  totalAmountMinor!: string;

  @ApiProperty()
  @IsString()
  @Matches(/^\d+$/)
  monthlyAmountMinor!: string;

  @ApiProperty({ example: "2027-01" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  startPeriodKey!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

export type TransactionType = "PAYMENT" | "SETTLEMENT";

export class TransactionCorrectionPreviewDto {
  @ApiProperty({ enum: ["PAYMENT", "SETTLEMENT"] })
  @IsIn(["PAYMENT", "SETTLEMENT"])
  type!: TransactionType;

  @ApiProperty()
  @IsString()
  transactionId!: string;

  @ApiProperty({ description: "The amount the transaction should have had; 0 if it never happened" })
  @IsString()
  @Matches(/^\d+$/)
  correctedAmountMinor!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  correctedDate?: string;

  @ApiPropertyOptional({ description: "Principal part of a corrected loan installment payment (PD-03)" })
  @IsOptional()
  @Matches(/^\d+$/)
  loanPrincipalMinor?: string;
}

export class TransactionCorrectionDto extends TransactionCorrectionPreviewDto {
  @ApiProperty({ description: "Amount shown in the reviewed preview; a later change is refused" })
  @IsString()
  @Matches(/^\d+$/)
  expectedCurrentAmountMinor!: string;

  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  reason!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey!: string;
}
