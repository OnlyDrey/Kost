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
  AddSubscriptionPriceVersionDto,
  BulkExpenseActionDto,
  CancelExpenseDto,
  CreateExpenseDto,
  CreateSubscriptionDto,
  CreateTemplateDto,
  DuplicateExpenseDto,
  UpdateExpenseDto,
  UpdateSubscriptionDto,
  UpdateTemplateDto,
} from "./expenses.dto";
import { ExpensesService } from "./expenses.service";

@ApiTags("expenses-templates-subscriptions")
@Controller()
export class ExpensesController {
  constructor(private readonly service: ExpensesService) {}

  @Get("expenses")
  @ApiOperation({ summary: "List expenses with scoped filtering, sorting (dueDate asc default), and derived payment status" })
  listExpenses(
    @CurrentAuth() auth: AuthContext,
    @Query()
    query: {
      page?: string;
      pageSize?: string;
      search?: string;
      periodKey?: string;
      groupId?: string;
      categoryId?: string;
      vendorId?: string;
      status?: string;
      dueFrom?: string;
      dueTo?: string;
      minAmountMinor?: string;
      maxAmountMinor?: string;
      sortBy?: string;
      sortDir?: string;
    },
  ) {
    return this.service.listExpenses(auth, query);
  }

  @Get("expenses/:id")
  @ApiOperation({ summary: "Get full expense detail including lines, allocations, and payments" })
  getExpense(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.getExpense(auth, id);
  }

  @Post("expenses")
  @ApiOperation({ summary: "Create an expense with optional auto-summing invoice lines and authoritative allocation" })
  createExpense(@CurrentAuth() auth: AuthContext, @Body() dto: CreateExpenseDto, @Headers("idempotency-key") key?: string) {
    return this.service.createExpense(auth, dto, key);
  }

  @Patch("expenses/:id")
  @ApiOperation({ summary: "Edit an open-period expense (preserves payments and recomputes status/allocations)" })
  updateExpense(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.service.updateExpense(auth, id, dto);
  }

  @Post("expenses/:id/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cancel an open-period expense with reason" })
  cancelExpense(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: CancelExpenseDto,
  ) {
    return this.service.cancelExpense(auth, id, dto);
  }

  @Post("expenses/:id/duplicate")
  @ApiOperation({ summary: "Duplicate an expense into an open period without copying payments" })
  duplicateExpense(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: DuplicateExpenseDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.duplicateExpense(auth, id, dto, key);
  }

  @Post("expenses/:id/create-template")
  @ApiOperation({ summary: "Create a recurring template from an existing expense" })
  createTemplateFromExpense(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Headers("idempotency-key") key?: string) {
    return this.service.createTemplateFromExpense(auth, id, key);
  }

  @Post("expenses/bulk-status")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Perform bulk cancel or estimate confirmation respecting open-period guards" })
  bulkAction(@CurrentAuth() auth: AuthContext, @Body() dto: BulkExpenseActionDto) {
    return this.service.bulkAction(auth, dto);
  }

  // ---- Recurring Templates ----

  @Get("recurring-templates")
  @ApiOperation({ summary: "List recurring expense templates" })
  listTemplates(@CurrentAuth() auth: AuthContext) {
    return this.service.listTemplates(auth);
  }

  @Post("recurring-templates")
  @ApiOperation({ summary: "Create a recurring expense template (DAY/WEEK/MONTH/YEAR, anchor day, end/count)" })
  createTemplate(@CurrentAuth() auth: AuthContext, @Body() dto: CreateTemplateDto, @Headers("idempotency-key") key?: string) {
    return this.service.createTemplate(auth, dto, key);
  }

  @Patch("recurring-templates/:id")
  @ApiOperation({ summary: "Update a recurring template (propagates amount changes to open unpaid instances only)" })
  updateTemplate(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.service.updateTemplate(auth, id, dto);
  }

  @Post("recurring-templates/:id/pause")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Pause a recurring template while preserving already generated expenses" })
  pauseTemplate(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.setTemplateStatus(auth, id, "PAUSED");
  }

  @Post("recurring-templates/:id/resume")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Resume a paused recurring template" })
  resumeTemplate(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.setTemplateStatus(auth, id, "ACTIVE");
  }

  @Post("recurring-templates/:id/stop")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Stop a recurring template permanently while preserving existing instances" })
  stopTemplate(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.setTemplateStatus(auth, id, "STOPPED");
  }

  // ---- Subscriptions ----

  @Get("subscriptions")
  @ApiOperation({ summary: "List subscriptions linked to recurring templates" })
  listSubscriptions(@CurrentAuth() auth: AuthContext) {
    return this.service.listSubscriptions(auth);
  }

  @Post("subscriptions")
  @ApiOperation({ summary: "Create a subscription with linked recurring template and price history" })
  createSubscription(@CurrentAuth() auth: AuthContext, @Body() dto: CreateSubscriptionDto, @Headers("idempotency-key") key?: string) {
    return this.service.createSubscription(auth, dto, key);
  }

  @Patch("subscriptions/:id")
  @ApiOperation({ summary: "Update subscription renewal/cancellation dates and notification settings (PD-13)" })
  updateSubscription(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: UpdateSubscriptionDto,
  ) {
    return this.service.updateSubscription(auth, id, dto);
  }

  @Post("subscriptions/:id/price-versions")
  @ApiOperation({ summary: "Record an effective-dated subscription price change" })
  addSubscriptionPrice(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: AddSubscriptionPriceVersionDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.addSubscriptionPriceVersion(auth, id, dto, key);
  }

  @Post("subscriptions/:id/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cancel a subscription and stop its recurring template" })
  cancelSubscription(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.cancelSubscription(auth, id);
  }
}
