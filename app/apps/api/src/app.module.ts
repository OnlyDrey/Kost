import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { getEnv } from "./config/env";
import { AllocationRulesModule } from "./modules/allocation/allocation.module";
import { AuditModule } from "./modules/audit/audit.module";
import { AuthModule } from "./modules/auth/auth.module";
import { SessionAuthGuard } from "./modules/auth/session.guard";
import { AuthorizationGuard } from "./modules/authorization/authorization.guard";
import { AuthorizationModule } from "./modules/authorization/authorization.module";
import { DataManagementModule } from "./modules/data/data.module";
import { ExpensesModule } from "./modules/expenses/expenses.module";
import { HealthModule } from "./modules/health/health.module";
import { HouseholdModule } from "./modules/household/household.module";
import { LoansModule } from "./modules/loans/loans.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { OperationsModule } from "./modules/operations/operations.module";
import { PaymentsModule } from "./modules/payments/payments.module";
import { PeriodsModule } from "./modules/periods/periods.module";
import { RecordReviewModule } from "./modules/corrections/record-review.module";
import { RegistersModule } from "./modules/registers/registers.module";
import { ReportsModule } from "./modules/reports/reports.module";
import { SalariesModule } from "./modules/salaries/salaries.module";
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
    RegistersModule,
    SalariesModule,
    AllocationRulesModule,
    ExpensesModule,
    LoansModule,
    PaymentsModule,
    PeriodsModule,
    RecordReviewModule,
    ReportsModule,
    NotificationsModule,
    DataManagementModule,
    OperationsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionAuthGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
  ],
})
export class AppModule {}
