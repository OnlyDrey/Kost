import { HttpStatus, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { StructuredLogger } from "../../common/logger";
import { getEnv } from "../../config/env";
import { addDaysIso, todayInTimeZone } from "../../domain/dates";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class NotificationsAndJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new StructuredLogger();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    const env = getEnv();
    if (!env.SCHEDULER_ENABLED || env.NODE_ENV === "test") return;
    // Periodic in-process scheduler inside NestJS (NFR-08: no external Redis/broker required)
    this.timer = setInterval(() => {
      void this.runAllScheduledJobs().catch((err: unknown) => {
        this.logger.error("Scheduled background job cycle failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, 15 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async listNotifications(auth: AuthContext, unreadOnly?: boolean) {
    const items = await this.prisma.notification.findMany({
      where: {
        householdId: auth.householdId,
        userId: auth.userId,
        ...(unreadOnly ? { readAt: null } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const unreadCount = await this.prisma.notification.count({
      where: { householdId: auth.householdId, userId: auth.userId, readAt: null },
    });
    return { items, unreadCount };
  }

  async markRead(auth: AuthContext, notificationId: string) {
    const rec = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!rec || rec.userId !== auth.userId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Notification not found.");
    }
    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(auth: AuthContext) {
    const res = await this.prisma.notification.updateMany({
      where: { userId: auth.userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { markedRead: res.count };
  }

  async registerPushSubscription(
    auth: AuthContext,
    dto: { endpoint: string; p256dh: string; authKey: string; deviceLabel?: string; enabledTypes?: string[] },
  ) {
    return this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      create: {
        userId: auth.userId,
        endpoint: dto.endpoint,
        p256dh: dto.p256dh,
        auth: dto.authKey,
        deviceLabel: dto.deviceLabel ?? "",
        enabledTypesJson: JSON.stringify(
          dto.enabledTypes ?? ["UPCOMING_DUE", "OVERDUE", "SUBSCRIPTION_RENEWAL"],
        ),
      },
      update: {
        userId: auth.userId,
        p256dh: dto.p256dh,
        auth: dto.authKey,
        deviceLabel: dto.deviceLabel ?? "",
        ...(dto.enabledTypes
          ? { enabledTypesJson: JSON.stringify(dto.enabledTypes) }
          : {}),
      },
    });
  }

  async removePushSubscription(auth: AuthContext, id: string) {
    const sub = await this.prisma.pushSubscription.findUnique({ where: { id } });
    if (!sub || sub.userId !== auth.userId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Push subscription not found.");
    }
    await this.prisma.pushSubscription.delete({ where: { id } });
    return { deleted: true };
  }

  async listJobRuns(auth: AuthContext) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const items = await this.prisma.backgroundJobRun.findMany({
      where: { OR: [{ householdId: auth.householdId }, { householdId: null }] },
      orderBy: { startedAt: "desc" },
      take: 50,
    });
    return { items };
  }

  /**
   * Executes all idempotent background jobs (safe on restart and repeated invocations).
   */
  async runAllScheduledJobs(referenceDateOverride?: string) {
    const households = await this.prisma.household.findMany({
      include: { settings: true },
    });
    const summary: Record<string, unknown> = {};

    for (const h of households) {
      const tz = h.settings?.timeZone ?? "Europe/Oslo";
      const today = referenceDateOverride ?? todayInTimeZone(tz);
      const alertResult = await this.runAlertsJob(h.id, today, {
        upcomingDueLeadDays: h.settings?.upcomingDueLeadDays ?? 5,
        subscriptionLeadDays: h.settings?.subscriptionLeadDays ?? 14,
      });
      const autoPayResult = await this.runAutoPaymentJob(
        h.id,
        today,
        Boolean(h.settings?.autoPaymentEnabled),
      );
      const retentionResult = await this.runRetentionCleanupJob(
        h.id,
        today,
        h.settings?.securityLogRetentionDays ?? 365,
      );
      summary[h.id] = { alertResult, autoPayResult, retentionResult };
    }
    return summary;
  }

  private async runAlertsJob(
    householdId: string,
    today: string,
    opts: { upcomingDueLeadDays: number; subscriptionLeadDays: number },
  ) {
    const runKey = `alerts:${householdId}:${today}`;
    const existingRun = await this.prisma.backgroundJobRun.findUnique({ where: { runKey } });
    if (existingRun?.status === "SUCCEEDED") {
      return { skipped: true, reason: "already_succeeded_today" };
    }

    const run =
      existingRun ??
      (await this.prisma.backgroundJobRun.create({
        data: { householdId, jobName: "alerts", runKey, status: "RUNNING" },
      }));

    try {
      const upcomingCutoff = addDaysIso(today, opts.upcomingDueLeadDays);
      const subCutoff = addDaysIso(today, opts.subscriptionLeadDays);
      let createdCount = 0;

      const openExpenses = await this.prisma.expense.findMany({
        where: {
          householdId,
          isCancelled: false,
          period: { status: "OPEN" },
          dueDate: { lte: upcomingCutoff },
        },
        include: {
          payments: true,
          group: {
            include: {
              memberships: {
                where: { status: "ACTIVE" },
                include: { participant: { include: { user: true } } },
              },
            },
          },
        },
      });

      for (const exp of openExpenses) {
        if (exp.finalAmountMinor !== null) {
          const paid = exp.payments
            .filter((p) => !p.isReversed)
            .reduce((s, p) => s + p.amountMinor, 0n);
          if (paid >= exp.finalAmountMinor) continue;
        }
        const isOverdue = exp.dueDate < today && exp.finalAmountMinor !== null;
        const type = isOverdue ? "OVERDUE" : "UPCOMING_DUE";

        for (const m of exp.group.memberships) {
          const user = m.participant.user;
          if (!user || !user.isActive) continue;
          const dedupeKey = `${type}:${exp.id}:${user.id}:${today}`;
          // FR-064 / NFR-06: NEVER include sensitive financial amounts in notification payloads
          await this.prisma.notification
            .create({
              data: {
                householdId,
                userId: user.id,
                type,
                titleKey: isOverdue ? "notifications.expenseOverdue" : "notifications.expenseUpcoming",
                paramsJson: JSON.stringify({ expenseName: exp.name, dueDate: exp.dueDate }),
                deepLink: `/expenses/${exp.id}`,
                dedupeKey,
              },
            })
            .then(() => {
              createdCount++;
            })
            .catch(() => {
              // Unique dedupeKey prevents duplicates safely
            });
        }
      }

      // Subscription renewal reminders
      const subs = await this.prisma.subscription.findMany({
        where: {
          householdId,
          status: "ACTIVE",
          nextRenewalDate: { lte: subCutoff, gte: today },
        },
        include: {
          expenseTemplate: {
            include: {
              group: {
                include: {
                  memberships: {
                    where: { status: "ACTIVE" },
                    include: { participant: { include: { user: true } } },
                  },
                },
              },
            },
          },
        },
      });

      for (const sub of subs) {
        for (const m of sub.expenseTemplate.group.memberships) {
          const user = m.participant.user;
          if (!user || !user.isActive) continue;
          const dedupeKey = `SUB_RENEWAL:${sub.id}:${user.id}:${sub.nextRenewalDate}`;
          await this.prisma.notification
            .create({
              data: {
                householdId,
                userId: user.id,
                type: "SUBSCRIPTION_RENEWAL",
                titleKey: "notifications.subscriptionRenewal",
                paramsJson: JSON.stringify({
                  subscriptionName: sub.name,
                  renewalDate: sub.nextRenewalDate,
                }),
                deepLink: `/expenses/subscriptions`,
                dedupeKey,
              },
            })
            .then(() => {
              createdCount++;
            })
            .catch(() => {
              // Idempotent dedupe
            });
        }
      }

      await this.prisma.backgroundJobRun.update({
        where: { id: run.id },
        data: {
          status: "SUCCEEDED",
          finishedAt: new Date(),
          summaryJson: JSON.stringify({ createdCount }),
        },
      });
      return { createdCount };
    } catch (err: unknown) {
      await this.prisma.backgroundJobRun.update({
        where: { id: run.id },
        data: {
          status: "FAILED",
          finishedAt: new Date(),
          errorMessage: err instanceof Error ? err.message : String(err),
        },
      });
      throw err;
    }
  }

  /**
   * Auto-marks eligible bills as paid on/after due date ONLY when household autoPaymentEnabled
   * AND expense autoMarkPaid AND confirmed amount exists AND requiresManualConfirm is false (FR-024).
   */
  private async runAutoPaymentJob(
    householdId: string,
    today: string,
    autoPaymentEnabled: boolean,
  ) {
    if (!autoPaymentEnabled) return { skipped: true, reason: "disabled" };

    const eligible = await this.prisma.expense.findMany({
      where: {
        householdId,
        isCancelled: false,
        autoMarkPaid: true,
        requiresManualConfirm: false,
        finalAmountMinor: { not: null },
        dueDate: { lte: today },
        period: { status: "OPEN" },
      },
      include: {
        payments: true,
        responsiblePayer: true,
        ownerParticipant: true,
      },
    });

    let markedCount = 0;
    for (const exp of eligible) {
      if (exp.finalAmountMinor === null || exp.finalAmountMinor <= 0n) continue;
      const validPaid = exp.payments
        .filter((p) => !p.isReversed)
        .reduce((s, p) => s + p.amountMinor, 0n);
      if (validPaid >= exp.finalAmountMinor) continue;

      const payer = exp.responsiblePayer ?? exp.ownerParticipant;
      if (!payer) continue;

      const idempotencyKey = `autopay:${exp.id}`;
      const remaining = exp.finalAmountMinor - validPaid;
      await this.prisma.expensePayment
        .create({
          data: {
            householdId,
            expenseId: exp.id,
            payerParticipantId: payer.id,
            payerNameSnapshot: payer.displayName,
            amountMinor: remaining,
            paymentDate: exp.dueDate,
            paymentMethodId: exp.paymentMethodId,
            isAutoMarked: true,
            idempotencyKey,
            notes: "User-configured automatic payment assumption (not bank-verified)",
          },
        })
        .then(() => {
          markedCount++;
        })
        .catch(() => {
          // Idempotent via unique idempotencyKey
        });
    }

    return { markedCount };
  }

  private async runRetentionCleanupJob(
    householdId: string,
    today: string,
    securityLogRetentionDays: number,
  ) {
    const now = new Date();
    const secCutoff = new Date(
      now.getTime() - securityLogRetentionDays * 24 * 60 * 60 * 1000,
    );

    const [expiredSessions, expiredIdempotency, oldSecEvents] = await Promise.all([
      this.prisma.session.deleteMany({
        where: {
          expiresAt: { lt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
        },
      }),
      this.prisma.idempotencyRecord.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      this.prisma.securityEvent.deleteMany({
        where: { householdId, createdAt: { lt: secCutoff } },
      }),
    ]);

    return {
      today,
      cleanedSessions: expiredSessions.count,
      cleanedIdempotency: expiredIdempotency.count,
      cleanedSecurityEvents: oldSecEvents.count,
    };
  }
}
