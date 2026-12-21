import { Module } from "@nestjs/common";
import { NotificationsController } from "./notifications.controller";
import { NotificationsAndJobsService } from "./notifications.service";

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsAndJobsService],
  exports: [NotificationsAndJobsService],
})
export class NotificationsModule {}
