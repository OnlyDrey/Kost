import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import {
  ApproveSettlementDto,
  CreateBalanceAdjustmentDto,
  CreateContributionDto,
  ChangeCoverProposalDto,
  CloseCoverProposalDto,
  ConfirmCoverProposalDto,
  CreateCoverageAttributionDto,
  CreateExpensePaymentDto,
  CreateRepaymentPlanDto,
  CreateSettlementDto,
  ReversePaymentDto,
  TransactionCorrectionDto,
  TransactionCorrectionPreviewDto,
} from "./payments.dto";
import { TransactionCorrectionsService } from "./transaction-corrections.service";
import { CoverProposalsService } from "./cover-proposals.service";
import { PaymentsService } from "./payments.service";

@ApiTags("payments-contributions-settlements")
@Controller()
export class PaymentsController {
  constructor(
    private readonly service: PaymentsService,
    private readonly corrections: TransactionCorrectionsService,
    private readonly proposals: CoverProposalsService,
  ) {}

  @Get("periods/:periodKey/transactions")
  @ApiOperation({ summary: "List a month's payments and confirmed settlements that can be corrected" })
  listTransactions(@CurrentAuth() auth: AuthContext, @Param("periodKey") periodKey: string) {
    return this.corrections.listTransactions(auth, periodKey);
  }

