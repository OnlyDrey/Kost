import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Link2,
  Lock,
  Monitor,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldOff,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from "lucide-react";
import type { AccountStatus, Person } from "@kost/contracts";
import { accountStatusText } from "./AccountStatus";
import { RoleIndicator } from "./RoleIndicator";
import { validateUsername } from "@kost/domain";
import {
  Button,
  Field,
  Input,
  Select,
  UserAvatar,
  composeFullName,
} from "@kost/ui";
import { ApiError } from "../api/http-client";
import type { RealBackendClient, RealSessionSummary } from "../api/real-adapter";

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

export function resolveAccountStatus(p: Person, isRealMode: boolean): AccountStatus {
  if (p.accountStatus) return p.accountStatus;
  if (isRealMode) {
    if (!p.hasAccount) return "participant_only";
    return p.active ? "active" : "disabled";
  }
  return p.username?.trim() ? (p.active ? "active" : "disabled") : "participant_only";
}

export function AccountStatusBadge({
  status,
  t,
}: {
  status: AccountStatus;
  t: Translate;
}) {
  return (
    <span className={`account-status-inline is-${status}`}>
      <span className="account-status-dot" aria-hidden="true" />
      <span>{accountStatusText(status, t)}</span>
    </span>
  );
}

export function usernameFeedbackMessage(
  state: AvailabilityState,
  t: Translate,
): { text: string; tone: "ok" | "error" | "muted" } | null {
  if (state.kind === "idle" || state.kind === "unchanged") return null;
  if (state.kind === "checking") {
    return {
      text: t("Kontrollerer tilgjengelighet…", "Checking availability…"),
      tone: "muted",
    };
  }
  if (state.kind === "available") {
    return {
      text: t("Brukernavnet er tilgjengelig.", "Username is available."),
      tone: "ok",
    };
  }
  switch (state.reason) {
    case "EMPTY":
      return {
        text: t("Brukernavn er påkrevd.", "Username is required."),
        tone: "error",
      };
    case "TOO_SHORT":
      return {
        text: t(
          "Brukernavnet må være minst 3 tegn.",
          "Username must be at least 3 characters.",
        ),
        tone: "error",
      };
    case "TOO_LONG":
      return {
        text: t(
          "Brukernavnet kan ikke overstige 40 tegn.",
          "Username cannot exceed 40 characters.",
        ),
        tone: "error",
      };
    case "RESERVED":
      return {
        text: t(
          "Dette brukernavnet er reservert og kan ikke brukes.",
          "This username is reserved and cannot be used.",
        ),
        tone: "error",
      };
    case "TAKEN":
      return {
        text: t("Brukernavnet er allerede i bruk.", "Username is already in use."),
        tone: "error",
      };
    default:
      return {
        text: t(
          "Brukernavnet inneholder ugyldige tegn. Bruk bokstaver (A–Z), tall, punktum, bindestrek eller understrek.",
          "Username contains invalid characters. Use letters (A–Z), digits, dots, hyphens, or underscores.",
        ),
        tone: "error",
      };
  }
}

function uiRoleToKey(
  role: string,
): "admin" | "group_manager" | "viewer" | "member" | "participant" {
  if (role === "Administrator") return "admin";
  if (role === "Group Manager") return "group_manager";
  if (role === "Viewer") return "viewer";
  if (role === "Member") return "member";
  return "participant";
}

interface OneTimeCredentialNotice {
  kind: "activation" | "password_reset";
  token: string;
  path: string;
  expiresAt: string;
  username: string;
  extraNote?: string;
}

