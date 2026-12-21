import { Module } from "@nestjs/common";
import { SalariesModule } from "../salaries/salaries.module";
import { AllocationRulesController } from "./allocation.controller";
import { AllocationRulesService } from "./allocation.service";

@Module({
  imports: [SalariesModule],
  controllers: [AllocationRulesController],
  providers: [AllocationRulesService],
  exports: [AllocationRulesService],
})
export class AllocationRulesModule {}
