import { useEffect, useState } from "react";
import { Button } from "@kost/ui";
import type { RealBackendClient } from "../api/real-adapter";
import type { CoverProposal, CoverProposalActionKind } from "./financialActions";

type Cover = Awaited<ReturnType<RealBackendClient["getCovers"]>>[number];

/** The month's covers, which have moved the group balances, and proposed ones, which have not. */
export function GroupCovers({ client, groupId, period, openMonth, revision, person, money, onReverse, onProposal, t }: {
  client: RealBackendClient;
  groupId: string;
  period: string;
  openMonth: string | undefined;
  revision: unknown;
  person: (id: string) => string;
  money: (minor: number) => string;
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
  return (
    <>
      {proposals.length > 0 && (
        <section className="repayment-plans" aria-label={t("Dekninger som venter", "Covers waiting")}>
          <h3>{t("Dekninger som venter på bekreftelse", "Covers waiting for confirmation")}</h3>
          <p className="muted">{t("Disse er ikke med i saldoene ennå.", "These are not in the balances yet.")}</p>
          {proposals.map((proposal) => {
            const waiting = [proposal.by, proposal.for].filter((id) => !proposal.confirmedBy.includes(id)).map(person);
            const actions: Array<[boolean, CoverProposalActionKind, string]> = [
              [proposal.canConfirm, "confirm", t("Bekreft", "Confirm")],
              [proposal.canReject, "reject", t("Avvis", "Reject")],
              [proposal.canChange && proposal.periodClosed && openMonth !== undefined, "move", t("Flytt til åpen måned", "Move to the open month")],
              [proposal.canChange && !proposal.periodClosed, "change", t("Endre", "Change")],
              [proposal.canCancel, "cancel", t("Trekk", "Withdraw")],
            ];
            return (
              <article key={proposal.id} aria-label={names(proposal)}>
                <div className="line">
                  <span>
                    {names(proposal)}
                    {proposal.reason && <small className="muted">{proposal.reason}</small>}
                    <small className="muted">{t("Foreslått av", "Proposed by")} {person(proposal.createdBy)} · {proposal.period}</small>
                    {proposal.originalPeriod !== proposal.period && <small className="muted">{t("Gjelder opprinnelig", "Originally for")} {proposal.originalPeriod}</small>}
                    <small className="muted">{t("Venter på", "Waiting for")} {waiting.join(t(" og ", " and "))}</small>
                    {proposal.periodClosed && <small className="negative">
                      {t("Måneden er avsluttet. Forslaget må flyttes til den åpne måneden og bekreftes på nytt.", "The month is closed. The proposal must be moved to the open month and confirmed again.")}
                    </small>}
                  </span>
                  <strong>{money(proposal.amount)}</strong>
                </div>
                <div className="action-row">
                  {actions.filter(([offered]) => offered).map(([, kind, label]) => (
                    <Button key={kind} tone={kind === "confirm" ? "primary" : "secondary"} onClick={() => onProposal(kind, proposal, `${names(proposal)}, ${money(proposal.amount)}`)}>{label}</Button>
                  ))}
                </div>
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
                {cover.isReversed && <small className="muted">{t("Senere tatt tilbake", "Later taken back")}</small>}
              </span>
              <strong>{money(cover.amount)}</strong>
              {onReverse && !cover.isReversal && !cover.isReversed && (
                <Button onClick={() => onReverse(cover)}>{t("Ta tilbake", "Take back")}</Button>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
