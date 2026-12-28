import { useEffect, useState } from "react";
import { Button } from "@kost/ui";
import type { Person } from "@kost/contracts";
import type { RealBackendClient } from "../api/real-adapter";

type Grant = Awaited<ReturnType<RealBackendClient["getAllocationGrants"]>>[number];

/**
 * Who may change how a shared group splits its costs. Membership is not enough: the permission comes
 * from a role or is given here, to one person in this group, and is saved at once.
 */
export function AllocationPermissions({ client, groupId, members, onFail, t }: {
  client: RealBackendClient;
  groupId: string;
  members: readonly Person[];
  onFail: (error: unknown) => void;
  t: (nb: string, en: string) => string;
}) {
  const [grants, setGrants] = useState<Grant[]>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void client.getAllocationGrants(groupId, request.signal)
      .then((rows) => { if (!request.signal.aborted) { setGrants(rows); setFailed(false); } })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [client, groupId, revision]);

  const change = async (person: Person, held: Grant[]) => {
    setBusy(person.id);
    try {
      if (held.length) for (const grant of held) await client.revokeGrant(grant.id);
      else await client.grantAllocation(groupId, person.userId!);
    } catch (error) {
      onFail(error);
    } finally {
      setBusy("");
      setRevision((value) => value + 1);
    }
  };

  return (
    <section className="repayment-plans form-wide" aria-labelledby="allocation-permission-heading">
      <h3 id="allocation-permission-heading">{t("Hvem kan endre fordelingen", "Who may change the allocation")}</h3>
      <p className="muted">{t(
        "Medlemskap alene gir ikke rett til å endre fordelingsregler. Endringer her lagres med en gang.",
        "Membership alone does not allow changing allocation rules. Changes here are saved at once.",
      )}</p>
      {failed && <p role="alert">{t("Kunne ikke hente tillatelsene.", "Could not load the permissions.")}</p>}
      {grants && members.map((person) => {
        const byRole = person.role === "Administrator" || person.role === "Group Manager";
        const held = grants.filter((grant) => grant.userId === person.userId);
        return (
          <div className="line" key={person.id}>
            <span>
              {person.name}
              <small className="muted">{byRole ? t("Har tillatelsen gjennom rollen", "Has the permission through the role")
                : !person.userId ? t("Har ingen brukerkonto", "Has no user account")
                  : held.length ? t("Kan endre fordelingen", "May change the allocation")
                    : t("Kan ikke endre fordelingen", "May not change the allocation")}</small>
            </span>
            {!byRole && person.userId && (
              <Button type="button" disabled={Boolean(busy)} onClick={() => void change(person, held)}
                aria-label={`${held.length ? t("Trekk tilbake", "Withdraw") : t("Gi tillatelse", "Allow")}: ${person.name}`}>
                {held.length ? t("Trekk tilbake", "Withdraw") : t("Gi tillatelse", "Allow")}
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
}
