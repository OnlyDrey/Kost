import { Body, Controller, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import {
  ConfirmExpiredSalaryBasisDto,
  CreateSalaryVersionDto,
  UpsertSalaryActualDto,
  UpsertSalaryProfileDto,
} from "./salaries.dto";
import { SalariesService } from "./salaries.service";

@ApiTags("salaries")
@Controller("salaries")
export class SalariesController {
  constructor(private readonly service: SalariesService) {}

  @Get("me")
  @ApiOperation({ summary: "Get own employment profile, salary history, and expected net pay" })
  getOwn(@CurrentAuth() auth: AuthContext, @Query("asOf") asOf?: string) {
    return this.service.getSalaryProfile(auth, auth.participantId, asOf);
  }

  @Get(":participantId")
  @ApiOperation({ summary: "Get a participant's salary profile (strictly private; requires self, grant, or temp admin)" })
  getByParticipant(
    @CurrentAuth() auth: AuthContext,
    @Param("participantId") participantId: string,
    @Query("asOf") asOf?: string,
  ) {
    return this.service.getSalaryProfile(auth, participantId, asOf);
  }

  @Patch(":participantId/profile")
  @ApiOperation({ summary: "Update employment metadata for a participant" })
  upsertProfile(
    @CurrentAuth() auth: AuthContext,
    @Param("participantId") participantId: string,
    @Body() dto: UpsertSalaryProfileDto,
  ) {
    return this.service.upsertProfile(auth, participantId, dto);
  }

  @Post(":participantId/versions")
  @ApiOperation({ summary: "Add an effective-dated salary/tax/component version" })
  addVersion(
    @CurrentAuth() auth: AuthContext,
    @Param("participantId") participantId: string,
    @Body() dto: CreateSalaryVersionDto,
  ) {
    return this.service.addSalaryVersion(auth, participantId, dto);
  }

  @Post(":participantId/actuals")
  @ApiOperation({ summary: "Record period-specific actual net payout" })
  upsertActual(
    @CurrentAuth() auth: AuthContext,
    @Param("participantId") participantId: string,
    @Body() dto: UpsertSalaryActualDto,
  ) {
    return this.service.upsertPeriodActual(auth, participantId, dto);
  }

  @Post(":participantId/confirm-basis")
  @ApiOperation({ summary: "Explicitly confirm a valid current income allocation basis after employment activeTo expiry (PD-04)" })
  confirmExpiredBasis(
    @CurrentAuth() auth: AuthContext,
    @Param("participantId") participantId: string,
    @Body() dto: ConfirmExpiredSalaryBasisDto,
  ) {
    return this.service.confirmExpiredBasis(auth, participantId, dto);
  }
}
