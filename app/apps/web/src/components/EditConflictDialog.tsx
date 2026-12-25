import { useState } from "react";
import { Button, Dialog } from "@kost/ui";
import type { ConflictChoices, ConflictRow } from "./editConflict";

/**
 * Opens over an editor whose save was refused. It saves nothing: reapplying
 * only refills the form, so the user validates and saves it again.
 */
export function EditConflictDialog({ rows, available, t, onReapply, onUseLatest, onClose }: {
  rows: ConflictRow[];
  /** False when the record is gone or no longer visible to this user. */
  available: boolean;
  t: (nb: string, en: string) => string;
  onReapply: (choices: ConflictChoices) => void;
  onUseLatest: () => void;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<ConflictChoices>({});
  const undecided = rows.some((row) => row.source === "both" && !choices[row.key]);
  const note = {
    mine: t("Endret av deg", "Changed by you"),
    theirs: t("Endret av andre", "Changed by someone else"),
    both: t("Endret av begge – velg verdi", "Changed by both – choose a value"),
  };

  return (
    <Dialog title={t("Endret av noen andre", "Changed by someone else")} layout="center" size="md"
      closeLabel={t("Lukk", "Close")} onClose={onClose}>
      <div className="edit-conflict">
        {!available ? (
          <p role="alert">{t(
            "Oppføringen er ikke lenger tilgjengelig. Utkastet ligger fortsatt i skjemaet, men kan ikke lagres.",
            "This record is no longer available. Your draft is still in the form, but cannot be saved.",
          )}</p>
        ) : (
          <>
            <p className="muted">{t(
              "Ingenting er lagret. Sammenlign, og lagre på nytt fra skjemaet.",
              "Nothing was saved. Compare, then save again from the form.",
            )}</p>
            {!rows.length && (
              <p>{t(
                "Feltene i skjemaet er like. Oppføringen ble endret på andre måter.",
                "The fields in this form are the same. The record changed in other ways.",
              )}</p>
            )}
            {rows.map((row) => (
              <fieldset key={row.key} className="edit-conflict-row">
                <legend>{row.label}<span className="muted"> · {note[row.source]}</span></legend>
                {(["mine", "theirs"] as const).map((side) => {
                  const heading = side === "mine" ? t("Ditt utkast", "Your draft") : t("Siste versjon", "Latest version");
                  const value = <span className="edit-conflict-value"><small className="muted">{heading}</small>{row[side]}</span>;
                  return row.source === "both" ? (
                    <label key={side} className="edit-conflict-side edit-conflict-choice">
                      <input type="radio" name={`conflict-${row.key}`} checked={choices[row.key] === side}
                        aria-label={`${row.label}: ${heading}`}
                        onChange={() => setChoices((current) => ({ ...current, [row.key]: side }))} />
                      {value}
                    </label>
                  ) : <div key={side} className="edit-conflict-side">{value}</div>;
                })}
              </fieldset>
            ))}
          </>
        )}
        <div className="edit-conflict-actions">
          {available ? (
            <>
              <Button tone="ghost" type="button" onClick={onUseLatest}>
                {t("Bruk siste versjon", "Use latest version")}
              </Button>
              <Button tone="primary" type="button" disabled={undecided} onClick={() => onReapply(choices)}>
                {t("Bruk mine endringer på nytt", "Reapply my changes")}
              </Button>
            </>
          ) : (
            <Button tone="primary" type="button" onClick={onClose}>{t("Tilbake til skjemaet", "Back to the form")}</Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
