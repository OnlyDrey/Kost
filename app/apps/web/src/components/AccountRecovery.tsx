import { useCallback, useEffect, useState } from "react";
import { Clock, KeyRound, ShieldAlert } from "lucide-react";
import { Button, Dialog } from "@kost/ui";
import type { RealBackendClient, RealUserIdentity, RecoveryReady, RecoveryStatus } from "../api/real-adapter";

type Translate = (nb: string, en: string) => string;

/** What the member has to do with the link, and what the administrator must not take part in. */
export const recoveryInstructions = (t: Translate) =>
  t("Medlemmet velger passordet selv, og trenger også en tofaktorkode eller en av sine gjenopprettingskoder. Ikke be om å få se dem.",
    "The member chooses the password, and also needs a two-factor code or one of their recovery codes. Do not ask to see them.");

/** What a person must know before they rely on their factors, or go without. */
export const recoveryLimits = (t: Translate) =>
  t("Mister du både passordet, autentiseringsappen og alle kodene, kan ingen åpne kontoen for deg i Kost, heller ikke administratoren.",
    "If you lose your password, your authenticator app and all the codes, nobody can open the account for you in Kost, not even the administrator.");

/** Asks somebody without unused recovery codes to make them. Shown until they have. */
export function RecoveryEnrolment({ me, onMake, t }: { me: Pick<RealUserIdentity, "totpEnabled" | "unusedRecoveryCodes">; onMake: () => void; t: Translate }) {
  if (me.unusedRecoveryCodes === undefined || me.unusedRecoveryCodes > 0) return null;
  return (
    <div className="job-alert" role="status">
      <span>
        {me.totpEnabled
          ? t("Du har ingen gjenopprettingskoder. Mister du telefonen, mister du kontoen.", "You have no recovery codes. If you lose your phone, you lose your account.")
          : t("Du har ingen gjenopprettingskoder. Glemmer du passordet, kan ingen hjelpe deg inn igjen.", "You have no recovery codes. If you forget your password, nobody can help you back in.")}
      </span>
      <Button onClick={onMake}>{t("Lag gjenopprettingskoder", "Make recovery codes")}</Button>
    </div>
  );
}

/** Says what the codes are for before new ones replace the old. */
export function MakeRecoveryCodes({ onMake, onClose, t }: { onMake: () => Promise<void>; onClose: () => void; t: Translate }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={t("Lage nye gjenopprettingskoder?", "Make new recovery codes?")} layout="center" closeLabel={t("Lukk", "Close")} onClose={onClose}
      footer={<Button tone="primary" disabled={busy} onClick={() => { setBusy(true); void onMake().finally(() => setBusy(false)); }}>{t("Lag nye koder", "Make new codes")}</Button>}>
      <div className="stack">
        <p>{t("Glemmer du passordet, lager administratoren en lenke, og du bekrefter med en kode at det er deg. Du trenger ikke tofaktorinnlogging. Tidligere koder slutter å virke.",
          "If you forget your password, the administrator makes a link, and you confirm with a code that it is you. You do not need two-factor sign-in. Earlier codes stop working.")}</p>
        <p>{recoveryLimits(t)}</p>
      </div>
    </Dialog>
  );
}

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
  const [asking, setAsking] = useState(false);
  const load = useCallback(async () => setStatus(await client.recoveryStatus(userId)), [client, userId]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const start = () => onRun(async () => {
    onReady(await client.startRecovery(userId));
    await load();
    onToast(t("Engangslenke laget", "One-time link made"));
  });

  if (status && !status.hasFactor) {
    return (
      <div className="user-account-status-banner is-pending" role="status">
        <ShieldAlert size={16} aria-hidden="true" />
        <div>
          <strong>{t("Kontoen kan ikke gjenopprettes", "The account cannot be recovered")}</strong>
          <p className="muted">
            {t("Medlemmet har verken tofaktorinnlogging eller gjenopprettingskoder, og ingen andre kan bekrefte hvem det er. Be medlemmet lage koder på profilen sin mens innloggingen virker.",
              "The member has neither two-factor sign-in nor recovery codes, and nobody else can confirm who they are. Ask the member to make codes on their profile while they can sign in.")}
          </p>
        </div>
      </div>
    );
  }
  return (
    <>
      {status?.recovery && (
        <div className="user-account-status-banner is-pending" role="status">
          <Clock size={16} aria-hidden="true" />
          <div>
            <strong>{t("Gjenoppretting pågår", "Recovery in progress")}</strong>
            <p className="muted">{t("En engangslenke er laget og er ikke brukt. Medlemmet er varslet og kan stoppe det. Innlogging stopper det også.",
              "A one-time link has been made and is not used. The member has been told and can stop it. Signing in stops it too.")}</p>
            <div className="user-account-inline-actions">
              <Button tone="ghost" disabled={busy} onClick={() => void onRun(async () => {
                await client.cancelRecovery(userId);
                onReady(null);
                await load();
                onToast(t("Gjenoppretting stoppet", "Recovery stopped"));
              })}>{t("Stopp gjenoppretting", "Stop recovery")}</Button>
            </div>
          </div>
        </div>
      )}

      {asking && (
        <div className="user-account-confirm-box" role="alertdialog" aria-label={t("Bekreft gjenoppretting", "Confirm recovery")}>
          <div className="user-account-credential-head">
            <ShieldAlert size={16} aria-hidden="true" />
            <strong>{t("Start gjenoppretting av kontoen?", "Start recovery of the account?")}</strong>
          </div>
          <p className="muted">
            {t("Du får en engangslenke som gjelder i 30 minutter. Medlemmet velger passordet selv og trenger en tofaktorkode eller gjenopprettingskode.",
              "You get a one-time link that is valid for 30 minutes. The member chooses the password and needs a two-factor or recovery code.")}
          </p>
          <div className="user-account-inline-actions">
            <Button tone="ghost" disabled={busy} onClick={() => setAsking(false)}>{t("Avbryt", "Cancel")}</Button>
            <Button tone="primary" disabled={busy} onClick={() => { setAsking(false); void start(); }}>{t("Bekreft", "Confirm")}</Button>
          </div>
        </div>
      )}

      <Button tone="secondary" disabled={busy || !status} onClick={() => setAsking(true)}>
        <KeyRound size={15} aria-hidden="true" />{t("Gjenopprett kontoen", "Recover the account")}
      </Button>
    </>
  );
}
