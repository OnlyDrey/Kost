import type { RealJobStatus } from "../api/real-adapter";

type Translate = (nb: string, en: string) => string;

export function jobName(name: string, t: Translate): string {
  switch (name) {
    case "backup":
      return t("Sikkerhetskopiering", "Backup job");
    case "auto-payment":
      return t("Automatisk betaling", "Automatic payment");
    case "alerts":
      return t("Varsler", "Alerts");
    case "retention":
      return t("Opprydding", "Cleanup");
    case "recovery-retention":
      return t("Gamle gjenopprettingskopier", "Old recovery copies");
    default:
      return name;
  }
}

export function jobStateName(state: RealJobStatus["state"], t: Translate): string {
  switch (state) {
    case "ok":
      return t("I orden", "OK");
    case "failed":
      return t("Feilet", "Failed");
    case "stalled":
      return t("Henger", "Stalled");
    case "overdue":
      return t("Ikke kjørt på to dager", "Not run for two days");
    default:
      return t("Ikke kjørt ennå", "Not run yet");
  }
}

/** A job that has not run yet is not a warning; a server just started has none. */
export const needsAttention = (job: RealJobStatus) => job.state !== "ok" && job.state !== "none";