  @Post("transaction-corrections/preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Show what correcting a payment or settlement would change, without changing it" })
  previewCorrection(@CurrentAuth() auth: AuthContext, @Body() dto: TransactionCorrectionPreviewDto) {
    return this.corrections.preview(auth, dto);
  }

  @Post("transaction-corrections")
  @ApiOperation({ summary: "Correct a payment or settlement, preserving the original" })
  applyCorrection(@CurrentAuth() auth: AuthContext, @Body() dto: TransactionCorrectionDto) {
    return this.corrections.apply(auth, dto);
  }

  @Post("expenses/:id/payments")
  @ApiOperation({ summary: "Register an actual payment on an expense (idempotent, posts loan principal if loan-linked)" })
  recordPayment(
    @CurrentAuth() auth: AuthContext,
    @Param("id") expenseId: string,
    @Body() dto: CreateExpensePaymentDto,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    return this.service.recordExpensePayment(auth, expenseId, dto, idempotencyKey);
  }

  @Post("expenses/:id/payments/:paymentId/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reverse an erroneous payment with auditable reason without deleting records" })
  reversePayment(
    @CurrentAuth() auth: AuthContext,
    @Param("id") expenseId: string,
    @Param("paymentId") paymentId: string,
    @Body() dto: ReversePaymentDto,
  ) {
    return this.service.reverseExpensePayment(auth, expenseId, paymentId, dto);
  }

  @Get("contributions")
  @ApiOperation({ summary: "List group contributions (separate from direct bill payments)" })
  listContributions(
    @CurrentAuth() auth: AuthContext,
    @Query() query: { groupId?: string; periodKey?: string },
  ) {
    return this.service.listContributions(auth, query);
  }

  @Post("contributions")
  @ApiOperation({ summary: "Register an actual contribution to a financial group for a period" })
  createContribution(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateContributionDto,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    return this.service.createContribution(auth, dto, idempotencyKey);
  }

  @Post("contributions/coverage")
  @ApiOperation({ summary: "Record that one person covered another's share. Recorded by a third person, or against an open debt between the two, it waits (status PENDING) until both have confirmed" })
  createCoverage(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateCoverageAttributionDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.proposals.record(auth, dto, key);
  }

  @Get("contributions/coverage/proposals")
  @ApiOperation({ summary: "List covers and reversals that wait for confirmation in one group, and recently closed reversals" })
  listCoverProposals(@CurrentAuth() auth: AuthContext, @Query("groupId") groupId: string) {
    return this.proposals.list(auth, groupId ?? "");
  }

  @Patch("contributions/coverage/proposals/:id")
  @ApiOperation({ summary: "Change your own proposed cover, which clears earlier confirmations" })
  changeCoverProposal(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: ChangeCoverProposalDto) {
    return this.proposals.change(auth, id, dto);
  }

  @Post("contributions/coverage/proposals/:id/confirm")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Confirm a proposed cover you are part of. The second confirmation posts it" })
  confirmCoverProposal(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: ConfirmCoverProposalDto) {
    return this.proposals.confirm(auth, id, dto.version);
  }

  @Post("contributions/coverage/proposals/:id/reject")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reject a proposed cover you are part of" })
  rejectCoverProposal(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: CloseCoverProposalDto) {
    return this.proposals.close(auth, id, "REJECTED", dto.reason);
  }

  @Post("contributions/coverage/proposals/:id/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Withdraw your own proposed cover (or any, as administrator)" })
  cancelCoverProposal(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: CloseCoverProposalDto) {
    return this.proposals.close(auth, id, "CANCELLED", dto.reason);
  }

  @Post("contributions/:id/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Take back a contribution recorded by mistake in the open month" })
  reverseContribution(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: ReversePaymentDto) {
    return this.service.reverseContribution(auth, id, dto);
  }

  @Get("contributions/coverage")
  @ApiOperation({ summary: "List covers, including those that took an earlier one back" })
  listCoverage(@CurrentAuth() auth: AuthContext, @Query("groupId") groupId?: string, @Query("periodKey") periodKey?: string) {
    return this.service.listCoverage(auth, { groupId, periodKey });
  }

  @Post("contributions/coverage/:id/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Propose taking a cover back. Nothing changes until both people have confirmed; then an opposite cover is posted in the open month" })
  reverseCoverage(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: ReversePaymentDto) {
    return this.proposals.proposeReversal(auth, id, dto.reason);
  }

  @Get("settlements")
  @ApiOperation({ summary: "List direct peer settlements" })
  listSettlements(
    @CurrentAuth() auth: AuthContext,
    @Query() query: { groupId?: string; periodKey?: string; status?: string },
  ) {
    return this.service.listSettlements(auth, query);
  }

  @Post("settlements")
  @ApiOperation({ summary: "Create direct peer settlement (sender -> pending; receiver -> auto-confirmed)" })
  createSettlement(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateSettlementDto,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    return this.service.createSettlement(auth, dto, idempotencyKey);
  }

  @Post("settlements/:id/approve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Approve a pending settlement (receiver, or authorized proxy for non-login receiver)" })
  approveSettlement(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: ApproveSettlementDto,
  ) {
    return this.service.reviewSettlement(auth, id, "CONFIRMED", dto);
  }

  @Post("settlements/:id/reject")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reject a pending settlement" })
  rejectSettlement(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: ApproveSettlementDto,
  ) {
    return this.service.reviewSettlement(auth, id, "REJECTED", dto);
  }

  @Post("balance-adjustments")
  @ApiOperation({ summary: "Record a reasoned manual balance adjustment" })
  createAdjustment(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateBalanceAdjustmentDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.createBalanceAdjustment(auth, dto, key);
  }

  @Get("repayment-plans")
  @ApiOperation({ summary: "List multi-month peer repayment plans" })
  listPlans(@CurrentAuth() auth: AuthContext, @Query("groupId") groupId?: string) {
    return this.service.listRepaymentPlans(auth, groupId);
  }

  @Post("repayment-plans")
  @ApiOperation({ summary: "Create a multi-month peer repayment plan" })
  createPlan(@CurrentAuth() auth: AuthContext, @Body() dto: CreateRepaymentPlanDto, @Headers("idempotency-key") key?: string) {
    return this.service.createRepaymentPlan(auth, dto, key);
  }

  @Get("groups/:groupId/reconciliation")
  @ApiOperation({ summary: "Compute authoritative group period reconciliation (shortfalls, credits, unmatched funding, genuine peer debt)" })
  getReconciliation(
    @CurrentAuth() auth: AuthContext,
    @Param("groupId") groupId: string,
    @Query("periodKey") periodKey: string,
  ) {
    return this.service.getGroupReconciliation(auth, groupId, periodKey);
  }
}
