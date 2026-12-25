import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Button, CurrencyInput, DateField, Dialog, Field, Input, Select,
  formatLocalizedDate, formatMoneyInputValue, parseMoneyInput, type UiLocale,
} from "@kost/ui";
import { ApiError, randomIdempotencyKey } from "../api/http-client";
import { errorMessage } from "../api/error-messages";
import type { CorrectableTransaction, CorrectionPreview, RealBackendClient } from "../api/real-adapter";

type Translate = (nb: string, en: string) => string;

/**
 * Corrects one recorded payment or settlement. Every figure shown in the review
 * comes from the server, and nothing is saved until that review is confirmed.
 */
export function TransactionCorrectionDialog({
  client, t, locale, currency, money, personName, periodLabel,
  periods, initialPeriod, transactionId, onClose, onCorrected,
}: {
  client: RealBackendClient;
  t: Translate;
  locale: UiLocale;
  currency: string;
  money: (minor: number) => string;
  personName: (id: string) => string;
  periodLabel: (periodKey: string) => string;
  periods: Array<{ id: string; open: boolean }>;
  initialPeriod: string;
  /** Set when started from a transaction; otherwise the user picks one. */
  transactionId?: string;
  onClose: () => void;
  onCorrected: (appliedToPeriod: string | null) => void;
}) {
  const [periodKey, setPeriodKey] = useState(initialPeriod);
  const [items, setItems] = useState<CorrectableTransaction[]>();
  const [selectedId, setSelectedId] = useState(transactionId);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [principal, setPrincipal] = useState("");
  const [needsPrincipal, setNeedsPrincipal] = useState(false);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<CorrectionPreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  // One key per reviewed correction, so that retrying a lost response cannot post twice.
  const intent = useRef(randomIdempotencyKey());

  useEffect(() => {
    let current = true;
    setItems(undefined);
    client.listCorrectableTransactions(periodKey).then(
      (loaded) => { if (current) setItems(loaded); },
      (err: unknown) => { if (current) setError(errorMessage(err, t)); },
    );
    return () => { current = false; };
    // `t` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, periodKey, reload]);

  const selected = items?.find((item) => item.id === selectedId);
  // The fields are filled once per chosen transaction. A reload must not replace what was typed.
  const filledFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!selected || filledFor.current === selected.id) return;
    filledFor.current = selected.id;
    setAmount(formatMoneyInputValue(selected.currentAmountMinor, locale));
    setDate(selected.date);
  }, [selected, locale]);

  const changed = () => {
    setPreview(undefined);
    setError("");
    intent.current = randomIdempotencyKey();
  };
  const open = periods.find((p) => p.id === periodKey)?.open === true;
  const kind = (type: CorrectableTransaction["type"]) =>
    type === "PAYMENT" ? t("Betaling", "Payment") : t("Oppgjør", "Settlement");

  const request = () => {
    const correctedMinor = parseMoneyInput(amount, locale);
    const principalMinor = principal.trim() ? parseMoneyInput(principal, locale) : undefined;
    if (!amount.trim() || !Number.isSafeInteger(correctedMinor) ||
        (principalMinor !== undefined && !Number.isSafeInteger(principalMinor))) {
      setError(t("Oppgi et gyldig beløp.", "Enter a valid amount."));
      return null;
    }
    return {
      type: selected!.type,
      transactionId: selected!.id,
      correctedMinor,
      correctedDate: selected!.type === "PAYMENT" && open && date !== selected!.date ? date : undefined,
      principalMinor,
    };
  };

  const review = async (event: FormEvent) => {
    event.preventDefault();
    const input = request();
    if (!input || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await client.previewTransactionCorrection(input);
      setPreview(result);
      if (result.loanInstallment) setNeedsPrincipal(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "PARTIAL_LOAN_PRINCIPAL_REQUIRED") setNeedsPrincipal(true);
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    const input = request();
    if (!input || !preview || busy) return;
    if (reason.trim().length < 5) {
      setError(t("Oppgi en begrunnelse på minst 5 tegn.", "Give a reason of at least 5 characters."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const applied = await client.applyTransactionCorrection({
        ...input,
        expectedCurrentMinor: preview.currentAmountMinor,
        reason: reason.trim(),
        idempotencyKey: intent.current,
      });
      onCorrected(applied.appliedToPeriod);
    } catch (err) {
      if (err instanceof ApiError && err.code === "TRANSACTION_CHANGED") {
        // Keep the entered values and reason; show the new current amount and require another review.
        setPreview(undefined);
        intent.current = randomIdempotencyKey();
        setReload((n) => n + 1);
      }
      setError(errorMessage(err, t));
      setBusy(false);
    }
  };

  const effect = (item: CorrectionPreview["effects"][number]) => {
    switch (item.code) {
      case "PEER_SETTLEMENT":
        return `${t("Oppgjort mellom", "Settled between")} ${personName(item.fromParticipantId!)} → ${personName(item.toParticipantId!)}`;
      case "GROUP_PAID_TOTAL":
        return t("Gruppens betalte sum", "Group's paid total");
      case "CONTRIBUTION":
        return `${t("Innbetaling fra", "Contribution from")} ${personName(item.participantId!)}`;
      default:
        return t("Betalt avdrag på lånet", "Principal paid on the loan");
    }
  };
  const signed = (minor: number) => (minor > 0 ? "+" : "") + money(minor);
  const line = (label: string, value: string) => (
    <div className="line"><span>{label}</span><strong>{value}</strong></div>
  );

  return (
    <Dialog title={t("Korriger transaksjon", "Correct transaction")} layout="form"
      closeLabel={t("Lukk", "Close")} onClose={onClose}>
      <form className="registration-form" onSubmit={review} noValidate>
        <div className="registration-fields">
        {!transactionId && (
          <>
            <div className="form-wide"><Field label={t("Måned", "Month")}>
              <Select label={t("Måned", "Month")} value={periodKey}
                options={periods.map((p) => ({ value: p.id, label: periodLabel(p.id) }))}
                onChange={(value) => { setPeriodKey(value); setSelectedId(undefined); filledFor.current = undefined; changed(); }} />
            </Field></div>
            {items && items.length === 0 && (
              <p className="muted form-wide">{t("Ingen betalinger eller oppgjør i denne måneden.", "No payments or settlements in this month.")}</p>
            )}
            {items && items.length > 0 && (
              <div className="form-wide"><Field label={t("Transaksjon", "Transaction")}>
                <Select label={t("Transaksjon", "Transaction")} value={selectedId ?? ""}
                  options={[
                    { value: "", label: t("Velg…", "Choose…") },
                    ...items.map((item) => ({
                      value: item.id,
                      label: `${kind(item.type)} · ${item.label} · ${money(item.currentAmountMinor)} · ${formatLocalizedDate(item.date, locale)}`,
                    })),
                  ]}
                  onChange={(value) => { setSelectedId(value || undefined); filledFor.current = undefined; setPrincipal(""); setNeedsPrincipal(false); changed(); }} />
              </Field></div>
            )}
          </>
        )}
        {!items && !error && <p className="muted form-wide" role="status">{t("Henter…", "Loading…")}</p>}
        {selected && (
          <>
            <section className="form-wide" aria-label={t("Opprinnelig transaksjon", "Original transaction")}>
              <p><strong>{kind(selected.type)} · {selected.label}</strong></p>
              {line(t("Registrert beløp", "Recorded amount"), money(selected.originalAmountMinor))}
              {selected.currentAmountMinor !== selected.originalAmountMinor &&
                line(t("Gjeldende etter korreksjon", "Current after correction"), money(selected.currentAmountMinor))}
              {line(t("Dato", "Date"), formatLocalizedDate(selected.date, locale))}
              {line(t("Måned", "Month"), periodLabel(periodKey))}
            </section>
            <Field label={t("Korrigert beløp", "Corrected amount")}>
              <CurrencyInput aria-label={t("Korrigert beløp", "Corrected amount")} currency={currency} locale={locale}
                value={amount} onChange={(value) => { setAmount(value); changed(); }} />
            </Field>
            {selected.type === "PAYMENT" && open && (
              <Field label={t("Korrigert dato", "Corrected date")}>
                <DateField label={t("Korrigert dato", "Corrected date")} locale={locale} value={date}
                  onChange={(value) => { setDate(value); changed(); }} />
              </Field>
            )}
            {needsPrincipal && (
              <Field label={t("Avdragsdel av korrigert beløp", "Principal part of corrected amount")}>
                <CurrencyInput aria-label={t("Avdragsdel av korrigert beløp", "Principal part of corrected amount")}
                  currency={currency} locale={locale} value={principal}
                  onChange={(value) => { setPrincipal(value); changed(); }} />
              </Field>
            )}
            <div className="form-wide"><Field label={t("Begrunnelse", "Reason")}>
              <Input aria-label={t("Begrunnelse", "Reason")} value={reason}
                onChange={(e) => { setReason(e.target.value); setError(""); }} />
            </Field></div>
            {preview && (
              <section className="form-wide" aria-label={t("Kontroll før lagring", "Review before saving")}>
                <h3>{t("Kontroll før lagring", "Review before saving")}</h3>
                {line(t("Gjeldende beløp", "Current amount"), money(preview.currentAmountMinor))}
                {line(t("Korrigert beløp", "Corrected amount"), money(preview.correctedAmountMinor))}
                {line(t("Differanse", "Difference"), signed(preview.differenceMinor))}
                {preview.correctedDate !== preview.originalDate &&
                  line(t("Ny dato", "New date"), formatLocalizedDate(preview.correctedDate, locale))}
                {line(t("Føres i", "Recorded in"), periodLabel(preview.affectedPeriodKey))}
                {preview.effects.map((item) => (
                  <div className="line" key={item.code}>
                    <span>{effect(item)}</span><strong>{signed(item.deltaMinor)}</strong>
                  </div>
                ))}
                <p className="muted">{preview.mode === "REPLACE"
                  ? t("Den opprinnelige betalingen reverseres og erstattes. Begge beholdes i historikken.",
                      "The original payment is reversed and replaced. Both are kept in the history.")
                  : t("Den opprinnelige registreringen og avsluttede måneder endres ikke.",
                      "The original record and closed months are not changed.")}</p>
              </section>
            )}
          </>
        )}
        {error && <p role="alert" className="negative form-wide">{error}</p>}
        </div>
        <div className="form-actions">
          <Button tone="ghost" type="button" disabled={busy} onClick={onClose}>{t("Avbryt", "Cancel")}</Button>
          {/* Any change discards the review, so only the next step is offered. */}
          {preview ? (
            <Button key="record" type="button" tone="primary" disabled={busy} onClick={() => void confirm()}>
              {t("Registrer korreksjon", "Record correction")}
            </Button>
          ) : (
            <Button key="review" type="submit" tone="primary" disabled={busy || !selected}>
              {t("Kontroller", "Review")}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
