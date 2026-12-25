import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import {
  PUBLIC_KEY,
  REAUTH_KEY,
  type AuthContext,
} from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { sha256Hex, timingSafeEqualHex } from "./crypto.util";

export const SESSION_COOKIE_NAME = "kost_session";
export const CSRF_COOKIE_NAME = "kost_csrf";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context
      .switchToHttp()
      .getRequest<Request & { auth?: AuthContext; cookies?: Record<string, string> }>();

    const authHeader = req.header("authorization");
    let rawToken: string | null = null;
    let viaCookie = false;

    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
      rawToken = authHeader.slice(7).trim();
    } else if (req.cookies?.[SESSION_COOKIE_NAME]) {
      rawToken = req.cookies[SESSION_COOKIE_NAME]!;
      viaCookie = true;
    }

    if (!rawToken) {
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        "UNAUTHENTICATED",
        "Authentication is required.",
      );
    }

    const tokenHash = sha256Hex(rawToken);
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            participant: true,
            userRoles: { include: { role: true } },
          },
        },
      },
    });

    const now = new Date();
    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      !session.user.isActive ||
      session.user.participant.isArchived
    ) {
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        "SESSION_INVALID",
        "Session is invalid, expired, or revoked.",
      );
    }

    // Enforce CSRF token for cookie-authenticated state-changing requests
    if (viaCookie && !SAFE_METHODS.has(req.method.toUpperCase())) {
      const csrfHeader = req.header("x-csrf-token");
      if (
        !csrfHeader ||
        !timingSafeEqualHex(sha256Hex(csrfHeader), session.csrfTokenHash)
      ) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "CSRF_TOKEN_INVALID",
          "Missing or invalid CSRF token.",
        );
      }
    }

    const roleKeys = session.user.userRoles.map((ur) => ur.role.key);
    const isAdmin = roleKeys.includes("admin");

    const settings = await this.prisma.householdSettings.findUnique({
      where: { householdId: session.user.participant.householdId },
    });

    if (
      settings?.maintenanceMode &&
      !isAdmin &&
      !SAFE_METHODS.has(req.method.toUpperCase())
    ) {
      throw new DomainException(
        HttpStatus.SERVICE_UNAVAILABLE,
        "MAINTENANCE_MODE",
        "Application is currently in maintenance mode.",
      );
    }

    const requireReauth = this.reflector.getAllAndOverride<boolean>(REAUTH_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requireReauth) {
      const windowMinutes = settings?.reauthWindowMinutes ?? 10;
      const cutoff = new Date(now.getTime() - windowMinutes * 60 * 1000);
      if (!session.reauthenticatedAt || session.reauthenticatedAt < cutoff) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "REAUTH_REQUIRED",
          "Recent re-authentication is required for this sensitive operation.",
        );
      }
    }

    // Throttled touch of lastActiveAt to avoid write amplification
    if (now.getTime() - session.lastActiveAt.getTime() > 60_000) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { lastActiveAt: now },
      });
    }

    req.auth = {
      userId: session.user.id,
      participantId: session.user.participantId,
      householdId: session.user.participant.householdId,
      username: session.user.username,
      displayName: session.user.participant.displayName,
      sessionId: session.id,
      isAdmin,
      roleKeys,
      reauthenticatedAt: session.reauthenticatedAt,
      isActiveUser: session.user.isActive,
    };

    return true;
  }
}
