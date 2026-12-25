import { timingSafeEqual } from "node:crypto";
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { Public } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { getEnv } from "../../config/env";
import {
  ActivationService,
  SETUP_CSRF_COOKIE_NAME,
  SETUP_SESSION_COOKIE_NAME,
  type IssuedSetupSession,
  type SetupLifecycleState,
} from "./activation.service";
import { attachSessionCookies } from "./auth.controller";
import { ActivateSetupDto, SetupInitializeDto } from "./auth.dto";
import { AuthService } from "./auth.service";

function tokensMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isRequestSecure(req: Request): boolean {
  const env = getEnv();
  const forwardedHttps =
    env.TRUST_PROXY &&
    req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() === "https";
  return env.COOKIE_SECURE || Boolean(req.secure || forwardedHttps);
}

function attachSetupSessionCookies(
  res: Response,
  session: IssuedSetupSession,
  req: Request,
): void {
  const env = getEnv();
  const secure = isRequestSecure(req);
  const maxAge = Math.max(0, session.expiresAt.getTime() - Date.now());
  res.cookie(SETUP_SESSION_COOKIE_NAME, session.rawSetupToken, {
    httpOnly: true,
    secure,
    sameSite: env.COOKIE_SAME_SITE,
    maxAge,
    path: "/api/v1/setup",
  });
  res.cookie(SETUP_CSRF_COOKIE_NAME, session.rawSetupCsrfToken, {
    httpOnly: false,
    secure,
    sameSite: env.COOKIE_SAME_SITE,
    maxAge,
    path: "/",
  });
}

function clearSetupSessionCookies(res: Response): void {
  res.clearCookie(SETUP_SESSION_COOKIE_NAME, { path: "/api/v1/setup" });
  res.clearCookie(SETUP_CSRF_COOKIE_NAME, { path: "/" });
}

@ApiTags("setup")
@Controller("setup")
export class SetupController {
  constructor(
    private readonly authService: AuthService,
    private readonly activationService: ActivationService,
  ) {}

  @Public()
  @Get("status")
  @ApiOperation({
    summary: "Check installation setup status, active setup mode, and activation state",
  })
  async status(@Req() req: Request & { cookies?: Record<string, string> }) {
    const base = await this.authService.getSetupStatus();
    const release = {
      version: base.version,
      apiContract: base.apiContract,
      minimumWebContract: base.minimumWebContract,
    };
    const env = getEnv();
    const setupMode = env.KOST_SETUP_MODE;

    if (base.initialized) {
      return {
        initialized: true,
        ...release,
        setupMode,
        state: "INITIALIZED" as SetupLifecycleState,
        activationVerified: false,
        bootstrapTokenRequired: false,
      };
    }

    if (setupMode === "bootstrap") {
      return {
        initialized: false,
        ...release,
        setupMode,
        state: "BOOTSTRAP_REQUIRED" as SetupLifecycleState,
        activationVerified: false,
        bootstrapTokenRequired: true,
      };
    }

    const rawSetupToken =
      req.cookies?.[SETUP_SESSION_COOKIE_NAME] ?? req.header("x-setup-session");
    const inspection = await this.activationService.inspectSession(rawSetupToken);

    return {
      initialized: false,
      ...release,
      setupMode,
      state: (inspection.valid
        ? "ACTIVATION_VERIFIED"
        : "ACTIVATION_REQUIRED") as SetupLifecycleState,
      activationVerified: inspection.valid,
      ...(inspection.valid && inspection.expiresAt
        ? { setupSessionExpiresAt: inspection.expiresAt.toISOString() }
        : {}),
      bootstrapTokenRequired: false,
    };
  }

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post("activate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Verify a one-time six-digit activation code and issue a restricted setup session",
  })
  async activate(
    @Body() dto: ActivateSetupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const issued = await this.activationService.verifyCode(dto.code, {
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
      userAgent: req.header("user-agent") ?? null,
    });
    attachSetupSessionCookies(res, issued, req);
    return {
      activated: true,
      state: "ACTIVATION_VERIFIED" as SetupLifecycleState,
      expiresAt: issued.expiresAt.toISOString(),
      csrfToken: issued.rawSetupCsrfToken,
    };
  }

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post("initialize")
  @ApiOperation({
    summary: "First-time setup wizard: initialize household, admin account, roles, and initial period",
  })
  async initialize(
    @Body() dto: SetupInitializeDto,
    @Req() req: Request & { cookies?: Record<string, string> },
    @Res({ passthrough: true }) res: Response,
  ) {
    if (await this.activationService.isInitialized()) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "ALREADY_INITIALIZED",
        "Application has already been initialized.",
      );
    }

    const env = getEnv();

    if (env.KOST_SETUP_MODE === "bootstrap") {
      if (!env.SETUP_BOOTSTRAP_TOKEN || env.SETUP_BOOTSTRAP_TOKEN.trim().length < 16) {
        throw new DomainException(
          HttpStatus.SERVICE_UNAVAILABLE,
          "SETUP_MISCONFIGURED",
          "Bootstrap mode is enabled without a valid SETUP_BOOTSTRAP_TOKEN.",
        );
      }
      const provided = req.header("x-setup-token") ?? "";
      if (!provided || !tokensMatch(env.SETUP_BOOTSTRAP_TOKEN, provided)) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "SETUP_TOKEN_INVALID",
          "A valid X-Setup-Token header is required to initialize this Kost instance.",
        );
      }
    } else {
      const cookieToken = req.cookies?.[SETUP_SESSION_COOKIE_NAME];
      const headerToken = req.header("x-setup-session");
      const viaCookie = Boolean(cookieToken);
      await this.activationService.assertValidSession({
        rawToken: cookieToken ?? headerToken,
        csrfHeader: req.header("x-csrf-token"),
        requireCsrf: viaCookie,
      });
    }

    const result = await this.authService.initializeSetup(dto, {
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
      userAgent: req.header("user-agent") ?? null,
    });
    clearSetupSessionCookies(res);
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
