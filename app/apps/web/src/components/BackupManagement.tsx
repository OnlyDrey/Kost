import { useId, useState } from "react";
import { Copy, Info, Shield } from "lucide-react";
import { Button, Card, Chip, Dialog } from "@kost/ui";
import type { RealBackupSummary } from "../api/real-adapter";
import { BackupEncryption, type BackupEncryptionState } from "./BackupEncryption";
import { InfoHint } from "./InfoHint";

type Translate = (nb: string, en: string) => string;

const FIRST = 5;

function backupType(trigger: string | undefined, t: Translate): string {
  switch (trigger) {
    case "MANUAL":
      return t("Manuell", "Manual");
    case "SCHEDULED":
      return t("Automatisk", "Automatic");
    case "PRE_MIGRATION":
      return t("Før oppgradering", "Before an upgrade");
    case "PRE_RESTORE":
      return t("Før gjenoppretting", "Before a restore");
    default:
      return trigger || t("Ukjent", "Unknown");
  }
}

function backupSize(bytes: number, t: Translate): string {
  const kb = Math.max(1, Math.round(bytes / 1024));
  if (!Number.isFinite(kb)) return t("Ukjent", "Unknown");
  if (kb < 1024) return `${kb} KB`;
  return `${new Intl.NumberFormat(t("nb-NO", "en-GB"), { maximumFractionDigits: 1 }).format(kb / 1024)} MB`;
}

/** What the server says about this one file, whatever the setting for new backups is now. */
function Encryption({ backup, t }: { backup: RealBackupSummary; t: Translate }) {
  return (
    <span className="backup-encryption-state">
      <Chip tone={backup.isEncrypted ? "success" : "warning"}>
        {backup.isEncrypted ? t("Kryptert", "Encrypted") : t("Ikke kryptert", "Not encrypted")}
      </Chip>
      {backup.availability === "SERVER_ONLY" && <small>{t("Bare på serveren", "On the server only")}</small>}
      {backup.availability === "MISSING" && <Chip tone="danger">{t("Filen mangler", "File missing")}</Chip>}
    </span>
  );
}

/** Backups across the full width: the setting for new ones, and what is known about each one made. */
export function BackupManagement({ backups, unavailable, encryption, when, onCreate, onEncryptionChange, notify, t }: {
  backups: RealBackupSummary[];
  /** The list could not be loaded, which is not the same as having none. */
  unavailable: boolean;
  encryption: BackupEncryptionState | undefined;
  when: (instant: string) => string;
  onCreate: () => void;
  onEncryptionChange: (enabled: boolean) => void;
  notify: (message: string) => void;
  t: Translate;
}) {
  const [all, setAll] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const tableId = useId();
  const shown = all ? backups : backups.slice(0, FIRST);
  const details = backups.find((b) => b.id === detailsId);
  const headings = {
    created: t("Opprettet", "Created"),
    type: t("Type", "Type"),
    size: t("Størrelse", "Size"),
    encryption: t("Kryptering", "Encryption"),
  };
  const copyName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      notify(t("Filnavn kopiert", "File name copied"));
    } catch {
      notify(t("Kunne ikke kopiere filnavnet", "Could not copy the file name"));
    }
  };
  return (
    <Card className="system-card backup-management">
      <div className="section-head">
        <div className="backup-title">
          <h2>{t("Sikkerhetskopier", "Backups")}</h2>
          <InfoHint label={t("Hvor lenge kopier beholdes", "How long backups are kept")}>
            {t(
              "Automatiske kopier fjernes når de er eldre enn serverens lagringstid, men den nyeste hele beholdes alltid. Andre kopier i listen fjernes ikke av seg selv. Lagringstiden settes på serveren.",
              "Automatic backups are removed when they are older than the server's retention time, but the newest intact one is always kept. Other backups in the list are not removed by themselves. The retention time is set on the server.",
            )}
          </InfoHint>
        </div>
        <Button tone="primary" onClick={onCreate}>
          <Shield size={17} aria-hidden="true" />
          {t("Opprett sikkerhetskopi", "Create backup")}
        </Button>
      </div>
      {encryption && <BackupEncryption state={encryption} t={t} onChange={onEncryptionChange} />}
      {backups.length === 0 ? (
        <p className="muted">
          {unavailable
            ? t("Listen over sikkerhetskopier kunne ikke lastes.", "The list of backups could not be loaded.")
            : t("Ingen sikkerhetskopier ennå.", "No backups yet.")}
        </p>
      ) : (
        <table id={tableId} className="backup-table" aria-label={t("Sikkerhetskopier som er laget", "Backups made")}>
          <thead>
            <tr>
              {Object.values(headings).map((heading) => <th key={heading} scope="col">{heading}</th>)}
              <th scope="col"><span className="sr-only">{t("Handlinger", "Actions")}</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((b) => (
              <tr key={b.id}>
                <th scope="row">{when(b.createdAt)}</th>
                <td className="backup-type">{backupType(b.trigger, t)}</td>
                <td className="backup-size">{backupSize(b.sizeBytes, t)}</td>
                <td className="backup-sealed"><Encryption backup={b} t={t} /></td>
                <td className="backup-actions">
                  <Button
                    tone="ghost"
                    className="icon-btn"
                    title={t("Detaljer", "Details")}
                    aria-label={t(`Detaljer om kopien fra ${when(b.createdAt)}`, `Details of the backup from ${when(b.createdAt)}`)}
                    onClick={() => setDetailsId(b.id)}
                  >
                    <Info size={17} aria-hidden="true" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {shown.some((b) => b.availability === "SERVER_ONLY") && (
        <p className="muted system-card-note">
          {t(
            "Kopier merket «bare på serveren» er ikke kryptert med serverens nøkkel og kan ikke lastes ned gjennom Kost. Bare den som drifter serveren, kan hente dem.",
            "Copies marked “on the server only” are not encrypted with the server's key and cannot be downloaded through Kost. Only whoever runs the server can fetch them.",
          )}
        </p>
      )}
      {backups.length > FIRST && (
        <Button tone="ghost" className="backup-more" aria-expanded={all} aria-controls={tableId} onClick={() => setAll(!all)}>
          {all ? t("Vis færre", "Show fewer") : t(`Vis alle ${backups.length}`, `Show all ${backups.length}`)}
        </Button>
      )}
      {details && (
        <Dialog size="sm" title={t("Sikkerhetskopi", "Backup")} closeLabel={t("Lukk", "Close")} onClose={() => setDetailsId(null)}>
          <dl className="backup-details">
            <dt>{headings.created}</dt>
            <dd>{when(details.createdAt)}</dd>
            <dt>{headings.type}</dt>
            <dd>{backupType(details.trigger, t)}</dd>
            <dt>{headings.size}</dt>
            <dd>{backupSize(details.sizeBytes, t)}</dd>
            <dt>{headings.encryption}</dt>
            <dd><Encryption backup={details} t={t} /></dd>
            <dt>{t("Filnavn", "File name")}</dt>
            <dd className="backup-file-name">{details.fileName}</dd>
          </dl>
          <Button onClick={() => void copyName(details.fileName)}>
            <Copy size={16} aria-hidden="true" />
            {t("Kopier filnavn", "Copy file name")}
          </Button>
        </Dialog>
      )}
    </Card>
  );
}
