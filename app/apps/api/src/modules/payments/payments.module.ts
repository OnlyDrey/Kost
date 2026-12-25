import { Module } from "@nestjs/common";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";
import { TransactionCorrectionsService } from "./transaction-corrections.service";

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, TransactionCorrectionsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
