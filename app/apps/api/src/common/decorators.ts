import { createParamDecorator, ExecutionContext, SetMetadata } from "@nestjs/common";
import type { Request } from "express";

export const PUBLIC_KEY = "kost:public";
export const PERMISSION_KEY = "kost:permission";
export const REAUTH_KEY = "kost:reauth";

export interface AuthContext {
  userId: string;
  participantId: string;
  householdId: string;
  username: string;
  displayName: string;
  sessionId: string;
  isAdmin: boolean;
  roleKeys: string[];
  reauthenticatedAt: Date | null;
  isActiveUser: boolean;
}

export interface PermissionRequirement {
  module: string;
  action: string;
}

export const Public = () => SetMetadata(PUBLIC_KEY, true);

export const RequirePermission = (module: string, action: string) =>
  SetMetadata(PERMISSION_KEY, { module, action } satisfies PermissionRequirement);

export const RequireReauth = () => SetMetadata(REAUTH_KEY, true);

export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const req = ctx.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    if (!req.auth) {
      throw new Error("AuthContext requested on an unauthenticated route");
    }
    return req.auth;
  },
);
