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
  MinLength,
  ValidateNested,
} from "class-validator";

export class InvoiceLineDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ description: "Minor-unit integer string (non-negative)" })
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;
}

export class CreateExpenseDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiPropertyOptional({ nullable: true, description: "Optional category ID (null = uncategorized)" })
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  vendorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  paymentMethodId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  allocationRuleId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  responsiblePayerId?: string | null;

  @ApiProperty({ example: "2026-12-15" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate!: string;

  @ApiPropertyOptional({ enum: ["CONFIRMED", "ESTIMATED", "UNKNOWN"], default: "CONFIRMED" })
  @IsOptional()
  @IsIn(["CONFIRMED", "ESTIMATED", "UNKNOWN"])
  amountState?: "CONFIRMED" | "ESTIMATED" | "UNKNOWN";

  @ApiPropertyOptional({ nullable: true, description: "Confirmed final minor-unit string or null if unknown" })
  @IsOptional()
  @Matches(/^\d+$/)
  finalAmountMinor?: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Estimated expected minor-unit string" })
  @IsOptional()
  @Matches(/^\d+$/)
  expectedAmountMinor?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  autoMarkPaid?: boolean;

  @ApiPropertyOptional({ type: [InvoiceLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines?: InvoiceLineDto[];
}

export class UpdateExpenseDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  vendorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  paymentMethodId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  allocationRuleId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  responsiblePayerId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate?: string;

  @ApiPropertyOptional({ enum: ["CONFIRMED", "ESTIMATED", "UNKNOWN"] })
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

  @ApiPropertyOptional({ description: "Loan bills: principal part of the new amount (minor units)" })
  @IsOptional()
  @Matches(/^\d+$/)
  loanPrincipalMinor?: string;

  @ApiPropertyOptional({ description: "Loan bills: interest part of the new amount (minor units)" })
  @IsOptional()
  @Matches(/^\d+$/)
  loanInterestMinor?: string;

  @ApiPropertyOptional({ description: "Loan bills: fee part of the new amount (minor units)" })
  @IsOptional()
  @Matches(/^\d+$/)
  loanFeeMinor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoMarkPaid?: boolean;

  @ApiPropertyOptional({ type: [InvoiceLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines?: InvoiceLineDto[];

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class CancelExpenseDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class DuplicateExpenseDto {
  @ApiPropertyOptional({ example: "2026-12-20" })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate?: string;
}

export class BulkExpenseActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  expenseIds!: string[];

  @ApiProperty({ enum: ["CANCEL", "CONFIRM_ESTIMATE"] })
  @IsIn(["CANCEL", "CONFIRM_ESTIMATE"])
  action!: "CANCEL" | "CONFIRM_ESTIMATE";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class CreateTemplateDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  vendorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  paymentMethodId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  allocationRuleId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  responsiblePayerId?: string | null;

  @ApiPropertyOptional({ enum: ["CONFIRMED", "ESTIMATED", "UNKNOWN"], default: "CONFIRMED" })
  @IsOptional()
  @IsIn(["CONFIRMED", "ESTIMATED", "UNKNOWN"])
  amountState?: "CONFIRMED" | "ESTIMATED" | "UNKNOWN";

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d+$/)
  amountMinor?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d+$/)
  expectedMinor?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  autoMarkPaid?: boolean;

  @ApiProperty({ enum: ["DAY", "WEEK", "MONTH", "YEAR"], default: "MONTH" })
  @IsIn(["DAY", "WEEK", "MONTH", "YEAR"])
  recurrenceUnit!: "DAY" | "WEEK" | "MONTH" | "YEAR";

  @ApiProperty({ default: 1 })
  @IsInt()
  @Min(1)
  @Max(365)
  recurrenceInterval!: number;

  @ApiProperty({ default: 15 })
  @IsInt()
  @Min(1)
  @Max(31)
  anchorDay!: number;

  @ApiProperty({ example: "2026-12-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxOccurrences?: number | null;

  @ApiPropertyOptional({ type: [InvoiceLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines?: InvoiceLineDto[];
}

export class UpdateTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  vendorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  paymentMethodId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  allocationRuleId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  responsiblePayerId?: string | null;

  @ApiPropertyOptional({ enum: ["CONFIRMED", "ESTIMATED", "UNKNOWN"] })
  @IsOptional()
  @IsIn(["CONFIRMED", "ESTIMATED", "UNKNOWN"])
  amountState?: "CONFIRMED" | "ESTIMATED" | "UNKNOWN";

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d+$/)
  amountMinor?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d+$/)
  expectedMinor?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoMarkPaid?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  anchorDay?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxOccurrences?: number | null;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class CreateSubscriptionDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  vendorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  paymentMethodId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  allocationRuleId?: string | null;

  @ApiProperty({ description: "Minor-unit amount string" })
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiPropertyOptional({ enum: ["DAY", "WEEK", "MONTH", "YEAR"], default: "MONTH" })
  @IsOptional()
  @IsIn(["DAY", "WEEK", "MONTH", "YEAR"])
  recurrenceUnit?: "DAY" | "WEEK" | "MONTH" | "YEAR";

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  recurrenceInterval?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  anchorDay?: number;

  @ApiProperty({ example: "2026-12-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  nextRenewalDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  bindingEndDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  cancellationDeadline?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  website?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  billingIntervalLabel?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  renewalReminderEnabled?: boolean;

  @ApiPropertyOptional({ nullable: true, description: "Per-subscription lead days before renewal (null = household default)" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  renewalLeadDays?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  cancellationReminderEnabled?: boolean;

  @ApiPropertyOptional({ nullable: true, description: "Per-subscription lead days before cancellation deadline (null = household default)" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  cancellationLeadDays?: number | null;

  @ApiPropertyOptional({
    type: [String],
    nullable: true,
    description: "Optional explicit list of authorized user IDs to receive reminders (PD-13)",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  reminderRecipientUserIds?: string[] | null;
}

export class UpdateSubscriptionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  nextRenewalDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  bindingEndDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  cancellationDeadline?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  renewalReminderEnabled?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  renewalLeadDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  cancellationReminderEnabled?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  cancellationLeadDays?: number | null;

  @ApiPropertyOptional({ type: [String], nullable: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  reminderRecipientUserIds?: string[] | null;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class AddSubscriptionPriceVersionDto {
  @ApiProperty({ example: "2027-01-01" })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;

  @ApiProperty({ description: "New minor-unit amount string" })
  @IsString()
  @Matches(/^\d+$/)
  amountMinor!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}
