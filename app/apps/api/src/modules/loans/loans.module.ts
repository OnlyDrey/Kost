import { Module } from "@nestjs/common";
import { AllocationRulesModule } from "../allocation/allocation.module";
import { BillingModule } from "../billing/billing.module";
import { LoansController } from "./loans.controller";
import { LoansService } from "./loans.service";

@Module({
  imports: [AllocationRulesModule, BillingModule],
  controllers: [LoansController],
  providers: [LoansService],
  exports: [LoansService],
})
export class LoansModule {}
