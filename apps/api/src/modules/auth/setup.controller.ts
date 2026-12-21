import { timingSafeEqual } from "node:crypto";
import { Body, Controller, Get, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { Public } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { getEnv } from "../../config/env";
import { SetupInitializeDto } from "./auth.dto";
import { AuthService } from "./auth.service";
import { attachSessionCookies } from "./auth.controller";

function tokensMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

@ApiTags("setup")
@Controller("setup")
export class SetupController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Get("status")
  @ApiOperation({ summary: "Check whether first-time application setup has been completed" })
  async status() {
    const base = await this.authService.getSetupStatus();
    const env = getEnv();
    return {
      ...base,
      bootstrapTokenRequired: Boolean(env.SETUP_BOOTSTRAP_TOKEN),
    };
  }

  @Public()
  @Post("initialize")
  @ApiOperation({ summary: "First-time setup wizard: initialize household, admin account, roles, and initial period" })
  async initialize(
    @Body() dto: SetupInitializeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const env = getEnv();
    if (env.SETUP_BOOTSTRAP_TOKEN) {
      const provided = req.header("x-setup-token") ?? "";
      if (!provided || !tokensMatch(env.SETUP_BOOTSTRAP_TOKEN, provided)) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "SETUP_TOKEN_INVALID",
          "A valid X-Setup-Token header is required to initialize this Kost instance.",
        );
      }
    }
    const result = await this.authService.initializeSetup(dto, {
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
      userAgent: req.header("user-agent") ?? null,
    });
    attachSessionCookies(res, result.tokens, req);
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
