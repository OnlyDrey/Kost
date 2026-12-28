import { Module } from "@nestjs/common";
import { CoverProposalsService } from "./cover-proposals.service";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";
import { TransactionCorrectionsService } from "./transaction-corrections.service";

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, CoverProposalsService, TransactionCorrectionsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
