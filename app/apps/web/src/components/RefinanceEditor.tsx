import { useRef, useState, type FormEvent } from "react";
import { Button, Card, Field, Input, parseDecimalInput, parseMoneyInput, type UiLocale } from "@kost/ui";
import type { Group, Loan } from "@kost/contracts";
import type { RealBackendClient } from "../api/real-adapter";
import { randomIdempotencyKey } from "../api/http-client";

interface Preview {
  newLoanPrincipalMinor: string;
  participantTotals: { participantId: string; resultingPercentBps: number }[];
}

export function RefinanceEditor({ client, group, loans, person, today, locale, t, onSaved }: {
  client: RealBackendClient;
  group: Group;
  loans: Loan[];
  person: (id: string) => string;
  today: string;
  locale: UiLocale;
  t: (nb: string, en: string) => string;
  onSaved: () => Promise<void>;
}) {
  const candidates = loans.filter(loan => loan.active && loan.group === group.id && loan.balance > 0);
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<{ preview: Preview; request: object; key: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const submitting = useRef(false);
  const invalidate = () => { setReview(undefined); setError(""); };
  const showError = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));

  const preview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || saved) return;
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "");
    const bps = (input: string) => Math.round(parseDecimalInput(input, locale) * 100);
    const oldDebts = candidates.filter(loan => selected.includes(loan.id)).map(loan => ({
      label: loan.name, oldLoanId: loan.id, amountMinor: String(loan.balance),
      ownershipBps: Object.fromEntries(group.members.map(id => [id, bps(value("share:" + loan.id + ":" + id) || "0")])),
    }));
    const fee = parseMoneyInput(value("fee") || "0", locale);
    if (!oldDebts.length || !Number.isSafeInteger(fee) || fee < 0 || oldDebts.some(debt =>
      Object.values(debt.ownershipBps).some(share => !Number.isSafeInteger(share) || share < 0) ||
      Object.values(debt.ownershipBps).reduce((sum, share) => sum + share, 0) !== 10_000)) {
      setError(t("Velg lån og fordel hvert lån nøyaktig 100 %.", "Select loans and assign exactly 100% of each loan."));
      return;
    }
    const basis = { oldDebts, feeMinor: String(fee), feeAllocationMode: "RESULTING_SPLIT" };
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await client.http.request<Preview>("POST", "/loans/refinance/preview", { body: basis });
      setReview({
        preview: result, key: randomIdempotencyKey(),
        request: { ...basis, newLoanName: value("name").trim(), groupId: group.id,
          repaymentModel: value("model"), nominalRateBps: bps(value("rate")),
          remainingMonths: Number(value("months")), startDate: value("start"),
          dueDay: Number(value("day")), closeOldLoans: fields.has("close") },
      });
    } catch (reason) { showError(reason); }
    finally { submitting.current = false; setBusy(false); }
  };

  const execute = async () => {
    if (!review || submitting.current || saved) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await client.http.request("POST", "/loans/refinance", { body: { ...review.request, idempotencyKey: review.key } });
      setSaved(true);
      try { await onSaved(); }
      catch { setError(t("Lånet er lagret. Last inn siden på nytt.", "Loan saved. Reload to see it.")); }
    } catch (reason) { showError(reason); }
    finally { submitting.current = false; setBusy(false); }
  };

  return (
    <Card className="profile-card">
      <h2>{t("Refinansiering", "Refinancing")}</h2>
      {!candidates.length && <p>{t("Ingen aktive lån i valgt gruppe.", "No active loans in the selected group.")}</p>}
      <form className="stack" onSubmit={event => void preview(event)} onChange={invalidate}>
        <fieldset disabled={busy || saved} className="stack">
          <legend>{t("Nytt lån og fordeling", "New loan and allocation")}</legend>
          <Field label={t("Navn", "Name")}><Input name="name" required minLength={2} /></Field>
          <Field label={t("Lånetype", "Repayment model")}>
            <select name="model" className="input">
              <option value="ANNUITY">{t("Annuitet", "Annuity")}</option>
              <option value="SERIAL">{t("Serie", "Serial")}</option>
              <option value="INTEREST_FREE">{t("Rentefritt", "Interest free")}</option>
            </select>
          </Field>
          <Field label={t("Nominell rente (%)", "Nominal interest (%)")}><Input name="rate" inputMode="decimal" required /></Field>
          <Field label={t("Måneder", "Months")}><Input name="months" type="number" min={1} max={600} required /></Field>
          <Field label={t("Startdato", "Start date")}><Input name="start" type="date" defaultValue={today} required /></Field>
          <Field label={t("Forfallsdag", "Due day")}><Input name="day" type="number" min={1} max={31} defaultValue={15} required /></Field>
          <Field label={t("Refinansieringsgebyr", "Refinancing fee")}><Input name="fee" inputMode="decimal" /></Field>
          {candidates.map(loan => (
            <div key={loan.id} className="stack">
              <label><input type="checkbox" checked={selected.includes(loan.id)} onChange={event => {
                setSelected(current => event.target.checked ? [...current, loan.id] : current.filter(id => id !== loan.id));
              }} /> {loan.name}</label>
              {selected.includes(loan.id) && group.members.map(id => (
                <Field key={id} label={person(id) + " (%)"}>
                  <Input name={"share:" + loan.id + ":" + id} inputMode="decimal" />
                </Field>
              ))}
            </div>
          ))}
          <label><input name="close" type="checkbox" /> {t("Avslutt valgte gamle lån", "Close the selected old loans")}</label>
          <Button type="submit" disabled={!candidates.length}>{t("Forhåndsvis", "Preview")}</Button>
        </fieldset>
        {review && <div className="stack" aria-live="polite">
          <p>{t("Ny hovedstol (minste enhet)", "New principal (minor units)")}: {review.preview.newLoanPrincipalMinor}</p>
          {review.preview.participantTotals.map(share => <p key={share.participantId}>
            {person(share.participantId)}: {(share.resultingPercentBps / 100).toLocaleString(locale)}%
          </p>)}
          <Button type="button" tone="primary" disabled={busy || saved} onClick={() => void execute()}>{t("Bekreft refinansiering", "Confirm refinancing")}</Button>
        </div>}
        {saved && <p role="status">{t("Refinansiering lagret.", "Refinancing saved.")}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </Card>
  );
}
