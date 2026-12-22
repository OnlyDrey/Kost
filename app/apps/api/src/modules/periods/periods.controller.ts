import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  CurrentAuth,
  RequireReauth,
  type AuthContext,
} from "../../common/decorators";
import {
  ClosePeriodDto,
  CreatePeriodCorrectionDto,
  OpenPeriodDto,
  ReopenPeriodDto,
} from "./periods.dto";
import { PeriodsService } from "./periods.service";

@ApiTags("periods")
@Controller("periods")
export class PeriodsController {
  constructor(private readonly service: PeriodsService) {}

  @Get()
  @ApiOperation({ summary: "List all financial periods and latest snapshot metadata" })
  list(@CurrentAuth() auth: AuthContext) {
    return this.service.listPeriods(auth);
  }

  @Get("active")
  @ApiOperation({ summary: "Get the currently active open financial period" })
  getActive(@CurrentAuth() auth: AuthContext) {
    return this.service.getActivePeriod(auth);
  }

  @Get(":periodKey")
  @ApiOperation({ summary: "Get financial period details, immutable revisions, and post-close corrections" })
  getDetail(@CurrentAuth() auth: AuthContext, @Param("periodKey") periodKey: string) {
    return this.service.getPeriodDetail(auth, periodKey);
  }

  @Post("open")
  @ApiOperation({ summary: "Open a new financial period and idempotently generate recurring bills and loan installments" })
  open(@CurrentAuth() auth: AuthContext, @Body() dto: OpenPeriodDto) {
    return this.service.openPeriod(auth, dto);
  }

  @Get(":periodKey/close-checklist")
  @ApiOperation({ summary: "Run pre-close validation checklist (unknown amounts, unpaid bills, shortfalls, pending settlements)" })
  closeChecklist(@CurrentAuth() auth: AuthContext, @Param("periodKey") periodKey: string) {
    return this.service.getCloseChecklist(auth, periodKey);
  }

  @Post(":periodKey/close")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Transactionally close an open period, freeze allocations, and capture immutable revision snapshot" })
  close(
    @CurrentAuth() auth: AuthContext,
    @Param("periodKey") periodKey: string,
    @Body() dto: ClosePeriodDto,
  ) {
    return this.service.closePeriod(auth, periodKey, dto);
  }

  @RequireReauth()
  @Post(":periodKey/reopen")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Admin-only re-authenticated historical reopen (temporarily freezes active period)" })
  reopen(
    @CurrentAuth() auth: AuthContext,
    @Param("periodKey") periodKey: string,
    @Body() dto: ReopenPeriodDto,
  ) {
    return this.service.reopenPeriod(auth, periodKey, dto);
  }

  @Post(":periodKey/corrections")
  @ApiOperation({ summary: "Record an authorized post-close correction propagating delta to active period without mutating snapshots" })
  correction(
    @CurrentAuth() auth: AuthContext,
    @Param("periodKey") periodKey: string,
    @Body() dto: CreatePeriodCorrectionDto,
  ) {
    return this.service.createCorrection(auth, periodKey, dto);
  }
}
