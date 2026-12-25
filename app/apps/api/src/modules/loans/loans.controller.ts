import { Body, Controller, Headers, Patch, Get, HttpCode, HttpStatus, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import {
  UpdateLoanDto,
  UpdateCreditCardDto,
  CloseLoanDto,
  CreateCreditCardDto,
  CreateCreditCardInvoiceDto,
  CreateLoanDto,
  CreatePrivateLoanDto,
  CreditCardDebtRepaymentDto,
  ExecuteRefinanceDto,
  LoanDeferralDto,
  LoanExtraRepaymentDto,
  LoanRateChangeDto,
  LoanReconcileDto,
  PrivateLoanRepaymentDto,
  RefinancePreviewDto,
} from "./loans.dto";
import { LoansService } from "./loans.service";

@ApiTags("loans-credit-cards-private-loans")
@Controller()
export class LoansController {
  constructor(private readonly service: LoansService) {}

  @Get("loans")
  @ApiOperation({ summary: "List accessible loans" })
  listLoans(@CurrentAuth() auth: AuthContext) {
    return this.service.listLoans(auth);
  }

  @Get("loans/:id")
  @ApiOperation({ summary: "Get loan details, active amortization schedule, term/debt allocations, and principal history" })
  getLoan(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.getLoan(auth, id);
  }

  @Patch("loans/:id")
  @ApiOperation({ summary: "Edit loan metadata; amounts and terms use separate event commands" })
  updateLoan(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: UpdateLoanDto) {
    return this.service.updateLoan(auth, id, dto);
  }

  @Patch("credit-cards/:id")
  @ApiOperation({ summary: "Edit a credit card without changing ownership or carried debt" })
  updateCard(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: UpdateCreditCardDto) {
    return this.service.updateCreditCard(auth, id, dto);
  }

  @Post("loans")
  @ApiOperation({ summary: "Create a loan and generate deterministic amortization schedule" })
  createLoan(@CurrentAuth() auth: AuthContext, @Body() dto: CreateLoanDto, @Headers("idempotency-key") key?: string) {
    return this.service.createLoan(auth, dto, key);
  }

  @Post("loans/:id/rate-change")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Record an effective-dated interest rate or fee change and regenerate schedule" })
  rateChange(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: LoanRateChangeDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.recordRateChange(auth, id, dto, key);
  }

  @Post("loans/:id/deferral")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Record an interest-only or capitalized-interest deferral period" })
  deferral(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: LoanDeferralDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.addDeferral(auth, id, dto, key);
  }

  @Post("loans/:id/extra-repayment")
  @ApiOperation({ summary: "Record an extra principal repayment with optional linked expense and schedule update" })
  extraRepayment(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: LoanExtraRepaymentDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.recordExtraRepayment(auth, id, dto, key);
  }

  @Post("loans/:id/reconcile")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Manually reconcile actual loan balance against lender statement" })
  reconcile(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: LoanReconcileDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.reconcileBalance(auth, id, dto, key);
  }

  @Post("loans/:id/close")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Close a loan preserving full historical schedule and events" })
  closeLoan(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() body: CloseLoanDto,
  ) {
    return this.service.closeLoan(auth, id, body?.reason);
  }

  @Post("loans/refinance/preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Preview weighted refinancing debt ownership split without persisting" })
  previewRefinance(@CurrentAuth() auth: AuthContext, @Body() dto: RefinancePreviewDto) {
    return this.service.previewRefinanceAuthorized(auth, dto);
  }

  @Post("loans/refinance")
  @ApiOperation({ summary: "Create new refinanced loan with weighted debt allocation rule while preserving old loans" })
  executeRefinance(@CurrentAuth() auth: AuthContext, @Body() dto: ExecuteRefinanceDto) {
    return this.service.executeRefinance(auth, dto);
  }

  // ---- Credit Cards ----

  @Get("credit-cards")
  @ApiOperation({ summary: "List accessible credit cards (carried debt separate from monthly invoice)" })
  listCreditCards(@CurrentAuth() auth: AuthContext) {
    return this.service.listCreditCards(auth);
  }

  @Post("credit-cards")
  @ApiOperation({ summary: "Create a credit card record" })
  createCreditCard(@CurrentAuth() auth: AuthContext, @Body() dto: CreateCreditCardDto, @Headers("idempotency-key") key?: string) {
    return this.service.createCreditCard(auth, dto, key);
  }

  @Post("credit-cards/:id/invoices")
  @ApiOperation({ summary: "Create monthly variable credit card invoice expense separate from carried debt" })
  createCardInvoice(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: CreateCreditCardInvoiceDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.createCreditCardInvoice(auth, id, dto, key);
  }

  @Post("credit-cards/:id/debt-repayments")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Record repayment against carried credit card debt without double counting monthly invoice" })
  repayCardDebt(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: CreditCardDebtRepaymentDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.repayCreditCardCarriedDebt(auth, id, dto, key);
  }

  // ---- Private Loans ----

  @Get("private-loans")
  @ApiOperation({ summary: "List own private loans (filterable by direction: LENT | BORROWED)" })
  listPrivateLoans(
    @CurrentAuth() auth: AuthContext,
    @Query("direction") direction?: string,
  ) {
    return this.service.listPrivateLoans(auth, direction);
  }

  @Post("private-loans")
  @ApiOperation({ summary: "Create a private lent or borrowed loan" })
  createPrivateLoan(@CurrentAuth() auth: AuthContext, @Body() dto: CreatePrivateLoanDto, @Headers("idempotency-key") key?: string) {
    return this.service.createPrivateLoan(auth, dto, key);
  }

  @Post("private-loans/:id/repayments")
  @ApiOperation({ summary: "Record repayment on a private loan (incoming reduces receivable, never salary)" })
  repayPrivateLoan(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: PrivateLoanRepaymentDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.recordPrivateLoanRepayment(auth, id, dto, key);
  }
}
