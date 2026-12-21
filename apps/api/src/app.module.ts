import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { getEnv } from "./config/env";
import { AuditModule } from "./modules/audit/audit.module";
import { AuthModule } from "./modules/auth/auth.module";
import { SessionAuthGuard } from "./modules/auth/session.guard";
import { AuthorizationGuard } from "./modules/authorization/authorization.guard";
import { AuthorizationModule } from "./modules/authorization/authorization.module";
import { HealthModule } from "./modules/health/health.module";
import { HouseholdModule } from "./modules/household/household.module";
import { SecurityModule } from "./modules/security/security.module";
import { PrismaModule } from "./prisma/prisma.module";

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      useFactory: () => {
        const env = getEnv();
        return [
          {
            ttl: env.RATE_LIMIT_TTL_MS,
            limit: env.NODE_ENV === "test" ? 10000 : env.RATE_LIMIT_MAX,
          },
        ];
      },
    }),
    PrismaModule,
    SecurityModule,
    AuditModule,
    AuthorizationModule,
    HealthModule,
    AuthModule,
    HouseholdModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionAuthGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
  ],
})
export class AppModule {}
