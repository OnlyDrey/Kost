import { Injectable } from "@nestjs/common";
import { redactSensitive } from "../../common/logger";
import { PrismaService } from "../../prisma/prisma.service";

export interface RecordSecurityEventInput {
  householdId?: string | null;
  actorUserId?: string | null;
  actorName: string;
  targetUserId?: string | null;
  eventType: string;
  severity?: "INFO" | "WARN" | "HIGH";
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class SecurityEventsService {
  private get prisma() {
    return this.store.current();
  }

  constructor(readonly store: PrismaService) {}

  async record(input: RecordSecurityEventInput): Promise<void> {
    // Denial events must survive the rejected business transaction.
    if (input.eventType.includes("DENIED")) this.store.onRollback(() => this.record(input));
    const safeMetadata = input.metadata
      ? (redactSensitive(input.metadata) as Record<string, unknown>)
      : {};
    await this.prisma.securityEvent.create({
      data: {
        householdId: input.householdId ?? null,
        actorUserId: input.actorUserId ?? null,
        actorName: input.actorName,
        targetUserId: input.targetUserId ?? null,
        eventType: input.eventType,
        severity: input.severity ?? "INFO",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent?.slice(0, 256) ?? null,
        metadataJson: JSON.stringify(safeMetadata),
      },
    });
  }
}
