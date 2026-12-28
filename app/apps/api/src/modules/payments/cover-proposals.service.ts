import { HttpStatus, Injectable } from "@nestjs/common";
import type { CoverProposal } from "@prisma/client";
import type { AuthContext } from "../../common/decorators";
import { DomainException, throwVersionConflict } from "../../common/errors";
import { claimFinancialIntent } from "../../common/financial-intent";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import type { ChangeCoverProposalDto, CreateCoverageAttributionDto } from "./payments.dto";
import { PaymentsService } from "./payments.service";

const conflict = (code: string, message: string) => new DomainException(HttpStatus.CONFLICT, code, message);

/**
 * Covers recorded by somebody who neither paid nor was paid for (PD-IPA-09). They move nothing
 * until both people have confirmed the same version. A proposal lives in its own table, so no
 * balance can count it by mistake, and becomes a cover with the same ID, so it is posted once.
 */
@Injectable()
export class CoverProposalsService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly payments: PaymentsService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  /** One of the two people records a cover at once, as before. Anybody else proposes it. */
  @Atomic
  async record(auth: AuthContext, dto: CreateCoverageAttributionDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "contributions", "write");
    if (this.isParty(auth, dto)) return { status: "CONFIRMED" as const, ...(await this.payments.createCoverageAttribution(auth, dto, key)) };

    const intent = await claimFinancialIntent(this.prisma, auth, "coverage-attribution", key, dto);
    if (intent.replay) return this.view(auth, await this.prisma.coverProposal.findUniqueOrThrow({ where: { id: intent.id } }));
    const { period, amountMinor } = await this.payments.checkCover(auth.householdId, dto);
    await this.assertBothCanConfirm(dto);
    const created = await this.prisma.coverProposal.create({
      data: {
        id: intent.id, householdId: auth.householdId, groupId: dto.groupId, periodId: period.id, periodKey: period.periodKey, originalPeriodKey: period.periodKey,
        expenseId: dto.expenseId ?? null, expenseState: await this.expenseState(dto.expenseId ?? null, dto.coveredForParticipantId),
        coveredByParticipantId: dto.coveredByParticipantId, coveredForParticipantId: dto.coveredForParticipantId,
        amountMinor, reason: dto.reason?.trim() ?? "", createdByUserId: auth.userId, createdByParticipantId: auth.participantId,
      },
    });
    await this.history(auth, created, "PROPOSE", { after: terms(created) });
    await this.notify(created, "notifications.coverProposed", auth, [created.coveredByParticipantId, created.coveredForParticipantId]);
    return this.view(auth, created);
  }

  async list(auth: AuthContext, groupId: string) {
    await this.authz.assertGroupAccess(auth, groupId, "contributions", "read");
    const rows = await this.prisma.coverProposal.findMany({ where: { householdId: auth.householdId, groupId, status: "PENDING" }, orderBy: { createdAt: "asc" } });
    return { items: await Promise.all(rows.map((row) => this.view(auth, row))) };
  }

  /**
   * One person's own yes. The second one posts the cover. Everything the proposal rests on is checked
   * again then: both people's access, the proposer's, the month and the bill it is about.
   */
  async confirm(auth: AuthContext, id: string, version: number) {
    const outcome = await this.store.atomic(async () => {
      const proposal = await this.find(auth, id);
      const side = this.side(auth, proposal);
      if (!side) throw new DomainException(HttpStatus.FORBIDDEN, "COVER_CONFIRMATION_REQUIRED", "Only the two people in the cover can confirm it, each for themselves.");
      await this.authz.assertGroupAccess(auth, proposal.groupId, "contributions", "write");
      // The same answer again, for example after a lost reply, changes nothing.
      if (proposal[side] && proposal.version === version && ["PENDING", "CONFIRMED"].includes(proposal.status)) return { view: await this.view(auth, proposal) };
      this.assertPending(proposal);
      if (proposal.version !== version) throwVersionConflict(proposal.version, "Cover");

      const period = await this.prisma.period.findUniqueOrThrow({ where: { id: proposal.periodId } });
      if (period.status !== "OPEN") throw conflict("COVER_PERIOD_CLOSED", "The month has been closed. The cover must be moved to the open month, and confirmed again by both.");
      if (!(await this.mayWrite(proposal.createdByParticipantId, proposal.groupId))) throw conflict("COVER_PROPOSER_ACCESS_ENDED", "Whoever proposed the cover no longer has access. Reject it and record it again.");
      await this.assertBothCanConfirm(proposal);
      const expenseState = await this.expenseState(proposal.expenseId, proposal.coveredForParticipantId);
      if (expenseState !== proposal.expenseState) {
        const changed = await this.prisma.coverProposal.update({ where: { id, version, status: "PENDING" }, data: { expenseState, ...renewed } });
        await this.history(auth, changed, "CONFIRMATIONS_CLEARED", { metadata: { because: "EXPENSE_CHANGED" } });
        await this.notify(changed, "notifications.coverChanged", auth, [proposal.coveredByParticipantId, proposal.coveredForParticipantId]);
        return { changed: true as const };
      }

      const claimed = await this.prisma.coverProposal.updateMany({ where: { id, version, status: "PENDING", [side]: null }, data: { [side]: new Date() } });
      if (claimed.count !== 1) throw conflict("COVER_PROPOSAL_CLOSED", "The proposal was changed at the same time. Reload.");
      let current = await this.prisma.coverProposal.findUniqueOrThrow({ where: { id } });
      await this.history(auth, current, "CONFIRM");
      if (current.byConfirmedAt && current.forConfirmedAt) {
        current = await this.prisma.coverProposal.update({ where: { id, version, status: "PENDING" }, data: { status: "CONFIRMED", closedAt: new Date() } });
        await this.payments.postCover(auth, {
          id, groupId: current.groupId, periodKey: current.periodKey, expenseId: current.expenseId ?? undefined, reason: current.reason, amountMinor: String(current.amountMinor),
          coveredByParticipantId: current.coveredByParticipantId, coveredForParticipantId: current.coveredForParticipantId,
        }, { createdByUserId: current.createdByUserId, metadata: { proposalId: id, confirmedByBoth: true, originalPeriodKey: current.originalPeriodKey } });
        await this.notify(current, "notifications.coverConfirmed", auth, this.others(auth, current));
      }
      return { view: await this.view(auth, current) };
    });
    if ("changed" in outcome) throw conflict("COVER_CHANGED", "The bill has changed since the cover was proposed. Check it and confirm again.");
    return outcome.view;
  }

  /** The proposer changes it. Earlier confirmations were for something else and no longer count. */
  @Atomic
  async change(auth: AuthContext, id: string, dto: ChangeCoverProposalDto) {
    const proposal = await this.find(auth, id);
    if (proposal.createdByUserId !== auth.userId) throw new DomainException(HttpStatus.FORBIDDEN, "COVER_NOT_YOURS", "Only the person who proposed the cover can change it.");
    await this.authz.assertGroupAccess(auth, proposal.groupId, "contributions", "write");
    this.assertPending(proposal);
    if (proposal.version !== dto.version) throwVersionConflict(proposal.version, "Cover");
    const next = {
      groupId: proposal.groupId, periodKey: dto.periodKey ?? proposal.periodKey, expenseId: (dto.expenseId === undefined ? proposal.expenseId : dto.expenseId) ?? undefined,
      coveredByParticipantId: dto.coveredByParticipantId ?? proposal.coveredByParticipantId, coveredForParticipantId: dto.coveredForParticipantId ?? proposal.coveredForParticipantId,
      amountMinor: dto.amountMinor ?? String(proposal.amountMinor), reason: dto.reason?.trim() ?? proposal.reason,
    };
    if (this.isParty(auth, next)) throw conflict("COVER_RECORD_DIRECTLY", "A cover that concerns yourself is recorded directly. Cancel this one first.");
    const { period, amountMinor } = await this.payments.checkCover(auth.householdId, next);
    await this.assertBothCanConfirm(next);
    const changed = await this.prisma.coverProposal.update({
      where: { id, version: dto.version, status: "PENDING" },
      data: {
        periodId: period.id, periodKey: period.periodKey, expenseId: next.expenseId ?? null, expenseState: await this.expenseState(next.expenseId ?? null, next.coveredForParticipantId),
        coveredByParticipantId: next.coveredByParticipantId, coveredForParticipantId: next.coveredForParticipantId, amountMinor, reason: next.reason, ...renewed,
      },
    });
    await this.history(auth, changed, "UPDATE", { before: terms(proposal), after: terms(changed) });
    await this.notify(changed, "notifications.coverChanged", auth, [proposal.coveredByParticipantId, proposal.coveredForParticipantId, changed.coveredByParticipantId, changed.coveredForParticipantId]);
    return this.view(auth, changed);
  }

  /** Either person says no, or the proposer or an administrator withdraws it. Neither moves anything. */
  @Atomic
  async close(auth: AuthContext, id: string, decision: "REJECTED" | "CANCELLED", reason?: string) {
    const proposal = await this.find(auth, id);
    const allowed = decision === "REJECTED" ? this.side(auth, proposal) !== null : proposal.createdByUserId === auth.userId || auth.isAdmin;
    if (!allowed) {
      throw decision === "REJECTED"
        ? new DomainException(HttpStatus.FORBIDDEN, "COVER_CONFIRMATION_REQUIRED", "Only the two people in the cover can reject it.")
        : new DomainException(HttpStatus.FORBIDDEN, "COVER_NOT_YOURS", "Only the person who proposed the cover, or an administrator, can cancel it.");
    }
    if (proposal.status === decision) return this.view(auth, proposal);
    this.assertPending(proposal);
    const closed = await this.prisma.coverProposal.update({
      where: { id, status: "PENDING" }, data: { status: decision, closedAt: new Date(), closedByUserId: auth.userId, closedReason: reason?.trim() || null },
    });
    await this.history(auth, closed, decision === "REJECTED" ? "REJECT" : "CANCEL", { reason });
    await this.notify(closed, decision === "REJECTED" ? "notifications.coverRejected" : "notifications.coverCancelled", auth, this.others(auth, closed));
    return this.view(auth, closed);
  }

  private async find(auth: AuthContext, id: string): Promise<CoverProposal> {
    const proposal = await this.prisma.coverProposal.findUnique({ where: { id } });
    const readable = proposal?.householdId === auth.householdId ? await this.authz.getAccessibleGroupIds(auth, "contributions", "read") : [];
    if (!proposal || !readable.includes(proposal.groupId)) throw new DomainException(HttpStatus.NOT_FOUND, "COVER_NOT_FOUND", "Cover not found.");
    return proposal;
  }

  private assertPending(proposal: CoverProposal): void {
    if (proposal.status !== "PENDING") throw conflict("COVER_PROPOSAL_CLOSED", `The proposal is already ${proposal.status.toLowerCase()}.`);
  }

  private isParty(auth: AuthContext, cover: { coveredByParticipantId: string; coveredForParticipantId: string }): boolean {
    return cover.coveredByParticipantId === auth.participantId || cover.coveredForParticipantId === auth.participantId;
  }

  private side(auth: AuthContext, proposal: CoverProposal): "byConfirmedAt" | "forConfirmedAt" | null {
    return proposal.coveredByParticipantId === auth.participantId ? "byConfirmedAt" : proposal.coveredForParticipantId === auth.participantId ? "forConfirmedAt" : null;
  }

  private others(auth: AuthContext, proposal: CoverProposal): string[] {
    return [proposal.coveredByParticipantId, proposal.coveredForParticipantId, proposal.createdByParticipantId].filter((id) => id !== auth.participantId);
  }

  private async mayWrite(participantId: string, groupId: string): Promise<boolean> {
    const person = await this.authz.contextOf(participantId);
    return person !== null && (await this.authz.hasPermission(person, { module: "contributions", action: "write", groupId })) && (await this.authz.getAccessibleGroupIds(person, "contributions", "write")).includes(groupId);
  }

  /** Nobody confirms for another, so both need a login with access. Otherwise one of the two records it. */
  private async assertBothCanConfirm(cover: { groupId: string; coveredByParticipantId: string; coveredForParticipantId: string }): Promise<void> {
    for (const participantId of [cover.coveredByParticipantId, cover.coveredForParticipantId]) {
      if (!(await this.mayWrite(participantId, cover.groupId))) {
        throw new DomainException(HttpStatus.CONFLICT, "COVER_PARTY_CANNOT_CONFIRM", "Both people must be able to sign in and record in the group to confirm. Otherwise the one who can records the cover.", { details: { participantId } });
      }
    }
  }

  /** What the proposal rests on in the bill it is about: that it stands, its amount and the share covered. */
  private async expenseState(expenseId: string | null, participantId: string): Promise<string | null> {
    if (!expenseId) return null;
    const expense = await this.prisma.expense.findUnique({ where: { id: expenseId }, select: { isCancelled: true, finalAmountMinor: true, allocations: { where: { participantId }, select: { shareMinor: true } } } });
    return expense ? [expense.isCancelled ? "cancelled" : "active", expense.finalAmountMinor ?? "", expense.allocations[0]?.shareMinor ?? ""].join("|") : "removed";
  }

  private async view(auth: AuthContext, proposal: CoverProposal) {
    const side = this.side(auth, proposal);
    const period = await this.prisma.period.findUniqueOrThrow({ where: { id: proposal.periodId }, select: { status: true } });
    const pending = proposal.status === "PENDING";
    return {
      id: proposal.id, status: proposal.status, version: proposal.version, groupId: proposal.groupId, periodKey: proposal.periodKey, originalPeriodKey: proposal.originalPeriodKey,
      periodClosed: period.status !== "OPEN", expenseId: proposal.expenseId, coveredByParticipantId: proposal.coveredByParticipantId, coveredForParticipantId: proposal.coveredForParticipantId,
      amountMinor: proposal.amountMinor, reason: proposal.reason, createdByParticipantId: proposal.createdByParticipantId, createdAt: proposal.createdAt,
      confirmedBy: [...(proposal.byConfirmedAt ? [proposal.coveredByParticipantId] : []), ...(proposal.forConfirmedAt ? [proposal.coveredForParticipantId] : [])],
      canConfirm: pending && side !== null && !proposal[side] && period.status === "OPEN",
      canReject: pending && side !== null,
      canCancel: pending && (proposal.createdByUserId === auth.userId || auth.isAdmin),
      canChange: pending && proposal.createdByUserId === auth.userId,
    };
  }

  private async history(auth: AuthContext, proposal: CoverProposal, action: string, extra: { before?: unknown; after?: unknown; reason?: string; metadata?: Record<string, unknown> } = {}): Promise<void> {
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName, module: "contributions", entityType: "cover_proposal", entityId: proposal.id, action,
      subject: `Proposed cover (${proposal.periodKey})`, reason: extra.reason?.trim() || null, before: extra.before, after: extra.after, metadata: { groupId: proposal.groupId, version: proposal.version, ...extra.metadata },
    });
  }

  /** No amounts: a notification may be seen by others on the same screen. */
  private async notify(proposal: CoverProposal, titleKey: string, actor: AuthContext, participantIds: string[]): Promise<void> {
    const users = await this.prisma.user.findMany({ where: { participantId: { in: [...new Set(participantIds)] }, isActive: true, id: { not: actor.userId } }, select: { id: true } });
    for (const { id: userId } of users) {
      await this.prisma.notification.create({
        data: { householdId: proposal.householdId, userId, type: "APPROVAL_REQUIRED", titleKey, paramsJson: JSON.stringify({ actorName: actor.displayName, proposalId: proposal.id }), deepLink: "/settlements" },
      });
    }
  }
}

const renewed = { byConfirmedAt: null, forConfirmedAt: null, version: { increment: 1 } } as const;
const terms = ({ groupId, periodKey, expenseId, coveredByParticipantId, coveredForParticipantId, amountMinor, reason }: CoverProposal) =>
  ({ groupId, periodKey, expenseId, coveredByParticipantId, coveredForParticipantId, amountMinor, reason });
