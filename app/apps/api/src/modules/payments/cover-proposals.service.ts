import { HttpStatus, Injectable } from "@nestjs/common";
import type { CoverageAttribution, CoverProposal } from "@prisma/client";
import type { AuthContext } from "../../common/decorators";
import { DomainException, throwVersionConflict } from "../../common/errors";
import { claimFinancialIntent } from "../../common/financial-intent";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import type { ChangeCoverProposalDto, CreateCoverageAttributionDto } from "./payments.dto";
import { PaymentsService } from "./payments.service";

const conflict = (code: string, message: string) => new DomainException(HttpStatus.CONFLICT, code, message);
/** How long a decided reversal stays in the list, so that both see how it ended. */
const RECENT_MS = 30 * 24 * 3600_000;
type People = { coveredByParticipantId: string; coveredForParticipantId: string };

/**
 * What needs both people's own yes: covers recorded by somebody who neither paid nor was paid for
 * (PD-IPA-09), and taking any cover back (PD-IPA-16). Neither moves anything until both have confirmed
 * the same version. A proposal lives in its own table, so no balance can count it by mistake. It
 * becomes a cover whose ID follows from the proposal, or from the cover it takes back, so it is
 * posted once.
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

  /**
   * One of the two people records a cover at once, as before. Anybody else proposes it. So does one of
   * the two while there is a debt the other way, in its month or a later one: the cover would then
   * take back, alone, what another one made (PD-IPA-16).
   */
  @Atomic
  async record(auth: AuthContext, dto: CreateCoverageAttributionDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "contributions", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "coverage-attribution", key, dto);
    if (intent.replay) {
      const proposal = await this.prisma.coverProposal.findUnique({ where: { id: intent.id } });
      return proposal ? this.view(auth, proposal) : { status: "CONFIRMED" as const, ...(await this.prisma.coverageAttribution.findUniqueOrThrow({ where: { id: intent.id } })) };
    }
    const { period, amountMinor } = await this.payments.checkCover(auth.householdId, dto);
    if (this.isParty(auth, dto) && !(await this.debtsReduced(auth.householdId, dto))) {
      return { status: "CONFIRMED" as const, ...(await this.payments.postCover(auth, { ...dto, id: intent.id }, { createdByUserId: auth.userId })) };
    }
    await this.assertBothCanConfirm(dto);
    const created = await this.prisma.coverProposal.create({
      data: {
        id: intent.id, householdId: auth.householdId, groupId: dto.groupId, periodId: period.id, periodKey: period.periodKey, originalPeriodKey: period.periodKey,
        expenseId: dto.expenseId ?? null, expenseState: await this.coverState(auth.householdId, dto),
        coveredByParticipantId: dto.coveredByParticipantId, coveredForParticipantId: dto.coveredForParticipantId,
        amountMinor, reason: dto.reason?.trim() ?? "", createdByUserId: auth.userId, createdByParticipantId: auth.participantId, ...this.ownYes(auth, dto),
      },
    });
    await this.history(auth, created, "PROPOSE", { after: terms(created) });
    await this.notify(created, "Proposed", auth, this.others(auth, created));
    return this.view(auth, created);
  }

  /**
   * Asks both people to take a cover back. Whoever asks and is one of them has said yes for
   * themselves. The cover stands, and counts everywhere, until the other has too.
   */
  @Atomic
  async proposeReversal(auth: AuthContext, coverId: string, reason: string) {
    const cover = await this.payments.standingCover(auth, coverId);
    // Asked again, or by the other person at the same time: there is one question to answer.
    const waiting = await this.prisma.coverProposal.findFirst({ where: { reversesCoverId: coverId, status: "PENDING" } });
    if (waiting) return this.view(auth, waiting);
    const open = await this.monthForReversal(auth.householdId);
    const people = { coveredByParticipantId: cover.coveredForParticipantId, coveredForParticipantId: cover.coveredByParticipantId };
    await this.assertBothCanConfirm({ groupId: cover.groupId, ...people });
    if (await this.settlementWaits(cover)) throw settlementPending();
    const created = await this.prisma.coverProposal.create({
      data: {
        reversesCoverId: coverId, householdId: auth.householdId, groupId: cover.groupId, periodId: open.id, periodKey: open.periodKey, originalPeriodKey: cover.periodKey,
        expenseId: cover.expenseId, expenseState: await this.positionState(cover, open.periodKey), ...people, amountMinor: cover.amountMinor, reason: reason.trim(),
        createdByUserId: auth.userId, createdByParticipantId: auth.participantId, ...this.ownYes(auth, people),
      },
    });
    await this.history(auth, created, "PROPOSE_REVERSAL", { reason, after: terms(created) });
    await this.notify(created, "Proposed", auth, this.others(auth, created));
    return this.view(auth, created);
  }

  async list(auth: AuthContext, groupId: string) {
    await this.authz.assertGroupAccess(auth, groupId, "contributions", "read");
    const rows = await this.prisma.coverProposal.findMany({ where: { householdId: auth.householdId, groupId, status: "PENDING" }, orderBy: { createdAt: "asc" } });
    const closed = await this.prisma.coverProposal.findMany({
      where: { householdId: auth.householdId, groupId, reversesCoverId: { not: null }, closedAt: { gt: new Date(Date.now() - RECENT_MS) } }, orderBy: { closedAt: "desc" }, take: 20,
    });
    const views = (list: CoverProposal[]) => Promise.all(list.map((row) => this.view(auth, row)));
    return { items: await views(rows), closedReversals: await views(closed) };
  }

  /**
   * One person's own yes. The second one posts the cover, or the reversal. Everything the proposal
   * rests on is checked again then: both people's access, the proposer's, the month, and the bill it
   * is about or, for a reversal, the cover itself and what the two owe each other.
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

      const cover = proposal.reversesCoverId ? await this.prisma.coverageAttribution.findUniqueOrThrow({ where: { id: proposal.reversesCoverId } }) : null;
      const lost = cover && await this.reversalLost(proposal, cover);
      if (lost) {
        // It can never be posted, so it ends here instead of waiting for an answer that changes nothing.
        const ended = await this.prisma.coverProposal.update({ where: { id, version, status: "PENDING" }, data: { status: "INVALID", closedAt: new Date(), closedReason: lost.code } });
        await this.history(auth, ended, "INVALIDATE", { metadata: { because: lost.code } });
        await this.notify(ended, "Invalid", auth, this.others(auth, ended));
        return { refusal: lost };
      }
      const period = await this.prisma.period.findUniqueOrThrow({ where: { id: proposal.periodId } });
      if (cover) await this.monthForReversal(auth.householdId);
      if (period.status !== "OPEN") throw conflict("COVER_PERIOD_CLOSED", "The month has been closed. The cover must be moved to the open month, and confirmed again by both.");
      if (!cover) {
        if (!(await this.mayWrite(proposal.createdByParticipantId, proposal.groupId))) throw conflict("COVER_PROPOSER_ACCESS_ENDED", "Whoever proposed the cover no longer has access. Reject it and record it again.");
        await this.assertBothCanConfirm(proposal);
      } else if (await this.settlementWaits(cover)) throw settlementPending();
      const expenseState = cover ? await this.positionState(cover, proposal.periodKey) : await this.coverState(auth.householdId, proposal);
      if (expenseState !== proposal.expenseState) {
        const billChanged = !cover && billOf(expenseState) !== billOf(proposal.expenseState);
        const changed = await this.prisma.coverProposal.update({ where: { id, version, status: "PENDING" }, data: { expenseState, ...renewed } });
        await this.history(auth, changed, "CONFIRMATIONS_CLEARED", { metadata: { because: billChanged ? "EXPENSE_CHANGED" : "POSITION_CHANGED" } });
        await this.notify(changed, "Changed", auth, [proposal.coveredByParticipantId, proposal.coveredForParticipantId]);
        return { refusal: cover
          ? conflict("COVER_REVERSAL_CHANGED", "What the two owe each other has changed since the reversal was proposed. Check it and confirm again.")
          : billChanged
            ? conflict("COVER_CHANGED", "The bill has changed since the cover was proposed. Check it and confirm again.")
            : conflict("COVER_POSITION_CHANGED", "What the two owe each other has changed since the cover was proposed. Check it and confirm again.") };
      }

      const claimed = await this.prisma.coverProposal.updateMany({ where: { id, version, status: "PENDING", [side]: null }, data: { [side]: new Date() } });
      if (claimed.count !== 1) throw conflict("COVER_PROPOSAL_CLOSED", "The proposal was changed at the same time. Reload.");
      let current = await this.prisma.coverProposal.findUniqueOrThrow({ where: { id } });
      await this.history(auth, current, "CONFIRM");
      if (current.byConfirmedAt && current.forConfirmedAt) {
        current = await this.prisma.coverProposal.update({ where: { id, version, status: "PENDING" }, data: { status: "CONFIRMED", closedAt: new Date() } });
        if (cover) {
          await this.payments.postCoverReversal(auth, cover, {
            period, reason: current.reason, createdByUserId: current.createdByUserId, metadata: { proposalId: id, confirmedByBoth: true, originalPeriodKey: current.originalPeriodKey },
          });
        } else await this.payments.postCover(auth, {
          id, groupId: current.groupId, periodKey: current.periodKey, expenseId: current.expenseId ?? undefined, reason: current.reason, amountMinor: String(current.amountMinor),
          coveredByParticipantId: current.coveredByParticipantId, coveredForParticipantId: current.coveredForParticipantId,
        }, { createdByUserId: current.createdByUserId, metadata: { proposalId: id, confirmedByBoth: true, originalPeriodKey: current.originalPeriodKey } });
        await this.notify(current, "Confirmed", auth, this.others(auth, current));
      }
      return { view: await this.view(auth, current) };
    });
    if ("refusal" in outcome) throw outcome.refusal;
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
    if (proposal.reversesCoverId) return this.changeReversal(auth, proposal, proposal.reversesCoverId, dto);
    const next = {
      groupId: proposal.groupId, periodKey: dto.periodKey ?? proposal.periodKey, expenseId: (dto.expenseId === undefined ? proposal.expenseId : dto.expenseId) ?? undefined,
      coveredByParticipantId: dto.coveredByParticipantId ?? proposal.coveredByParticipantId, coveredForParticipantId: dto.coveredForParticipantId ?? proposal.coveredForParticipantId,
      amountMinor: dto.amountMinor ?? String(proposal.amountMinor), reason: dto.reason?.trim() ?? proposal.reason,
    };
    if (this.isParty(auth, next) && !this.isParty(auth, proposal)) throw conflict("COVER_RECORD_DIRECTLY", "A cover that concerns yourself is recorded directly. Cancel this one first.");
    const { period, amountMinor } = await this.payments.checkCover(auth.householdId, next);
    await this.assertBothCanConfirm(next);
    const changed = await this.prisma.coverProposal.update({
      where: { id, version: dto.version, status: "PENDING" },
      data: {
        periodId: period.id, periodKey: period.periodKey, expenseId: next.expenseId ?? null, expenseState: await this.coverState(auth.householdId, next),
        coveredByParticipantId: next.coveredByParticipantId, coveredForParticipantId: next.coveredForParticipantId, amountMinor, reason: next.reason, ...renewed, ...this.ownYes(auth, next),
      },
    });
    await this.history(auth, changed, "UPDATE", { before: terms(proposal), after: terms(changed) });
    await this.notify(changed, "Changed", auth, [proposal.coveredByParticipantId, proposal.coveredForParticipantId, changed.coveredByParticipantId, changed.coveredForParticipantId]);
    return this.view(auth, changed);
  }

  /** A reversal is of one cover, whole. Only its month and its reason can change. */
  private async changeReversal(auth: AuthContext, proposal: CoverProposal, coverId: string, dto: ChangeCoverProposalDto) {
    if (dto.expenseId !== undefined || dto.coveredByParticipantId !== undefined || dto.coveredForParticipantId !== undefined || dto.amountMinor !== undefined) {
      throw conflict("COVER_REVERSAL_FIXED", "A cover is taken back whole. Cancel this and record a new cover for anything else.");
    }
    // Also checks that the month may be corrected, if the cover's own has been closed since.
    const cover = await this.payments.standingCover(auth, coverId);
    const period = await this.monthForReversal(auth.householdId);
    if (period.periodKey !== (dto.periodKey ?? proposal.periodKey)) throw conflict("PERIOD_NOT_OPEN", "Period is not open.");
    const changed = await this.prisma.coverProposal.update({
      where: { id: proposal.id, version: dto.version, status: "PENDING" },
      data: { periodId: period.id, periodKey: period.periodKey, reason: dto.reason?.trim() || proposal.reason, expenseState: await this.positionState(cover, period.periodKey), ...renewed, ...this.ownYes(auth, proposal) },
    });
    await this.history(auth, changed, "UPDATE", { before: terms(proposal), after: terms(changed) });
    await this.notify(changed, "Changed", auth, this.others(auth, changed));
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
    await this.notify(closed, decision === "REJECTED" ? "Rejected" : "Cancelled", auth, this.others(auth, closed));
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

  private isParty(auth: AuthContext, cover: People): boolean {
    return cover.coveredByParticipantId === auth.participantId || cover.coveredForParticipantId === auth.participantId;
  }

  /** Whoever proposes for themselves has confirmed for themselves, and for nobody else. */
  private ownYes(auth: AuthContext, people: People): { byConfirmedAt?: Date; forConfirmedAt?: Date } {
    const side = this.side(auth, people);
    return side ? { [side]: new Date() } : {};
  }

  private side(auth: AuthContext, proposal: People): "byConfirmedAt" | "forConfirmedAt" | null {
    return proposal.coveredByParticipantId === auth.participantId ? "byConfirmedAt" : proposal.coveredForParticipantId === auth.participantId ? "forConfirmedAt" : null;
  }

  private others(auth: AuthContext, proposal: CoverProposal): string[] {
    return [proposal.coveredByParticipantId, proposal.coveredForParticipantId, proposal.createdByParticipantId].filter((id) => id !== auth.participantId);
  }

  private async mayWrite(participantId: string, groupId: string, module = "contributions"): Promise<boolean> {
    const person = await this.authz.contextOf(participantId);
    return person !== null && (await this.authz.hasPermission(person, { module, action: "write", groupId })) && (await this.authz.getAccessibleGroupIds(person, module, "write")).includes(groupId);
  }

  /** Why a reversal can no longer be posted, whatever the two answer. */
  private async reversalLost(proposal: CoverProposal, cover: CoverageAttribution): Promise<DomainException | null> {
    if (await this.payments.isReversed(cover.id)) return conflict("COVER_ALREADY_REVERSED", "The cover has already been taken back.");
    if (cover.amountMinor !== proposal.amountMinor || cover.coveredByParticipantId !== proposal.coveredForParticipantId || cover.coveredForParticipantId !== proposal.coveredByParticipantId) {
      return conflict("COVER_REVERSAL_INVALID", "The cover is no longer the one that was to be taken back.");
    }
    // Correcting a closed month takes more than recording in the open one.
    const needed = proposal.periodId === cover.periodId ? ["contributions"] : ["contributions", "periods"];
    if ((await Promise.all(needed.map((module) => this.mayWrite(proposal.createdByParticipantId, proposal.groupId, module)))).includes(false)) {
      return conflict("COVER_PROPOSER_ACCESS_ENDED", "Whoever proposed this no longer has access. It has to be proposed again.");
    }
    return this.assertBothCanConfirm(proposal).then(() => null, (error: unknown) => {
      if (error instanceof DomainException) return error;
      throw error;
    });
  }

  /** Reversals are booked in the open month. While an old month is reopened, nothing is booked in it for later ones. */
  private async monthForReversal(householdId: string) {
    const active = await this.prisma.period.findMany({ where: { householdId, status: { in: ["OPEN", "FROZEN"] } } });
    if (active.some((month) => month.status === "FROZEN")) throw conflict("PERIOD_NOT_OPEN", "A closed month is reopened. Close it again first.");
    const open = active.find((month) => month.status === "OPEN");
    if (!open) throw conflict("NO_OPEN_PERIOD", "Open a month before taking a cover back.");
    return open;
  }

  /** A repayment that waits for its receiver rests on the debt that a reversal would remove. */
  private async settlementWaits({ groupId, coveredByParticipantId: a, coveredForParticipantId: b }: People & { groupId: string }): Promise<boolean> {
    return (await this.prisma.settlement.count({ where: { groupId, status: "PENDING", OR: [{ fromParticipantId: a, toParticipantId: b }, { fromParticipantId: b, toParticipantId: a }] } })) > 0;
  }

  /** What the two owe each other before and after the reversal, seen from the one who was paid for. */
  private async effect(cover: CoverageAttribution, periodKey: string) {
    const people = { householdId: cover.householdId, groupId: cover.groupId, by: cover.coveredByParticipantId, for: cover.coveredForParticipantId };
    const [before, after] = [await this.payments.positionBetween(people, periodKey), await this.payments.positionBetween(people, periodKey, cover)];
    const movesBalances = (await this.payments.coversMovingBalance([{ id: `${cover.id}:reversed`, periodKey, householdId: cover.householdId }])).size > 0;
    return { debtBeforeMinor: before.debtMinor, debtAfterMinor: after.debtMinor, creditBeforeMinor: before.creditMinor, creditAfterMinor: after.creditMinor, movesBalances };
  }

  /** The same as one text. Any new cover or repayment between the two, or correction of one, changes it. */
  private async positionState(cover: CoverageAttribution, periodKey: string): Promise<string> {
    return Object.values(await this.effect(cover, periodKey)).join("|");
  }

  /** Nobody confirms for another, so both need a login with access. Otherwise one of the two records it. */
  private async assertBothCanConfirm(cover: { groupId: string; coveredByParticipantId: string; coveredForParticipantId: string }): Promise<void> {
    for (const participantId of [cover.coveredByParticipantId, cover.coveredForParticipantId]) {
      if (!(await this.mayWrite(participantId, cover.groupId))) {
        throw new DomainException(HttpStatus.CONFLICT, "COVER_PARTY_CANNOT_CONFIRM", "Both people must be able to sign in and record in the group to confirm. Otherwise the one who can records the cover.", { details: { participantId } });
      }
    }
  }

  /**
   * The debts a cover would reduce: what the one who covers owes the other, in its month and in every
   * later one. A cover in a reopened month counts in the months after it too (PD-IPA-16).
   */
  private async debtsReduced(householdId: string, cover: People & { groupId: string; periodKey: string }): Promise<string> {
    const months = await this.prisma.period.findMany({ where: { householdId, periodKey: { gte: cover.periodKey } }, orderBy: { periodKey: "asc" }, select: { periodKey: true } });
    const debts: string[] = [];
    for (const { periodKey } of months) {
      const { debtMinor } = await this.payments.positionBetween({ householdId, groupId: cover.groupId, by: cover.coveredForParticipantId, for: cover.coveredByParticipantId }, periodKey);
      if (debtMinor > 0n) debts.push(`${periodKey}:${debtMinor}`);
    }
    return debts.join(",");
  }

  /** What the answers to a proposed cover rest on: its bill, and the debts it would reduce, if any. */
  private async coverState(householdId: string, cover: People & { groupId: string; periodKey: string; expenseId?: string | null }): Promise<string | null> {
    const [bill, debts] = [await this.expenseState(cover.expenseId ?? null, cover.coveredForParticipantId), await this.debtsReduced(householdId, cover)];
    return debts ? `${bill ?? ""}#${debts}` : bill;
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
    const cover = proposal.reversesCoverId ? await this.prisma.coverageAttribution.findUniqueOrThrow({ where: { id: proposal.reversesCoverId } }) : null;
    // Why a confirmation would be refused now. The two see it before they try.
    const problem = !cover || !pending ? null : (await this.reversalLost(proposal, cover))?.code ?? (await this.settlementWaits(cover) ? "COVER_SETTLEMENT_PENDING" : null);
    return {
      reverses: cover && {
        coverId: cover.id, periodKey: cover.periodKey, coveredByParticipantId: cover.coveredByParticipantId, coveredForParticipantId: cover.coveredForParticipantId,
        amountMinor: cover.amountMinor, reason: cover.reason, createdAt: cover.createdAt,
      },
      effect: cover && pending && period.status === "OPEN" && !problem ? await this.effect(cover, proposal.periodKey) : null,
      problem, closedAt: proposal.closedAt, closedReason: proposal.closedReason,
      id: proposal.id, status: proposal.status, version: proposal.version, groupId: proposal.groupId, periodKey: proposal.periodKey, originalPeriodKey: proposal.originalPeriodKey,
      periodClosed: period.status !== "OPEN", expenseId: proposal.expenseId, coveredByParticipantId: proposal.coveredByParticipantId, coveredForParticipantId: proposal.coveredForParticipantId,
      amountMinor: proposal.amountMinor, reason: proposal.reason, createdByParticipantId: proposal.createdByParticipantId, createdAt: proposal.createdAt,
      confirmedBy: [...(proposal.byConfirmedAt ? [proposal.coveredByParticipantId] : []), ...(proposal.forConfirmedAt ? [proposal.coveredForParticipantId] : [])],
      canConfirm: pending && side !== null && !proposal[side] && period.status === "OPEN" && !problem,
      canReject: pending && side !== null,
      canCancel: pending && (proposal.createdByUserId === auth.userId || auth.isAdmin),
      canChange: pending && proposal.createdByUserId === auth.userId,
    };
  }

  private async history(auth: AuthContext, proposal: CoverProposal, action: string, extra: { before?: unknown; after?: unknown; reason?: string; metadata?: Record<string, unknown> } = {}): Promise<void> {
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName, module: "contributions", entityType: "cover_proposal", entityId: proposal.id, action,
      subject: `${proposal.reversesCoverId ? "Proposed reversal of a cover" : "Proposed cover"} (${proposal.periodKey})`, reason: extra.reason?.trim() || null, before: extra.before, after: extra.after, metadata: { groupId: proposal.groupId, version: proposal.version, ...(proposal.reversesCoverId ? { reversesCoverId: proposal.reversesCoverId } : {}), ...extra.metadata },
    });
  }

  /** No amounts: a notification may be seen by others on the same screen. */
  private async notify(proposal: CoverProposal, event: "Proposed" | "Changed" | "Confirmed" | "Rejected" | "Cancelled" | "Invalid", actor: AuthContext, participantIds: string[]): Promise<void> {
    const titleKey = `notifications.cover${proposal.reversesCoverId ? "Reversal" : ""}${event}`;
    const users = await this.prisma.user.findMany({ where: { participantId: { in: [...new Set(participantIds)] }, isActive: true, id: { not: actor.userId } }, select: { id: true } });
    for (const { id: userId } of users) {
      await this.prisma.notification.create({
        data: { householdId: proposal.householdId, userId, type: "APPROVAL_REQUIRED", titleKey, paramsJson: JSON.stringify({ actorName: actor.displayName, proposalId: proposal.id }), deepLink: "/settlements" },
      });
    }
  }
}

const settlementPending = () => conflict("COVER_SETTLEMENT_PENDING", "A repayment between the two waits for confirmation. Confirm or reject it before the cover is taken back.");
/** The part of a cover's state that is about its bill. */
const billOf = (state: string | null) => state?.split("#")[0] || null;
const renewed = { byConfirmedAt: null, forConfirmedAt: null, version: { increment: 1 } } as const;
const terms = ({ groupId, periodKey, expenseId, coveredByParticipantId, coveredForParticipantId, amountMinor, reason }: CoverProposal) =>
  ({ groupId, periodKey, expenseId, coveredByParticipantId, coveredForParticipantId, amountMinor, reason });
