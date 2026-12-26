import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@kost/ui";
import type { RecordedOperation } from "@kost/contracts";
import type { RealBackendClient } from "../api/real-adapter";
import type { PendingOperation } from "../api/pending-operations";

const NAMES: Record<RecordedOperation, [nb: string, en: string]> = {
  "create-expense": ["Ny utgift", "New expense"],
  "duplicate-expense": ["Kopiert utgift", "Duplicated expense"],
  "template-from-expense": ["Mal fra utgift", "Template from expense"],
  "create-template": ["Ny fast utgift", "New recurring expense"],
  "create-subscription": ["Nytt abonnement", "New subscription"],
  "subscription-price-version": ["Ny abonnementspris", "New subscription price"],
  "expense-payment": ["Betaling", "Payment"],
  contribution: ["Innskudd", "Contribution"],
  "coverage-attribution": ["Dekning for en annen", "Coverage for another person"],
  settlement: ["Oppgjør", "Settlement"],
  "balance-adjustment": ["Saldojustering", "Balance adjustment"],
  "repayment-plan": ["Nedbetalingsplan", "Repayment plan"],
  "transaction-correction": ["Korreksjon av transaksjon", "Transaction correction"],
  "period-correction": ["Korreksjon av lukket måned", "Closed month correction"],
  "create-loan": ["Nytt lån", "New loan"],
  refinance: ["Refinansiering", "Refinancing"],
  "loan-rate-change": ["Renteendring", "Rate change"],
  "loan-deferral": ["Avdragsfrihet", "Payment deferral"],
  recordExtraRepayment: ["Ekstra nedbetaling", "Extra repayment"],
  "loan-reconcile": ["Avstemming av lån", "Loan reconciliation"],
  "create-card": ["Nytt kredittkort", "New credit card"],
  "credit-card-invoice": ["Kredittkortfaktura", "Card invoice"],
  repayCreditCardCarriedDebt: ["Nedbetaling av kortgjeld", "Card debt repayment"],
  "create-private-loan": ["Nytt privat lån", "New private loan"],
  recordPrivateLoanRepayment: ["Tilbakebetaling av privat lån", "Private loan repayment"],
};

interface Checked extends PendingOperation {
  recorded?: boolean;
  operation?: string;
}

/**
 * PD-21: says what happened to saves that got no answer. It only asks; nothing is
 * ever sent again from here.
 */
export function UnconfirmedSaves({ client, check, locale, onRecorded, t }: {
  client: RealBackendClient;
  /** Changes when there may be something new to look up. */
  check: number;
  locale: string;
  onRecorded: () => void;
  t: (nb: string, en: string) => string;
}) {
  const [rows, setRows] = useState<Checked[]>([]);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    void (async () => {
      const pending = await client.http.operations.unresolved();
      if (!current) return;
      if (!pending.length) { setRows([]); setFailed(false); return; }
      try {
        const answers = await client.resolveOperations(pending.map((row) => row.key));
        if (!current) return;
        const checked = pending.map((row) => {
          const answer = answers.find((item) => item.key === row.key);
          return { ...row, recorded: answer && answer.status === "RECORDED", operation: answer?.operation };
        });
        setRows(checked);
        setFailed(false);
        if (checked.some((row) => row.recorded)) onRecorded();
      } catch {
        if (current) { setRows(pending); setFailed(true); }
      }
    })();
    return () => { current = false; };
    // onRecorded and t change on every render; only a new reason to look should ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, check, retry]);

  if (!rows.length) return null;
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const name = (operation?: string) =>
    operation && operation in NAMES ? t(...NAMES[operation as RecordedOperation]) : t("Lagring", "Save");
  return (
    <div className="unavailable-parts" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      {failed ? (
        <>
          <p>{t("Kost vet ikke om en tidligere lagring gikk gjennom. Sjekk listen før du legger det inn på nytt.",
            "Kost does not know whether an earlier save went through. Check the list before entering it again.")}</p>
          <Button tone="secondary" onClick={() => setRetry((n) => n + 1)}>{t("Sjekk igjen", "Check again")}</Button>
        </>
      ) : (
        <>
          <div>
            <p>{t("Disse lagringene fikk ikke svar tidligere. Ingenting er sendt på nytt.",
              "These saves got no answer earlier. Nothing has been sent again.")}</p>
            <ul>
              {rows.map((row) => (
                <li key={row.key}>
                  {when.format(row.at)}: {row.recorded
                    ? `${name(row.operation)} – ${t("er registrert. Ikke legg det inn på nytt.", "was recorded. Do not enter it again.")}`
                    : t("ble ikke registrert. Legg det inn på nytt hvis du fortsatt vil.", "was not recorded. Enter it again if you still want it.")}
                </li>
              ))}
            </ul>
          </div>
          <Button tone="secondary" onClick={() => {
            client.http.operations.forget(rows.map((row) => row.key));
            setRows([]);
          }}>{t("Lukk", "Dismiss")}</Button>
        </>
      )}
    </div>
  );
}
