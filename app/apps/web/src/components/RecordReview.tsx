import { useEffect, useState, type ReactNode } from "react";
import { Button, Dialog, Field, Input, Select, formatLocalizedDate, type UiLocale } from "@kost/ui";
import { ApiError } from "../api/http-client";
import { errorMessage } from "../api/error-messages";
import type { RealBackendClient, ReviewAction, ReviewItem, ReviewLoanFigures, ReviewPreview, ReviewShare } from "../api/real-adapter";

type Translate = (nb: string, en: string) => string;

interface Props {
  client: RealBackendClient;
  /** Read again whenever the workspace is. */
  revision: unknown;
  t: Translate;
  locale: UiLocale;
  money: (minor: number) => string;
  personName: (id: string) => string;
  groupName: (id: string) => string;
  periodLabel: (periodKey: string) => string;
  onDecided: () => void;
}

/**
 * Earlier records that look wrong. Every figure comes from a trial run on the server, and nothing is
 * changed until that review is approved with a reason.
 */
export function RecordReview(props: Props) {
  const { client, revision, t } = props;
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    client.getRecordReview(request.signal).then(
      (rows) => { if (!request.signal.aborted) { setItems(rows); setFailed(false); } },
      (error: unknown) => { if (!request.signal.aborted) setFailed(!(error instanceof ApiError && [403, 404].includes(error.status))); },
    );
    return () => request.abort();
  }, [client, revision]);

  if (failed) return <p role="alert">{t("Kunne ikke kontrollere tidligere registreringer.", "Could not check earlier records.")}</p>;
  if (!items.length && !open) return null;
  return (
    <>
      {items.length > 0 && (
        <div className="job-alert" role="status">
          <span>
            {t("Tidligere registreringer som bør kontrolleres", "Earlier records to review")}: {items.length}.{" "}
            {t("Ingenting er endret.", "Nothing has been changed.")}
          </span>
          <Button onClick={() => setOpen(true)}>{t("Se gjennom", "Review")}</Button>
        </div>
      )}
      {open && <ReviewDialog {...props} items={items} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReviewDialog({ client, t, locale, money, personName, groupName, periodLabel, onDecided, items, onClose }: Props & { items: ReviewItem[]; onClose: () => void }) {
  const [itemId, setItemId] = useState("");
  const [action, setAction] = useState<ReviewAction | "">("");
  const [preview, setPreview] = useState<ReviewPreview>();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Who can have a share, once the server has said that the records of that month cannot tell. */
  const [ask, setAsk] = useState<{ reason: string; people: Array<{ participantId: string; displayName: string; isMember: boolean }> }>();
  const [parts, setParts] = useState<Record<string, string>>({});
  const item = items.find((entry) => entry.id === itemId);

  const choose = (id: string) => { setItemId(id); setAction(""); setAsk(undefined); setParts({}); setPreview(undefined); setReason(""); setError(""); };
  const line = (label: ReactNode, value: string) => <div className="line"><span>{label}</span><strong>{value}</strong></div>;

  const title = (entry: ReviewItem) => {
    const month = entry.periodKey ? ` · ${periodLabel(entry.periodKey)}` : "";
    if (entry.kind === "MISSING_BILL") return `${t("Manglende regning", "Missing bill")}: ${entry.name}${month}`;
    if (entry.kind === "DUPLICATE_BILLS") return `${t("Flere like regninger", "Several bills for the same month")}: ${entry.name}${month}`;
    if (entry.kind === "COVER") return `${t("Dekning som ikke er med i saldoen", "Cover not in the balances")}: ${personName(entry.coveredByParticipantId!)} ${t("for", "for")} ${personName(entry.coveredForParticipantId!)}${month}`;
    return `${t("Låneplan", "Loan plan")}: ${entry.name}`;
  };
  const doubt = (code: string) => ({
    SIMILAR_BILL_EXISTS: t("Det finnes en lignende regning i samme måned.", "There is a similar bill in the same month."),
    SOURCE_CHANGED: t("Malen er endret siden, så måneden kan være utelatt med vilje.", "The template was changed since, so the month may have been left out on purpose."),
    SOURCE_NOT_ACTIVE: t("Malen eller lånet er ikke lenger aktivt.", "The template or loan is no longer active."),
    IN_LATER_SCHEDULE: t("En senere låneplan inneholder dette avdraget. Resten av lånet planlegges på nytt.", "A later loan plan includes this principal. The rest of the loan is planned again."),
  } as Record<string, string>)[code] ?? code;
  const issue = ({ code, periodKey, amountMinor, months }: ReviewItem["issues"][number]) => {
    const amount = amountMinor === null ? "" : money(amountMinor);
    const month = periodKey ? periodLabel(periodKey) : "";
    return ({
      ENDS_WITH_BALANCE: t(`Planen betaler ikke hele lånet. ${amount} står igjen til slutt.`, `The plan does not repay the whole loan. ${amount} is left at the end.`),
      PAYS_TOO_MUCH: t(`Planen betaler ${amount} mer enn det som skyldes.`, `The plan repays ${amount} more than is owed.`),
      MONTHS_NOT_SCHEDULED: t(`${months} måned(er) fra ${month} mangler i planen.`, `${months} month(s) from ${month} are missing from the plan.`),
      TERM_EXTENDED: t(`En endring gjorde lånet ${months} måned(er) lengre.`, `A change made the loan ${months} month(s) longer.`),
      INTEREST_NOT_ADDED: t(`Utsatte renter for ${month}, ${amount}, er ikke lagt til gjelden.`, `Deferred interest for ${month}, ${amount}, was not added to the debt.`),
      STARTED_BEFORE_REGISTRATION: t(`Planen har ${months} termin(er) fra før lånet ble registrert, med ${amount} i avdrag.`, `The plan has ${months} installment(s) from before the loan was entered, with ${amount} in principal.`),
      ACTIVE_WITHOUT_BALANCE: t("Lånet er nedbetalt, men står som aktivt.", "The loan is repaid, but is still active."),
    } as Record<string, string>)[code] ?? code;
  };
  const actionLabel = (entry: ReviewItem, value: ReviewAction) => ({
    RECORD: t("Registrer regningen i den åpne måneden", "Record the bill in the open month"),
    REPLAN: t("Planlegg resten av lånet på nytt", "Plan the rest of the loan again"),
    REPLAN_FORMER_END: `${t("Planlegg på nytt med siste termin i", "Plan again with the last installment in")} ${entry.formerLastPeriodKey ? periodLabel(entry.formerLastPeriodKey) : ""}`,
    ADJUST: t("Rett gruppesaldoene i den åpne måneden", "Correct the group balances in the open month"),
    DISMISS: t("La det være som det er", "Leave it as it is"),
  })[value];

  const unknownShares = (code: string) => ({
    RULE_UNKNOWN: t("Regelen som gjaldt, er ikke registrert.", "The rule in force is not recorded."),
    MEMBERS_UNKNOWN: t("Hvem som var medlemmer da, går ikke fram av historikken.", "The history does not show who the members were."),
    SALARY_UNKNOWN: t("Regelen deler etter lønn, og lønnen var ikke registrert da.", "The rule shares by income, and the income was not recorded then."),
    CHANGED_THAT_MONTH: t("Regelen eller medlemmene ble endret den måneden.", "The rule or the members changed that month."),
    DIFFERS_FROM_STATEMENT: t("En annen regning i den avsluttede måneden ble delt på en annen måte.", "Another bill in the closed month was shared differently."),
  } as Record<string, string>)[code] ?? "";
  const entered = (ask?.people ?? []).map(({ participantId }) => ({ participantId, parts: (parts[participantId] ?? "").trim() || "0" }));
  const shares: ReviewShare[] | undefined = ask && entered.every((entry) => /^\d{1,6}$/.test(entry.parts)) && entered.some((entry) => Number(entry.parts) > 0)
    ? entered.map((entry) => ({ ...entry, parts: Number(entry.parts) })).filter((entry) => entry.parts > 0) : undefined;

  const review = async () => {
    if (!item || !action || busy) return;
    if (ask && !shares) return setError(t("Oppgi andelene som hele tall. Minst én må være større enn 0.", "Enter the shares as whole numbers. At least one must be above 0."));
    setBusy(true); setError("");
    try {
      setPreview(await client.previewRecordReview(item.id, action, shares));
    } catch (err) {
      if (err instanceof ApiError && err.code === "SHARES_DECISION_REQUIRED") {
        setAsk({ reason: String(err.details?.reason ?? ""), people: (err.details?.participants ?? []) as NonNullable<typeof ask>["people"] });
      }
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };
  const approve = async () => {
    if (!preview || busy) return;
    if (reason.trim().length < 5) return setError(t("Oppgi en begrunnelse på minst 5 tegn.", "Give a reason of at least 5 characters."));
    setBusy(true); setError("");
    try {
      await client.decideRecordReview({ itemId: preview.itemId, action: preview.action, fingerprint: preview.fingerprint, reason: reason.trim(), ...(shares ? { shares } : {}) });
      choose("");
      onDecided();
    } catch (err) {
      // Whatever happened, the figures on screen may no longer hold.
      setPreview(undefined);
      setError(errorMessage(err, t));
      onDecided();
    } finally {
      setBusy(false);
    }
  };

  const loanLines = (before: ReviewLoanFigures, after: ReviewLoanFigures) => {
    const change = (label: string, show: (row: ReviewLoanFigures) => string) => line(label, show(before) === show(after) ? show(after) : `${show(before)} → ${show(after)}`);
    return (
      <>
        {change(t("Restgjeld", "Balance"), (row) => money(row.balanceMinor))}
        {change(t("Terminer etter denne måneden", "Installments after this month"), (row) => String(row.installmentsAhead))}
        {change(t("Neste termin", "Next installment"), (row) => row.nextInstallmentMinor === null ? "–" : money(row.nextInstallmentMinor))}
        {change(t("Siste termin", "Last installment"), (row) => row.lastPeriodKey ? periodLabel(row.lastPeriodKey) : "–")}
        {change(t("Gjenstår å betale etter denne måneden", "Left to pay after this month"), (row) => money(row.plannedTotalMinor))}
      </>
    );
  };

  return (
    <Dialog title={t("Tidligere registreringer", "Earlier records")} layout="form" closeLabel={t("Lukk", "Close")} onClose={onClose}>
      <form className="registration-form" noValidate onSubmit={(event) => { event.preventDefault(); void review(); }}>
        <div className="registration-fields">
          <p className="muted form-wide">
            {t("Kost fant registreringer som kan være feil. Velg én om gangen. Avsluttede måneder endres ikke.",
              "Kost found records that may be wrong. Choose one at a time. Closed months are not changed.")}
          </p>
          <div className="form-wide"><Field label={t("Registrering", "Record")}>
            <Select label={t("Registrering", "Record")} value={itemId} onChange={choose}
              options={[{ value: "", label: t("Velg…", "Choose…") }, ...items.map((entry) => ({ value: entry.id, label: title(entry) }))]} />
          </Field></div>
          {item && (
            <>
              <section className="form-wide" aria-label={t("Funn", "Finding")}>
                <p><strong>{title(item)}</strong></p>
                {line(t("Gruppe", "Group"), groupName(item.groupId))}
                {line(t("Vurdering", "Assessment"), item.certainty === "CONFIRMED" ? t("Sikker feil", "Confirmed mistake") : t("Mulig feil", "Possible mistake"))}
                {item.kind === "MISSING_BILL" && line(t("Skulle vært", "Should have been"), item.expectedMinor === null ? t("Ukjent beløp", "Unknown amount") : money(item.expectedMinor))}
                {item.kind === "MISSING_BILL" && line(t("Er registrert", "Is recorded"), money(0))}
                {item.kind === "COVER" && line(t("Beløp", "Amount"), money(item.expectedMinor ?? 0))}
                {item.count !== null && line(t("Antall regninger", "Number of bills"), String(item.count))}
                {item.issues.map((entry) => <p key={entry.code + entry.periodKey}>{issue(entry)}</p>)}
                {item.doubts.map((code) => <p className="muted" key={code}>{doubt(code)}</p>)}
                {item.kind === "DUPLICATE_BILLS" && <p className="muted">{t("Kanseller en av regningene om den er feil.", "Cancel one of the bills if it is wrong.")}</p>}
              </section>
              <div className="form-wide"><Field label={t("Hva skal gjøres?", "What should be done?")}>
                <Select label={t("Hva skal gjøres?", "What should be done?")} value={action}
                  onChange={(value) => { setAction(value as ReviewAction | ""); setAsk(undefined); setParts({}); setPreview(undefined); setError(""); }}
                  options={[{ value: "", label: t("Velg…", "Choose…") }, ...item.actions.map((value) => ({ value, label: actionLabel(item, value) }))]} />
              </Field></div>
            </>
          )}
          {item && ask && (
            <fieldset className="form-wide stack">
              <legend>{t("Hvordan skal regningen deles?", "How should the bill be shared?")}</legend>
              <p className="muted">
                {unknownShares(ask.reason)}{" "}
                {t("Skriv deler, for eksempel 1 og 1 for likt eller 60 og 40 for prosent. Valget merkes som manuelt.",
                  "Enter parts, for example 1 and 1 for equal shares or 60 and 40 for percent. The choice is marked as manual.")}
              </p>
              {ask.people.map((entry) => {
                const label = entry.displayName + (entry.isMember ? "" : ` (${t("tidligere medlem", "former member")})`);
                return (
                  <Field key={entry.participantId} label={label}>
                    <Input aria-label={label} inputMode="numeric" maxLength={6} value={parts[entry.participantId] ?? ""}
                      onChange={(event) => { setParts({ ...parts, [entry.participantId]: event.target.value }); setPreview(undefined); setError(""); }} />
                  </Field>
                );
              })}
            </fieldset>
          )}
          {item && preview && (
            <>
              <section className="form-wide" aria-label={t("Kontroll før lagring", "Review before saving")}>
                <h3>{t("Kontroll før lagring", "Review before saving")}</h3>
                {preview.action === "DISMISS" && <p>{t("Ingen tall endres. Registreringen vises ikke her igjen.", "No figures change. The record is not shown here again.")}</p>}
                {preview.outcome.bookedInPeriodKey && line(t("Føres i", "Recorded in"), periodLabel(preview.outcome.bookedInPeriodKey))}
                {preview.outcome.bill && (
                  <>
                    {line(preview.outcome.bill.name, money(preview.outcome.bill.amountMinor) + (preview.outcome.bill.isEstimate ? ` (${t("anslått", "estimated")})` : ""))}
                    {line(t("Forfall", "Due date"), formatLocalizedDate(preview.outcome.bill.dueDate, locale))}
                    {preview.outcome.bill.originalPeriodKey && line(t("Gjelder", "Belongs to"), periodLabel(preview.outcome.bill.originalPeriodKey))}
                    {preview.outcome.bill.allocationBasis && line(t("Fordeling", "Allocation"), preview.outcome.bill.allocationBasis === "MANUAL"
                      ? t("Valgt manuelt", "Chosen by hand")
                      : `${t("Regelen som gjaldt da", "The rule in force then")}${preview.outcome.bill.allocationRuleName ? `: ${preview.outcome.bill.allocationRuleName}` : ""}`)}
                    {preview.outcome.bill.shares.map((share) => <div key={share.participantId}>{line(`${t("Andel", "Share")}: ${share.name ?? personName(share.participantId)}`, money(share.shareMinor))}</div>)}
                  </>
                )}
                {preview.outcome.loan && loanLines(preview.outcome.loan.before, preview.outcome.loan.after)}
                {preview.outcome.adjustments?.map((row) => (
                  <div key={row.participantId}>{line(`${t("Saldo", "Balance")}: ${personName(row.participantId)}`, `${money(row.previousBalanceMinor)} → ${money(row.newBalanceMinor)}`)}</div>
                ))}
              </section>
              <div className="form-wide"><Field label={t("Begrunnelse", "Reason")}>
                <Input aria-label={t("Begrunnelse", "Reason")} maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); setError(""); }} />
              </Field></div>
            </>
          )}
          {!items.length && <p className="form-wide" role="status">{t("Alt er gjennomgått.", "Everything has been reviewed.")}</p>}
          {error && <p role="alert" className="negative form-wide">{error}</p>}
        </div>
        <div className="form-actions">
          <Button tone="ghost" type="button" disabled={busy} onClick={onClose}>{t("Lukk", "Close")}</Button>
          {preview ? (
            <Button key="approve" type="button" tone="primary" disabled={busy} onClick={() => void approve()}>{t("Godkjenn", "Approve")}</Button>
          ) : (
            <Button key="review" type="submit" tone="primary" disabled={busy || !action}>{t("Kontroller", "Review")}</Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
