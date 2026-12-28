import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import {
  CurrentAuth,
  Public,
  RequireReauth,
  type AuthContext,
} from "../../common/decorators";
import { getEnv } from "../../config/env";
import {
  AcceptInvitationDto,
  ActivateAccountDto,
  ChangePasswordDto,
  ConfirmPasswordResetDto,
  CreateInvitationDto,
  DisableTotpDto,
  IssuePasswordResetDto,
  LoginDto,
  ReauthenticateDto,
  UpdateAuthSecurityPolicyDto,
  VerifyTotpDto,
} from "./auth.dto";
import { AccountRecoveryService } from "./account-recovery.service";
import { AuthService, type RequestMeta, type SessionTokensResult } from "./auth.service";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "./session.guard";

/** Tells a device somebody has signed in from before, so that others' failures do not lock it out. */
const DEVICE_COOKIE_NAME = "kost_device";
const DEVICE_COOKIE_PATH = "/api/v1/auth";

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
    userAgent: req.header("user-agent") ?? null,
    deviceCookie: (req.cookies as Record<string, string> | undefined)?.[DEVICE_COOKIE_NAME],
  };
}

export function attachSessionCookies(
  res: Response,
  tokens: SessionTokensResult,
  req?: Request,
): void {
  const env = getEnv();
  // `secure` counts X-Forwarded-Proto only from a trusted proxy.
  const isSecure = env.COOKIE_SECURE || Boolean(req?.secure);
  const maxAge = Math.max(0, tokens.expiresAt.getTime() - Date.now());
  res.cookie(SESSION_COOKIE_NAME, tokens.rawSessionToken, {
    httpOnly: true,
    secure: isSecure,
    sameSite: env.COOKIE_SAME_SITE,
    maxAge,
    path: "/",
  });
  res.cookie(CSRF_COOKIE_NAME, tokens.rawCsrfToken, {
    httpOnly: false,
    secure: isSecure,
    sameSite: env.COOKIE_SAME_SITE,
    maxAge,
    path: "/",
  });
}

function clearSessionCookies(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
  res.clearCookie(CSRF_COOKIE_NAME, { path: "/" });
}

