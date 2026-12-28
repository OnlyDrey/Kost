import { useCallback, useEffect, useState } from "react";
import { Clock, KeyRound, Shield, ShieldAlert } from "lucide-react";
import { Button } from "@kost/ui";
import type { RealBackendClient, RecoveryKind, RecoveryReady, RecoveryStatus } from "../api/real-adapter";

type Translate = (nb: string, en: string) => string;

export const recoveryName = (kind: string, t: Translate) => kind === "TWO_FACTOR"
  ? t("tofaktorinnlogging", "two-factor sign-in")
  : kind === "ALL" ? t("passord og tofaktorinnlogging", "password and two-factor sign-in") : t("passord", "password");

/** What the member has to do with the link, and what the administrator must not take part in. */
export const recoveryInstructions = (ready: RecoveryReady, t: Translate) => ready.needs === "CODE"
  ? t("Medlemmet velger passordet selv, og trenger også en tofaktorkode eller en av sine gjenopprettingskoder. Ikke be om å få se dem.",
      "The member chooses the password, and also needs a two-factor code or one of their recovery codes. Do not ask to see them.")
  : ready.needs === "PASSWORD"
    ? t("Medlemmet må oppgi sitt nåværende passord. Ikke be om å få vite det.", "The member must enter their current password. Do not ask for it.")
    : t("Den som har lenken, kan overta kontoen. Gi den direkte til medlemmet, og forsikre deg om at det er rett person.",
        "Whoever has the link can take over the account. Give it to the member in person, and make sure it is them.");

/** Starts, shows and cancels recovery of one member's account. The administrator never sees a password. */
export function AccountRecovery({ userId, client, busy, onRun, onReady, onToast, t }: {
  userId: string;
  client: RealBackendClient;
  busy: boolean;
  /** Runs an action, asking the administrator to confirm who they are where needed. */
  onRun: (action: () => Promise<void>) => Promise<void>;
  onReady: (ready: RecoveryReady | null) => void;
  onToast: (message: string) => void;
  t: Translate;
}) {
  const [status, setStatus] = useState<RecoveryStatus | null>(null);
  const [asking, setAsking] = useState<RecoveryKind | null>(null);
  const load = useCallback(async () => setStatus(await client.recoveryStatus(userId)), [client, userId]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const start = (kind: RecoveryKind) => onRun(async () => {
    const answer = await client.startRecovery(userId, kind);
    onReady(answer.state === "READY" ? answer : null);
    await load();
    onToast(answer.state === "READY" ? t("Engangslenke laget", "One-time link made") : t("Gjenoppretting startet", "Recovery started"));
  });
  const open = status?.recovery ?? null;
  const waits = asking === "ALL" || (asking === "PASSWORD" && status !== null && !status.hasFactor);

  return (
    <>
      {open && (
        <div className="user-account-status-banner is-pending" role="status">
          <Clock size={16} aria-hidden="true" />
          <div>
            <strong>{t(`Gjenoppretting av ${recoveryName(open.kind, t)} pågår`, `Recovery of ${recoveryName(open.kind, t)} in progress`)}</strong>
            <p className="muted">
              {open.state === "WAITING"
                ? t(`Engangslenken kan lages fra ${new Date(open.opensAt!).toLocaleString("nb-NO")}. Medlemmet er varslet og kan stoppe det i Kost. Innlogging stopper det også.`,
                    `The one-time link can be made from ${new Date(open.opensAt!).toLocaleString("en-GB")}. The member has been told and can stop it in Kost. Signing in stops it too.`)
                : open.state === "OPEN"
                  ? t(`Ventetiden er over. Lag engangslenken før ${new Date(open.closesAt).toLocaleString("nb-NO")}.`, `The wait is over. Make the one-time link before ${new Date(open.closesAt).toLocaleString("en-GB")}.`)
                  : t("En engangslenke er laget og er ikke brukt.", "A one-time link has been made and is not used.")}
            </p>
            <div className="user-account-inline-actions">
              <Button tone="ghost" disabled={busy} onClick={() => void onRun(async () => {
                await client.cancelRecovery(userId);
                onReady(null);
                await load();
                onToast(t("Gjenoppretting stoppet", "Recovery stopped"));
              })}>{t("Stopp gjenoppretting", "Stop recovery")}</Button>
              {open.state === "OPEN" && (
                <Button tone="primary" disabled={busy} onClick={() => void start(open.kind)}>{t("Lag engangslenke", "Make one-time link")}</Button>
              )}
            </div>
          </div>
        </div>
      )}

      {asking && (
        <div className="user-account-confirm-box" role="alertdialog" aria-label={t("Bekreft gjenoppretting", "Confirm recovery")}>
          <div className="user-account-credential-head">
            <ShieldAlert size={16} aria-hidden="true" />
            <strong>{t(`Start gjenoppretting av ${recoveryName(asking, t)}?`, `Start recovery of ${recoveryName(asking, t)}?`)}</strong>
          </div>
          <p className="muted">
            {waits
              ? t("Ingenting annet kan bekrefte at det er medlemmet selv. Derfor varsles medlemmet først, og engangslenken kan lages etter 24 timer.",
                  "Nothing else can confirm that it is the member. The member is therefore told first, and the one-time link can be made after 24 hours.")
              : asking === "TWO_FACTOR"
                ? t("Du får en engangslenke som gjelder i 30 minutter. Medlemmet må oppgi sitt nåværende passord. Tofaktorinnlogging er på til det er gjort.",
                    "You get a one-time link that is valid for 30 minutes. The member must enter their current password. Two-factor sign-in stays on until then.")
                : t("Du får en engangslenke som gjelder i 30 minutter. Medlemmet velger passordet selv og trenger en tofaktorkode eller gjenopprettingskode.",
                    "You get a one-time link that is valid for 30 minutes. The member chooses the password and needs a two-factor or recovery code.")}
          </p>
          <div className="user-account-inline-actions">
            <Button tone="ghost" disabled={busy} onClick={() => setAsking(null)}>{t("Avbryt", "Cancel")}</Button>
            <Button tone="primary" disabled={busy} onClick={() => { const kind = asking; setAsking(null); void start(kind); }}>{t("Bekreft", "Confirm")}</Button>
          </div>
        </div>
      )}

      <Button tone="secondary" disabled={busy || !status} onClick={() => setAsking("PASSWORD")}>
        <KeyRound size={15} aria-hidden="true" />{t("Nytt passord for medlemmet", "New password for the member")}
      </Button>
      {status?.totpEnabled && (
        <Button tone="secondary" disabled={busy} onClick={() => setAsking("TWO_FACTOR")}>
          <Shield size={15} aria-hidden="true" />{t("Fjern tofaktorinnlogging", "Remove two-factor sign-in")}
        </Button>
      )}
      {status?.hasFactor && (
        <Button tone="ghost" disabled={busy} onClick={() => setAsking("ALL")}>
          <ShieldAlert size={15} aria-hidden="true" />{t("Medlemmet har mistet både passord og koder", "The member has lost both password and codes")}
        </Button>
      )}
    </>
  );
}
