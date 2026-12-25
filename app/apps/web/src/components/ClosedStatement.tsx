import { useEffect, useState } from "react";
import { Card, Select } from "@kost/ui";
import { errorMessage } from "../api/error-messages";
import type { PeriodStatement, RealBackendClient } from "../api/real-adapter";

/** The figures stored when the month was closed, as the server lets this reader see them. */
export function ClosedStatement({ client, periodKey, t, money, personName, dateTime }: {
  client: RealBackendClient;
  periodKey: string;
  t: (nb: string, en: string) => string;
  money: (minor: number) => string;
  personName: (id: string) => string;
  dateTime: (iso: string) => string;
}) {
  const [statement, setStatement] = useState<PeriodStatement>();
  const [failure, setFailure] = useState<unknown>();
  const [chosen, setChosen] = useState<number>();

  useEffect(() => {
    let current = true;
    setStatement(undefined);
    setFailure(undefined);
    setChosen(undefined);
    client.getPeriodStatement(periodKey).then(
      (loaded) => { if (current) setStatement(loaded); },
      (err: unknown) => { if (current) setFailure(err); },
    );
    return () => { current = false; };
  }, [client, periodKey]);

  const revision = statement?.revisions.find((r) => r.number === chosen) ?? statement?.revisions[0];
  const line = (label: string, value: string) => (
    <div className="line"><span>{label}</span><strong>{value}</strong></div>
  );
  return (
    <Card className="closed-statement">
      <div className="section-head">
        <h2>{t("Avsluttet regnskap", "Closed statement")}</h2>
        {statement && statement.revisions.length > 1 && (
          <Select label={t("Revisjon", "Revision")} value={String(revision?.number)}
            options={statement.revisions.map((r) => ({ value: String(r.number), label: `${t("Revisjon", "Revision")} ${r.number}` }))}
            onChange={(value) => setChosen(Number(value))} />
        )}
      </div>
      {failure !== undefined && <p role="alert" className="negative">{errorMessage(failure, t)}</p>}
      {failure === undefined && !statement && <p className="muted" role="status">{t("Henter…", "Loading…")}</p>}
      {revision && (
        <>
          <p className="muted">
            {t("Revisjon", "Revision")} {revision.number} · {revision.closedBy} · {dateTime(revision.closedAt)}
            {revision.note && ` · ${revision.note}`}
          </p>
          {revision.groups.map((group) => (
            <section key={group.id} aria-label={group.name}>
              <h3>{group.name}</h3>
              {line(t("Utgifter", "Expenses"), money(group.expensesMinor))}
              {line(t("Betalt", "Paid"), money(group.paidMinor))}
              {line(t("Innbetalt", "Contributed"), money(group.contributionsMinor))}
              {group.participants.map((p) => (
                <div className="line" key={p.id}>
                  <span>{personName(p.id)} · {t("andel", "share")} {money(p.shareMinor)}</span>
                  <strong>{money(p.closingBalanceMinor)}</strong>
                </div>
              ))}
            </section>
          ))}
        </>
      )}
      {statement && statement.corrections.length > 0 && (
        <section aria-label={t("Korreksjoner", "Corrections")}>
          <h3>{t("Korreksjoner etter avslutning", "Corrections after closing")}</h3>
          {statement.corrections.map((c) => (
            <div className="line" key={c.id}>
              <span>{c.description}</span>
              <strong>{money(c.deltaMinor)}</strong>
            </div>
          ))}
        </section>
      )}
    </Card>
  );
}
