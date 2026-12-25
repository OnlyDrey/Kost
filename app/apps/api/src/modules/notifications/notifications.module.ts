import { Module } from "@nestjs/common";
import { PaymentsModule } from "../payments/payments.module";
import { NotificationsController } from "./notifications.controller";
import { NotificationsAndJobsService } from "./notifications.service";

@Module({
  imports: [PaymentsModule],
  controllers: [NotificationsController],
  providers: [NotificationsAndJobsService],
  exports: [NotificationsAndJobsService],
})
export class NotificationsModule {}
