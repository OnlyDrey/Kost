import { useEffect, useState } from "react";
import { Button, Chip } from "@kost/ui";
import { codeMessage } from "../api/error-messages";
import type { RealBackendClient } from "../api/real-adapter";
import type { CoverProposal, CoverProposalActionKind } from "./financialActions";

type Cover = Awaited<ReturnType<RealBackendClient["getCovers"]>>[number];

type State = "requested" | "waiting" | "posted" | "rejected" | "cancelled" | "invalid";
const tones: Record<State, "neutral" | "success" | "danger" | "warning"> = {
  requested: "warning", waiting: "warning", posted: "success", rejected: "danger", cancelled: "neutral", invalid: "danger",
};
/** Where the taking back of a cover stands. One that can no longer be posted is not waiting for anybody. */
function reversalState({ status, problem, confirmedBy }: CoverProposal): State {
  if (status === "CONFIRMED") return "posted";
  if (status === "REJECTED") return "rejected";
  if (status === "CANCELLED") return "cancelled";
  if (status === "INVALID" || (problem && problem !== "COVER_SETTLEMENT_PENDING")) return "invalid";
  return confirmedBy.length ? "waiting" : "requested";
}

/** The month's covers, which have moved the group balances, and proposals, which have not. */
export function GroupCovers({ client, groupId, period, openMonth, revision, person, money, date, onReverse, onProposal, t }: {
  client: RealBackendClient;
  groupId: string;
  period: string;
  openMonth: string | undefined;
  revision: unknown;
  person: (id: string) => string;
  money: (minor: number) => string;
  date: (iso: string) => string;
  /** Absent when nothing can be recorded now. */
  onReverse?: (cover: Cover) => void;
  onProposal: (kind: CoverProposalActionKind, proposal: CoverProposal, summary: string) => void;
  t: (nb: string, en: string) => string;
}) {
  const [covers, setCovers] = useState<Cover[]>([]);
  const [proposals, setProposals] = useState<CoverProposal[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    setFailed(false);
    void Promise.all([client.getCovers(groupId, period, request.signal), client.getCoverProposals(groupId, request.signal)])
      .then(([rows, waiting]) => { if (!request.signal.aborted) { setCovers(rows); setProposals(waiting); } })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [client, groupId, period, revision]);

  if (failed) return <p role="alert">{t("Kunne ikke hente dekningene.", "Could not load the covers.")}</p>;
  const names = (cover: { by: string; for: string }) => `${person(cover.by)} ${t("for", "for")} ${person(cover.for)}`;
  const newCovers = proposals.filter((proposal) => !proposal.reverses);
  const reversals = proposals.filter((proposal) => proposal.reverses);
  const asked = (coverId: string) => reversals.some((proposal) => proposal.status === "PENDING" && proposal.reverses?.id === coverId);
  const stateText: Record<State, string> = {
    requested: t("Tilbakeføring foreslått", "Reversal requested"),
    waiting: t("Venter på bekreftelse", "Awaiting participant confirmations"),
    posted: t("Godkjent og registrert", "Approved and posted"),
    rejected: t("Avvist", "Rejected"),
    cancelled: t("Trukket", "Cancelled"),
    invalid: t("Ikke lenger gyldig", "No longer valid"),
  };
  /** What the two owe each other, or have to their credit, in words. */
  const position = (cover: { by: string; for: string }, debt: number, credit: number) => {
    const [debtor, creditor] = debt > 0 ? [cover.for, cover.by] : [cover.by, cover.for];
    const [holder, other] = credit > 0 ? [cover.for, cover.by] : [cover.by, cover.for];
    return [
      debt !== 0 && `${person(debtor)} ${t("skylder", "owes")} ${person(creditor)} ${money(Math.abs(debt))}`,
      credit !== 0 && `${person(holder)} ${t("har til gode hos", "has a credit with")} ${person(other)} ${money(Math.abs(credit))}`,
    ].filter(Boolean).join(", ") || t("ingen gjeld mellom dem", "no debt between them");
  };
  const effectText = ({ reverses, effect }: CoverProposal) => reverses && effect ? [
    `${t("Nå", "Now")}: ${position(reverses, effect.debtBefore, effect.creditBefore)}.`,
    `${t("Etter tilbakeføringen", "After the reversal")}: ${position(reverses, effect.debtAfter, effect.creditAfter)}.`,
    effect.movesBalances && t(
      `Saldoen til ${person(reverses.by)} går opp med ${money(reverses.amount)}, og saldoen til ${person(reverses.for)} går ned like mye.`,
      `The balance of ${person(reverses.by)} goes up by ${money(reverses.amount)}, and that of ${person(reverses.for)} goes down by the same.`),
  ].filter(Boolean).join(" ") : "";
  const waitingFor = (proposal: CoverProposal) => [proposal.by, proposal.for].filter((id) => !proposal.confirmedBy.includes(id)).map(person).join(t(" og ", " and "));
  const answers = (proposal: CoverProposal, summary: string) => {
    const actions: Array<[boolean, CoverProposalActionKind, string]> = [
      [proposal.canConfirm, "confirm", t("Bekreft", "Confirm")],
      [proposal.canReject, "reject", t("Avvis", "Reject")],
      [proposal.canChange && proposal.periodClosed && openMonth !== undefined, "move", t("Flytt til åpen måned", "Move to the open month")],
      // A cover is taken back whole, so there is nothing else to change in a reversal.
      [proposal.canChange && !proposal.periodClosed && !proposal.reverses, "change", t("Endre", "Change")],
      [proposal.canCancel, "cancel", t("Trekk", "Withdraw")],
    ];
    return (
      <div className="action-row">
        {actions.filter(([offered]) => offered).map(([, kind, label]) => (
          <Button key={kind} tone={kind === "confirm" ? "primary" : "secondary"}
            onClick={() => onProposal(kind, proposal, [summary, kind === "confirm" && effectText(proposal).replace(/\.$/, "")].filter(Boolean).join(". "))}>{label}</Button>
        ))}
      </div>
    );
  };
  const closedMonth = <small className="negative">
    {t("Måneden er avsluttet. Forslaget må flyttes til den åpne måneden og bekreftes på nytt.", "The month is closed. The proposal must be moved to the open month and confirmed again.")}
  </small>;
  return (
    <>
      {newCovers.length > 0 && (
        <section className="repayment-plans" aria-label={t("Dekninger som venter", "Covers waiting")}>
          <h3>{t("Dekninger som venter på bekreftelse", "Covers waiting for confirmation")}</h3>
          <p className="muted">{t("Disse er ikke med i saldoene ennå.", "These are not in the balances yet.")}</p>
          {newCovers.map((proposal) => (
            <article key={proposal.id} aria-label={names(proposal)}>
              <div className="line">
                <span>
                  {names(proposal)}
                  {proposal.reason && <small className="muted">{proposal.reason}</small>}
                  <small className="muted">{t("Foreslått av", "Proposed by")} {person(proposal.createdBy)} · {proposal.period}</small>
                  {proposal.originalPeriod !== proposal.period && <small className="muted">{t("Gjelder opprinnelig", "Originally for")} {proposal.originalPeriod}</small>}
                  <small className="muted">{t("Venter på", "Waiting for")} {waitingFor(proposal)}</small>
                  {proposal.periodClosed && closedMonth}
                </span>
                <strong>{money(proposal.amount)}</strong>
              </div>
              {answers(proposal, `${names(proposal)}, ${money(proposal.amount)}`)}
            </article>
          ))}
        </section>
      )}
      {reversals.length > 0 && (
        <section className="repayment-plans" aria-label={t("Tilbakeføring av dekninger", "Reversals of covers")}>
          <h3>{t("Tilbakeføring av dekninger", "Reversals of covers")}</h3>
          <p className="muted">{t("En dekning står og teller med til begge den gjelder, har bekreftet.", "A cover stands, and counts, until both people in it have confirmed.")}</p>
          {reversals.map((proposal) => {
            const cover = proposal.reverses!;
            const state = reversalState(proposal);
            const pending = proposal.status === "PENDING";
            const because = proposal.problem ?? (proposal.status === "INVALID" ? proposal.closedReason : "");
            return (
              <article key={proposal.id} aria-label={`${t("Tilbakeføring", "Reversal")}: ${names(cover)}`}>
                <div className="line">
                  <span>
                    <Chip tone={tones[state]}>{stateText[state]}</Chip>
                    <small>{names(cover)}</small>
                    <small className="muted">{t("Dekningen er registrert i", "The cover was recorded in")} {cover.period}{cover.reason && ` · ${cover.reason}`}</small>
                    <small className="muted">{t("Foreslått av", "Proposed by")} {person(proposal.createdBy)}: {proposal.reason}</small>
                    {pending && <small className="muted">{t("Føres i", "To be recorded in")} {proposal.period}</small>}
                    {pending && proposal.effect && <small>{effectText(proposal)}</small>}
                    {pending && state !== "invalid" && <small className="muted">{t("Venter på", "Waiting for")} {waitingFor(proposal)}</small>}
                    {because && <small className="negative">{codeMessage(because, t)}</small>}
                    {proposal.status !== "INVALID" && proposal.closedReason && <small className="muted">{proposal.closedReason}</small>}
                    {proposal.closedAt && <small className="muted">{t("Avgjort", "Decided")} {date(proposal.closedAt.slice(0, 10))}</small>}
                    {pending && proposal.periodClosed && state !== "invalid" && closedMonth}
                  </span>
                  <strong>{money(cover.amount)}</strong>
                </div>
                {pending && answers(proposal, `${names(cover)}, ${money(cover.amount)}`)}
              </article>
            );
          })}
        </section>
      )}
      {covers.length > 0 && (
        <section className="repayment-plans" aria-label={t("Dekninger", "Covers")}>
          <h3>{t("Dekninger", "Covers")}</h3>
          {covers.map((cover) => (
            <div className="line" key={cover.id}>
              <span>
                {/* Taking a cover back is recorded the other way round. */}
                {cover.isReversal
                  ? `${t("Tatt tilbake", "Taken back")}: ${names({ by: cover.for, for: cover.by })}`
                  : names(cover)}
                {cover.reason && <small className="muted">{cover.reason}</small>}
                {asked(cover.id) && <small className="muted">{t("Foreslått tatt tilbake", "Proposed to be taken back")}</small>}
                {cover.isReversed && <small className="muted">{t("Senere tatt tilbake", "Later taken back")}</small>}
              </span>
              <strong>{money(cover.amount)}</strong>
              {onReverse && !cover.isReversal && !cover.isReversed && !asked(cover.id) && (
                <Button onClick={() => onReverse(cover)}>{t("Ta tilbake", "Take back")}</Button>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
