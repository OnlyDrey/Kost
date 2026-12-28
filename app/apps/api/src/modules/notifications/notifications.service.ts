import { randomUUID } from "node:crypto";
import { HttpStatus, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { databaseAdmission } from "../../common/maintenance-admission";
import { describeError, StructuredLogger } from "../../common/logger";
import { getEnv } from "../../config/env";
import { addDaysIso, nextRenewal, todayInTimeZone } from "../../domain/dates";
import { PrismaService } from "../../prisma/prisma.service";
import { TemporaryAccessService } from "../authorization/temporary-access.service";
import { PaymentsService } from "../payments/payments.service";
import { expensesWithCorrections, paidTotal, withCorrections } from "../payments/paid-totals";
import { sqliteFilePath } from "../data/backup-files";
import { AccountRecoveryService } from "../auth/account-recovery.service";
import { pruneRecoveryCopies } from "../data/recovery-retention";
import { dueBackupDate, pruneScheduledBackups, writeScheduledBackup } from "../data/scheduled-backup";
import type { JobName } from "./job-status";

interface RunOutcome {
  status: "SUCCEEDED" | "FAILED";
  summaryJson: string | null;
  errorMessage: string | null;
}

/** A message may hold server paths or household text; only the error class is kept. */
const errorClass = (err: unknown) => (err instanceof Error ? err.name : "UnknownError");
const succeededRun = (summary: object): RunOutcome =>
  ({ status: "SUCCEEDED", summaryJson: JSON.stringify(summary), errorMessage: null });
const failedRun = (err: unknown): RunOutcome =>
  ({ status: "FAILED", summaryJson: null, errorMessage: errorClass(err) });

interface AutoPaymentWarning {
  code: "AUTO_PAY_PAYER_INVALID" | "AUTO_PAY_FAILED";
  expenseId: string;
  expenseName?: string;
  reason: string;
}

@Injectable()
export class NotificationsAndJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new StructuredLogger();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    readonly store: PrismaService,
    private readonly payments: PaymentsService,
    private readonly recovery: AccountRecoveryService,
    private readonly temporaryAccess: TemporaryAccessService,
  ) {}

  private get prisma() {
    return this.store.current();
  }

  onModuleInit(): void {
    const env = getEnv();
    if (!env.SCHEDULER_ENABLED || env.NODE_ENV === "test") return;
    // Periodic in-process scheduler inside NestJS (NFR-08: no external Redis/broker required)
    this.timer = setInterval(() => {
      void this.runAllScheduledJobs().catch((err: unknown) => {
        this.logger.error("Scheduled background job cycle failed", {
          error: describeError(err),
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
    return databaseAdmission.runShared(() => this.runAdmittedJobs(referenceDateOverride));
  }

  private async runAdmittedJobs(referenceDateOverride?: string) {
    const households = await this.prisma.household.findMany({
      include: { settings: true },
    });
    const summary: Record<string, unknown> = {};

    for (const h of households) {
      const tz = h.settings?.timeZone ?? "Europe/Oslo";
      const today = referenceDateOverride ?? todayInTimeZone(tz);
      const alertResult = await this.isolated("alerts", () => this.runAlertsJob(h.id, today, {
        upcomingDueLeadDays: h.settings?.upcomingDueLeadDays ?? 5,
        subscriptionLeadDays: h.settings?.subscriptionLeadDays ?? 14,
        subscriptionCancellationLeadDays: h.settings?.subscriptionCancellationLeadDays ?? 14,
      }));
      const autoPayResult = await this.isolated("auto-payment", () => this.runAutoPaymentJob(
        h.id,
        today,
        Boolean(h.settings?.autoPaymentEnabled),
      ));
      const retentionResult = await this.isolated("retention", () => this.runRetentionCleanupJob(
        h.id,
        today,
        h.settings?.securityLogRetentionDays ?? 365,
      ));
      const backupResult = await this.isolated("backup", () => this.runScheduledBackupJob(h.id, {
        timeZone: tz,
        cron: h.settings?.backupScheduleCron ?? "0 3 * * *",
        retentionDays: h.settings?.backupRetentionDays ?? 30,
      }));
      summary[h.id] = { alertResult, autoPayResult, retentionResult, backupResult };
    }
    // Once per cycle, not per household: the copies belong to the installation.
    summary["recoveryCopies"] = await this.isolated("recovery-retention", () => this.runRecoveryRetentionJob());
    return summary;
  }

  /**
   * PD-20: removes expired upgrade and restore copies. Like backup retention it uses
   * the real clock. Each removal or failure has its own record; the quiet runs of a
   * day share one, so there is always a last successful run to show.
   */
  async runRecoveryRetentionJob(now = new Date()) {
    const env = getEnv();
    const dailyKey = `recovery-retention:${now.toISOString().slice(0, 10)}`;
    let result: ReturnType<typeof pruneRecoveryCopies>;
    try {
      result = pruneRecoveryCopies({
        backupDir: env.BACKUP_DIR,
        databaseFile: sqliteFilePath(),
        retentionDays: env.RECOVERY_RETENTION_DAYS,
        now,
      });
    } catch (err: unknown) {
      await this.recordRun(null, "recovery-retention", `${dailyKey}:error`, failedRun(err));
      throw err;
    }
    if (result.removed.length || result.failed.length) {
      const failed = result.failed.length > 0;
      if (failed) this.logger.warn("Some recovery copies could not be cleaned up", { folders: result.failed });
      await this.prisma.backgroundJobRun.create({
        data: {
          jobName: "recovery-retention",
          runKey: `recovery-retention:${now.toISOString()}:${randomUUID().slice(0, 8)}`,
          status: failed ? "FAILED" : "SUCCEEDED",
          finishedAt: new Date(),
          summaryJson: JSON.stringify({ removed: result.removed, failed: result.failed }),
        },
      });
    } else {
      await this.recordRun(null, "recovery-retention", dailyKey, succeededRun({ removed: [], failed: [] }));
    }
    return result;
  }

  /**
   * FR-074: one verified backup per due day, then retention. It uses the real
   * clock, so a reference date given to the other jobs cannot prune backups.
   * A failure is recorded, told to administrators and retried next cycle.
   */
  async runScheduledBackupJob(
    householdId: string,
    opts: { timeZone: string; cron: string; retentionDays: number },
    now = new Date(),
  ) {
    let runKey = `backup:${householdId}:${todayInTimeZone(opts.timeZone, now)}`;
    try {
      const due = dueBackupDate(opts.cron, opts.timeZone, now);
      runKey = `backup:${householdId}:${due}`;
      const existing = await this.prisma.backgroundJobRun.findUnique({ where: { runKey } });
      if (existing?.status === "SUCCEEDED") return { skipped: true, reason: "already_succeeded" };

      const record = await writeScheduledBackup(this.store, householdId, now);
      const prunedCount = await pruneScheduledBackups(this.store, householdId, opts.retentionDays, now);
      await this.recordRun(householdId, "backup", runKey, succeededRun({ backupId: record.id, prunedCount }));
      return { backupId: record.id, prunedCount };
    } catch (err: unknown) {
      await this.recordRun(householdId, "backup", runKey, failedRun(err));
      await this.notifyBackupFailure(householdId, runKey);
      throw err;
    }
  }

  private async recordRun(
    householdId: string | null,
    jobName: JobName,
    runKey: string,
    outcome: RunOutcome,
  ) {
    const data = { ...outcome, finishedAt: new Date() };
    await this.prisma.backgroundJobRun.upsert({
      where: { runKey },
      create: { householdId, jobName, runKey, ...data },
      update: data,
    });
  }

  private async notifyBackupFailure(householdId: string, runKey: string) {
    const admins = await this.prisma.user.findMany({
      where: { isActive: true, userRoles: { some: { role: { householdId, key: "admin" } } } },
      select: { id: true },
    });
    for (const { id } of admins) {
      const dedupeKey = `BACKUP_FAILED:${runKey}:${id}`;
      await this.prisma.notification.upsert({
        where: { dedupeKey },
        update: {},
        create: {
          householdId,
          userId: id,
          type: "BACKUP_FAILED",
          titleKey: "notifications.backupFailed",
          paramsJson: "{}",
          deepLink: "/settings/system",
          dedupeKey,
        },
      });
    }
  }

  /** One failing job must not stop the others; the failure stays visible. */
  private async isolated<T>(job: string, run: () => Promise<T>): Promise<T | { failed: true }> {
    try {
      return await run();
    } catch (err: unknown) {
      this.logger.error("Background job failed", { job, error: errorClass(err) });
      return { failed: true };
    }
  }

  private async runAlertsJob(
    householdId: string,
    today: string,
    opts: {
      upcomingDueLeadDays: number;
      subscriptionLeadDays: number;
      subscriptionCancellationLeadDays: number;
    },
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
      let createdCount = 0;

      const recorded = await this.prisma.expense.findMany({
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
      const openExpenses = await expensesWithCorrections(this.prisma, recorded);

      for (const exp of openExpenses) {
        if (exp.finalAmountMinor !== null) {
          const paid = paidTotal(exp.payments);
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

      // PD-13: Independent configurable subscription renewal AND cancellation deadline reminders.
      // Respects per-subscription lead days, household defaults, authorized recipients, and user prefs.
      const subs = await this.prisma.subscription.findMany({
        where: {
          householdId,
          status: "ACTIVE",
        },
        include: {
          expenseTemplate: {
            include: {
              group: {
                include: {
                  memberships: {
                    where: { status: "ACTIVE" },
                    include: {
                      participant: {
                        include: {
                          user: { include: { preferences: true } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      for (const sub of subs) {
        // A renewal that has passed gives way to the next one, or its reminder would be the last (IPA-24).
        const renewal = nextRenewal(sub.nextRenewalDate, today, sub.expenseTemplate);
        if (renewal !== sub.nextRenewalDate) {
          await this.prisma.subscription.updateMany({
            where: { id: sub.id, nextRenewalDate: sub.nextRenewalDate }, data: { nextRenewalDate: renewal, version: { increment: 1 } },
          });
          sub.nextRenewalDate = renewal;
        }
        let explicitRecipients: Set<string> | null = null;
        if (sub.reminderRecipientUserIdsJson) {
          try {
            const parsed = JSON.parse(sub.reminderRecipientUserIdsJson) as string[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              explicitRecipients = new Set(parsed);
            }
          } catch {
            explicitRecipients = null;
          }
        }

        // Only ACTIVE, authorized members of the subscription's group can EVER receive reminders
        const authorizedUsers = sub.expenseTemplate.group.memberships
          .map((m) => m.participant.user)
          .filter((u): u is NonNullable<typeof u> => Boolean(u && u.isActive))
          .filter((u) => !explicitRecipients || explicitRecipients.has(u.id));

        const renewalLead = sub.renewalLeadDays ?? opts.subscriptionLeadDays;
        const renewalCutoff = addDaysIso(today, renewalLead);
        const shouldAlertRenewal =
          sub.renewalReminderEnabled &&
          Boolean(sub.nextRenewalDate) &&
          sub.nextRenewalDate! >= today &&
          sub.nextRenewalDate! <= renewalCutoff;

        const cancelLead = sub.cancellationLeadDays ?? opts.subscriptionCancellationLeadDays;
        const cancelCutoff = addDaysIso(today, cancelLead);
        const shouldAlertCancellation =
          sub.cancellationReminderEnabled &&
          Boolean(sub.cancellationDeadline) &&
          sub.cancellationDeadline! >= today &&
          sub.cancellationDeadline! <= cancelCutoff;

        for (const user of authorizedUsers) {
          let userPrefs: Record<string, unknown> = {};
          if (user.preferences?.notificationPrefsJson) {
            try {
              userPrefs = JSON.parse(user.preferences.notificationPrefsJson) as Record<
                string,
                unknown
              >;
            } catch {
              userPrefs = {};
            }
          }

          if (shouldAlertRenewal && userPrefs["subscriptionRenewal"] !== false) {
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

          if (shouldAlertCancellation && userPrefs["subscriptionCancellation"] !== false) {
            const dedupeKey = `SUB_CANCEL_DEADLINE:${sub.id}:${user.id}:${sub.cancellationDeadline}`;
            await this.prisma.notification
              .create({
                data: {
                  householdId,
                  userId: user.id,
                  type: "SUBSCRIPTION_CANCELLATION_DEADLINE",
                  titleKey: "notifications.subscriptionCancellationDeadline",
                  paramsJson: JSON.stringify({
                    subscriptionName: sub.name,
                    cancellationDeadline: sub.cancellationDeadline,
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
          errorMessage: errorClass(err),
        },
      });
      throw err;
    }
  }

  /**
   * Auto-marks eligible bills as paid on/after due date ONLY when household autoPaymentEnabled
   * AND expense autoMarkPaid AND confirmed amount exists AND requiresManualConfirm is false (FR-024)
   * AND an explicit, active, group-authorized responsiblePayer is configured (PD-08).
   */
  /** FR-024: what the scheduler may consider; checked again inside each posting. */
  private duePaymentWhere(householdId: string, today: string) {
    return {
      householdId,
      isCancelled: false,
      autoMarkPaid: true,
      requiresManualConfirm: false,
      finalAmountMinor: { not: null },
      dueDate: { lte: today },
      period: { status: "OPEN" },
    } as const;
  }

  /** Each due bill commits on its own, so one failure cannot block or undo the others. */
  private async runAutoPaymentJob(
    householdId: string,
    today: string,
    autoPaymentEnabled: boolean,
  ) {
    if (!autoPaymentEnabled) return { skipped: true, reason: "disabled", markedCount: 0, warnings: [] };

    const runKey = `autopay:${householdId}:${today}`;
    let due: Array<{ id: string }>;
    try {
      due = await this.prisma.expense.findMany({
        where: this.duePaymentWhere(householdId, today),
        select: { id: true },
        orderBy: [{ dueDate: "asc" }, { id: "asc" }],
      });
    } catch (err: unknown) {
      await this.recordRun(householdId, "auto-payment", runKey, failedRun(err));
      throw err;
    }

    let markedCount = 0;
    const warnings: AutoPaymentWarning[] = [];
    const failedExpenseIds: string[] = [];

    for (const { id } of due) {
      try {
        const outcome = await this.store.atomic(() => this.payDueExpense(householdId, id, today));
        if (outcome === "paid") markedCount++;
        else if (outcome) warnings.push(outcome);
      } catch (err: unknown) {
        const reason = err instanceof DomainException ? err.code : "UNEXPECTED_ERROR";
        failedExpenseIds.push(id);
        warnings.push({ code: "AUTO_PAY_FAILED", expenseId: id, reason });
        this.logger.error("Automatic payment failed", { expenseId: id, reason });
      }
    }

    await this.recordRun(householdId, "auto-payment", runKey, {
      status: failedExpenseIds.length ? "FAILED" : "SUCCEEDED",
      summaryJson: JSON.stringify({ markedCount, failedExpenseIds }),
      errorMessage: failedExpenseIds.length
        ? `${failedExpenseIds.length} automatic payment(s) failed`
        : null,
    });

    return { markedCount, warnings };
  }

  private async payDueExpense(
    householdId: string,
    expenseId: string,
    today: string,
  ): Promise<"paid" | AutoPaymentWarning | null> {
    const exp = await this.prisma.expense.findFirst({
      where: { id: expenseId, ...this.duePaymentWhere(householdId, today) },
      include: {
        payments: true,
        loanInstallment: { select: { id: true } },
        responsiblePayer: true,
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

    if (!exp || exp.finalAmountMinor === null || exp.finalAmountMinor <= 0n) return null;
    const validPaid = paidTotal(await withCorrections(this.prisma, exp.payments));
    if (validPaid >= exp.finalAmountMinor) return null;

    // PD-08: NEVER fall back to owner/creator/admin; require explicit active group-authorized payer.
    const payer = exp.responsiblePayer;
    const isPayerActiveInGroup =
      Boolean(payer) &&
      !payer!.isArchived &&
      (exp.group.ownerParticipantId === payer!.id ||
        exp.group.memberships.some((m) => m.participantId === payer!.id));

    if (!payer || !isPayerActiveInGroup) {
      const reason = !payer
        ? "Missing explicit responsiblePayerId"
        : payer.isArchived
          ? "Configured responsible payer is archived/inactive"
          : "Configured responsible payer is no longer an active member of the group";
      // Surface privacy-safe configuration warning to active group managers/owner
      for (const m of exp.group.memberships) {
        const user = m.participant.user;
        if (!user || !user.isActive) continue;
        if (m.role !== "MANAGER" && exp.ownerParticipantId !== m.participantId) continue;
        const dedupeKey = `AUTOPAY_INVALID:${exp.id}:${user.id}:${today}`;
        await this.prisma.notification.upsert({
          where: { dedupeKey },
          update: {},
          create: {
            householdId,
            userId: user.id,
            type: "AUTO_PAY_CONFIG_INVALID",
            titleKey: "notifications.autoPayPayerInvalid",
            paramsJson: JSON.stringify({ expenseName: exp.name, dueDate: exp.dueDate }),
            deepLink: `/expenses/${exp.id}`,
            dedupeKey,
          },
        });
      }
      return { code: "AUTO_PAY_PAYER_INVALID", expenseId: exp.id, expenseName: exp.name, reason };
    }

    const idempotencyKey = `autopay:${exp.id}`;
    if (await this.prisma.expensePayment.findUnique({ where: { idempotencyKey } })) return null;
    const remaining = exp.finalAmountMinor - validPaid;
    // The same posting as a manual payment: installment principal, status and audit.
    await this.payments.postExpensePayment({
      expense: { ...exp, finalAmountMinor: exp.finalAmountMinor },
      payer,
      amountMinor: remaining,
      paymentDate: exp.dueDate,
      paymentMethodId: exp.paymentMethodId,
      notes: "User-configured automatic bookkeeping mark-as-paid (not bank-verified)",
      idempotencyKey,
      isAutoMarked: true,
      actor: { userId: null, name: "Scheduled job" },
    });
    return "paid";
  }

  private async runRetentionCleanupJob(
    householdId: string,
    today: string,
    securityLogRetentionDays: number,
  ) {
    const now = new Date();
    const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const secCutoff = daysAgo(securityLogRetentionDays);
    const runKey = `retention:${householdId}:${today}`;

    try {
      await this.recovery.expireAll();
      await this.temporaryAccess.expireAll();
      const [expiredSessions, expiredIdempotency, oldSecEvents, oldNotifications, spentTokens] = await Promise.all([
        this.prisma.session.deleteMany({
          where: {
            expiresAt: { lt: daysAgo(30) },
          },
        }),
        this.prisma.idempotencyRecord.deleteMany({
          where: { expiresAt: { lt: now } },
        }),
        this.prisma.securityEvent.deleteMany({
          where: { householdId, createdAt: { lt: secCutoff } },
        }),
        this.prisma.notification.deleteMany({
          where: { householdId, OR: [{ readAt: { not: null, lt: daysAgo(180) } }, { createdAt: { lt: daysAgo(400) } }] },
        }),
        this.prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: daysAgo(30) } } }),
        this.prisma.authThrottle.deleteMany({ where: { expiresAt: { lte: now } } }),
      ]);
      // The latest successful run of each job is what the status page and its warnings go by.
      const latest = await this.prisma.backgroundJobRun.groupBy({ by: ["jobName"], where: { householdId, status: "SUCCEEDED" }, _max: { startedAt: true } });
      const oldRuns = await this.prisma.backgroundJobRun.deleteMany({
        where: { householdId, startedAt: { lt: daysAgo(90) }, NOT: latest.map((job) => ({ jobName: job.jobName, startedAt: { gte: job._max.startedAt! } })) },
      });
      const cleaned = {
        cleanedSessions: expiredSessions.count,
        cleanedIdempotency: expiredIdempotency.count,
        cleanedSecurityEvents: oldSecEvents.count,
        cleanedNotifications: oldNotifications.count,
        cleanedTokens: spentTokens.count,
        cleanedJobRuns: oldRuns.count,
      };
      await this.recordRun(householdId, "retention", runKey, succeededRun(cleaned));
      return { today, ...cleaned };
    } catch (err: unknown) {
      await this.recordRun(householdId, "retention", runKey, failedRun(err));
      throw err;
    }
  }
}
