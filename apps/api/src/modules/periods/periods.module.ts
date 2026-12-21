import { Module } from "@nestjs/common";
import { AllocationRulesModule } from "../allocation/allocation.module";
import { PaymentsModule } from "../payments/payments.module";
import { PeriodsController } from "./periods.controller";
import { PeriodsService } from "./periods.service";

@Module({
  imports: [AllocationRulesModule, PaymentsModule],
  controllers: [PeriodsController],
  providers: [PeriodsService],
  exports: [PeriodsService],
})
export class PeriodsModule {}
