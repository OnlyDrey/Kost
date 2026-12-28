import { Module } from "@nestjs/common";
import { SalariesModule } from "../salaries/salaries.module";
import { AllocationRulesController } from "./allocation.controller";
import { AllocationRulesService } from "./allocation.service";
import { HistoricalAllocationService } from "./historical-allocation.service";

@Module({
  imports: [SalariesModule],
  controllers: [AllocationRulesController],
  providers: [AllocationRulesService, HistoricalAllocationService],
  exports: [AllocationRulesService, HistoricalAllocationService],
})
export class AllocationRulesModule {}
