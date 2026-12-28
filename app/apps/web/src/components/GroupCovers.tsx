import { useEffect, useState } from "react";
import { Button } from "@kost/ui";
import type { RealBackendClient } from "../api/real-adapter";

type Cover = Awaited<ReturnType<RealBackendClient["getCovers"]>>[number];

/** The month's covers, which have already moved the group balances. */
export function GroupCovers({ client, groupId, period, revision, person, money, onReverse, t }: {
  client: RealBackendClient;
  groupId: string;
  period: string;
  revision: unknown;
  person: (id: string) => string;
  money: (minor: number) => string;
  /** Absent when nothing can be recorded now. */
  onReverse?: (cover: Cover) => void;
  t: (nb: string, en: string) => string;
}) {
  const [covers, setCovers] = useState<Cover[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    setFailed(false);
    void client.getCovers(groupId, period, request.signal)
      .then((rows) => { if (!request.signal.aborted) setCovers(rows); })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [client, groupId, period, revision]);

  if (failed) return <p role="alert">{t("Kunne ikke hente dekningene.", "Could not load the covers.")}</p>;
  if (!covers?.length) return null;
  return (
    <section className="repayment-plans" aria-label={t("Dekninger", "Covers")}>
      <h3>{t("Dekninger", "Covers")}</h3>
      {covers.map((cover) => (
        <div className="line" key={cover.id}>
          <span>
            {/* Taking a cover back is recorded the other way round. */}
            {cover.isReversal
              ? `${t("Tatt tilbake", "Taken back")}: ${person(cover.for)} ${t("for", "for")} ${person(cover.by)}`
              : `${person(cover.by)} ${t("for", "for")} ${person(cover.for)}`}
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
  );
}
