import { HttpStatus, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { SecurityEventsService } from "../security/security-events.service";
import { GROUP_MODULES, PRIVATE_MODULES } from "./authorization.service";
import { endPrivateShares } from "./private-shares";
import { accessPolicy, accessScope, accessState, OWNER, type AccessPolicy, type Owner } from "./temporary-access";
import type { RequestTemporaryAccessDto, ReviewTemporaryAccessDto } from "./temporary-access.dto";

const DEFAULT_SCOPE = ["salaries", "expenses", "loans", "credit_cards", "private_loans", "audit", "groups"];
/** A request that nobody answers lapses. */
const REQUEST_LIFETIME_MS = 7 * 24 * 60 * 60_000;
const DETAILS = { adminUser: { select: { participantId: true, participant: { select: { displayName: true } } } }, targetParticipant: OWNER } as const;
type Access = Prisma.TemporaryAdminAccessGetPayload<{ include: typeof DETAILS }>;
/** Judged from the database, since the session was read before the transaction began. */
const ADMINISTRATOR = { isActive: true, userRoles: { some: { role: { key: "admin" } } } } as const;
type Actor = Pick<AuthContext, "householdId" | "displayName"> & { userId: string | null };
/** Nothing has ended it: it waits for an answer or has been opened. */
const OPEN = { revokedAt: null, endedReason: null, approvalStatus: { not: "REJECTED" } } as const;

const CLOSED: Record<Exclude<AccessPolicy, "OWNER_APPROVAL" | "NO_ACCOUNT">, [string, string]> = {
  DEACTIVATED: ["ACCESS_OWNER_DEACTIVATED", "The person's account is deactivated. Nobody can open their private finances until they have it back and approve it themselves."],
  NOT_ACTIVATED: ["ACCESS_OWNER_NOT_ACTIVATED", "The person has an account that is not in use yet. They must activate it and approve the access themselves."],
  UNKNOWN: ["ACCESS_OWNER_HISTORY_UNKNOWN", "It is not known whether the person has had an account, so nobody can open their private finances on their behalf."],
};

/**
 * An administrator's time-limited access to one person's private finances. The person approves it
 * themselves; only for somebody who has never had an account does the administrator's reason suffice.
 */
@Injectable()
export class TemporaryAccessService {
  private get prisma() {
    return this.store.current();
  }

  constructor(readonly store: PrismaService, private readonly audit: AuditService, private readonly securityEvents: SecurityEventsService) {}

  @Atomic
  async request(auth: AuthContext, dto: RequestTemporaryAccessDto) {
    const owner = await this.prisma.participant.findUnique({ where: { id: dto.targetParticipantId }, ...OWNER });
    if (!auth.isAdmin || !(await this.prisma.user.count({ where: { id: auth.userId, ...ADMINISTRATOR } }))) {
      return this.refuse(auth, owner, HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    if (!owner || owner.householdId !== auth.householdId) throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Target participant not found.");
    if (owner.id === auth.participantId) throw new DomainException(HttpStatus.BAD_REQUEST, "ACCESS_TO_OWN_RECORDS", "You already have access to your own records.");
    const reason = dto.reason.trim();
    if (reason.length < 5) throw new DomainException(HttpStatus.BAD_REQUEST, "REASON_REQUIRED", "State why the access is needed.");
    const scopeModules = dto.scopeModules ? [...new Set(dto.scopeModules)] : DEFAULT_SCOPE;
    if (!scopeModules.length || scopeModules.some((module) => !PRIVATE_MODULES.has(module) && !GROUP_MODULES.has(module))) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "ACCESS_SCOPE_INVALID", "Name the areas that the access is for.");
    }

    const policy = accessPolicy(owner);
    if (policy !== "OWNER_APPROVAL" && policy !== "NO_ACCOUNT") return this.refuse(auth, owner, HttpStatus.CONFLICT, ...CLOSED[policy]);
    // A new request is another decision: it never changes or extends one that is waiting.
    await this.end({ adminUserId: auth.userId, targetParticipantId: owner.id, approvalStatus: "PENDING" }, "REPLACED", auth);

    const isException = policy === "NO_ACCOUNT";
    const access = await this.prisma.temporaryAdminAccess.create({
      data: {
        householdId: auth.householdId, adminUserId: auth.userId, targetParticipantId: owner.id, accessLevel: dto.accessLevel ?? "READ",
        scopeModulesJson: JSON.stringify(scopeModules), reason, durationMinutes: dto.durationMinutes,
        approvalStatus: isException ? "EXCEPTION" : "PENDING",
        expiresAt: new Date(Date.now() + (isException ? dto.durationMinutes * 60_000 : REQUEST_LIFETIME_MS)),
      },
      include: DETAILS,
    });
    await this.log(auth, access, isException ? "GRANT" : "REQUEST", { ...(isException ? { exception: "NO_ACCOUNT" } : {}) }, reason);
    if (!isException) await this.tell(owner.user!.id, access, "Requested", auth);
    return this.view(access);
  }

  /** The person says yes or no. Nobody else can, whichever role they have (PD-IPA-17). */
  @Atomic
  async review(auth: AuthContext, id: string, dto: ReviewTemporaryAccessDto) {
    const access = await this.find(auth, id);
    const owner = access.targetParticipant;
    if (access.adminUserId === auth.userId || access.adminUser.participantId === auth.participantId) {
      return this.refuse(auth, owner, HttpStatus.FORBIDDEN, "SELF_APPROVAL_FORBIDDEN", "Whoever asks for access cannot approve it, whichever account they use (PD-07).");
    }
    if (owner.id !== auth.participantId || owner.user?.id !== auth.userId) {
      return this.refuse(auth, owner, HttpStatus.FORBIDDEN, "ACCESS_OWNER_ONLY", "Only the person whose finances it is about can answer.");
    }
    if (accessState(access) !== "PENDING") throw new DomainException(HttpStatus.CONFLICT, "ACCESS_NOT_PENDING", "The request has been answered, withdrawn or has lapsed.");
    if (accessPolicy(owner) !== "OWNER_APPROVAL") throw new DomainException(HttpStatus.FORBIDDEN, "ACCESS_OWNER_DEACTIVATED", "The account is not active.");
    const isApproved = dto.decision === "APPROVED";
    if (isApproved && !(await this.prisma.user.count({ where: { id: access.adminUserId, ...ADMINISTRATOR } }))) {
      throw new DomainException(HttpStatus.CONFLICT, "ACCESS_REQUESTER_CHANGED", "Whoever asked is no longer an administrator.");
    }
    const now = new Date();
    const claimed = await this.prisma.temporaryAdminAccess.updateMany({
      where: { id, ...OPEN, approvalStatus: "PENDING", expiresAt: { gt: now } },
      data: {
        approvalStatus: dto.decision, approvedByUserId: auth.userId, approvedAt: now, approvalReason: dto.reason?.trim() || null,
        ...(isApproved ? { expiresAt: new Date(now.getTime() + access.durationMinutes * 60_000) } : {}),
      },
    });
    if (claimed.count !== 1) throw new DomainException(HttpStatus.CONFLICT, "ACCESS_NOT_PENDING", "The request has been answered, withdrawn or has lapsed.");
    const updated = await this.find(auth, id);
    await this.log(auth, updated, isApproved ? "APPROVE" : "REJECT", {}, updated.approvalReason);
    await this.tell(access.adminUserId, updated, isApproved ? "Approved" : "Rejected", auth);
    return this.view(updated);
  }

  /** The person whose finances it opens ends it whenever they like; an administrator can end it too. */
  @Atomic
  async revoke(auth: AuthContext, id: string) {
    const access = await this.find(auth, id);
    const isOwner = access.targetParticipantId === auth.participantId;
    if (!isOwner && !auth.isAdmin) throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    await this.end({ id }, access.approvalStatus === "PENDING" && access.adminUserId === auth.userId ? "CANCELLED" : "REVOKED", auth);
    return this.view(await this.find(auth, id));
  }

  async list(auth: AuthContext) {
    const items = await this.prisma.temporaryAdminAccess.findMany({
      where: { householdId: auth.householdId, ...(auth.isAdmin ? {} : { targetParticipantId: auth.participantId }) },
      orderBy: { createdAt: "desc" }, include: DETAILS,
    });
    return { items: items.map((access) => this.view(access)) };
  }

  /** Ends what is open among these, waiting requests included. Runs in the caller's transaction. */
  async end(where: Prisma.TemporaryAdminAccessWhereInput, because: string, actor: Actor): Promise<number> {
    const open = await this.prisma.temporaryAdminAccess.findMany({ where: { AND: [where, OPEN] }, include: DETAILS });
    for (const access of open) {
      if (access.expiresAt <= new Date()) { await this.expire(access); continue; }
      await this.prisma.temporaryAdminAccess.update({ where: { id: access.id }, data: { revokedAt: new Date(), revokedByUserId: actor.userId, endedReason: because } });
      await this.log(actor, access, because === "REVOKED" ? "REVOKE" : "END", { because });
      if (access.adminUserId !== actor.userId) await this.tell(access.adminUserId, access, "Ended", actor);
    }
    return open.length;
  }

  /** An account is deactivated or goes away, or its person is archived: what it had opened, and what it had been given, is over. */
  async accountClosed(account: { participantId: string; userId: string | null }, actor: Actor): Promise<void> {
    await this.end({ targetParticipantId: account.participantId }, "OWNER_DEACTIVATED", actor);
    if (!account.userId) return;
    await this.requesterChanged(account.userId, actor);
    await this.endShares({ participantId: account.participantId, userId: account.userId }, "OWNER_DEACTIVATED", actor);
  }

  /** The owner's own shares. Also called when an account opens again, for those an earlier version left standing. */
  async endShares(owner: { participantId: string; userId: string }, because: string, actor: Actor): Promise<void> {
    for (const share of await endPrivateShares(this.prisma, owner.userId)) {
      const metadata = { ownerParticipantId: owner.participantId, targetUserId: share.userId, because };
      await this.audit.record({
        householdId: share.householdId, actorUserId: actor.userId, actorName: actor.displayName, module: "access", entityType: "private_share", entityId: share.id,
        action: "REVOKE", subject: `Revoked private share ${share.objectType ?? share.module}`, metadata,
      });
      await this.securityEvents.record({
        householdId: share.householdId, actorUserId: actor.userId, actorName: actor.displayName, targetUserId: share.userId,
        eventType: "PRIVATE_RESOURCE_SHARE_REVOKED", metadata: { grantId: share.id, ...metadata },
      });
    }
  }

  /** Somebody stops being an administrator. Becoming one again does not bring the access back. */
  async requesterChanged(userId: string, actor: Actor): Promise<void> {
    await this.end({ adminUserId: userId }, "REQUESTER_CHANGED", actor);
  }

  /** The person gets an account. From now on, and for good, they decide themselves (PD-IPA-21). */
  async accountCreated(participantId: string, actor: Actor): Promise<void> {
    const changed = await this.prisma.participant.updateMany({ where: { id: participantId, neverHadAccount: true }, data: { neverHadAccount: false } });
    const ended = await this.end({ targetParticipantId: participantId }, "ACCOUNT_CREATED", actor);
    if (!changed.count) return;
    await this.audit.record({
      householdId: actor.householdId, actorUserId: actor.userId, actorName: actor.displayName, module: "access", entityType: "participant", entityId: participantId,
      action: "OWNER_CONTROLS_ACCESS", subject: "Private finances", metadata: { targetParticipantId: participantId, ended },
    });
  }

  /** Records what has run out. It stopped counting when it did, also without this. */
  @Atomic
  async expireAll(): Promise<number> {
    const spent = await this.prisma.temporaryAdminAccess.findMany({ where: { ...OPEN, expiresAt: { lte: new Date() } }, include: DETAILS, take: 200 });
    for (const access of spent) await this.expire(access);
    return spent.length;
  }

  private async expire(access: Access): Promise<void> {
    await this.prisma.temporaryAdminAccess.update({ where: { id: access.id }, data: { endedReason: "EXPIRED" } });
    await this.log({ householdId: access.householdId, userId: null, displayName: "system" }, access, "EXPIRE", { wasApproved: access.approvalStatus !== "PENDING" });
  }

  private async find(auth: AuthContext, id: string): Promise<Access> {
    const access = await this.prisma.temporaryAdminAccess.findUnique({ where: { id }, include: DETAILS });
    if (!access || access.householdId !== auth.householdId) throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Temporary access record not found.");
    return access;
  }

  /** Refuses, and keeps the attempt in the security history although nothing else is saved. */
  private async refuse(auth: AuthContext, owner: Owner | null, status: HttpStatus, code: string, message: string): Promise<never> {
    const isKnown = owner?.householdId === auth.householdId;
    await this.securityEvents.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName, targetUserId: isKnown ? owner?.user?.id : null,
      eventType: "TEMPORARY_ADMIN_ACCESS_DENIED", severity: "WARN", metadata: { targetParticipantId: isKnown ? owner?.id : null, because: code },
    });
    throw new DomainException(status, code, message);
  }

  private async log(actor: Actor, access: Access, action: string, detail: Record<string, unknown>, reason?: string | null): Promise<void> {
    const metadata = {
      accessId: access.id, targetParticipantId: access.targetParticipantId, administratorUserId: access.adminUserId, accessLevel: access.accessLevel,
      scopeModules: accessScope(access), durationMinutes: access.durationMinutes, expiresAt: access.expiresAt.toISOString(), ...detail,
    };
    await this.audit.record({
      householdId: access.householdId, actorUserId: actor.userId, actorName: actor.displayName, module: "access", entityType: "temporary_admin_access", entityId: access.id,
      action, subject: `Temporary access: ${access.targetParticipant.displayName}`, reason, metadata,
    });
    const events: Record<string, string> = { REQUEST: "REQUESTED", GRANT: "GRANTED", APPROVE: "APPROVED", REJECT: "REJECTED", REVOKE: "REVOKED", END: "ENDED", EXPIRE: "EXPIRED" };
    const isOwner = actor.userId !== null && actor.userId === access.targetParticipant.user?.id;
    await this.securityEvents.record({
      householdId: access.householdId, actorUserId: actor.userId, actorName: actor.displayName,
      targetUserId: isOwner ? access.adminUserId : access.targetParticipant.user?.id ?? null,
      eventType: `TEMPORARY_ADMIN_ACCESS_${events[action]}`, severity: ["GRANT", "APPROVE"].includes(action) ? "HIGH" : "INFO", metadata,
    });
  }

  /** Says that something happened, and never why or what it is about. */
  private async tell(userId: string, access: Access, what: "Requested" | "Approved" | "Rejected" | "Ended", actor: Actor): Promise<void> {
    await this.prisma.notification.create({
      data: {
        householdId: access.householdId, userId, type: "PRIVATE_ACCESS", titleKey: `notifications.access${what}`,
        paramsJson: JSON.stringify({ actorName: actor.displayName, personName: access.targetParticipant.displayName }), deepLink: "/access",
      },
    });
  }

  private view(access: Access) {
    return {
      id: access.id, state: accessState(access), accessLevel: access.accessLevel, scopeModules: accessScope(access), reason: access.reason,
      durationMinutes: access.durationMinutes, expiresAt: access.expiresAt, createdAt: access.createdAt, isException: access.approvalStatus === "EXCEPTION",
      answeredAt: access.approvedAt, answerReason: access.approvalReason, endedAt: access.revokedAt, endedReason: access.endedReason,
      administrator: { userId: access.adminUserId, displayName: access.adminUser.participant.displayName },
      person: { id: access.targetParticipantId, displayName: access.targetParticipant.displayName },
    };
  }
}
