import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PaymentsModule } from "../payments/payments.module";
import { NotificationsController } from "./notifications.controller";
import { NotificationsAndJobsService } from "./notifications.service";

@Module({
  imports: [AuthModule, PaymentsModule],
  controllers: [NotificationsController],
  providers: [NotificationsAndJobsService],
  exports: [NotificationsAndJobsService],
})
export class NotificationsModule {}
