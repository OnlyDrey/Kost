import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { NotificationsAndJobsService } from "./notifications.service";

@ApiTags("notifications-and-jobs")
@Controller()
export class NotificationsController {
  constructor(private readonly service: NotificationsAndJobsService) {}

  @Get("notifications")
  @ApiOperation({ summary: "List in-app notifications for current user (never contains sensitive amounts)" })
  list(@CurrentAuth() auth: AuthContext, @Query("unreadOnly") unreadOnly?: string) {
    return this.service.listNotifications(auth, unreadOnly === "true");
  }

  @Post("notifications/:id/read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Mark a notification as read" })
  markRead(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.markRead(auth, id);
  }

  @Post("notifications/read-all")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Mark all notifications as read" })
  markAllRead(@CurrentAuth() auth: AuthContext) {
    return this.service.markAllRead(auth);
  }

  @Post("notifications/push-subscriptions")
  @ApiOperation({ summary: "Register an opt-in PWA Web Push subscription for current device" })
  registerPush(
    @CurrentAuth() auth: AuthContext,
    @Body()
    dto: {
      endpoint: string;
      p256dh: string;
      authKey: string;
      deviceLabel?: string;
      enabledTypes?: string[];
    },
  ) {
    return this.service.registerPushSubscription(auth, dto);
  }

  @Delete("notifications/push-subscriptions/:id")
  @ApiOperation({ summary: "Remove a PWA Web Push subscription" })
  removePush(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.removePushSubscription(auth, id);
  }

  @Get("jobs")
  @ApiOperation({ summary: "List recent background job execution runs (admin)" })
  listJobs(@CurrentAuth() auth: AuthContext) {
    return this.service.listJobRuns(auth);
  }

  @Post("jobs/run")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Trigger idempotent background job cycle (admin)" })
  runJobs(@CurrentAuth() auth: AuthContext, @Body() body: { referenceDate?: string }) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    return this.service.runAllScheduledJobs(body?.referenceDate);
  }
}
