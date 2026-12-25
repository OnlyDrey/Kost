import { useEffect, useId, useState, type FormEvent } from "react";
import { Button, Dialog, Field, Input } from "@kost/ui";
import { ApiError } from "../api/http-client";
import { errorMessage } from "../api/error-messages";
import type { RealBackendClient } from "../api/real-adapter";

/**
 * Opens over whatever asked for a recent password check. It retries nothing:
 * the form underneath keeps its draft and the user submits it again.
 */
export function ReauthDialog({ client, totpEnabled, t, onConfirmed, onClose }: {
  client: RealBackendClient;
  totpEnabled: boolean;
  t: (nb: string, en: string) => string;
  onConfirmed: () => void;
  onClose: () => void;
}) {
  const passwordId = useId();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Runs after the dialog's own initial focus on its close button.
  useEffect(() => { document.getElementById(passwordId)?.focus(); }, [passwordId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.reauthenticate(password, totpEnabled ? code.trim() : undefined);
      onConfirmed();
    } catch (err) {
      const wrong = err instanceof ApiError && (err.code === "INVALID_CREDENTIALS" || err.code === "INVALID_TOTP_CODE");
      setError(wrong ? t("Passordet eller koden er feil.", "The password or code is wrong.") : errorMessage(err, t));
      setBusy(false);
    }
  };

  return (
    <Dialog title={t("Bekreft identiteten din", "Confirm your identity")} layout="center"
      closeLabel={t("Lukk", "Close")} onClose={onClose}>
      <form className="user-account-reauth-box" onSubmit={submit}>
        <p className="muted">{t(
          "Handlingen krever at passordet er bekreftet nylig. Skjemaet bak beholdes.",
          "This action needs a recently confirmed password. The form behind is kept.",
        )}</p>
        <Field label={t("Ditt passord", "Your password")}>
          <Input id={passwordId} type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {totpEnabled && (
          <Field label={t("Tofaktorkode (6 siffer)", "Two-factor code (6 digits)")}>
            <Input inputMode="numeric" autoComplete="one-time-code" value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} required />
          </Field>
        )}
        {error && <p role="alert" className="negative">{error}</p>}
        <div className="user-account-inline-actions">
          <Button tone="ghost" type="button" disabled={busy} onClick={onClose}>{t("Avbryt", "Cancel")}</Button>
          <Button tone="primary" type="submit" disabled={busy}>
            {busy ? t("Bekrefter…", "Verifying…") : t("Bekreft", "Confirm")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
