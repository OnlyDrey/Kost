import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { PaymentsModule } from "../payments/payments.module";
import { PeriodsController } from "./periods.controller";
import { PeriodsService } from "./periods.service";

@Module({
  imports: [BillingModule, PaymentsModule],
  controllers: [PeriodsController],
  providers: [PeriodsService],
  exports: [PeriodsService],
})
export class PeriodsModule {}
