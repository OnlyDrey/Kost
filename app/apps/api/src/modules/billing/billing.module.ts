import { Module } from "@nestjs/common";
import { AllocationRulesModule } from "../allocation/allocation.module";
import { BillingService } from "./billing.service";
import { LoanScheduleService } from "./loan-schedule.service";

@Module({
  imports: [AllocationRulesModule],
  providers: [BillingService, LoanScheduleService],
  exports: [BillingService, LoanScheduleService],
})
export class BillingModule {}
