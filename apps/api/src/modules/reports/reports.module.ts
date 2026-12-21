import { Module } from "@nestjs/common";
import { LoansModule } from "../loans/loans.module";
import { PaymentsModule } from "../payments/payments.module";
import { ReportsController } from "./reports.controller";
import { ReportsService } from "./reports.service";

@Module({
  imports: [PaymentsModule, LoansModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