@ApiTags("auth")
@Controller()
export class AuthController {
  constructor(private readonly authService: AuthService, private readonly recovery: AccountRecoveryService) {}

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 15 } })
  @Post("auth/login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Authenticate with username or email, password, and optional TOTP/recovery code" })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, extractMeta(req));
    attachSessionCookies(res, result.tokens, req);
    if (result.deviceCookie) {
      res.cookie(DEVICE_COOKIE_NAME, result.deviceCookie, {
        httpOnly: true, secure: getEnv().COOKIE_SECURE || req.secure, sameSite: "strict", maxAge: 180 * 24 * 60 * 60_000, path: DEVICE_COOKIE_PATH,
      });
    }
    return {
      user: result.user,
      sessionId: result.tokens.sessionId,
      expiresAt: result.tokens.expiresAt.toISOString(),
      csrfToken: result.tokens.rawCsrfToken,
      accessToken: result.tokens.rawSessionToken,
    };
  }

  @Post("auth/logout")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Log out and revoke current session" })
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(auth, extractMeta(req));
    clearSessionCookies(res);
    return { loggedOut: true };
  }

  @Post("auth/logout-all")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke all active sessions for current user" })
  async logoutAll(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.logoutAll(auth, extractMeta(req));
    clearSessionCookies(res);
    return result;
  }

  @Get("auth/me")
  @ApiOperation({ summary: "Return authenticated identity, roles, and preferences" })
  async me(@CurrentAuth() auth: AuthContext) {
    return this.authService.getMe(auth);
  }

  @Post("auth/reauthenticate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Re-verify password (and TOTP if enabled) for sensitive operations" })
  async reauthenticate(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: ReauthenticateDto,
    @Req() req: Request,
  ) {
    return this.authService.reauthenticate(auth, dto, extractMeta(req));
  }

  @RequireReauth()
  @Post("auth/password")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Change own password (requires recent re-authentication)" })
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.authService.changePassword(auth, dto, extractMeta(req));
  }

  @RequireReauth()
  @Post("auth/password-reset/issue")
  @ApiOperation({ summary: "Start recovery of a household member's account, or make its one-time code (admin + re-auth). Without another factor the code comes after a waiting period" })
  async issuePasswordReset(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: IssuePasswordResetDto,
    @Req() req: Request,
  ) {
    return this.recovery.issue(auth, dto, extractMeta(req));
  }

  @Get("users/:id/recovery")
  @ApiOperation({ summary: "What recovery of an account needs and whether one is open (admin)" })
  async recoveryStatus(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.recovery.status(auth, id);
  }

  @Delete("users/:id/recovery")
  @ApiOperation({ summary: "Cancel an open account recovery (admin)" })
  async cancelRecovery(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Req() req: Request) {
    return this.recovery.cancel(auth, id, extractMeta(req));
  }

  @Post("auth/recovery/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Stop a recovery of your own account" })
  async cancelOwnRecovery(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.recovery.cancelOwn(auth, extractMeta(req));
  }

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post("auth/password-reset/confirm")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Complete a recovery with the one-time code, and a two-factor code, recovery code or the current password where asked for" })
  async confirmPasswordReset(
    @Body() dto: ConfirmPasswordResetDto,
    @Req() req: Request,
  ) {
    return this.recovery.confirm(dto, extractMeta(req));
  }

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post("auth/activate-account")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Activate a newly created user account using a one-time activation token and choose a password" })
  async activateAccount(
    @Body() dto: ActivateAccountDto,
    @Req() req: Request,
  ) {
    return this.authService.activateAccount(dto, extractMeta(req));
  }

  @Get("users/:id/sessions")
  @ApiOperation({ summary: "List active and recent sessions for a household user (admin)" })
  async listUserSessions(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
  ) {
    return this.authService.listUserSessions(auth, id);
  }

  @RequireReauth()
  @Post("auth/totp/setup")
  @ApiOperation({ summary: "Begin TOTP 2FA enrollment" })
  async setupTotp(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.authService.setupTotp(auth, extractMeta(req));
  }

  @Post("auth/totp/enable")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Verify TOTP code to activate 2FA and issue single-use recovery codes" })
  async enableTotp(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: VerifyTotpDto,
    @Req() req: Request,
  ) {
    return this.authService.enableTotp(auth, dto, extractMeta(req));
  }

  @RequireReauth()
  @Post("auth/totp/disable")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Disable TOTP 2FA (requires recent re-authentication; enforces password upgrade if <15 chars, PD-14)" })
  async disableTotp(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: DisableTotpDto,
    @Req() req: Request,
  ) {
    return this.authService.disableTotp(auth, dto ?? {}, extractMeta(req));
  }

  @Get("auth/security-policy")
  @ApiOperation({ summary: "Get application-scoped authentication security policy (password lengths & lockout settings, PD-14)" })
  async getSecurityPolicy() {
    return this.authService.getAuthSecurityPolicyForClient();
  }

  @RequireReauth()
  @Patch("auth/security-policy")
  @ApiOperation({ summary: "Update application-scoped authentication security policy (admin + re-auth required, PD-14)" })
  async updateSecurityPolicy(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: UpdateAuthSecurityPolicyDto,
    @Req() req: Request,
  ) {
    return this.authService.updateAuthSecurityPolicy(auth, dto, extractMeta(req));
  }

  @RequireReauth()
  @Post("auth/recovery-codes/regenerate")
  @ApiOperation({ summary: "Regenerate single-use recovery codes (requires recent re-authentication)" })
  async regenerateRecoveryCodes(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.authService.regenerateRecoveryCodes(auth, extractMeta(req));
  }

  @Get("sessions")
  @ApiOperation({ summary: "List active and recent sessions for current user" })
  async listSessions(@CurrentAuth() auth: AuthContext) {
    return this.authService.listSessions(auth);
  }

  @Delete("sessions/:id")
  @ApiOperation({ summary: "Revoke a specific session remotely" })
  async revokeSession(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Req() req: Request,
  ) {
    return this.authService.revokeSession(auth, id, extractMeta(req));
  }

  @Get("invitations")
  @ApiOperation({ summary: "List household user invitations (admin)" })
  async listInvitations(@CurrentAuth() auth: AuthContext) {
    return this.authService.listInvitations(auth);
  }

  @RequireReauth()
  @Post("invitations")
  @ApiOperation({ summary: "Create a one-time manually shareable user invitation (admin)" })
  async createInvitation(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateInvitationDto,
    @Req() req: Request,
  ) {
    return this.authService.createInvitation(auth, dto, extractMeta(req));
  }

  @Post("invitations/:id/revoke")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke a pending invitation (admin)" })
  async revokeInvitation(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Req() req: Request,
  ) {
    return this.authService.revokeInvitation(auth, id, extractMeta(req));
  }

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post("invitations/accept")
  @ApiOperation({ summary: "Accept a one-time invitation and create local user credentials" })
  async acceptInvitation(
    @Body() dto: AcceptInvitationDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.acceptInvitation(dto, extractMeta(req));
    attachSessionCookies(res, result.tokens);
    return {
      user: result.user,
      sessionId: result.tokens.sessionId,
      expiresAt: result.tokens.expiresAt.toISOString(),
      csrfToken: result.tokens.rawCsrfToken,
      accessToken: result.tokens.rawSessionToken,
    };
  }
}