export function UserAccountModal({
  person,
  people,
  isRealMode,
  isCurrentUser,
  actorTotpEnabled,
  avatarSrc,
  realClient,
  roleLabel,
  t,
  onSavePersonal,
  onRefreshWorkspace,
  onToast,
  onClose,
}: {
  person: Person;
  people: Person[];
  isRealMode: boolean;
  isCurrentUser: boolean;
  actorTotpEnabled: boolean;
  avatarSrc?: string;
  realClient?: RealBackendClient;
  roleLabel: (role: string) => string;
  t: Translate;
  onSavePersonal: (updated: Person) => Promise<void> | void;
  onRefreshWorkspace?: () => Promise<void>;
  onToast: (message: string) => void;
  onClose: () => void;
}) {
  const initialFirst =
    person.firstName?.trim() || person.name.trim().split(/\s+/)[0] || "";
  const [firstName, setFirstName] = useState(initialFirst);
  const [middleName, setMiddleName] = useState(person.middleName ?? "");
  const [lastName, setLastName] = useState(person.lastName ?? "");
  const [role, setRole] = useState(person.role);
  const [savingPersonal, setSavingPersonal] = useState(false);

  const [status, setStatus] = useState<AccountStatus>(() =>
    resolveAccountStatus(person, isRealMode),
  );
  const [userId, setUserId] = useState<string | undefined>(person.userId);
  const [currentUsername, setCurrentUsername] = useState(person.username ?? "");
  const [currentEmail, setCurrentEmail] = useState(person.email ?? "");
  const [totpEnabled, setTotpEnabled] = useState(Boolean(person.totpEnabled));
  const [pendingExpiry, setPendingExpiry] = useState<string | null>(
    person.pendingActivationExpiresAt ?? null,
  );
  const [userVersion, setUserVersion] = useState<number | undefined>(
    person.userVersion,
  );

  // Account creation reveal state (for participant_only)
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [accountRole, setAccountRole] = useState<string>(
    person.role && person.role !== "Participant" ? person.role : "Member",
  );

  // Shared account editor fields (create OR edit existing)
  const [username, setUsername] = useState(person.username ?? "");
  const [email, setEmail] = useState(person.email ?? "");
  const [availability, setAvailability] = useState<AvailabilityState>({ kind: "idle" });
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [credentialNotice, setCredentialNotice] =
    useState<OneTimeCredentialNotice | null>(null);
  const [copiedField, setCopiedField] = useState<"link" | "token" | null>(null);

  // Confirmation dialogs for sensitive account operations
  const [confirmAction, setConfirmAction] = useState<
    | null
    | "disable"
    | "enable"
    | "reset_password"
    | "reset_totp"
    | "revoke_activation"
  >(null);

  // User sessions inspector
  const [showSessions, setShowSessions] = useState(false);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [userSessions, setUserSessions] = useState<RealSessionSummary[]>([]);

  // Inline reauthentication step when backend returns REAUTH_REQUIRED
  const [reauthPassword, setReauthPassword] = useState("");
  const [reauthTotp, setReauthTotp] = useState("");
  const [reauthError, setReauthError] = useState("");
  const [reauthBusy, setReauthBusy] = useState(false);
  const pendingActionRef = useRef<(() => Promise<void>) | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);

  const reauthPwId = useId();
  const reauthTotpId = useId();

  const composedPreview = useMemo(
    () =>
      composeFullName({
        firstName: firstName.trim() || initialFirst,
        middleName: middleName.trim(),
        lastName: lastName.trim(),
        name: firstName.trim() || person.name,
      }),
    [firstName, middleName, lastName, initialFirst, person.name],
  );

  const activeAdminCount = useMemo(
    () =>
      people.filter(
        (p) =>
          p.role === "Administrator" &&
          resolveAccountStatus(p, isRealMode) === "active",
      ).length,
    [people, isRealMode],
  );
  const isLastActiveAdmin =
    person.role === "Administrator" &&
    status === "active" &&
    activeAdminCount <= 1;
  const canDisableAccount =
    status === "active" && !isCurrentUser && !isLastActiveAdmin;

  // Live debounced username validation & availability check
  useEffect(() => {
    const trimmed = username.trim();
    if (!trimmed) {
      setAvailability(showCreateForm ? { kind: "idle" } : { kind: "invalid", reason: "EMPTY" });
      return;
    }
    if (
      status !== "participant_only" &&
      trimmed.toLowerCase() === currentUsername.trim().toLowerCase()
    ) {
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
        const res = await realClient.checkUsernameAvailability(
          trimmed,
          status === "participant_only" ? "" : (userId ?? ""),
        );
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
  }, [
    username,
    showCreateForm,
    status,
    currentUsername,
    isRealMode,
    realClient,
    userId,
    people,
    person.id,
  ]);

  const runWithReauthRetry = async (fn: () => Promise<void>) => {
    setAccountError("");
    setAccountBusy(true);
    try {
      await fn();
    } catch (err) {
      if (err instanceof ApiError && err.code === "REAUTH_REQUIRED") {
        pendingActionRef.current = fn;
        setReauthPassword("");
        setReauthTotp("");
        setReauthError("");
        setNeedsReauth(true);
        return;
      }
      setAccountError(
        err instanceof Error
          ? err.message
          : t("Kunne ikke utføre handlingen.", "Could not complete action."),
      );
    } finally {
      setAccountBusy(false);
    }
  };

  const handleSubmitReauth = async (e: React.FormEvent) => {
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
        actorTotpEnabled && reauthTotp.trim() ? reauthTotp.trim() : undefined,
      );
      setNeedsReauth(false);
      setReauthPassword("");
      setReauthTotp("");
      const retry = pendingActionRef.current;
      pendingActionRef.current = null;
      if (retry) {
        await runWithReauthRetry(retry);
      }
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

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    const fn = firstName.trim();
    if (!fn) {
      onToast(t("Fornavn er påkrevd", "First name is required"));
      return;
    }
    setSavingPersonal(true);
    try {
      await runWithReauthRetry(async () => {
        await onSavePersonal({
          ...person,
          firstName: fn,
          middleName: middleName.trim(),
          lastName: lastName.trim(),
          name: fn,
          role,
        });
        onToast(t("Personopplysninger lagret", "Personal information saved"));
      });
    } finally {
      setSavingPersonal(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (accountBusy) return;
    const trimmedUser = username.trim();
    const local = validateUsername(trimmedUser);
    if (!local.valid) {
      setAvailability({ kind: "invalid", reason: local.reason });
      return;
    }
    const trimmedEmail = email.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setAccountError(t("Kontroller e-postadressen.", "Check the email address."));
      return;
    }
    if (!isRealMode || !realClient) {
      onToast(
        t(
          "Kontooppretting krever ekte backend-modus.",
          "Account creation requires real backend mode.",
        ),
      );
      return;
    }

    await runWithReauthRetry(async () => {
      const res = await realClient.createParticipantAccount(person.id, {
        username: trimmedUser,
        ...(trimmedEmail ? { email: trimmedEmail } : {}),
        roleKeyOrId: uiRoleToKey(accountRole),
      });
      setUserId(res.id);
      setUserVersion(res.version);
      setCurrentUsername(res.username);
      setUsername(res.username);
      setCurrentEmail(res.email ?? "");
      setEmail(res.email ?? "");
      setStatus("pending_activation");
      setPendingExpiry(res.activationExpiresAt);
      setShowCreateForm(false);
      setRole(accountRole);
      setCredentialNotice({
        kind: "activation",
        token: res.activationToken,
        path: res.activationPath,
        expiresAt: res.activationExpiresAt,
        username: res.username,
      });
      await onRefreshWorkspace?.();
      onToast(t("Brukerkonto opprettet – venter på aktivering", "User account created — pending activation"));
    });
  };

  const handleSaveAccountDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (accountBusy || !userId || !realClient) return;
    const trimmedUser = username.trim();
    const local = validateUsername(trimmedUser);
    if (!local.valid && trimmedUser !== currentUsername) {
      setAvailability({ kind: "invalid", reason: local.reason });
      return;
    }
    const trimmedEmail = email.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setAccountError(t("Kontroller e-postadressen.", "Check the email address."));
      return;
    }
    const usernameChanged = trimmedUser !== currentUsername;
    const emailChanged = trimmedEmail !== currentEmail;
    if (!usernameChanged && !emailChanged) {
      onToast(t("Ingen endringer å lagre", "No changes to save"));
      return;
    }

    await runWithReauthRetry(async () => {
      const updated = await realClient.adminUpdateUser(userId, {
        ...(usernameChanged ? { username: trimmedUser } : {}),
        ...(emailChanged ? { email: trimmedEmail || null } : {}),
        ...(userVersion ? { version: userVersion } : {}),
      });
      setCurrentUsername(updated.username);
      setUsername(updated.username);
      setCurrentEmail(updated.email ?? "");
      setEmail(updated.email ?? "");
      setUserVersion(updated.version);
      await onRefreshWorkspace?.();
      onToast(t("Kontoinformasjon oppdatert", "Account information updated"));
    });
  };

  const handleReissueActivation = async () => {
    if (!userId || !realClient) return;
    await runWithReauthRetry(async () => {
      const res = await realClient.reissueAccountActivation(userId);
      setPendingExpiry(res.activationExpiresAt);
      setCredentialNotice({
        kind: "activation",
        token: res.activationToken,
        path: res.activationPath,
        expiresAt: res.activationExpiresAt,
        username: res.username,
      });
      await onRefreshWorkspace?.();
      onToast(t("Ny aktiveringslenke opprettet", "New activation link issued"));
    });
  };

  const handleConfirmedAction = async () => {
    if (!userId || !realClient || !confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);

    if (action === "revoke_activation") {
      await runWithReauthRetry(async () => {
        await realClient.revokeAccountActivation(userId);
        setPendingExpiry(null);
        setCredentialNotice(null);
        await onRefreshWorkspace?.();
        onToast(t("Aktiveringslenken ble tilbakekalt", "Activation link revoked"));
      });
      return;
    }

    if (action === "disable") {
      await runWithReauthRetry(async () => {
        const updated = await realClient.updateUserStatus(userId, false);
        setUserVersion(updated.version);
        setStatus("disabled");
        setUserSessions([]);
        await onRefreshWorkspace?.();
        onToast(t("Innlogging deaktivert", "Login disabled"));
      });
      return;
    }

    if (action === "enable") {
      await runWithReauthRetry(async () => {
        const updated = await realClient.updateUserStatus(userId, true);
        setUserVersion(updated.version);
        setStatus("active");
        await onRefreshWorkspace?.();
        onToast(t("Innlogging aktivert", "Login enabled"));
      });
      return;
    }

    if (action === "reset_password") {
      await runWithReauthRetry(async () => {
        const res = await realClient.issuePasswordReset(userId);
        setCredentialNotice({
          kind: "password_reset",
          token: res.resetToken,
          path: res.resetPath,
          expiresAt: res.expiresAt,
          username: currentUsername,
        });
        onToast(t("Engangslenke for passordtilbakestilling opprettet", "One-time password reset link created"));
      });
      return;
    }

    if (action === "reset_totp") {
      await runWithReauthRetry(async () => {
        const res = await realClient.adminResetTotp(userId);
        setUserVersion(res.version);
        setTotpEnabled(false);
        setUserSessions([]);
        if (res.passwordResetRequired && res.resetToken && res.resetPath && res.resetExpiresAt) {
          setCredentialNotice({
            kind: "password_reset",
            token: res.resetToken,
            path: res.resetPath,
            expiresAt: res.resetExpiresAt,
            username: currentUsername,
            extraNote: t(
              "Brukerens tidligere passord var under 15 tegn og krever derfor et nytt passord før neste innlogging.",
              "The user's previous password was shorter than 15 characters and requires a new password before signing in again.",
            ),
          });
        }
        await onRefreshWorkspace?.();
        onToast(
          t(
            "Tofaktorautentisering tilbakestilt og økter avsluttet",
            "Two-factor authentication reset and sessions revoked",
          ),
        );
      });
    }
  };

  const handleToggleSessions = async () => {
    if (showSessions) {
      setShowSessions(false);
      return;
    }
    setShowSessions(true);
    if (!userId || !realClient) return;
    setSessionsLoading(true);
    try {
      const list = await realClient.listUserSessions(userId);
      setUserSessions(list);
    } catch (err) {
      setAccountError(
        err instanceof Error
          ? err.message
          : t("Kunne ikke hente aktive økter.", "Could not load active sessions."),
      );
    } finally {
      setSessionsLoading(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    if (!realClient) return;
    try {
      await realClient.revokeSession(sessionId);
      setUserSessions((prev) => prev.filter((s) => s.id !== sessionId));
      await onRefreshWorkspace?.();
      onToast(t("Økt avsluttet", "Session revoked"));
    } catch (err) {
      setAccountError(
        err instanceof Error
          ? err.message
          : t("Kunne ikke avslutte økten.", "Could not revoke session."),
      );
    }
  };

  const copyValue = async (text: string, field: "link" | "token") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
      onToast(t("Kopiert til utklippstavlen", "Copied to clipboard"));
    } catch {
      onToast(
        t(
          "Kunne ikke kopiere automatisk. Merk teksten og kopier manuelt.",
          "Could not copy automatically. Select the text and copy manually.",
        ),
      );
    }
  };

  const personalRoleOptions = (
    status === "participant_only"
      ? ["Administrator", "Member", "Viewer", "Group Manager", "Participant"]
      : ["Administrator", "Member", "Viewer", "Group Manager"]
  ).map((value) => ({ value, label: roleLabel(value) }));

  const accountRoleOptions = [
    "Member",
    "Viewer",
    "Group Manager",
    "Administrator",
  ].map((value) => ({ value, label: roleLabel(value) }));

  const feedback = usernameFeedbackMessage(availability, t);
  const fullCredentialUrl = credentialNotice
    ? `${window.location.origin}${credentialNotice.path}`
    : "";

  return (
    <div className="user-account-modal">
      <div className="user-account-modal-body">
        <div className="user-account-identity-banner">
          <UserAvatar
            user={{
              firstName: firstName.trim() || initialFirst,
              middleName: middleName.trim(),
              lastName: lastName.trim(),
              name: firstName.trim() || person.name,
            }}
            src={avatarSrc}
            size="md"
          />
          <div className="user-account-identity-copy">
            <strong>{composedPreview}</strong>
            <div className="user-account-identity-meta">
              {currentUsername && <span>@{currentUsername}</span>}
              {currentUsername && <span aria-hidden="true">·</span>}
              <RoleIndicator role={role} label={roleLabel(role)} />
              <span aria-hidden="true">·</span>
              <AccountStatusBadge status={status} t={t} />
            </div>
          </div>
        </div>

        {/* Section 1: Personal information */}
        <section className="user-account-section" aria-label={t("Personopplysninger", "Personal information")}>
          <div className="user-account-section-head">
            <h3>{t("Personopplysninger", "Personal information")}</h3>
          </div>
          <form className="user-account-form" onSubmit={handleSavePersonal}>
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
            <Field label={t("Rolle", "Role")} group>
              <Select
                label={t("Rolle", "Role")}
                value={role}
                onChange={setRole}
                options={personalRoleOptions}
              />
            </Field>
            <div className="user-account-section-actions">
              <Button tone="secondary" type="submit" disabled={savingPersonal}>
                <Check size={15} aria-hidden="true" />
                {savingPersonal
                  ? t("Lagrer…", "Saving…")
                  : t("Lagre personopplysninger", "Save personal information")}
              </Button>
            </div>
          </form>
        </section>

        {/* Section 2: User account */}
        <section className="user-account-section" aria-label={t("Brukerkonto", "User account")}>
          <div className="user-account-section-head">
            <h3>{t("Brukerkonto", "User account")}</h3>
            <AccountStatusBadge status={status} t={t} />
          </div>

          {!isRealMode && (
            <p className="muted user-account-help">
              {t(
                "Kontolivssyklus (aktivering, brukernavn og tilbakestilling) styres av ekte backend-modus.",
                "Account lifecycle actions (activation, usernames, and recovery) are managed in real backend mode.",
              )}
            </p>
          )}

          {credentialNotice && (
            <div className="user-account-credential-box" role="status" aria-live="polite">
              <div className="user-account-credential-head">
                <Link2 size={16} aria-hidden="true" />
                <strong>
                  {credentialNotice.kind === "activation"
                    ? t("Engangslenke for kontoaktivering", "One-time account activation link")
                    : t("Engangslenke for passordtilbakestilling", "One-time password reset link")}
                </strong>
              </div>
              <p className="muted">
                {credentialNotice.kind === "activation"
                  ? t(
                      `Del denne lenken sikkert med @${credentialNotice.username}. Lenken kan kun brukes én gang og vises bare nå.`,
                      `Share this link securely with @${credentialNotice.username}. It is single-use and shown only once.`,
                    )
                  : t(
                      `Del tilbakestillingslenken sikkert med @${credentialNotice.username}. Lenken kan kun brukes én gang og vises bare nå.`,
                      `Share this reset link securely with @${credentialNotice.username}. It is single-use and shown only once.`,
                    )}
              </p>
              {credentialNotice.extraNote && (
                <p className="user-account-warning-inline">{credentialNotice.extraNote}</p>
              )}
              <div className="user-account-credential-row">
                <code className="user-account-code">{fullCredentialUrl}</code>
                <Button
                  tone="secondary"
                  className="btn-compact"
                  onClick={() => void copyValue(fullCredentialUrl, "link")}
                >
                  {copiedField === "link" ? <Check size={14} /> : <Copy size={14} />}
                  {t("Kopier lenke", "Copy link")}
                </Button>
              </div>
              <div className="user-account-credential-row">
                <code className="user-account-code">{credentialNotice.token}</code>
                <Button
                  tone="ghost"
                  className="btn-compact"
                  onClick={() => void copyValue(credentialNotice.token, "token")}
                >
                  {copiedField === "token" ? <Check size={14} /> : <Copy size={14} />}
                  {t("Kopier kode", "Copy token")}
                </Button>
              </div>
              <span className="muted user-account-expiry">
                <Clock size={13} aria-hidden="true" />
                {t("Utløper:", "Expires:")}{" "}
                {new Date(credentialNotice.expiresAt).toLocaleString()}
              </span>
            </div>
          )}

          {needsReauth && (
            <form className="user-account-reauth-box" onSubmit={handleSubmitReauth}>
              <div className="user-account-credential-head">
                <Lock size={16} aria-hidden="true" />
                <strong>{t("Bekreft identiteten din", "Confirm your identity")}</strong>
              </div>
              <p className="muted">
                {t(
                  "Denne kontohandlingen krever nylig bekreftelse med ditt administratorpassord.",
                  "This sensitive account action requires recent verification with your administrator password.",
                )}
              </p>
              <Field label={t("Ditt passord", "Your password")}>
                <Input
                  id={reauthPwId}
                  type="password"
                  autoComplete="current-password"
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  required
                />
              </Field>
              {actorTotpEnabled && (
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
              <div className="user-account-inline-actions">
                <Button
                  tone="ghost"
                  disabled={reauthBusy}
                  onClick={() => {
                    setNeedsReauth(false);
                    pendingActionRef.current = null;
                  }}
                >
                  {t("Avbryt", "Cancel")}
                </Button>
                <Button tone="primary" type="submit" disabled={reauthBusy}>
                  <Check size={15} aria-hidden="true" />
                  {reauthBusy ? t("Bekrefter…", "Verifying…") : t("Bekreft og fortsett", "Verify and continue")}
                </Button>
              </div>
            </form>
          )}

          {accountError && (
            <div className="user-account-error" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{accountError}</span>
            </div>
          )}

          {/* Participant only: Access to Kost + Create user account */}
          {isRealMode && !userId && (
            <div className="user-account-empty-state">
              <div className="user-account-callout-head">
                <UserPlus size={17} aria-hidden="true" />
                <strong>{t("Tilgang til Kost", "Access to Kost")}</strong>
              </div>
              <p className="muted">
                {t(
                  "Deltakeren kan delta i økonomiske grupper, fordelingsregler, utgifter og oppgjør, men kan ikke logge inn ennå. Eksisterende økonomihistorikk og medlemskap beholdes når brukerkonto opprettes.",
                  "This participant can take part in financial groups, distribution rules, expenses, and settlements, but cannot sign in yet. Existing financial history and memberships are preserved when creating a user account.",
                )}
              </p>
              {status === "pending_activation" && (
                <p className="muted">
                  {t("En ny konto erstatter den ?pne invitasjonen.", "Creating an account replaces the open invitation.")}
                </p>
              )}
              {!showCreateForm ? (
                <Button
                  tone="primary"
                  onClick={() => {
                    setShowCreateForm(true);
                    setAccountError("");
                  }}
                >
                  <UserPlus size={16} aria-hidden="true" />
                  {t("Opprett brukerkonto", "Create user account")}
                </Button>
              ) : (
                <form className="user-account-form" onSubmit={handleCreateAccount}>
                  <Field label={t("Brukernavn *", "Username *")}>
                    <Input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="f.eks. mina"
                      required
                    />
                    {feedback && (
                      <span className={`username-feedback is-${feedback.tone}`} role="status">
                        {feedback.text}
                      </span>
                    )}
                  </Field>
                  <Field label={t("E-post (valgfritt)", "Email (optional)")}>
                    <Input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoCapitalize="none"
                      placeholder="mina@eksempel.no"
                    />
                  </Field>
                  <Field label={t("Kontorolle", "Account role")} group>
                    <Select
                      label={t("Kontorolle", "Account role")}
                      value={accountRole}
                      onChange={setAccountRole}
                      options={accountRoleOptions}
                    />
                  </Field>
                  <p className="muted user-account-help">
                    {t(
                      "Kost oppretter en sikker engangslenke slik at brukeren velger sitt eget passord ved første aktivering.",
                      "Kost generates a secure one-time link so the user chooses their own password during activation.",
                    )}
                  </p>
                  <div className="user-account-inline-actions">
                    <Button
                      tone="ghost"
                      disabled={accountBusy}
                      onClick={() => {
                        setShowCreateForm(false);
                        setUsername("");
                        setEmail("");
                        setAccountError("");
                      }}
                    >
                      {t("Avbryt", "Cancel")}
                    </Button>
                    <Button
                      tone="primary"
                      type="submit"
                      disabled={
                        accountBusy ||
                        availability.kind === "invalid" ||
                        availability.kind === "checking" ||
                        !username.trim()
                      }
                    >
                      <UserPlus size={15} aria-hidden="true" />
                      {accountBusy
                        ? t("Oppretter…", "Creating…")
                        : t("Opprett brukerkonto", "Create user account")}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Existing account (pending_activation, active, disabled) */}
          {isRealMode && userId && (
            <>
              {status === "pending_activation" && (
                <div className="user-account-status-banner is-pending">
                  <Clock size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("Venter på aktivering", "Pending activation")}</strong>
                    <p className="muted">
                      {pendingExpiry
                        ? t(
                            `Kontoen har en aktiv engangslenke som utløper ${new Date(pendingExpiry).toLocaleString()}.`,
                            `This account has an active one-time link expiring ${new Date(pendingExpiry).toLocaleString()}.`,
                          )
                        : t(
                            "Ingen aktiv aktiveringslenke finnes for øyeblikket. Utsted en ny lenke for å la brukeren aktivere kontoen.",
                            "No active activation link is currently issued. Reissue a new link to allow the user to activate.",
                          )}
                    </p>
                  </div>
                </div>
              )}

              {status === "disabled" && (
                <div className="user-account-status-banner is-disabled">
                  <ShieldOff size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("Deaktivert konto", "Disabled account")}</strong>
                    <p className="muted">
                      {t(
                        "Innlogging er deaktivert og tidligere økter er avsluttet. Deltakeridentitet, gruppemedlemskap og økonomisk historikk er bevart.",
                        "Login is disabled and previous sessions are revoked. Participant identity, group memberships, and financial history remain intact.",
                      )}
                    </p>
                  </div>
                </div>
              )}

              <form className="user-account-form" onSubmit={handleSaveAccountDetails}>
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
                    placeholder={t("Ingen e-post registrert", "No email registered")}
                  />
                </Field>
                <div className="user-account-section-actions">
                  <Button
                    tone="secondary"
                    type="submit"
                    disabled={
                      accountBusy ||
                      availability.kind === "invalid" ||
                      availability.kind === "checking" ||
                      (username.trim() === currentUsername && email.trim() === currentEmail)
                    }
                  >
                    <Check size={15} aria-hidden="true" />
                    {accountBusy
                      ? t("Lagrer…", "Saving…")
                      : t("Lagre kontoinformasjon", "Save account details")}
                  </Button>
                </div>
              </form>

              {/* Inline confirmation panel for sensitive administrative actions */}
              {confirmAction && (
                <div className="user-account-confirm-box" role="alertdialog">
                  <div className="user-account-credential-head">
                    <ShieldAlert size={16} aria-hidden="true" />
                    <strong>
                      {confirmAction === "disable"
                        ? t("Deaktiver innlogging?", "Disable login?")
                        : confirmAction === "enable"
                          ? t("Aktiver innlogging?", "Enable login?")
                          : confirmAction === "reset_password"
                            ? t("Tilbakestill passord?", "Reset password?")
                            : confirmAction === "reset_totp"
                              ? t("Tilbakestill tofaktorautentisering?", "Reset two-factor authentication?")
                              : t("Tilbakekall aktiveringslenke?", "Revoke activation link?")}
                    </strong>
                  </div>
                  <p className="muted">
                    {confirmAction === "disable"
                      ? t(
                          "Brukeren vil ikke lenger kunne logge inn og alle aktive økter avsluttes umiddelbart. Deltakeren og all økonomisk historikk bevares.",
                          "The user will no longer be able to sign in and all active sessions will be revoked immediately. The participant and all financial history are preserved.",
                        )
                      : confirmAction === "enable"
                        ? t(
                            "Brukeren vil igjen kunne logge inn med sin eksisterende konto. Tidligere avsluttede økter gjenopprettes ikke.",
                            "The user will be able to sign in again with their existing account. Previously revoked sessions are not restored.",
                          )
                        : confirmAction === "reset_password"
                          ? t(
                              "Det opprettes en ny engangslenke for tilbakestilling av passord. Eventuelle tidligere ubrukte lenker ugyldiggjøres.",
                              "A new one-time password reset link will be issued. Any previous unused reset links will be invalidated.",
                            )
                          : confirmAction === "reset_totp"
                            ? t(
                                "Tofaktorautentisering og gjenopprettingskoder fjernes, og alle aktive økter for brukeren avsluttes umiddelbart.",
                                "Two-factor authentication and recovery codes will be removed, and all active sessions for this user will be revoked immediately.",
                              )
                            : t(
                                "Den utstedte aktiveringslenken vil slutte å fungere umiddelbart. Du kan utstede en ny lenke senere.",
                                "The issued activation link will stop working immediately. You can reissue a new link later.",
                              )}
                  </p>
                  <div className="user-account-inline-actions">
                    <Button
                      tone="ghost"
                      disabled={accountBusy}
                      onClick={() => setConfirmAction(null)}
                    >
                      {t("Avbryt", "Cancel")}
                    </Button>
                    <Button
                      tone={
                        confirmAction === "disable" ||
                        confirmAction === "reset_totp" ||
                        confirmAction === "revoke_activation"
                          ? "danger"
                          : "primary"
                      }
                      disabled={accountBusy}
                      onClick={() => void handleConfirmedAction()}
                    >
                      {t("Bekreft", "Confirm")}
                    </Button>
                  </div>
                </div>
              )}

              {/* Context-appropriate lifecycle & recovery actions */}
              <div className="user-account-action-list">
                {status === "pending_activation" && (
                  <>
                    <Button
                      tone="secondary"
                      disabled={accountBusy}
                      onClick={() => void handleReissueActivation()}
                    >
                      <RefreshCw size={15} aria-hidden="true" />
                      {t("Utsted ny aktiveringslenke", "Reissue activation link")}
                    </Button>
                    <Button
                      tone="ghost"
                      disabled={accountBusy}
                      onClick={() => setConfirmAction("revoke_activation")}
                    >
                      <X size={15} aria-hidden="true" />
                      {t("Tilbakekall aktiveringslenke", "Revoke activation link")}
                    </Button>
                  </>
                )}

                {status === "active" && (
                  <>
                    <Button
                      tone="secondary"
                      disabled={accountBusy}
                      onClick={() => setConfirmAction("reset_password")}
                    >
                      <KeyRound size={15} aria-hidden="true" />
                      {t("Tilbakestill passord", "Reset password")}
                    </Button>

                    {totpEnabled && (
                      <Button
                        tone="secondary"
                        disabled={accountBusy}
                        onClick={() => setConfirmAction("reset_totp")}
                      >
                        <Shield size={15} aria-hidden="true" />
                        {t(
                          "Tilbakestill tofaktorautentisering",
                          "Reset two-factor authentication",
                        )}
                      </Button>
                    )}

                    <Button
                      tone="ghost"
                      disabled={accountBusy}
                      onClick={() => void handleToggleSessions()}
                    >
                      <Monitor size={15} aria-hidden="true" />
                      <span>{t("Aktive økter", "Active sessions")}</span>
                      {typeof person.activeSessionCount === "number" && (
                        <span className="user-account-action-count">
                          {showSessions ? userSessions.length : person.activeSessionCount}
                        </span>
                      )}
                    </Button>

                    {showSessions && (
                      <div className="user-account-sessions-list">
                        {sessionsLoading ? (
                          <p className="muted">{t("Laster økter…", "Loading sessions…")}</p>
                        ) : userSessions.length === 0 ? (
                          <p className="muted">
                            {t("Ingen aktive økter funnet.", "No active sessions found.")}
                          </p>
                        ) : (
                          userSessions.map((s) => (
                            <div key={s.id} className="user-account-session-row">
                              <div className="user-account-session-meta">
                                <strong>
                                  {s.deviceLabel || t("Nettleserøkt", "Browser session")}
                                  {s.isCurrent ? ` (${t("denne", "current")})` : ""}
                                </strong>
                                <span className="muted">
                                  {s.ipAddress || "—"} ·{" "}
                                  {s.lastSeenAt
                                    ? new Date(s.lastSeenAt).toLocaleString()
                                    : ""}
                                </span>
                              </div>
                              {!s.isCurrent && (
                                <Button
                                  tone="ghost"
                                  className="btn-compact"
                                  onClick={() => void handleRevokeSession(s.id)}
                                >
                                  {t("Avslutt", "Revoke")}
                                </Button>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {canDisableAccount ? (
                      <Button
                        tone="danger"
                        disabled={accountBusy}
                        onClick={() => setConfirmAction("disable")}
                      >
                        <UserX size={15} aria-hidden="true" />
                        {t("Deaktiver innlogging", "Disable login")}
                      </Button>
                    ) : (
                      <p className="muted user-account-help">
                        {isLastActiveAdmin
                          ? t(
                              "Siste aktive administrator kan ikke deaktiveres.",
                              "The last active administrator cannot be disabled.",
                            )
                          : t(
                              "Du kan ikke deaktivere din egen aktive konto.",
                              "You cannot disable your own active account.",
                            )}
                      </p>
                    )}
                  </>
                )}

                {status === "disabled" && (
                  <Button
                    tone="primary"
                    disabled={accountBusy}
                    onClick={() => setConfirmAction("enable")}
                  >
                    <UserCheck size={15} aria-hidden="true" />
                    {t("Aktiver innlogging", "Enable login")}
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      <div className="form-actions">
        <Button tone="secondary" onClick={onClose}>
          <CheckCircle2 size={15} aria-hidden="true" />
          {t("Lukk", "Close")}
        </Button>
      </div>
    </div>
  );
}
