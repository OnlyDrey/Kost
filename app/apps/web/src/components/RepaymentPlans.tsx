import { useEffect, useState } from "react";
import type { RealBackendClient } from "../api/real-adapter";

type Plan = Awaited<ReturnType<RealBackendClient["getRepaymentPlans"]>>[number];

/** The group's agreed plans, read from the server each time the data is reloaded. */
export function RepaymentPlans({ client, groupId, revision, person, money, t }: {
  client: RealBackendClient;
  groupId: string;
  revision: unknown;
  person: (id: string) => string;
  money: (minor: number) => string;
  t: (nb: string, en: string) => string;
}) {
  const [plans, setPlans] = useState<Plan[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    setFailed(false);
    void client.getRepaymentPlans(groupId, request.signal)
      .then((rows) => { if (!request.signal.aborted) setPlans(rows); })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [client, groupId, revision]);

  if (failed) return <p role="alert">{t("Kunne ikke hente nedbetalingsplanene.", "Could not load the repayment plans.")}</p>;
  if (!plans?.length) return null;
  return (
    <div className="repayment-plans">
      <h3>{t("Nedbetalingsplaner", "Repayment plans")}</h3>
      {plans.map((plan) => (
        <div className="line" key={plan.id}>
          <span>
            {person(plan.from)} → {person(plan.to)}
            <small className="muted">{money(plan.monthly)} {t("per måned fra", "a month from")} {plan.start}</small>
          </span>
          <strong>{money(plan.total)}</strong>
        </div>
      ))}
    </div>
  );
}
