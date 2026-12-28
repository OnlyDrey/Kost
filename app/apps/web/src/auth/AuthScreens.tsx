import { useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  RefreshCw,
  Shield,
  Sun,
  Terminal,
} from "lucide-react";
import { Button, Card, Field, Input, Select } from "@kost/ui";
import { ApiError } from "../api/http-client";
import { errorMessage } from "../api/error-messages";
import type { RealBackendClient, SetupStatus } from "../api/real-adapter";
import type { UiLanguage, UiTheme } from "./ui-preferences";
import { WEB_VERSION } from "../api/compatibility";

type Translate = (nb: string, en: string) => string;


const MONTHS_NB = [
  "Januar",
  "Februar",
  "Mars",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const CURRENCY_OPTIONS: { value: "kr" | "€" | "$" | "£"; nb: string; en: string }[] = [
  { value: "kr", nb: "kr — Norske kroner", en: "kr — Norwegian krone" },
  { value: "€", nb: "€ — Euro", en: "€ — Euro" },
  { value: "$", nb: "$ — Amerikanske dollar", en: "$ — US dollar" },
  { value: "£", nb: "£ — Britiske pund", en: "£ — British pound" },
];

function formatPeriodDisplay(year: number, month: number, lang: UiLanguage): string {
  const names = lang === "en" ? MONTHS_EN : MONTHS_NB;
  return `${names[month - 1] ?? names[0]} ${year}`;
}

function toPeriodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export interface AuthChromeProps {
  lang: UiLanguage;
  onChangeLang: (lang: UiLanguage) => void;
  theme: UiTheme;
  onChangeTheme: (theme: UiTheme) => void;
  version?: string;
  t: Translate;
}

function HeaderDropdown({
  triggerLabel,
  triggerContent,
  align = "right",
  children,
}: {
  triggerLabel: string;
  triggerContent: React.ReactNode;
  align?: "left" | "right";
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="auth-menu-wrap" ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className="auth-header-btn"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {triggerContent}
        <ChevronDown size={14} aria-hidden="true" className="auth-chevron" />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          className={`auth-menu auth-menu-${align}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function AuthShell({
  title,
  subtitle,
  headerSlot,
  lang,
  onChangeLang,
  theme,
  onChangeTheme,
  version = WEB_VERSION,
  t,
  children,
}: AuthChromeProps & {
  title?: string;
  subtitle?: string;
  headerSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const themeLabel =
    theme === "light"
      ? t("Lys", "Light")
      : theme === "dark"
        ? t("Mørk", "Dark")
        : t("System", "System");

  return (
    <div className="auth-shell">
      <header className="auth-topbar">
        <div className="auth-topbar-inner">
          <div className="auth-brand">
            <span className="brand-mark" aria-hidden="true" />
            <b>Kost</b>
          </div>
          <div className="auth-controls">
            <HeaderDropdown
              triggerLabel={t(
                "NO – Velg språk (valgt: Norsk bokmål)",
                "EN – Choose language (selected: English)",
              )}
              triggerContent={
                <>
                  <Globe size={16} aria-hidden="true" />
                  <span className="auth-header-code">
                    {lang === "nb" ? "NO" : "EN"}
                  </span>
                </>
              }
            >
              {(close) => (
                <>
                  {(
                    [
                      ["nb", "Norsk bokmål", "NO"],
                      ["en", "English", "EN"],
                    ] as const
                  ).map(([value, label, code]) => (
                    <button
                      key={value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={lang === value}
                      className={`auth-menu-item${lang === value ? " is-selected" : ""}`}
                      onClick={() => {
                        onChangeLang(value);
                        close();
                      }}
                    >
                      <span className="auth-menu-label">
                        <span>{label}</span>
                        <span className="auth-menu-meta">{code}</span>
                      </span>
                      {lang === value && <Check size={15} aria-hidden="true" />}
                    </button>
                  ))}
                </>
              )}
            </HeaderDropdown>

            <HeaderDropdown
              triggerLabel={t(
                `${themeLabel} – velg utseende`,
                `${themeLabel} – choose appearance`,
              )}
              triggerContent={
                <>
                  <ThemeIcon size={16} aria-hidden="true" />
                  <span className="auth-header-theme-text">{themeLabel}</span>
                </>
              }
            >
              {(close) => (
                <>
                  {(
                    [
                      ["light", Sun, t("Lys", "Light")],
                      ["dark", Moon, t("Mørk", "Dark")],
                      ["system", Monitor, t("System", "System")],
                    ] as const
                  ).map(([value, Icon, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={theme === value}
                      className={`auth-menu-item${theme === value ? " is-selected" : ""}`}
                      onClick={() => {
                        onChangeTheme(value);
                        close();
                      }}
                    >
                      <span className="auth-menu-label">
                        <Icon size={15} aria-hidden="true" />
                        <span>{label}</span>
                      </span>
                      {theme === value && <Check size={15} aria-hidden="true" />}
                    </button>
                  ))}
                </>
              )}
            </HeaderDropdown>
          </div>
        </div>
      </header>

      <main className="auth-main">
        <Card className="auth-card">
          {headerSlot}
          {title && (
            <div className="auth-heading">
              <h1>{title}</h1>
              {subtitle && <p className="muted">{subtitle}</p>}
            </div>
          )}
          {children}
        </Card>
      </main>

      <footer className="auth-footer">
        <span>Kost · v{version}</span>
      </footer>
    </div>
  );
}

export function AuthLoadingScreen(props: AuthChromeProps) {
  return (
    <AuthShell
      {...props}
      title={props.t("Kobler til Kost", "Connecting to Kost")}
      subtitle={props.t(
        "Kontrollerer serverstatus og tilgang…",
        "Checking server status and access…",
      )}
    >
      <div className="auth-loading-bar" role="status" aria-live="polite">
        <span className="auth-loading-indicator" />
      </div>
    </AuthShell>
  );
}

export function BackendUnavailableScreen({
  message,
  onRetry,
  incompatible,
  ...chrome
}: AuthChromeProps & {
  message: string;
  onRetry: () => void;
  /** The server answered, but this build may not be used with it. */
  incompatible?: boolean;
}) {
  const { t } = chrome;
  return (
    <AuthShell
      {...chrome}
      title={incompatible
        ? t("Versjonene passer ikke sammen", "Versions do not match")
        : t("Kan ikke koble til serveren", "Cannot connect to backend")}
      subtitle={t(
        "Kost kjører i ekte backend-modus og faller ikke stille tilbake til demodata.",
        "Kost is running in real backend mode and will not silently fall back to demo data.",
      )}
    >
      <div className="auth-alert" role="alert">
        <AlertTriangle size={18} aria-hidden="true" />
        <div className="auth-alert-body">
          <strong>{incompatible
            ? t("Oppdatering nødvendig", "Update required")
            : t("Tilkobling utilgjengelig", "Connection unavailable")}</strong>
          <span>{message}</span>
        </div>
      </div>
      <Button tone="primary" className="auth-submit-btn" onClick={onRetry}>
        <RefreshCw size={16} aria-hidden="true" />
        {t("Prøv igjen", "Retry connection")}
      </Button>
    </AuthShell>
  );
}

function MaskedField({
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  helper,
  error,
  showLabel,
  hideLabel,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
  helper?: string;
  error?: string;
  showLabel: string;
  hideLabel: string;
  required?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  const helperId = useId();
  const errorId = useId();

  return (
    <div className="auth-field">
      <label className="auth-field-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="auth-input-wrap">
        <Input
          id={inputId}
          required={required}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={
            [helper ? helperId : "", error ? errorId : ""].filter(Boolean).join(" ") ||
            undefined
          }
          className="auth-input auth-input-with-toggle"
        />
        <button
          type="button"
          className="auth-visibility-btn"
          aria-label={visible ? hideLabel : showLabel}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? (
            <EyeOff size={18} aria-hidden="true" />
          ) : (
            <Eye size={18} aria-hidden="true" />
          )}
        </button>
      </div>
      {helper && (
        <p id={helperId} className="auth-field-help">
          {helper}
        </p>
      )}
      {error && (
        <p id={errorId} className="auth-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function SixDigitCodeInput({
  id,
  label,
  value,
  onChange,
  invalid = false,
  disabled = false,
  helper,
  autoFocus = false,
  inputRef: externalRef,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (digits: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  helper?: string;
  autoFocus?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const internalRef = useRef<HTMLInputElement>(null);
  const inputRef = externalRef ?? internalRef;
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const helperId = useId();

  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [autoFocus, inputRef]);

  const syncCaret = (el: HTMLInputElement | null, len = value.length) => {
    const pos = el?.selectionStart ?? len;
    setCaret(Math.max(0, Math.min(pos, 5)));
  };

  const handleRaw = (raw: string) => {
    const clean = raw.replace(/[^\d]/g, "").slice(0, 6);
    setCaret(Math.min(clean.length, 5));
    onChange(clean);
  };

  const activeSlotIndex = focused ? Math.min(caret, Math.min(value.length, 5)) : -1;

  return (
    <div className="auth-field">
      <label className="auth-field-label" htmlFor={id}>
        {label}
      </label>
      <div
        className={`activation-code-group${focused ? " is-focused" : ""}${
          invalid ? " is-invalid" : ""
        }${disabled ? " is-disabled" : ""}`}
        onClick={() => inputRef.current?.focus()}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={12}
          disabled={disabled}
          value={value}
          onFocus={(e) => {
            setFocused(true);
            syncCaret(e.currentTarget, value.length);
          }}
          onBlur={() => setFocused(false)}
          onSelect={(e) => syncCaret(e.currentTarget, value.length)}
          onKeyUp={(e) => syncCaret(e.currentTarget, value.length)}
          onChange={(e) => handleRaw(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (pasted) {
              e.preventDefault();
              handleRaw(pasted);
            }
          }}
          aria-invalid={invalid}
          aria-describedby={helper ? helperId : undefined}
          className="activation-code-input"
        />
        <div className="activation-code-slots" aria-hidden="true">
          <div className="activation-slot-triplet">
            {[0, 1, 2].map((idx) => (
              <span
                key={idx}
                className={`activation-slot${
                  activeSlotIndex === idx ? " is-current" : ""
                }${value[idx] !== undefined ? " is-filled" : ""}`}
              >
                {value[idx] ?? ""}
              </span>
            ))}
          </div>
          <span className="activation-slot-sep" />
          <div className="activation-slot-triplet">
            {[3, 4, 5].map((idx) => (
              <span
                key={idx}
                className={`activation-slot${
                  activeSlotIndex === idx ? " is-current" : ""
                }${value[idx] !== undefined ? " is-filled" : ""}`}
              >
                {value[idx] ?? ""}
              </span>
            ))}
          </div>
        </div>
      </div>
      {helper && (
        <p id={helperId} className="auth-field-help">
          {helper}
        </p>
      )}
    </div>
  );
}

type ActivationMethod = "docker" | "portainer" | "windows";

type ActivationErrorState =
  | { kind: "none" }
  | { kind: "incomplete" }
  | { kind: "invalid"; remainingAttempts?: number }
  | { kind: "expired" }
  | { kind: "consumed" }
  | { kind: "locked" }
  | { kind: "rateLimited" }
  | { kind: "alreadyInitialized" }
  | { kind: "network" }
  | { kind: "api"; message: string };

const DEPLOYMENT_COMMANDS: Record<
  ActivationMethod,
  {
    label: string;
    command: string;
    instructionNb: string;
    instructionEn: string;
  }
> = {
  docker: {
    label: "Docker Compose",
    command: "docker compose exec kost kost setup-code",
    instructionNb: "Kjør fra mappen som inneholder Compose-filen:",
    instructionEn: "Run from the directory containing the Compose file:",
  },
  portainer: {
    label: "Portainer",
    command: "kost setup-code",
    instructionNb: "Åpne konsollen til Kost-containeren og kjør:",
    instructionEn: "Open the console of the Kost container and run:",
  },
  windows: {
    label: "Windows",
    command: ".\\scripts\\kost-local.ps1 setup-code",
    instructionNb: "Åpne PowerShell i Kost-mappen og kjør:",
    instructionEn: "Open PowerShell in the Kost repository and run:",
  },
};

export function ActivationScreen({
  client,
  status,
  sessionExpiredNotice = false,
  onActivated,
  ...chrome
}: AuthChromeProps & {
  client: RealBackendClient;
  status: SetupStatus;
  sessionExpiredNotice?: boolean;
  onActivated: () => void;
}) {
  const { t } = chrome;
  const [digits, setDigits] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [method, setMethod] = useState<ActivationMethod>("docker");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState<ActivationErrorState>({ kind: "none" });
  const submittingRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const codeId = useId();
  const helpPanelId = useId();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const updateDigits = (raw: string) => {
    const clean = raw.replace(/[^\d]/g, "").slice(0, 6);
    setDigits(clean);
    if (errorState.kind !== "none") setErrorState({ kind: "none" });
  };

  const handleCopyCommand = async () => {
    const cmd = DEPLOYMENT_COMMANDS[method].command;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(cmd);
      } else {
        const ta = document.createElement("textarea");
        ta.value = cmd;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || busy) return;
    if (digits.length !== 6) {
      setErrorState({ kind: "incomplete" });
      inputRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setErrorState({ kind: "none" });
    try {
      await client.activateSetup(digits);
      onActivated();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "ACTIVATION_CODE_EXPIRED") {
          setErrorState({ kind: "expired" });
        } else if (err.code === "ACTIVATION_CODE_CONSUMED") {
          setErrorState({ kind: "consumed" });
        } else if (err.code === "ACTIVATION_CODE_LOCKED") {
          setErrorState({ kind: "locked" });
        } else if (err.code === "ALREADY_INITIALIZED") {
          setErrorState({ kind: "alreadyInitialized" });
        } else if (err.status === 429 || err.code === "RATE_LIMITED") {
          setErrorState({ kind: "rateLimited" });
        } else if (err.isNetworkError) {
          setErrorState({ kind: "network" });
        } else if (err.code === "ACTIVATION_CODE_INVALID") {
          const remaining =
            typeof err.details?.remainingAttempts === "number"
              ? err.details.remainingAttempts
              : undefined;
          setErrorState({ kind: "invalid", remainingAttempts: remaining });
        } else {
          setErrorState({ kind: "api", message: err.message });
        }
      } else {
        setErrorState({
          kind: "api",
          message: t("Kunne ikke aktivere installasjonen.", "Could not activate installation."),
        });
      }
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const renderedError =
    errorState.kind === "incomplete"
      ? t("Skriv inn alle 6 sifrene i aktiveringskoden.", "Enter all 6 digits of the activation code.")
      : errorState.kind === "invalid"
        ? errorState.remainingAttempts !== undefined
          ? t(
              `Ugyldig aktiveringskode. Kontroller de 6 sifrene og prøv igjen (${errorState.remainingAttempts} forsøk igjen).`,
              `Invalid activation code. Check the 6 digits and try again (${errorState.remainingAttempts} attempts remaining).`,
            )
          : t(
              "Ugyldig aktiveringskode. Generer en ny kode eller kontroller de 6 sifrene og prøv igjen.",
              "Invalid activation code. Generate a new code or check the 6 digits and try again.",
            )
        : errorState.kind === "expired"
          ? t(
              "Aktiveringskoden har utløpt. Generer en ny kode for å fortsette.",
              "This activation code has expired. Generate a new code to continue.",
            )
          : errorState.kind === "consumed"
            ? t(
                "Aktiveringskoden er allerede brukt. Generer en ny kode hvis oppsettet ikke er fullført.",
                "This activation code has already been used. Generate a new code if setup is not complete.",
              )
            : errorState.kind === "locked"
              ? t(
                  "For mange feilede forsøk på denne aktiveringskoden. Generer en ny kode for å fortsette.",
                  "Too many failed attempts for this activation code. Generate a new code to continue.",
                )
              : errorState.kind === "rateLimited"
                ? t(
                    "For mange forsøk på kort tid. Vent et øyeblikk og prøv igjen.",
                    "Too many requests in a short time. Wait a moment and try again.",
                  )
                : errorState.kind === "alreadyInitialized"
                  ? t(
                      "Denne Kost-installasjonen er allerede aktivert. Last siden på nytt for å logge inn.",
                      "This Kost installation is already initialized. Reload the page to sign in.",
                    )
                  : errorState.kind === "network"
                    ? t(
                        "Kan ikke nå Kost-serveren. Kontroller at backend kjører og prøv igjen.",
                        "Cannot reach the Kost server. Check that the backend is running and try again.",
                      )
                    : errorState.kind === "api"
                      ? errorState.message
                      : "";

  const activeMethod = DEPLOYMENT_COMMANDS[method];

  return (
    <AuthShell
      {...chrome}
      version={status.version ?? chrome.version ?? WEB_VERSION}
      title={t("Velkommen til Kost", "Welcome to Kost")}
      subtitle={t(
        "Aktiver installasjonen for å opprette husholdningen din.",
        "Activate your installation to create your household.",
      )}
    >
      {sessionExpiredNotice && errorState.kind === "none" && (
        <div className="auth-alert is-info" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            {t(
              "Aktiveringsøkten utløp før oppsettet ble fullført. Generer en ny aktiveringskode for å fortsette.",
              "Your activation session expired before setup was completed. Generate a new activation code to continue.",
            )}
          </span>
        </div>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <SixDigitCodeInput
          id={codeId}
          label={t("Aktiveringskode", "Activation code")}
          value={digits}
          onChange={updateDigits}
          invalid={errorState.kind !== "none"}
          disabled={busy}
          inputRef={inputRef}
          helper={t(
            "Skriv inn den 6-sifrede engangskoden generert på serveren.",
            "Enter the 6-digit one-time code generated on your server.",
          )}
        />

        {renderedError && (
          <div className="auth-alert" role="alert">
            <Shield size={16} aria-hidden="true" />
            <span>{renderedError}</span>
          </div>
        )}

        <Button
          tone="primary"
          type="submit"
          disabled={busy}
          className="auth-submit-btn"
        >
          <KeyRound size={16} aria-hidden="true" />
          {busy
            ? t("Aktiverer…", "Activating…")
            : t("Aktiver Kost", "Activate Kost")}
        </Button>
      </form>

      <div className="activation-help">
        <button
          type="button"
          className="activation-help-toggle"
          aria-expanded={helpOpen}
          aria-controls={helpPanelId}
          onClick={() => setHelpOpen((v) => !v)}
        >
          <span className="activation-help-title">
            <HelpCircle size={16} aria-hidden="true" />
            <span>
              {t(
                "Hvordan får jeg en aktiveringskode?",
                "How do I get an activation code?",
              )}
            </span>
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`activation-help-chevron${helpOpen ? " is-open" : ""}`}
          />
        </button>

        {helpOpen && (
          <div id={helpPanelId} className="activation-help-panel">
            <div
              className="activation-method-tabs"
              role="tablist"
              aria-label={t("Installasjonsmetode", "Installation method")}
            >
              {(["docker", "portainer", "windows"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={method === key}
                  className={`activation-method-tab${method === key ? " is-active" : ""}`}
                  onClick={() => {
                    setMethod(key);
                    setCopied(false);
                  }}
                >
                  {DEPLOYMENT_COMMANDS[key].label}
                </button>
              ))}
            </div>

            <div className="activation-method-body" role="tabpanel">
              <p className="auth-field-help">
                {t(activeMethod.instructionNb, activeMethod.instructionEn)}
              </p>
              <div className="activation-cmd-box">
                <div className="activation-cmd-code">
                  <Terminal size={14} aria-hidden="true" />
                  <code>{activeMethod.command}</code>
                </div>
                <button
                  type="button"
                  className="activation-copy-btn"
                  aria-label={
                    copied
                      ? t("Kommando kopiert", "Command copied")
                      : t("Kopier kommando", "Copy command")
                  }
                  onClick={() => void handleCopyCommand()}
                >
                  {copied ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      <span>{t("Kopiert", "Copied")}</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      <span>{t("Kopier", "Copy")}</span>
                    </>
                  )}
                </button>
              </div>
              <p className="activation-help-note">
                {t(
                  "Koden er midlertidig (gyldig i 15 minutter) og kan kun brukes én gang.",
                  "The generated code is temporary (valid for 15 minutes) and single-use.",
                )}
              </p>
            </div>
          </div>
        )}
      </div>
    </AuthShell>
  );
}

type SetupFieldErrors = Partial<
  Record<
    "householdName" | "setupToken" | "adminDisplayName" | "adminUsername" | "adminEmail" | "adminPassword",
    "required" | "tooShort" | "invalidUsername" | "invalidEmail" | "passwordMin15"
  >
>;

type SetupSubmitError =
  | { kind: "none" }
  | { kind: "invalidToken" }
  | { kind: "alreadyInitialized" }
  | { kind: "network" }
  | { kind: "api"; message: string };

export function SetupScreen({
  client,
  status,
  onComplete,
  onSessionExpired,
  ...chrome
}: AuthChromeProps & {
  client: RealBackendClient;
  status: SetupStatus;
  onComplete: () => void;
  onSessionExpired?: () => void;
}) {
  const { lang, onChangeLang, theme, onChangeTheme, t } = chrome;
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1 — Household (sensitive setupToken stays strictly in component memory)
  const [householdName, setHouseholdName] = useState("");
  const [setupToken, setSetupToken] = useState("");

  // Step 2 — Administrator account (password stays strictly in component memory)
  const [adminDisplayName, setAdminDisplayName] = useState("");
  const [adminUsername, setAdminUsername] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");

  // Step 3 — Preferences
  const [currencySymbol, setCurrencySymbol] = useState<"kr" | "€" | "$" | "£">("kr");
  const [startYear, setStartYear] = useState<number>(currentYear);
  const [startMonth, setStartMonth] = useState<number>(currentMonth);

  const [fieldErrors, setFieldErrors] = useState<SetupFieldErrors>({});
  const [submitError, setSubmitError] = useState<SetupSubmitError>({ kind: "none" });
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);

  const householdId = useId();
  const displayNameId = useId();
  const usernameId = useId();
  const emailId = useId();

  const resolveFieldError = (
    key: keyof SetupFieldErrors,
    code?: SetupFieldErrors[keyof SetupFieldErrors],
  ): string | undefined => {
    if (!code) return undefined;
    switch (code) {
      case "required":
        if (key === "setupToken") {
          return t("Skriv inn oppsettsnøkkelen for å fortsette.", "Enter the setup key to continue.");
        }
        return t("Dette feltet må fylles ut.", "This field is required.");
      case "tooShort":
        return t("Må inneholde minst 2 tegn.", "Must be at least 2 characters.");
      case "invalidUsername":
        return t(
          "Bruk 3–40 tegn: bokstaver (a–z), tall, punktum, understrek eller bindestrek.",
          "Use 3–40 characters: letters (a–z), numbers, period, underscore, or hyphen.",
        );
      case "invalidEmail":
        return t("Skriv inn en gyldig e-postadresse.", "Enter a valid email address.");
      case "passwordMin15":
        return t(
          "Passordet må være minst 15 tegn (for innlogging uten 2FA).",
          "Password must be at least 15 characters (for password-only sign-in).",
        );
    }
  };

  const validateStep = (targetStep: 1 | 2 | 3): boolean => {
    const errors: SetupFieldErrors = {};
    if (targetStep === 1) {
      const name = householdName.trim();
      if (!name) errors.householdName = "required";
      else if (name.length < 2) errors.householdName = "tooShort";
      if (status.bootstrapTokenRequired && !setupToken.trim()) {
        errors.setupToken = "required";
      }
    } else if (targetStep === 2) {
      const display = adminDisplayName.trim();
      const user = adminUsername.trim();
      const email = adminEmail.trim();
      if (!display) errors.adminDisplayName = "required";
      else if (display.length < 2) errors.adminDisplayName = "tooShort";

      if (!user) errors.adminUsername = "required";
      else if (!/^[a-zA-Z0-9._-]{3,40}$/.test(user)) {
        errors.adminUsername = "invalidUsername";
      }

      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.adminEmail = "invalidEmail";
      }

      if (adminPassword.length < 15) {
        errors.adminPassword = "passwordMin15";
      }
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const clearFieldError = (key: keyof SetupFieldErrors) => {
    if (!fieldErrors[key]) return;
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleNext = () => {
    setSubmitError({ kind: "none" });
    if (step === 1 && validateStep(1)) {
      setStep(2);
    } else if (step === 2 && validateStep(2)) {
      setStep(3);
    }
  };

  const handleBack = () => {
    setSubmitError({ kind: "none" });
    setFieldErrors({});
    if (step === 2) setStep(1);
    else if (step === 3) setStep(2);
  };

  const handleComplete = async () => {
    if (submittingRef.current || busy) return;
    if (!validateStep(1)) {
      setStep(1);
      return;
    }
    if (!validateStep(2)) {
      setStep(2);
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setSubmitError({ kind: "none" });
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
          language: lang,
          initialPeriodKey: toPeriodKey(startYear, startMonth),
        },
        setupToken.trim() || undefined,
      );
      // Synchronize chosen pre-auth appearance & language with the newly created admin profile
      try {
        await client.http.request("PATCH", "/me/preferences", {
          body: { language: lang, theme },
        });
      } catch {
        // Non-fatal: setup succeeded and preferences remain stored locally
      }
      onComplete();
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === "SETUP_SESSION_EXPIRED" || err.code === "SETUP_ACTIVATION_REQUIRED")
      ) {
        onSessionExpired?.();
        return;
      }
      if (err instanceof ApiError && err.code === "SETUP_TOKEN_INVALID") {
        setSubmitError({ kind: "invalidToken" });
      } else if (err instanceof ApiError && err.code === "ALREADY_INITIALIZED") {
        setSubmitError({ kind: "alreadyInitialized" });
      } else if (err instanceof ApiError && err.isNetworkError) {
        setSubmitError({ kind: "network" });
      } else if (err instanceof ApiError) {
        setSubmitError({ kind: "api", message: err.message });
      } else {
        setSubmitError({
          kind: "api",
          message: t("Kunne ikke fullføre oppsett.", "Could not complete setup."),
        });
      }
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const onFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (step < 3) {
      handleNext();
    } else {
      void handleComplete();
    }
  };

  const stepMeta = [
    {
      num: 1 as const,
      short: t("Husholdning", "Household"),
      title: t("Velkommen til Kost", "Welcome to Kost"),
      subtitle: t(
        "Opprett husholdningen din for å komme i gang.",
        "Create your household to get started.",
      ),
    },
    {
      num: 2 as const,
      short: t("Administratorkonto", "Administrator account"),
      title: t("Administratorkonto", "Administrator account"),
      subtitle: t(
        "Opprett den første kontoen med administratortilgang.",
        "Create the first account with administrator access.",
      ),
    },
    {
      num: 3 as const,
      short: t("Preferanser", "Preferences"),
      title: t("Preferanser", "Preferences"),
      subtitle: t(
        "Velg valuta, språk, utseende og første periode.",
        "Choose currency, language, appearance, and start period.",
      ),
    },
  ];
  const activeMeta = stepMeta[step - 1]!;

  const yearOptions = Array.from({ length: 4 }, (_, idx) => {
    const y = currentYear - 1 + idx;
    return { value: String(y), label: String(y) };
  });
  const monthNames = lang === "en" ? MONTHS_EN : MONTHS_NB;
  const monthOptions = monthNames.map((name, idx) => ({
    value: String(idx + 1),
    label: name,
  }));

  const passwordLen = adminPassword.length;
  const passwordOk = passwordLen >= 15;

  const renderedSubmitError =
    submitError.kind === "invalidToken"
      ? t(
          "Ugyldig oppsettsnøkkel. Kontroller nøkkelen i den lokale serverkonfigurasjonen og prøv igjen.",
          "Invalid setup key. Check the key in your local server configuration and try again.",
        )
      : submitError.kind === "alreadyInitialized"
        ? t(
            "Denne Kost-installasjonen er allerede satt opp. Last siden på nytt for å logge inn.",
            "This Kost installation is already initialized. Reload the page to sign in.",
          )
        : submitError.kind === "network"
          ? t(
              "Kan ikke nå Kost-serveren. Kontroller at backend kjører og prøv igjen.",
              "Cannot reach the Kost server. Check that the backend is running and try again.",
            )
          : submitError.kind === "api"
            ? submitError.message
            : "";

  return (
    <AuthShell
      {...chrome}
      version={status.version ?? chrome.version ?? WEB_VERSION}
      title={activeMeta.title}
      subtitle={activeMeta.subtitle}
      headerSlot={
        <div className="wizard-header">
          <div className="wizard-step-row">
            <span className="wizard-step-count">
              {t(`Steg ${step} av 3`, `Step ${step} of 3`)}
            </span>
            <span className="wizard-step-name">{activeMeta.short}</span>
          </div>
          <div
            className="wizard-progress"
            role="progressbar"
            aria-label={t("Fremdrift i oppsett", "Setup progress")}
            aria-valuenow={step}
            aria-valuemin={1}
            aria-valuemax={3}
          >
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={`wizard-progress-seg${
                  n < step ? " is-done" : n === step ? " is-active" : ""
                }`}
              />
            ))}
          </div>
        </div>
      }
    >
      <form className="auth-form" onSubmit={onFormSubmit} noValidate>
        {step === 1 && (
          <div className="auth-step-fields">
            <div className="auth-field">
              <label className="auth-field-label" htmlFor={householdId}>
                {t("Husholdningsnavn", "Household name")}
              </label>
              <Input
                id={householdId}
                required
                autoComplete="organization"
                placeholder={t("F.eks. Familien Solberg", "e.g. Solberg Household")}
                value={householdName}
                onChange={(e) => {
                  setHouseholdName(e.target.value);
                  clearFieldError("householdName");
                }}
                aria-invalid={Boolean(fieldErrors.householdName)}
                className="auth-input"
              />
              {fieldErrors.householdName && (
                <p className="auth-field-error" role="alert">
                  {resolveFieldError("householdName", fieldErrors.householdName)}
                </p>
              )}
            </div>

            {status.bootstrapTokenRequired && (
              <MaskedField
                label={t("Oppsettsnøkkel", "Setup key")}
                value={setupToken}
                onChange={(val) => {
                  setSetupToken(val);
                  clearFieldError("setupToken");
                }}
                autoComplete="off"
                placeholder={t("Lim inn oppsettsnøkkel", "Paste setup key")}
                helper={t(
                  "Du finner oppsettsnøkkelen i lokal serverkonfigurasjon (apps/api/.env).",
                  "You can find the setup key in your local server configuration (apps/api/.env).",
                )}
                error={resolveFieldError("setupToken", fieldErrors.setupToken)}
                showLabel={t("Vis oppsettsnøkkel", "Show setup key")}
                hideLabel={t("Skjul oppsettsnøkkel", "Hide setup key")}
                required
              />
            )}
          </div>
        )}

        {step === 2 && (
          <div className="auth-step-fields">
            <div className="auth-field">
              <label className="auth-field-label" htmlFor={displayNameId}>
                {t("Visningsnavn", "Display name")}
              </label>
              <Input
                id={displayNameId}
                required
                autoComplete="name"
                placeholder={t("F.eks. Nora Nord", "e.g. Nora Nord")}
                value={adminDisplayName}
                onChange={(e) => {
                  setAdminDisplayName(e.target.value);
                  clearFieldError("adminDisplayName");
                }}
                aria-invalid={Boolean(fieldErrors.adminDisplayName)}
                className="auth-input"
              />
              {fieldErrors.adminDisplayName && (
                <p className="auth-field-error" role="alert">
                  {resolveFieldError("adminDisplayName", fieldErrors.adminDisplayName)}
                </p>
              )}
            </div>

            <div className="auth-field">
              <label className="auth-field-label" htmlFor={usernameId}>
                {t("Brukernavn", "Username")}
              </label>
              <Input
                id={usernameId}
                required
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t("F.eks. nora", "e.g. nora")}
                value={adminUsername}
                onChange={(e) => {
                  setAdminUsername(e.target.value);
                  clearFieldError("adminUsername");
                }}
                aria-invalid={Boolean(fieldErrors.adminUsername)}
                className="auth-input"
              />
              {fieldErrors.adminUsername && (
                <p className="auth-field-error" role="alert">
                  {resolveFieldError("adminUsername", fieldErrors.adminUsername)}
                </p>
              )}
            </div>

            <div className="auth-field">
              <label className="auth-field-label" htmlFor={emailId}>
                {t("E-post (valgfritt)", "Email (optional)")}
              </label>
              <Input
                id={emailId}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                placeholder={t("navn@eksempel.no", "name@example.com")}
                value={adminEmail}
                onChange={(e) => {
                  setAdminEmail(e.target.value);
                  clearFieldError("adminEmail");
                }}
                aria-invalid={Boolean(fieldErrors.adminEmail)}
                className="auth-input"
              />
              {fieldErrors.adminEmail && (
                <p className="auth-field-error" role="alert">
                  {resolveFieldError("adminEmail", fieldErrors.adminEmail)}
                </p>
              )}
            </div>

            <div className="auth-password-block">
              <MaskedField
                label={t("Passord", "Password")}
                value={adminPassword}
                onChange={(val) => {
                  setAdminPassword(val);
                  clearFieldError("adminPassword");
                }}
                autoComplete="new-password"
                placeholder={t("Minst 15 tegn", "At least 15 characters")}
                error={resolveFieldError("adminPassword", fieldErrors.adminPassword)}
                showLabel={t("Vis passord", "Show password")}
                hideLabel={t("Skjul passord", "Hide password")}
                required
              />
              <div
                className={`password-req${passwordOk ? " is-met" : ""}`}
                aria-live="polite"
              >
                <span className="password-req-icon" aria-hidden="true">
                  {passwordOk ? <Check size={14} /> : <Lock size={13} />}
                </span>
                <span>
                  {passwordOk
                    ? t(
                        `${passwordLen} tegn — oppfyller kravet på minst 15 tegn`,
                        `${passwordLen} characters — meets the 15-character minimum`,
                      )
                    : t(
                        `${passwordLen} av 15 tegn (minst 15 tegn kreves)`,
                        `${passwordLen} of 15 characters (minimum 15 required)`,
                      )}
                </span>
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="auth-step-fields">
            <Field label={t("Valuta", "Currency")} group>
              <Select
                label={t("Valuta", "Currency")}
                value={currencySymbol}
                onChange={(v) => setCurrencySymbol(v as "kr" | "€" | "$" | "£")}
                options={CURRENCY_OPTIONS.map((c) => ({
                  value: c.value,
                  label: lang === "en" ? c.en : c.nb,
                }))}
              />
            </Field>

            <Field label={t("Språk", "Language")} group>
              <Select
                label={t("Språk", "Language")}
                value={lang}
                onChange={(v) => onChangeLang(v as UiLanguage)}
                options={[
                  { value: "nb", label: "Norsk bokmål" },
                  { value: "en", label: "English" },
                ]}
              />
            </Field>

            <div className="auth-field">
              <span className="auth-field-label">{t("Utseende", "Appearance")}</span>
              <div
                className="theme-choice-grid"
                role="group"
                aria-label={t("Utseende", "Appearance")}
              >
                {(
                  [
                    ["light", Sun, t("Lys", "Light")],
                    ["dark", Moon, t("Mørk", "Dark")],
                    ["system", Monitor, t("System", "System")],
                  ] as const
                ).map(([value, Icon, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={theme === value}
                    className={`theme-choice-btn${theme === value ? " is-selected" : ""}`}
                    onClick={() => onChangeTheme(value)}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="auth-field">
              <span className="auth-field-label">
                {t("Startperiode", "Start period")}
              </span>
              <div className="period-picker-row">
                <Select
                  label={t("Måned", "Month")}
                  value={String(startMonth)}
                  onChange={(v) => setStartMonth(Number(v))}
                  options={monthOptions}
                />
                <Select
                  label={t("År", "Year")}
                  value={String(startYear)}
                  onChange={(v) => setStartYear(Number(v))}
                  options={yearOptions}
                />
              </div>
              <p className="auth-field-help auth-period-preview">
                <Calendar size={14} aria-hidden="true" />
                <span>
                  {t("Første periode:", "First period:")}{" "}
                  <strong>{formatPeriodDisplay(startYear, startMonth, lang)}</strong>
                </span>
              </p>
            </div>
          </div>
        )}

        {renderedSubmitError && (
          <div className="auth-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <div className="auth-alert-body">
              <span>{renderedSubmitError}</span>
              {submitError.kind === "invalidToken" && step !== 1 && (
                <button
                  type="button"
                  className="auth-inline-link"
                  onClick={() => {
                    setSubmitError({ kind: "none" });
                    setStep(1);
                  }}
                >
                  {t("Gå til steg 1 for å endre oppsettsnøkkel", "Go to step 1 to update setup key")}
                </button>
              )}
            </div>
          </div>
        )}

        <div className={`wizard-actions${step === 1 ? " is-single" : ""}`}>
          {step > 1 && (
            <Button
              tone="secondary"
              className="wizard-back-btn"
              disabled={busy}
              onClick={handleBack}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {t("Tilbake", "Back")}
            </Button>
          )}
          {step < 3 ? (
            <Button tone="primary" type="submit" className="wizard-next-btn">
              {t("Fortsett", "Continue")}
              <ArrowRight size={16} aria-hidden="true" />
            </Button>
          ) : (
            <Button
              tone="primary"
              type="submit"
              disabled={busy}
              className="wizard-next-btn"
            >
              <Check size={16} aria-hidden="true" />
              {busy
                ? t("Oppretter…", "Setting up…")
                : t("Fullfør oppsett", "Complete setup")}
            </Button>
          )}
        </div>
      </form>
    </AuthShell>
  );
}

type LoginErrorKind =
  | { kind: "none" }
  | { kind: "incompleteTotp" }
  | { kind: "expired" }
  | { kind: "rateLimited" }
  | { kind: "locked" }
  | { kind: "network" }
  | { kind: "unavailable" }
  | { kind: "invalid" };

export function LoginScreen({
  client,
  onAuthenticated,
  notice,
  initialIdentifier = "",
  onAbandon,
  ...chrome
}: AuthChromeProps & {
  client: RealBackendClient;
  onAuthenticated: () => void;
  /** Why the person is asked to sign in again. */
  notice?: string;
  initialIdentifier?: string;
  /** Offered beside signing in again: give up what was not saved. */
  onAbandon?: () => void;
}) {
  const { t } = chrome;
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKind, setErrorKind] = useState<LoginErrorKind>({ kind: "none" });
  const submittingRef = useRef(false);
  const lastAutoSubmittedCodeRef = useRef<string | null>(null);
  const totpInputRef = useRef<HTMLInputElement>(null);

  const identifierId = useId();
  const totpId = useId();
  const recoveryId = useId();

  const submitCredentials = async (opts?: { totpCodeOverride?: string }) => {
    if (submittingRef.current || busy) return;
    const activeTotp = (opts?.totpCodeOverride ?? totpCode).replace(/[^\d]/g, "").slice(0, 6);
    if (needsTotp && !useRecovery && activeTotp.length !== 6) {
      setErrorKind({ kind: "incompleteTotp" });
      totpInputRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setErrorKind({ kind: "none" });
    try {
      await client.login({
        identifier: identifier.trim(),
        password,
        rememberMe,
        ...(needsTotp && !useRecovery && activeTotp
          ? { totpCode: activeTotp }
          : {}),
        ...(needsTotp && useRecovery && recoveryCode.trim()
          ? { recoveryCode: recoveryCode.trim() }
          : {}),
      });
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiError && err.code === "TOTP_REQUIRED") {
        lastAutoSubmittedCodeRef.current = null;
        setTotpCode("");
        setRecoveryCode("");
        setUseRecovery(false);
        setNeedsTotp(true);
        setErrorKind({ kind: "none" });
      } else if (
        err instanceof ApiError &&
        (err.code === "CHALLENGE_EXPIRED" ||
          err.code === "TOTP_EXPIRED" ||
          err.code === "SESSION_EXPIRED" ||
          err.code === "MFA_CHALLENGE_EXPIRED")
      ) {
        setErrorKind({ kind: "expired" });
      } else if (
        err instanceof ApiError &&
        (err.status === 429 || err.code === "RATE_LIMITED")
      ) {
        setErrorKind({ kind: "rateLimited" });
      } else if (err instanceof ApiError && err.code === "ACCOUNT_LOCKED") {
        setErrorKind({ kind: "locked" });
      } else if (err instanceof ApiError && (err.code === "SIGN_IN_UNAVAILABLE" || err.status === 500)) {
        setErrorKind({ kind: "unavailable" });
      } else if (err instanceof ApiError && err.isNetworkError) {
        setErrorKind({ kind: "network" });
      } else {
        setErrorKind({ kind: "invalid" });
      }
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCredentials();
  };

  const handleTotpChange = (nextDigits: string) => {
    setTotpCode(nextDigits);
    if (errorKind.kind !== "none") {
      setErrorKind({ kind: "none" });
    }
    if (nextDigits.length < 6) {
      lastAutoSubmittedCodeRef.current = null;
      return;
    }
    if (
      needsTotp &&
      !useRecovery &&
      nextDigits.length === 6 &&
      !busy &&
      !submittingRef.current &&
      lastAutoSubmittedCodeRef.current !== nextDigits
    ) {
      lastAutoSubmittedCodeRef.current = nextDigits;
      void submitCredentials({ totpCodeOverride: nextDigits });
    }
  };

  const handleSwitchAccount = () => {
    lastAutoSubmittedCodeRef.current = null;
    setNeedsTotp(false);
    setUseRecovery(false);
    setTotpCode("");
    setRecoveryCode("");
    setErrorKind({ kind: "none" });
  };

  const renderedError =
    errorKind.kind === "incompleteTotp"
      ? t(
          "Skriv inn alle 6 sifrene fra autentiseringsappen.",
          "Enter all 6 digits from your authenticator app.",
        )
      : errorKind.kind === "expired"
        ? t(
            "Bekreftelsesøkten utløp. Bytt konto eller logg inn på nytt.",
            "Verification challenge expired. Switch account or sign in again.",
          )
        : errorKind.kind === "rateLimited"
          ? t(
              "For mange forsøk på kort tid. Vent et øyeblikk og prøv igjen.",
              "Too many attempts in a short time. Wait a moment and try again.",
            )
          : errorKind.kind === "locked"
            ? t(
                "Kontoen er midlertidig låst etter for mange feilede forsøk. Prøv igjen senere.",
                "Account is temporarily locked after too many failed attempts. Try again later.",
              )
            : errorKind.kind === "network"
              ? t(
                  "Kan ikke nå Kost-serveren. Kontroller at backend kjører.",
                  "Cannot reach the Kost server. Check that the backend is running.",
                )
              : errorKind.kind === "unavailable"
                ? t(
                    "Innlogging er ikke tilgjengelig akkurat nå. Prøv igjen om litt.",
                    "Sign-in is not available right now. Try again shortly.",
                  )
              : errorKind.kind === "invalid"
                ? needsTotp
                  ? useRecovery
                    ? t(
                        "Ugyldig gjenopprettingskode. Kontroller koden og prøv igjen.",
                        "Invalid recovery code. Check the code and try again.",
                      )
                    : t(
                        "Ugyldig bekreftelseskode. Prøv igjen eller bruk en gjenopprettingskode.",
                        "Invalid verification code. Try again or use a recovery code.",
                      )
                  : t(
                      "Ugyldig brukernavn eller passord. Etter flere feil er innlogging sperret en stund.",
                      "Invalid username or password. After several mistakes, sign-in is blocked for a while.",
                    )
                : "";

  return (
    <AuthShell
      {...chrome}
      title={
        needsTotp
          ? useRecovery
            ? t("Gjenopprettingskode", "Recovery code")
            : t("Tofaktorbekreftelse", "Two-factor verification")
          : t("Logg inn", "Sign in")
      }
      subtitle={
        needsTotp
          ? useRecovery
            ? t(
                "Skriv inn en ubrukt gjenopprettingskode for å logge inn.",
                "Enter an unused recovery code to sign in.",
              )
            : t(
                "Skriv inn koden fra autentiseringsappen din.",
                "Enter the code from your authenticator app.",
              )
          : t(
              "Logg inn med din lokale Kost-konto.",
              "Sign in with your local Kost account.",
            )
      }
    >
      {notice && <p className="auth-notice" role="status">{notice}</p>}
      <form className="auth-form" onSubmit={submit} noValidate={needsTotp && !useRecovery}>
        {!needsTotp ? (
          <>
            <div className="auth-field">
              <label className="auth-field-label" htmlFor={identifierId}>
                {t("Brukernavn eller e-post", "Username or email")}
              </label>
              <Input
                id={identifierId}
                required
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="auth-input"
              />
            </div>

            <MaskedField
              label={t("Passord", "Password")}
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              showLabel={t("Vis passord", "Show password")}
              hideLabel={t("Skjul passord", "Hide password")}
              required
            />

            <label className="auth-check-row">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
              />
              <span>{t("Husk denne enheten", "Remember this device")}</span>
            </label>
          </>
        ) : !useRecovery ? (
          <SixDigitCodeInput
            id={totpId}
            label={t("Tofaktorkode (6 siffer)", "Two-factor code (6 digits)")}
            value={totpCode}
            onChange={handleTotpChange}
            invalid={errorKind.kind !== "none"}
            disabled={busy}
            autoFocus
            inputRef={totpInputRef}
          />
        ) : (
          <div className="auth-field">
            <label className="auth-field-label" htmlFor={recoveryId}>
              {t("Gjenopprettingskode", "Recovery code")}
            </label>
            <Input
              id={recoveryId}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="XXXX-XXXX"
              value={recoveryCode}
              onChange={(e) => {
                setRecoveryCode(e.target.value);
                if (errorKind.kind !== "none") setErrorKind({ kind: "none" });
              }}
              className="auth-input"
            />
          </div>
        )}

        {renderedError && (
          <div className="auth-alert" role="alert">
            <Shield size={16} aria-hidden="true" />
            <span>{renderedError}</span>
          </div>
        )}

        <Button
          tone="primary"
          type="submit"
          disabled={busy}
          className="auth-submit-btn"
        >
          <Lock size={16} aria-hidden="true" />
          {busy
            ? t("Bekrefter…", "Verifying…")
            : needsTotp
              ? t("Bekreft og logg inn", "Verify and sign in")
              : t("Logg inn", "Sign in")}
        </Button>

        {needsTotp && (
          <div className="auth-secondary-actions">
            <Button
              tone="ghost"
              className="auth-secondary-action-btn"
              disabled={busy}
              onClick={handleSwitchAccount}
            >
              <ArrowLeftRight size={15} aria-hidden="true" />
              <span>{t("Bytt konto", "Switch account")}</span>
            </Button>
            <Button
              tone="ghost"
              className="auth-secondary-action-btn"
              disabled={busy}
              onClick={() => {
                lastAutoSubmittedCodeRef.current = null;
                setUseRecovery((v) => !v);
                setErrorKind({ kind: "none" });
              }}
            >
              <KeyRound size={15} aria-hidden="true" />
              <span>
                {useRecovery
                  ? t("Bruk tofaktorkode i stedet", "Use verification code")
                  : t("Bruk gjenopprettingskode", "Use recovery code")}
              </span>
            </Button>
          </div>
        )}
        {!needsTotp && (
          <div className="auth-secondary-actions">
            <button
              type="button"
              className="auth-inline-link"
              onClick={() => {
                location.hash = "#/activate-account";
              }}
            >
              {t("Aktiver konto", "Activate account")}
            </button>
            <button
              type="button"
              className="auth-inline-link"
              onClick={() => {
                location.hash = "#/reset-password";
              }}
            >
              {t("Tilbakestill passord", "Reset password")}
            </button>
          </div>
        )}
      </form>
      {onAbandon && (
        <Button tone="secondary" type="button" onClick={onAbandon}>
          {t("Logg ut og forkast utkastet", "Sign out and discard the draft")}
        </Button>
      )}
    </AuthShell>
  );
}

export function ActivateAccountScreen({
  client,
  initialToken = "",
  onDone,
  ...chrome
}: AuthChromeProps & {
  client: RealBackendClient;
  initialToken?: string;
  onDone: () => void;
}) {
  const { t } = chrome;
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activatedUsername, setActivatedUsername] = useState<string | null>(null);

  useEffect(() => {
    if (initialToken) setToken(initialToken);
  }, [initialToken]);

  const minLengthOk = newPassword.length >= 15;
  const matchesConfirm = newPassword.length > 0 && newPassword === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanToken = token.trim();
    if (!cleanToken) {
      setError(t("Skriv inn eller lim inn aktiveringskoden.", "Enter or paste your activation token."));
      return;
    }
    if (!minLengthOk) {
      setError(
        t(
          "Passordet må være minst 15 tegn langt.",
          "Password must be at least 15 characters long.",
        ),
      );
      return;
    }
    if (!matchesConfirm) {
      setError(t("Passordene samsvarer ikke.", "Passwords do not match."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await client.activateAccount(cleanToken, newPassword);
      setActivatedUsername(res.username);
      setToken("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.code === "INVALID_ACTIVATION_TOKEN"
            ? t(
                "Aktiveringslenken eller koden er ugyldig, utløpt eller allerede brukt. Be administratoren om en ny lenke.",
                "The activation link or token is invalid, expired, or already used. Ask your administrator for a new link.",
              )
            : err.message
          : t("Kunne ikke aktivere kontoen.", "Could not activate the account."),
      );
    } finally {
      setBusy(false);
    }
  };

  if (activatedUsername) {
    return (
      <AuthShell
        {...chrome}
        title={t("Kontoen er aktivert", "Account activated")}
        subtitle={t(
          `Kontoen @${activatedUsername} er nå klar til bruk.`,
          `Account @${activatedUsername} is now ready to use.`,
        )}
      >
        <div className="auth-form">
          <p className="muted">
            {t(
              "Logg inn med brukernavnet ditt og passordet du nettopp valgte. Du kan aktivere tofaktorautentisering inne på profilsiden.",
              "Sign in with your username and the password you just chose. You can enable two-factor authentication from your profile page.",
            )}
          </p>
          <Button
            tone="primary"
            className="auth-submit-btn"
            onClick={() => {
              location.hash = "#/login";
              onDone();
            }}
          >
            <ArrowRight size={16} aria-hidden="true" />
            {t("Gå til innlogging", "Go to sign in")}
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      {...chrome}
      title={t("Aktiver brukerkonto", "Activate user account")}
      subtitle={t(
        "Velg ditt personlige passord for å aktivere Kost-kontoen din.",
        "Choose your personal password to activate your Kost account.",
      )}
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        <MaskedField
          label={t("Aktiveringskode", "Activation token")}
          value={token}
          onChange={setToken}
          autoComplete="off"
          showLabel={t("Vis aktiveringskode", "Show activation token")}
          hideLabel={t("Skjul aktiveringskode", "Hide activation token")}
          required
        />

        <MaskedField
          label={t("Nytt passord", "New password")}
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
          showLabel={t("Vis passord", "Show password")}
          hideLabel={t("Skjul passord", "Hide password")}
          required
        />
        <p className={`auth-field-help${minLengthOk ? " is-ok" : ""}`}>
          {minLengthOk
            ? t("Passordkrav oppfylt (minst 15 tegn).", "Password requirement met (at least 15 characters).")
            : t(
                `Passordet må være minst 15 tegn (${newPassword.length}/15).`,
                `Password must be at least 15 characters (${newPassword.length}/15).`,
              )}
        </p>

        <MaskedField
          label={t("Bekreft passord", "Confirm password")}
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          showLabel={t("Vis passord", "Show password")}
          hideLabel={t("Skjul passord", "Hide password")}
          required
        />

        {error && (
          <div className="auth-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <Button tone="primary" type="submit" disabled={busy} className="auth-submit-btn">
          <Check size={16} aria-hidden="true" />
          {busy ? t("Aktiverer…", "Activating…") : t("Aktiver konto", "Activate account")}
        </Button>

        <div className="auth-secondary-actions">
          <Button
            tone="ghost"
            className="auth-secondary-action-btn"
            disabled={busy}
            onClick={() => {
              location.hash = "#/login";
              onDone();
            }}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            <span>{t("Tilbake til innlogging", "Back to sign in")}</span>
          </Button>
        </div>
      </form>
    </AuthShell>
  );
}

export function ResetPasswordScreen({
  client,
  initialToken = "",
  onDone,
  ...chrome
}: AuthChromeProps & {
  client: RealBackendClient;
  initialToken?: string;
  onDone: () => void;
}) {
  const { t } = chrome;
  const [token, setToken] = useState(initialToken);
  /** What the recovery asks for. The server says so when it is given the code alone. */
  const [required, setRequired] = useState<{ kind: string; needs: "CODE" | "PASSWORD" | null; newPassword: boolean } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [proof, setProof] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState<{ passwordChanged: boolean; totpRemoved: boolean } | null>(null);

  const send = async (cleanToken: string, given: Parameters<RealBackendClient["confirmRecovery"]>[1]) => {
    setBusy(true);
    setError("");
    try {
      setCompleted(await client.confirmRecovery(cleanToken, given));
      for (const clear of [setToken, setNewPassword, setConfirmPassword, setCurrentPassword, setProof]) clear("");
    } catch (err) {
      if (err instanceof ApiError && err.code === "RECOVERY_PROOF_REQUIRED") setRequired(err.details as unknown as NonNullable<typeof required>);
      else setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!initialToken) return;
    setToken(initialToken);
    void send(initialToken.trim(), {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanToken = token.trim();
    if (!cleanToken) {
      setError(t("Skriv inn eller lim inn engangskoden.", "Enter or paste the one-time code."));
      return;
    }
    if (!required) return send(cleanToken, {});
    if (required.newPassword && newPassword !== confirmPassword) {
      setError(t("Passordene samsvarer ikke.", "Passwords do not match."));
      return;
    }
    const code = proof.trim();
    await send(cleanToken, {
      ...(required.newPassword ? { newPassword } : {}),
      ...(required.needs === "PASSWORD" ? { currentPassword } : {}),
      ...(required.needs === "CODE" ? (/^\d{6}$/.test(code.replace(/\s/g, "")) ? { totpCode: code.replace(/\s/g, "") } : { recoveryCode: code }) : {}),
    });
  };

  if (completed) {
    return (
      <AuthShell
        {...chrome}
        title={completed.passwordChanged ? t("Passordet er oppdatert", "Password updated") : t("Tofaktorinnlogging er fjernet", "Two-factor sign-in is removed")}
        subtitle={t(
          `Alle enheter er logget ut. Logg inn på nytt${completed.totpRemoved ? ", og slå på tofaktorinnlogging igjen på profilen" : ""}.`,
          `Every device is signed out. Sign in again${completed.totpRemoved ? ", and turn two-factor sign-in back on in your profile" : ""}.`,
        )}
      >
        <Button
          tone="primary"
          className="auth-submit-btn"
          onClick={() => {
            location.hash = "#/login";
            onDone();
          }}
        >
          <ArrowRight size={16} aria-hidden="true" />
          {t("Gå til innlogging", "Go to sign in")}
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      {...chrome}
      title={t("Gjenopprett kontoen", "Recover your account")}
      subtitle={required?.kind === "TWO_FACTOR"
        ? t("Oppgi passordet ditt for å fjerne tofaktorinnlogging.", "Enter your password to remove two-factor sign-in.")
        : t("Du velger det nye passordet selv. Ingen andre skal se det, heller ikke administratoren.", "You choose the new password yourself. Nobody else should see it, not even the administrator.")}
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        <MaskedField
          label={t("Engangskode", "One-time code")}
          value={token}
          onChange={setToken}
          autoComplete="off"
          showLabel={t("Vis engangskode", "Show one-time code")}
          hideLabel={t("Skjul engangskode", "Hide one-time code")}
          required
        />

        {required?.needs === "PASSWORD" && (
          <MaskedField label={t("Nåværende passord", "Current password")} value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password"
            showLabel={t("Vis nåværende passord", "Show current password")} hideLabel={t("Skjul nåværende passord", "Hide current password")} required />
        )}
        {required?.needs === "CODE" && (
          <Field label={t("Tofaktorkode eller gjenopprettingskode", "Two-factor code or recovery code")}>
            <Input value={proof} onChange={(e) => setProof(e.target.value)} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={64} required />
          </Field>
        )}

        {required?.newPassword && <>
        <MaskedField
          label={t("Nytt passord", "New password")}
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
          showLabel={t("Vis passord", "Show password")}
          hideLabel={t("Skjul passord", "Hide password")}
          required
        />

        <MaskedField
          label={t("Bekreft passord", "Confirm password")}
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          showLabel={t("Vis passord", "Show password")}
          hideLabel={t("Skjul passord", "Hide password")}
          required
        />
        </>}

        {error && (
          <div className="auth-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <Button tone="primary" type="submit" disabled={busy} className="auth-submit-btn">
          <KeyRound size={16} aria-hidden="true" />
          {busy ? t("Lagrer…", "Saving…") : !required ? t("Fortsett", "Continue") : required.newPassword ? t("Oppdater passord", "Update password") : t("Fjern tofaktorinnlogging", "Remove two-factor sign-in")}
        </Button>

        <div className="auth-secondary-actions">
          <Button
            tone="ghost"
            className="auth-secondary-action-btn"
            disabled={busy}
            onClick={() => {
              location.hash = "#/login";
              onDone();
            }}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            <span>{t("Tilbake til innlogging", "Back to sign in")}</span>
          </Button>
        </div>
      </form>
    </AuthShell>
  );
}
