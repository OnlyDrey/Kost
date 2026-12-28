import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Copy, Download, ShieldCheck, X } from "lucide-react";
import { Button } from "@kost/ui";
import { recoveryLimits } from "./AccountRecovery";

export interface RecoveryCodesModalProps {
  codes: string[];
  generatedAt?: string;
  en: boolean;
  onComplete: () => void;
}

export function buildRecoveryCodesFileContent(
  codes: string[],
  en: boolean,
  generatedAt?: string,
): string {
  const dateLabel = generatedAt
    ? new Date(generatedAt).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  if (en) {
    return [
      "Kost — Recovery codes",
      `Generated: ${dateLabel}`,
      "",
      "Each recovery code works once: to recover your account if you forget your",
      "password, or to sign in if you lose your authenticator app.",
      "Store this file in a secure password manager or offline safe location.",
      "",
      ...codes,
      "",
    ].join("\n");
  }

  return [
    "Kost — Gjenopprettingskoder",
    `Generert: ${dateLabel}`,
    "",
    "Hver gjenopprettingskode virker én gang: for å gjenopprette kontoen hvis du",
    "glemmer passordet, eller for å logge inn hvis du mister autentiseringsappen.",
    "Oppbevar denne filen i en sikker passordbehandler eller på et trygt sted.",
    "",
    ...codes,
    "",
  ].join("\n");
}

export function RecoveryCodesModal({
  codes,
  generatedAt,
  en,
  onComplete,
}: RecoveryCodesModalProps) {
  const t = (nb: string, eng: string) => (en ? eng : nb);
  const dialogRef = useRef<HTMLElement>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [downloaded, setDownloaded] = useState(false);
  const [showDismissWarning, setShowDismissWarning] = useState(false);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current
      ?.querySelector<HTMLElement>("button,input")
      ?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, []);

  const requestDismiss = () => {
    if (savedConfirmed) {
      onComplete();
    } else {
      setShowDismissWarning(true);
    }
  };

  const handleCopyAll = async () => {
    const payload = codes.join("\n");
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(payload);
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 3000);
    } catch {
      setCopyState("error");
    }
  };

  const handleDownload = () => {
    const text = buildRecoveryCodesFileContent(codes, en, generatedAt);
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement("a");
      a.href = url;
      a.download = "kost-recovery-codes.txt";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setDownloaded(true);
    } finally {
      setTimeout(() => {
        if (typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(url);
        }
      }, 1000);
    }
  };

  return createPortal(
    <div
      className="overlay overlay-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestDismiss();
      }}
    >
      <section
        ref={dialogRef}
        className="dialog dialog-center recovery-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recovery-codes-title"
        aria-describedby="recovery-codes-desc"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            requestDismiss();
          }
          if (e.key === "Tab") {
            const nodes = Array.from(
              dialogRef.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not([hidden]):not(:disabled),[tabindex="0"]',
              ) ?? [],
            ).filter((n) => n.getClientRects().length > 0);
            const first = nodes[0];
            const last = nodes.at(-1);
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header className="recovery-modal-head">
          <div className="recovery-modal-title-group">
            <span className="recovery-modal-icon" aria-hidden="true">
              <ShieldCheck size={20} />
            </span>
            <h2 id="recovery-codes-title">
              {t("Gjenopprettingskoder", "Recovery codes")}
            </h2>
          </div>
          <Button
            className="icon-btn"
            aria-label={t("Lukk", "Close")}
            onClick={requestDismiss}
          >
            <X size={19} />
          </Button>
        </header>

        <div className="dialog-body recovery-modal-body">
          <p id="recovery-codes-desc" className="muted recovery-modal-intro">
            {t(
              "Bruk disse engangskodene hvis du mister passordet eller autentiseringsappen. Del dem ikke med noen, heller ikke administratoren. Kodene vises kun én gang og kan ikke hentes frem senere.",
              "Use these single-use codes if you lose your password or authenticator app. Do not share them with anyone, not even the administrator. They are shown only once and cannot be retrieved later.",
            )}{" "}
            {recoveryLimits(t)}
          </p>

          <div
            className="recovery-codes-grid"
            role="list"
            aria-label={t("Gjenopprettingskoder", "Recovery codes")}
          >
            {codes.map((code, index) => (
              <div key={`${index}-${code}`} className="recovery-code-item" role="listitem">
                <code>{code}</code>
              </div>
            ))}
          </div>

          <div className="recovery-modal-tools">
            <Button tone="secondary" onClick={() => void handleCopyAll()}>
              {copyState === "copied" ? <Check size={16} /> : <Copy size={16} />}
              {copyState === "copied"
                ? t("Kopiert", "Copied")
                : t("Kopier alle", "Copy all")}
            </Button>
            <Button tone="secondary" onClick={handleDownload}>
              {downloaded ? <Check size={16} /> : <Download size={16} />}
              {t("Last ned", "Download")}
            </Button>
          </div>

          {copyState === "copied" && (
            <p className="recovery-feedback recovery-feedback-ok" role="status">
              {t(
                "Alle gjenopprettingskoder ble kopiert til utklippstavlen.",
                "All recovery codes were copied to your clipboard.",
              )}
            </p>
          )}
          {copyState === "error" && (
            <p className="recovery-feedback recovery-feedback-warn" role="alert">
              {t(
                "Kunne ikke kopiere automatisk. Bruk «Last ned» eller merk kodene manuelt.",
                "Could not copy automatically. Use Download or select the codes manually.",
              )}
            </p>
          )}

          <label className="recovery-confirm-check">
            <input
              type="checkbox"
              checked={savedConfirmed}
              onChange={(e) => {
                setSavedConfirmed(e.target.checked);
                if (e.target.checked) setShowDismissWarning(false);
              }}
            />
            <span>
              {t(
                "Jeg har lagret gjenopprettingskodene mine.",
                "I have saved my recovery codes.",
              )}
            </span>
          </label>

          {showDismissWarning && !savedConfirmed && (
            <div className="recovery-dismiss-warning" role="alert">
              <div className="recovery-dismiss-warning-text">
                <AlertTriangle size={17} aria-hidden="true" />
                <span>
                  {t(
                    "Gjenopprettingskodene kan ikke vises på nytt etter at du lukker dette vinduet. Er du sikker på at du vil lukke uten å lagre dem?",
                    "Recovery codes cannot be shown again after closing this dialog. Are you sure you want to close without saving them?",
                  )}
                </span>
              </div>
              <div className="recovery-dismiss-warning-actions">
                <Button
                  tone="secondary"
                  onClick={() => setShowDismissWarning(false)}
                >
                  {t("Gå tilbake", "Go back")}
                </Button>
                <Button tone="danger" onClick={onComplete}>
                  {t("Lukk uten å lagre", "Close without saving")}
                </Button>
              </div>
            </div>
          )}
        </div>

        <footer className="recovery-modal-footer">
          <Button
            tone="primary"
            disabled={!savedConfirmed}
            onClick={onComplete}
          >
            {t("Ferdig", "Done")}
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
