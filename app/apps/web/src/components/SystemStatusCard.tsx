import { ChevronDown, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Card, Chip } from "@kost/ui";
import type { RealWorkspaceMeta } from "../api/real-adapter";
import { WEB_VERSION } from "../api/compatibility";
import { BuildDiagnostics } from "./BuildDiagnostics";
import { jobName, jobStateName, needsAttention } from "./jobText";

type Translate = (nb: string, en: string) => string;

/** Long identifiers are shown by their beginning; the whole value is in the tooltip, the button's name and the copy. */
const shorten = (value: string) => (value.length > 14 ? `${value.slice(0, 8)}…` : value);

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="line">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

/** What runs and whether it works. Each job and the diagnostics are one click away. */
export function SystemStatusCard({ status, real, when, canReload, notify, t }: {
  status: RealWorkspaceMeta["systemStatus"] | undefined;
  real: boolean;
  when: (instant: string) => string;
  canReload: () => boolean;
  notify: (message: string) => void;
  t: Translate;
}) {
  const build = document.querySelector<HTMLMetaElement>('meta[name="kost-build-id"]')?.content;
  const jobs = status?.jobs;
  const warnings = jobs?.filter(needsAttention).length ?? 0;
  const waiting = Boolean(jobs?.length) && jobs!.every((job) => job.state === "none");
  const copy = async (text: string, done: string, failed: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(done);
    } catch {
      notify(failed);
    }
  };
  return (
    <Card className="system-card">
      <div className="section-head">
        <h2>{t("Systemstatus", "System status")}</h2>
      </div>
      <div className="system-status-rows">
        <Row label={t("Versjon", "Version")} value={status?.version ?? WEB_VERSION} />
        <Row
          label={t("Frontendbygg", "Frontend build")}
          value={build ? (
            <button
              type="button"
              className="system-id"
              title={build}
              aria-label={`${shorten(build)} – ${t("kopier hele byggnummeret", "copy the whole build number")} ${build}`}
              onClick={() => void copy(
                build,
                t("Byggnummer kopiert", "Build number copied"),
                t("Kunne ikke kopiere byggnummeret", "Could not copy the build number"),
              )}
            >
              {shorten(build)}
              <Copy size={14} aria-hidden="true" />
            </button>
          ) : t("Ukjent", "Unknown")}
        />
        <Row
          label="API"
          value={real
            ? <Chip tone="success">{t("Backend API (v1)", "Backend API (v1)")}</Chip>
            : <Chip>{t("Demo", "Demo")}</Chip>}
        />
        <Row
          label={t("Database", "Database")}
          value={!real ? <Chip>{t("Ikke tilkoblet", "Not connected")}</Chip>
            : status?.database
              ? <Chip tone={status.databaseOk === false ? "warning" : "success"}>{status.database}</Chip>
              : <Chip>{t("Ukjent", "Unknown")}</Chip>}
        />
        {jobs && (
          <Row
            label={t("Siste sikkerhetskopi", "Latest backup")}
            value={status.lastBackupAt ? when(status.lastBackupAt) : t("Ingen ennå", "None yet")}
          />
        )}
      </div>
      {jobs && jobs.length > 0 && (
        <details className="system-disclosure" open={warnings > 0}>
          <summary>
            <span>{t("Bakgrunnsjobber", "Background jobs")}</span>
            <Chip tone={warnings ? "warning" : waiting ? "neutral" : "success"}>
              {warnings
                ? t(`${warnings} trenger tilsyn`, `${warnings} need${warnings === 1 ? "s" : ""} attention`)
                : waiting ? t("Ikke kjørt ennå", "Not run yet") : t("Ingen feil", "No errors")}
            </Chip>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="system-status-rows">
            {jobs.map((job) => (
              <Row
                key={job.name}
                label={
                  <>
                    <span>{jobName(job.name, t)}</span>
                    <small>
                      {job.lastSuccessAt
                        ? `${t("Sist vellykket", "Last successful")} ${when(job.lastSuccessAt)}`
                        : t("Ingen vellykket kjøring ennå", "No successful run yet")}
                    </small>
                  </>
                }
                value={
                  <Chip tone={needsAttention(job) ? "warning" : job.state === "ok" ? "success" : "neutral"}>
                    {jobStateName(job.state, t)}
                  </Chip>
                }
              />
            ))}
          </div>
        </details>
      )}
      <details className="system-disclosure">
        <summary>
          <span>{t("Diagnostikk", "Diagnostics")}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="system-data-actions">
          <Button onClick={() => void copy(
            JSON.stringify({
              frontendBuild: build ?? null,
              backendVersion: status?.version ?? null,
              mode: real ? "real" : "demo",
            }, null, 2),
            t("Diagnostikk kopiert", "Diagnostics copied"),
            t("Kunne ikke kopiere diagnostikk", "Could not copy diagnostics"),
          )}>
            {t("Kopier diagnostikk", "Copy diagnostics")}
          </Button>
          {real && <BuildDiagnostics t={t} canReload={canReload} />}
        </div>
      </details>
    </Card>
  );
}
