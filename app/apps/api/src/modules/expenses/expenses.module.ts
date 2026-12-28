import { Module } from "@nestjs/common";
import { AllocationRulesModule } from "../allocation/allocation.module";
import { BillingModule } from "../billing/billing.module";
import { ExpensesController } from "./expenses.controller";
import { ExpensesService } from "./expenses.service";

@Module({
  imports: [AllocationRulesModule, BillingModule],
  controllers: [ExpensesController],
  providers: [ExpensesService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
