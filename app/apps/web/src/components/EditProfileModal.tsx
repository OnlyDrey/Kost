import { useEffect, useId, useState } from "react";
import { AlertTriangle, Check, Lock, X } from "lucide-react";
import type { Person } from "@kost/contracts";
import { validateUsername } from "@kost/domain";
import { Button, Field, Input } from "@kost/ui";
import { ApiError } from "../api/http-client";
import type { RealBackendClient } from "../api/real-adapter";
import { usernameFeedbackMessage } from "./UserAccountModal";

type Translate = (nb: string, en: string) => string;

type AvailabilityState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "unchanged" }
  | { kind: "available" }
  | {
      kind: "invalid";
      reason: "EMPTY" | "TOO_SHORT" | "TOO_LONG" | "INVALID_CHARS" | "RESERVED" | "TAKEN";
    };

export function EditProfileModal({
  person,
  people,
  isRealMode,
  totpEnabled,
  realClient,
  t,
  onSaveMock,
  onSavedReal,
  onToast,
  onClose,
}: {
  person: Person;
  people: Person[];
  isRealMode: boolean;
  totpEnabled: boolean;
  realClient?: RealBackendClient;
  t: Translate;
  onSaveMock: (updated: Person) => void;
  onSavedReal?: () => Promise<void>;
  onToast: (message: string) => void;
  onClose: () => void;
}) {
  const initialFirst =
    person.firstName?.trim() || person.name.trim().split(/\s+/)[0] || "";
  const [firstName, setFirstName] = useState(initialFirst);
  const [middleName, setMiddleName] = useState(person.middleName ?? "");
  const [lastName, setLastName] = useState(person.lastName ?? "");
  const [username, setUsername] = useState(person.username ?? "");
  const [email, setEmail] = useState(person.email ?? "");
  const [availability, setAvailability] = useState<AvailabilityState>({ kind: "unchanged" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Inline reauthentication step when username/email change requires fresh verification
  const [needsReauth, setNeedsReauth] = useState(false);
  const [reauthPassword, setReauthPassword] = useState("");
  const [reauthTotp, setReauthTotp] = useState("");
  const [reauthError, setReauthError] = useState("");
  const [reauthBusy, setReauthBusy] = useState(false);

  const reauthPwId = useId();
  const reauthTotpId = useId();

  useEffect(() => {
    const trimmed = username.trim();
    if (!trimmed) {
      setAvailability({ kind: "invalid", reason: "EMPTY" });
      return;
    }
    if (trimmed.toLowerCase() === (person.username ?? "").trim().toLowerCase()) {
      setAvailability({ kind: "unchanged" });
      return;
    }
    const local = validateUsername(trimmed);
    if (!local.valid) {
      setAvailability({ kind: "invalid", reason: local.reason });
      return;
    }
    if (!isRealMode || !realClient) {
      const takenLocal = people.some(
        (p) =>
          p.id !== person.id &&
          p.username.trim().toLowerCase() === local.usernameNorm,
      );
      setAvailability(
        takenLocal ? { kind: "invalid", reason: "TAKEN" } : { kind: "available" },
      );
      return;
    }

    let cancelled = false;
    setAvailability({ kind: "checking" });
    const timer = window.setTimeout(async () => {
      try {
        const res = await realClient.checkUsernameAvailability(trimmed);
        if (cancelled) return;
        if (res.valid && res.available) {
          setAvailability({ kind: "available" });
        } else {
          setAvailability({
            kind: "invalid",
            reason: res.reason ?? "INVALID_CHARS",
          });
        }
      } catch {
        if (!cancelled) setAvailability({ kind: "idle" });
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [username, person.username, person.id, isRealMode, realClient, people]);

  const performSave = async () => {
    const fn = firstName.trim();
    const mn = middleName.trim();
    const ln = lastName.trim();
    const un = username.trim();
    const em = email.trim();

    if (!fn) {
      setError(t("Fornavn er påkrevd.", "First name is required."));
      return;
    }
    const local = validateUsername(un);
    if (!local.valid && un !== person.username) {
      setAvailability({ kind: "invalid", reason: local.reason });
      return;
    }
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setError(t("Kontroller e-postadressen.", "Check the email address."));
      return;
    }

    if (!isRealMode || !realClient) {
      onSaveMock({
        ...person,
        firstName: fn,
        middleName: mn,
        lastName: ln,
        name: fn,
        username: un,
        email: em,
      });
      onClose();
      return;
    }

    setBusy(true);
    setError("");
    try {
      const usernameChanged = un !== (person.username ?? "");
      const emailChanged = em !== (person.email ?? "");
      await realClient.updateMyProfile({
        firstName: fn,
        middleName: mn,
        lastName: ln,
        displayName: fn,
        ...(usernameChanged ? { username: un } : {}),
        ...(emailChanged ? { email: em || null } : {}),
      });
      await onSavedReal?.();
      onToast(t("Profilen er oppdatert", "Profile updated"));
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === "REAUTH_REQUIRED") {
        setNeedsReauth(true);
        setReauthPassword("");
        setReauthTotp("");
        setReauthError("");
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : t("Kunne ikke oppdatere profilen.", "Could not update profile."),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    await performSave();
  };

  const handleReauthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!realClient || reauthBusy) return;
    if (!reauthPassword) {
      setReauthError(t("Skriv inn passordet ditt.", "Enter your password."));
      return;
    }
    setReauthBusy(true);
    setReauthError("");
    try {
      await realClient.reauthenticate(
        reauthPassword,
        totpEnabled && reauthTotp.trim() ? reauthTotp.trim() : undefined,
      );
      setNeedsReauth(false);
      setReauthPassword("");
      setReauthTotp("");
      await performSave();
    } catch (err) {
      setReauthError(
        err instanceof Error
          ? err.message
          : t("Bekreftelse feilet. Kontroller passordet.", "Verification failed. Check your password."),
      );
    } finally {
      setReauthBusy(false);
    }
  };

  const feedback = usernameFeedbackMessage(availability, t);

  if (needsReauth) {
    return (
      <form className="registration-form" onSubmit={handleReauthSubmit}>
        <div className="registration-fields registry-fields">
          <div className="user-account-credential-head">
            <Lock size={16} aria-hidden="true" />
            <strong>{t("Bekreft identiteten din", "Confirm your identity")}</strong>
          </div>
          <p className="muted">
            {t(
              "Endring av brukernavn eller e-post krever nylig bekreftelse med passordet ditt.",
              "Changing your username or email requires recent verification with your password.",
            )}
          </p>
          <Field label={t("Passord", "Password")}>
            <Input
              id={reauthPwId}
              type="password"
              autoComplete="current-password"
              value={reauthPassword}
              onChange={(e) => setReauthPassword(e.target.value)}
              required
            />
          </Field>
          {totpEnabled && (
            <Field label={t("Tofaktorkode (6 siffer)", "Two-factor code (6 digits)")}>
              <Input
                id={reauthTotpId}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={reauthTotp}
                onChange={(e) => setReauthTotp(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                placeholder="123456"
              />
            </Field>
          )}
          {reauthError && (
            <div className="user-account-error" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{reauthError}</span>
            </div>
          )}
        </div>
        <div className="form-actions">
          <Button
            tone="secondary"
            disabled={reauthBusy}
            onClick={() => setNeedsReauth(false)}
          >
            <X size={16} />
            {t("Tilbake", "Back")}
          </Button>
          <Button tone="primary" type="submit" disabled={reauthBusy}>
            <Check size={16} />
            {reauthBusy ? t("Bekrefter…", "Verifying…") : t("Bekreft og lagre", "Verify and save")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form className="registration-form" onSubmit={handleSubmit}>
      <div className="registration-fields registry-fields">
        <Field label={t("Fornavn *", "First name *")}>
          <Input
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            required
          />
        </Field>
        <div className="form-pair">
          <Field label={t("Mellomnavn", "Middle name")}>
            <Input
              value={middleName}
              onChange={(e) => setMiddleName(e.target.value)}
            />
          </Field>
          <Field label={t("Etternavn", "Last name")}>
            <Input
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t("Brukernavn", "Username")}>
          <Input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          {feedback && (
            <span className={`username-feedback is-${feedback.tone}`} role="status">
              {feedback.text}
            </span>
          )}
        </Field>
        <Field label={t("E-post", "Email")}>
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoCapitalize="none"
          />
        </Field>
        {error && (
          <div className="user-account-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>
      <div className="form-actions">
        <Button tone="secondary" onClick={onClose} disabled={busy}>
          <X size={16} />
          {t("Avbryt", "Cancel")}
        </Button>
        <Button
          tone="primary"
          type="submit"
          disabled={
            busy ||
            availability.kind === "invalid" ||
            availability.kind === "checking"
          }
        >
          <Check size={16} />
          {busy ? t("Lagrer…", "Saving…") : t("Lagre", "Save")}
        </Button>
      </div>
    </form>
  );
}
