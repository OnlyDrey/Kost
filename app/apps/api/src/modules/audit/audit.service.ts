import { Injectable } from "@nestjs/common";
import { redactSensitive } from "../../common/logger";
import { serializeJsonValue } from "../../common/money";
import { PrismaService } from "../../prisma/prisma.service";

export interface RecordAuditInput {
  householdId: string;
  actorUserId?: string | null;
  actorName: string;
  module: string;
  entityType: string;
  entityId: string;
  action: string;
  subject: string;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: RecordAuditInput): Promise<void> {
    const safeBefore =
      input.before !== undefined
        ? JSON.stringify(redactSensitive(serializeJsonValue(input.before)))
        : null;
    const safeAfter =
      input.after !== undefined
        ? JSON.stringify(redactSensitive(serializeJsonValue(input.after)))
        : null;
    const safeMeta = input.metadata
      ? JSON.stringify(redactSensitive(serializeJsonValue(input.metadata)))
      : "{}";

    await this.prisma.auditEvent.create({
      data: {
        householdId: input.householdId,
        actorUserId: input.actorUserId ?? null,
        actorName: input.actorName,
        module: input.module,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        subject: input.subject,
        reason: input.reason ?? null,
        beforeJson: safeBefore,
        afterJson: safeAfter,
        metadataJson: safeMeta,
      },
    });
  }
}
