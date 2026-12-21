import { Body, Controller, Delete, Get, Header, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import { ReportsService } from "./reports.service";

@ApiTags("dashboard-reports-forecast-search")
@Controller()
export class ReportsController {
  constructor(private readonly service: ReportsService) {}

  @Get("dashboard")
  @ApiOperation({ summary: "Authorization-scoped dashboard metrics (personal, household, or group)" })
  getDashboard(
    @CurrentAuth() auth: AuthContext,
    @Query() query: { periodKey?: string; scope?: string; groupId?: string },
  ) {
    return this.service.getDashboard(auth, query);
  }

  @Get("reports/summary")
  @ApiOperation({ summary: "Monthly/yearly/category/allocation report with optional period comparison" })
  getReport(
    @CurrentAuth() auth: AuthContext,
    @Query()
    query: {
      fromPeriod?: string;
      toPeriod?: string;
      groupId?: string;
      categoryId?: string;
      compareFromPeriod?: string;
      compareToPeriod?: string;
    },
  ) {
    return this.service.getPeriodReport(auth, query);
  }

  @Get("reports/export.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @ApiOperation({ summary: "Export authorized scoped expenses as formula-safe CSV" })
  exportCsv(
    @CurrentAuth() auth: AuthContext,
    @Query() query: { fromPeriod?: string; toPeriod?: string; groupId?: string },
  ) {
    return this.service.exportReportCsv(auth, query);
  }

  @Get("reports/saved")
  @ApiOperation({ summary: "List own and shared saved report configurations" })
  listSaved(@CurrentAuth() auth: AuthContext) {
    return this.service.listSavedReports(auth);
  }

  @Post("reports/saved")
  @ApiOperation({ summary: "Save a report filter configuration (sharing config never grants underlying data access)" })
  createSaved(
    @CurrentAuth() auth: AuthContext,
    @Body()
    dto: { name: string; reportType: string; config: Record<string, unknown>; isShared?: boolean },
  ) {
    return this.service.createSavedReport(auth, dto);
  }

  @Delete("reports/saved/:id")
  @ApiOperation({ summary: "Delete a saved report configuration" })
  deleteSaved(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.deleteSavedReport(auth, id);
  }

  @Get("forecast/expenses")
  @ApiOperation({ summary: "Expense forecast timeline (default 12, max 60 months, estimated markers)" })
  expenseForecast(
    @CurrentAuth() auth: AuthContext,
    @Query("months") months?: string,
    @Query("startPeriod") startPeriod?: string,
  ) {
    return this.service.getExpenseForecast(auth, months, startPeriod);
  }

  @Get("forecast/debt")
  @ApiOperation({ summary: "Full remaining debt forecast schedule and projected debt-free date" })
  debtForecast(@CurrentAuth() auth: AuthContext) {
    return this.service.getDebtForecast(auth);
  }

  @Get("search")
  @ApiOperation({ summary: "Authorization-scoped global search across accessible financial records" })
  search(@CurrentAuth() auth: AuthContext, @Query("q") q = "") {
    return this.service.globalSearch(auth, q);
  }
}
