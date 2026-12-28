import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { PaymentsModule } from "../payments/payments.module";
import { RecordReviewController } from "./record-review.controller";
import { RecordReviewService } from "./record-review.service";

@Module({
  imports: [BillingModule, PaymentsModule],
  controllers: [RecordReviewController],
  providers: [RecordReviewService],
})
export class RecordReviewModule {}
