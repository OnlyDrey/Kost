import { useState } from "react";
import { AlertTriangle, Check, KeyRound, Lock, RefreshCw, Shield } from "lucide-react";
import { Button, Card, Field, Input, Select } from "@kost/ui";
import { ApiError } from "../api/http-client";
import type { RealBackendClient, SetupStatus } from "../api/real-adapter";

type Translate = (nb: string, en: string) => string;

export function AuthShell({
  title,
  subtitle,
  lang,
  onToggleLang,
  children,
}: {
  title: string;
  subtitle: string;
  lang?: "nb" | "en";
  onToggleLang?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="auth-shell">
      <Card className="auth-card">
        <div
          className="auth-brand"
          style={{ justifyContent: "space-between", width: "100%" }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <span className="brand-mark" aria-hidden="true" />
            <b>Kost</b>
          </span>
          {onToggleLang && lang && (
            <Button
              tone="ghost"
              onClick={onToggleLang}
              aria-label={lang === "nb" ? "Switch to English" : "Bytt til norsk"}
            >
              {lang === "nb" ? "EN" : "NB"}
            </Button>
          )}
        </div>
        <div className="auth-heading">
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
        </div>
        {children}
      </Card>
    </div>
  );
}

export function BackendUnavailableScreen({
  message,
  onRetry,
  lang,
  onToggleLang,
  t,
}: {
  message: string;
  onRetry: () => void;
  lang?: "nb" | "en";
  onToggleLang?: () => void;
  t: Translate;
}) {
  return (
    <AuthShell
      title={t("Kan ikke koble til serveren", "Cannot connect to backend")}
      subtitle={t(
        "Kost kjører i ekte backend-modus og faller ikke stille tilbake til demodata.",
        "Kost is running in real backend mode and will not silently fall back to demo data.",
      )}
      lang={lang}
      onToggleLang={onToggleLang}
    >
      <div className="auth-alert" role="alert">
        <AlertTriangle size={18} aria-hidden="true" />
        <span>{message}</span>
      </div>
      <Button tone="primary" onClick={onRetry}>
        <RefreshCw size={16} aria-hidden="true" />
        {t("Prøv igjen", "Retry connection")}
      </Button>
    </AuthShell>
  );
}

export function SetupScreen({
  client,
  status,
  onComplete,
  lang,
  onToggleLang,
  t,
}: {
  client: RealBackendClient;
  status: SetupStatus;
  onComplete: () => void;
  lang?: "nb" | "en";
  onToggleLang?: () => void;
  t: Translate;
}) {
  const defaultPeriod = new Date().toISOString().slice(0, 7);
  const [householdName, setHouseholdName] = useState("");
  const [adminDisplayName, setAdminDisplayName] = useState("");
  const [adminUsername, setAdminUsername] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [currencySymbol, setCurrencySymbol] = useState("kr");
  const [language, setLanguage] = useState<"nb" | "en">("nb");
  const [initialPeriodKey, setInitialPeriodKey] = useState(defaultPeriod);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adminPassword.length < 15) {
      setError(
        t(
          "Administratorpassordet må være minst 15 tegn (passord uten 2FA).",
          "Administrator password must be at least 15 characters (password-only authentication).",
        ),
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      await client.initializeSetup(
        {
          householdName: householdName.trim(),
          adminDisplayName: adminDisplayName.trim(),
          adminUsername: adminUsername.trim(),
          ...(adminEmail.trim() ? { adminEmail: adminEmail.trim() } : {}),
          adminPassword,
          currencySymbol,
          timeZone: "Europe/Oslo",
          language,
          initialPeriodKey,
        },
        setupToken.trim() || undefined,
      );
      onComplete();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : t("Kunne ikke fullføre oppsett.", "Could not complete setup."),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={t("Førstegangsoppsett", "First-time setup")}
      subtitle={t(
        "Opprett husholdning og første administratorkonto for denne Kost-installasjonen.",
        "Create your household and initial administrator account for this Kost installation.",
      )}
      lang={lang}
      onToggleLang={onToggleLang}
    >
      <form className="stack" onSubmit={submit}>
        {status.bootstrapTokenRequired && (
          <Field label={t("Oppsettsnøkkel (SETUP_BOOTSTRAP_TOKEN)", "Setup bootstrap token")}>
            <Input
              required
              type="password"
              autoComplete="off"
              value={setupToken}
              onChange={(e) => setSetupToken(e.target.value)}
            />
          </Field>
        )}
        <Field label={t("Husholdningsnavn", "Household name")}>
          <Input
            required
            placeholder={t("F.eks. Husholdning", "e.g. Household")}
            value={householdName}
            onChange={(e) => setHouseholdName(e.target.value)}
          />
        </Field>
        <div className="drawer-field-pair">
          <Field label={t("Visningsnavn", "Display name")}>
            <Input
              required
              value={adminDisplayName}
              onChange={(e) => setAdminDisplayName(e.target.value)}
            />
          </Field>
          <Field label={t("Brukernavn", "Username")}>
            <Input
              required
              autoComplete="username"
              value={adminUsername}
              onChange={(e) => setAdminUsername(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t("E-post (valgfritt)", "Email (optional)")}>
          <Input
            type="email"
            autoComplete="email"
            value={adminEmail}
            onChange={(e) => setAdminEmail(e.target.value)}
          />
        </Field>
        <Field label={t("Passord (minst 15 tegn)", "Password (min. 15 characters)")}>
          <Input
            required
            type="password"
            autoComplete="new-password"
            value={adminPassword}
            onChange={(e) => setAdminPassword(e.target.value)}
          />
        </Field>
        <div className="drawer-field-pair">
          <Field label={t("Valuta", "Currency")}>
            <Select
              label={t("Valuta", "Currency")}
              value={currencySymbol}
              onChange={setCurrencySymbol}
              options={["kr", "€", "$", "£"].map((v) => ({ value: v, label: v }))}
            />
          </Field>
          <Field label={t("Språk", "Language")}>
            <Select
              label={t("Språk", "Language")}
              value={language}
              onChange={(v) => setLanguage(v as "nb" | "en")}
              options={[
                { value: "nb", label: "Norsk bokmål" },
                { value: "en", label: "English" },
              ]}
            />
          </Field>
        </div>
        <Field label={t("Startperiode (ÅÅÅÅ-MM)", "Initial period (YYYY-MM)")}>
          <Input
            required
            pattern="\d{4}-(0[1-9]|1[0-2])"
            value={initialPeriodKey}
            onChange={(e) => setInitialPeriodKey(e.target.value)}
          />
        </Field>
        {error && (
          <div className="auth-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        <Button tone="primary" type="submit" disabled={busy}>
          <Check size={16} aria-hidden="true" />
          {busy
            ? t("Oppretter…", "Initializing…")
            : t("Fullfør oppsett", "Complete setup")}
        </Button>
      </form>
    </AuthShell>
  );
}

export function LoginScreen({
  client,
  onAuthenticated,
  lang,
  onToggleLang,
  t,
}: {
  client: RealBackendClient;
  onAuthenticated: () => void;
  lang?: "nb" | "en";
  onToggleLang?: () => void;
  t: Translate;
}) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await client.login({
        identifier: identifier.trim(),
        password,
        rememberMe,
        ...(needsTotp && !useRecovery && totpCode.trim()
          ? { totpCode: totpCode.trim() }
          : {}),
        ...(needsTotp && useRecovery && recoveryCode.trim()
          ? { recoveryCode: recoveryCode.trim() }
          : {}),
      });
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiError && err.code === "TOTP_REQUIRED") {
        setNeedsTotp(true);
        setError(
          t(
            "Skriv inn 6-sifret tofaktorkode eller en gjenopprettingskode.",
            "Enter your 6-digit two-factor code or a recovery code.",
          ),
        );
      } else if (err instanceof ApiError && err.code === "ACCOUNT_LOCKED") {
        setError(
          t(
            "Kontoen er midlertidig låst etter for mange feilede forsøk. Prøv igjen senere.",
            "Account is temporarily locked after too many failed attempts. Try again later.",
          ),
        );
      } else if (err instanceof ApiError && err.isNetworkError) {
        setError(
          t(
            "Kan ikke nå Kost-serveren. Kontroller at backend kjører.",
            "Cannot reach Kost backend. Check that the server is running.",
          ),
        );
      } else {
        setError(
          t(
            "Ugyldig brukernavn, passord eller kode.",
            "Invalid username, password, or verification code.",
          ),
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={t("Logg inn", "Sign in")}
      subtitle={t(
        "Logg inn med din lokale Kost-konto.",
        "Sign in with your local Kost account.",
      )}
      lang={lang}
      onToggleLang={onToggleLang}
    >
      <form className="stack" onSubmit={submit}>
        <Field label={t("Brukernavn eller e-post", "Username or email")}>
          <Input
            required
            autoComplete="username"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </Field>
        <Field label={t("Passord", "Password")}>
          <Input
            required
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {needsTotp && (
          <div className="stack">
            {!useRecovery ? (
              <Field label={t("Tofaktorkode (6 siffer)", "Two-factor code (6 digits)")}>
                <Input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                />
              </Field>
            ) : (
              <Field label={t("Gjenopprettingskode", "Recovery code")}>
                <Input
                  required
                  autoComplete="off"
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                />
              </Field>
            )}
            <Button
              tone="ghost"
              onClick={() => setUseRecovery((v) => !v)}
            >
              <KeyRound size={15} aria-hidden="true" />
              {useRecovery
                ? t("Bruk tofaktorkode i stedet", "Use 2FA code instead")
                : t("Bruk gjenopprettingskode", "Use a recovery code")}
            </Button>
          </div>
        )}
        <label className="inline-check">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
          />
          <span>{t("Husk denne enheten", "Remember this device")}</span>
        </label>
        {error && (
          <div className="auth-alert" role="alert">
            <Shield size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        <Button tone="primary" type="submit" disabled={busy}>
          <Lock size={16} aria-hidden="true" />
          {busy ? t("Logger inn…", "Signing in…") : t("Logg inn", "Sign in")}
        </Button>
      </form>
    </AuthShell>
  );
}
