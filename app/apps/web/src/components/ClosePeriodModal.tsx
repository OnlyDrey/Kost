import { useEffect, useState } from "react";
import { AlertTriangle, Lock, X } from "lucide-react";
import { Button, Dialog } from "@kost/ui";
import { ApiError } from "../api/http-client";

export interface ClosePeriodWarning {
  code: string;
  message: string;
}

export interface ClosePeriodModalProps {
  periodKey: string;
  periodLabel: string;
  en: boolean;
  isRealMode: boolean;
  localMetrics: {
    unpaidCount: number;
    unknownAmountCount: number;
    missingContributionsLabel: string;
  };
  loadChecklist?: () => Promise<{
    warningCount: number;
    warnings: ClosePeriodWarning[];
    canCloseWithConfirmation: boolean;
    checklistVersion?: string;
  }>;
  onConfirm: (checklistVersion?: string) => Promise<void> | void;
  onClose: () => void;
}

export function ClosePeriodModal({
  periodKey,
  periodLabel,
  en,
  isRealMode,
  localMetrics,
  loadChecklist,
  onConfirm,
  onClose,
}: ClosePeriodModalProps) {
  const t = (nb: string, eng: string) => (en ? eng : nb);
  const [loadingChecklist, setLoadingChecklist] = useState(Boolean(isRealMode && loadChecklist));
  const [warnings, setWarnings] = useState<ClosePeriodWarning[]>([]);
  const [checklistError, setChecklistError] = useState<string | null>(null);
  const [checklistVersion, setChecklistVersion] = useState<string>();
  const [checkNumber, setCheckNumber] = useState(0);
  const [canClose, setCanClose] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!isRealMode || !loadChecklist) return;
    let cancelled = false;
    setLoadingChecklist(true);
    setCanClose(false);
    setChecklistError(null);
    void loadChecklist()
      .then((res) => {
        if (cancelled) return;
        setWarnings(res.warnings ?? []);
        setChecklistVersion(res.checklistVersion);
        setCanClose(res.canCloseWithConfirmation);
        setLoadingChecklist(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setChecklistError(
          err instanceof Error && err.message
            ? err.message
            : en
              ? "Could not load the period validation checklist."
              : "Kunne ikke hente kontrolliste for perioden.",
        );
        setLoadingChecklist(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isRealMode, loadChecklist, periodKey, en, checkNumber]);

  const blocked = isRealMode && (!loadChecklist || loadingChecklist || !canClose || !!checklistError);

  const hasWarnings =
    warnings.length > 0 ||
    localMetrics.unpaidCount > 0 ||
    localMetrics.unknownAmountCount > 0;

  const handleConfirm = async () => {
    if (submitting || blocked) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onConfirm(checklistVersion);
    } catch (err) {
      if (err instanceof ApiError && err.code === "CHECKLIST_CHANGED") {
        setCanClose(false);
        setCheckNumber(number => number + 1);
      }
      setSubmitError(
        err instanceof Error && err.message
          ? err.message
          : t("Kunne ikke avslutte perioden.", "Could not close the period."),
      );
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      title={t("Avslutt periode", "Close period")}
      layout="center"
      onClose={() => {
        if (!submitting) onClose();
      }}
      footer={
        <>
          <Button
            tone="secondary"
            disabled={submitting}
            onClick={onClose}
          >
            <X size={16} />
            {t("Avbryt", "Cancel")}
          </Button>
          <Button
            tone={hasWarnings ? "warning" : "primary"}
            disabled={submitting || blocked}
            onClick={() => void handleConfirm()}
          >
            <Lock size={16} />
            {submitting
              ? t("Avslutter…", "Closing…")
              : t("Avslutt periode", "Close period")}
          </Button>
        </>
      }
    >
      <div className="stack close-period-modal-body">
        <div className="close-period-summary-banner">
          <strong>{periodLabel}</strong>
          <small className="muted">{periodKey}</small>
        </div>

        <p className="muted close-period-explain">
          {t(
            "Når perioden avsluttes, låses fordelingene og det lagres et historisk øyeblikksbilde. Senere endringer må registreres som korrigeringer eller etter gjenåpning.",
            "Closing this period freezes its allocations and stores an immutable historical snapshot. Later adjustments must be recorded as corrections or after reopening.",
          )}
        </p>

        <div className="close-period-metrics">
          <div className="line">
            <span className="muted">{t("Ubetalte utgifter", "Unpaid expenses")}</span>
            <strong>{localMetrics.unpaidCount}</strong>
          </div>
          <div className="line">
            <span className="muted">{t("Ukjente beløp", "Unknown amounts")}</span>
            <strong>{localMetrics.unknownAmountCount}</strong>
          </div>
          <div className="line">
            <span className="muted">{t("Manglende bidrag", "Missing contributions")}</span>
            <strong>{localMetrics.missingContributionsLabel}</strong>
          </div>
        </div>

        {loadingChecklist && (
          <p className="muted" role="status">
            {t("Kontrollerer periodestatus…", "Running period validation checks…")}
          </p>
        )}

        {checklistError && (
          <p className="recovery-feedback recovery-feedback-warn" role="alert">
            {checklistError}
          </p>
        )}
        {checklistError && <Button type="button" onClick={() => setCheckNumber(number => number + 1)}>
          {t("Prøv igjen", "Try again")}
        </Button>}

        {warnings.length > 0 && (
          <div className="close-period-warnings" role="region" aria-label={t("Advarsler", "Warnings")}>
            <div className="close-period-warnings-head">
              <AlertTriangle size={16} aria-hidden="true" />
              <strong>
                {t(
                  `${warnings.length} kontrollpunkt før avslutning`,
                  `${warnings.length} validation warning(s)`,
                )}
              </strong>
            </div>
            <ul>
              {warnings.slice(0, 6).map((w, idx) => (
                <li key={`${w.code}-${idx}`}>{w.message}</li>
              ))}
              {warnings.length > 6 && (
                <li className="muted">
                  {t(
                    `+ ${warnings.length - 6} flere varsler`,
                    `+ ${warnings.length - 6} more warning(s)`,
                  )}
                </li>
              )}
            </ul>
          </div>
        )}

        {!isRealMode && (
          <small className="muted">
            {t(
              "Demo: videreføring og historisk korrigering krever ekte backend.",
              "Demo: carry-forward and historical corrections require the production backend.",
            )}
          </small>
        )}

        {submitError && (
          <p className="recovery-feedback recovery-feedback-warn" role="alert">
            {submitError}
          </p>
        )}
      </div>
    </Dialog>
  );
}
