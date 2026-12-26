import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Lock, X } from "lucide-react";
import type { Person } from "@kost/contracts";
import { validateUsername } from "@kost/domain";
import { Button, Field, Input } from "@kost/ui";
import { ApiError } from "../api/http-client";
import type { RealBackendClient } from "../api/real-adapter";
import { usernameFeedbackMessage } from "./UserAccountModal";
import { errorMessage } from "../api/error-messages";
import { EditConflictDialog } from "./EditConflictDialog";
import { conflictRows, reapplyDraft, type ConflictChoices, type ConflictRow } from "./editConflict";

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

/** The fields this form edits, as the comparison reads them. */
const profileFields = (person: Person) => ({
  firstName: person.firstName?.trim() || person.name.trim().split(/\s+/)[0] || "",
  middleName: person.middleName ?? "",
  lastName: person.lastName ?? "",
  username: person.username ?? "",
  email: person.email ?? "",
});

export function EditProfileModal({
  person,
  version,
  loadLatest,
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
  /** Version of the name the form started from. */
  version?: number;
  /** The record as it is now, read after the server refuses a save made from an old one. */
  loadLatest?: () => Promise<{ person: Person; version?: number }>;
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
  // What the draft is compared with; replaced by the latest version after a conflict.
  const [base, setBase] = useState(() => ({ ...profileFields(person), version }));
  const [conflict, setConflict] = useState<{ latest: ReturnType<typeof profileFields>; version?: number; rows: ConflictRow[] }>();
  const [firstName, setFirstName] = useState(base.firstName);
  const [middleName, setMiddleName] = useState(base.middleName);
  const [lastName, setLastName] = useState(base.lastName);
  const [username, setUsername] = useState(base.username);
  const [email, setEmail] = useState(base.email);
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
    if (trimmed.toLowerCase() === base.username.trim().toLowerCase()) {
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
  }, [username, base.username, person.id, isRealMode, realClient, people]);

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
    if (!local.valid && un !== base.username) {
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
      const usernameChanged = un !== base.username;
      const emailChanged = em !== base.email;
      await realClient.updateMyProfile({
        firstName: fn,
        middleName: mn,
        lastName: ln,
        displayName: fn,
        ...(usernameChanged ? { username: un } : {}),
        ...(emailChanged ? { email: em || null } : {}),
        version: base.version,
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
      if (err instanceof ApiError && err.code === "VERSION_CONFLICT" && loadLatest) {
        setNeedsReauth(false);
        try {
          const latest = await loadLatest();
          const theirs = profileFields(latest.person);
          const mine = { firstName: fn, middleName: mn, lastName: ln, username: un, email: em };
          setConflict({ latest: theirs, version: latest.version, rows: conflictRows(base, mine, theirs, [
            { key: "firstName", label: t("Fornavn", "First name") },
            { key: "middleName", label: t("Mellomnavn", "Middle name") },
            { key: "lastName", label: t("Etternavn", "Last name") },
            { key: "username", label: t("Brukernavn", "Username") },
            { key: "email", label: t("E-post", "Email") },
          ]) });
        } catch {
          setError(t("Kunne ikke hente siste versjon. Utkastet er beholdt; prøv å lagre igjen.",
            "Could not load the latest version. Your draft is kept; try saving again."));
          return;
        }
      }
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  /** Refills the form from the latest version, with the chosen changes put back. Nothing is saved. */
  const resolveConflict = (choices?: ConflictChoices) => {
    if (!conflict) return;
    const draft = { firstName, middleName, lastName, username, email };
    const next = choices ? reapplyDraft(conflict.latest, draft, conflict.rows, choices) : conflict.latest;
    setBase({ ...conflict.latest, version: conflict.version });
    setFirstName(next.firstName);
    setMiddleName(next.middleName);
    setLastName(next.lastName);
    setUsername(next.username);
    setEmail(next.email);
    setError("");
    setConflict(undefined);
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
      setReauthError(errorMessage(err, t));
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
    <>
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
    {conflict && createPortal(
      <EditConflictDialog rows={conflict.rows} available t={t}
        onReapply={(choices) => resolveConflict(choices)}
        onUseLatest={() => resolveConflict()}
        onClose={() => setConflict(undefined)} />,
      document.body,
    )}
    </>
  );
}
