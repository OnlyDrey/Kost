import { Module } from "@nestjs/common";
import { AllocationRulesModule } from "../allocation/allocation.module";
import { BillingModule } from "../billing/billing.module";
import { PaymentsModule } from "../payments/payments.module";
import { RecordReviewController } from "./record-review.controller";
import { RecordReviewService } from "./record-review.service";

@Module({
  imports: [AllocationRulesModule, BillingModule, PaymentsModule],
  controllers: [RecordReviewController],
  providers: [RecordReviewService],
})
export class RecordReviewModule {}
