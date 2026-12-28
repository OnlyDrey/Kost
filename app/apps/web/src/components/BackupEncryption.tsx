import { useState } from "react";
import { Button } from "@kost/ui";

type Translate = (nb: string, en: string) => string;

export interface BackupEncryptionState {
  enabled: boolean;
  keyConfigured: boolean;
  keyId: string | null;
}

/** Shows whether new backups are sealed, and lets an administrator change it (PD-16). */
export function BackupEncryption({ state, t, onChange }: {
  state: BackupEncryptionState;
  t: Translate;
  onChange: (enabled: boolean) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const close = () => {
    setConfirming(false);
    setUnderstood(false);
  };
  return (
    <div className="stack backup-encryption">
      <div className="line">
        <span>{t("Kryptering av sikkerhetskopier", "Backup encryption")}</span>
        <strong>{state.enabled ? t("På", "On") : t("Av", "Off")}</strong>
      </div>
      {state.enabled && !state.keyConfigured && (
        <p className="auth-notice" role="alert">
          {t(
            "Serveren mangler krypteringsnøkkelen. Ingen sikkerhetskopier blir laget før BACKUP_ENCRYPTION_KEY er satt.",
            "The server has no encryption key. No backups are made until BACKUP_ENCRYPTION_KEY is set.",
          )}
        </p>
      )}
      {!state.enabled && (
        <p className="muted">
          {t(
            "Nye sikkerhetskopier lagres ukryptert. De kan ikke lastes ned gjennom Kost, men alle som får tak i filene på serveren, kan lese dem.",
            "New backups are stored unencrypted. They cannot be downloaded through Kost, but anyone who gets hold of the files on the server can read them.",
          )}
        </p>
      )}
      {state.enabled && state.keyConfigured && (
        <p className="muted">
          {t(
            `Den som drifter serveren, må oppbevare en kopi av nøkkelen (${state.keyId}) et annet sted enn sikkerhetskopiene. Uten den kan de ikke gjenopprettes.`,
            `Whoever runs the server must keep a copy of the key (${state.keyId}) somewhere else than the backups. Without it they cannot be restored.`,
          )}
        </p>
      )}
      {!confirming ? (
        <Button
          tone="secondary"
          type="button"
          disabled={!state.enabled && !state.keyConfigured}
          onClick={() => (state.enabled ? setConfirming(true) : onChange(true))}
        >
          {state.enabled ? t("Slå av kryptering", "Turn off encryption") : t("Slå på kryptering", "Turn on encryption")}
        </Button>
      ) : (
        <div className="stack" role="group" aria-label={t("Bekreft ukrypterte sikkerhetskopier", "Confirm unencrypted backups")}>
          <p className="muted">
            {t(
              "Sikkerhetskopiene inneholder hele husholdningens data, også lønn og private grupper. Uten kryptering kan hvem som helst med tilgang til filen på serveren lese alt. Kopiene kan ikke lastes ned gjennom Kost. Tidligere kopier endres ikke.",
              "Backups hold all of the household's data, including salaries and private groups. Without encryption anyone who can reach the file on the server can read everything. The copies cannot be downloaded through Kost. Earlier copies are not changed.",
            )}
          </p>
          <label className="check-row">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>{t("Jeg forstår og vil ha ukrypterte sikkerhetskopier", "I understand and want unencrypted backups")}</span>
          </label>
          <Button tone="danger" type="button" disabled={!understood} onClick={() => { close(); onChange(false); }}>
            {t("Bekreft: slå av", "Confirm: turn off")}
          </Button>
          <Button tone="secondary" type="button" onClick={close}>
            {t("Avbryt", "Cancel")}
          </Button>
        </div>
      )}
    </div>
  );
}
