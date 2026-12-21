import { Body, Controller, Get, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { Public } from "../../common/decorators";
import { SetupInitializeDto } from "./auth.dto";
import { AuthService } from "./auth.service";
import { attachSessionCookies } from "./auth.controller";

@ApiTags("setup")
@Controller("setup")
export class SetupController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Get("status")
  @ApiOperation({ summary: "Check whether first-time application setup has been completed" })
  async status() {
    return this.authService.getSetupStatus();
  }

  @Public()
  @Post("initialize")
  @ApiOperation({ summary: "First-time setup wizard: initialize household, admin account, roles, and initial period" })
  async initialize(
    @Body() dto: SetupInitializeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.initializeSetup(dto, {
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
      userAgent: req.header("user-agent") ?? null,
    });
    attachSessionCookies(res, result.tokens);
    return {
      household: result.household,
      settings: result.settings,
      user: result.user,
      sharedGroupId: result.sharedGroupId,
      privateGroupId: result.privateGroupId,
      activePeriodKey: result.activePeriodKey,
      sessionId: result.tokens.sessionId,
      csrfToken: result.tokens.rawCsrfToken,
      accessToken: result.tokens.rawSessionToken,
    };
  }
}
