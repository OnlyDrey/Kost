import { AlertTriangle } from "lucide-react";
import { Button } from "@kost/ui";
import type { WorkspacePart } from "../api/real-adapter";

const NAMES: Record<WorkspacePart, [nb: string, en: string]> = {
  household: ["husholdning", "household"],
  settings: ["systeminnstillinger", "system settings"],
  preferences: ["personlige valg", "preferences"],
  participants: ["deltakere", "participants"],
  users: ["brukerkontoer", "user accounts"],
  groups: ["grupper", "groups"],
  categories: ["kategorier", "categories"],
  vendors: ["leverandører", "vendors"],
  methods: ["betalingsmåter", "payment methods"],
  rules: ["fordelingsregler", "allocation rules"],
  salary: ["inntekt", "income"],
  periods: ["måneder", "months"],
  templates: ["faste utgifter", "recurring expenses"],
  subscriptions: ["abonnementer", "subscriptions"],
  loans: ["lån", "loans"],
  cards: ["kredittkort", "credit cards"],
  privateLoans: ["private lån", "private loans"],
  history: ["historikk", "history"],
  sessions: ["innlogginger", "sessions"],
  notifications: ["varsler", "notifications"],
  system: ["systemstatus", "system status"],
  backups: ["sikkerhetskopier", "backups"],
  expenses: ["utgifter", "expenses"],
  contributions: ["innskudd", "contributions"],
  settlements: ["oppgjør", "settlements"],
  corrections: ["korreksjoner", "corrections"],
  reconciliation: ["oppgjørsberegning", "settlement figures"],
};

export function UnavailableParts({ parts, onRetry, t }: {
  parts: readonly WorkspacePart[] | undefined;
  onRetry: () => void;
  t: (nb: string, en: string) => string;
}) {
  if (!parts?.length) return null;
  return (
    <div className="unavailable-parts" role="status">
      <AlertTriangle size={18} aria-hidden="true" />
      <p>
        {t("Kunne ikke laste: ", "Could not load: ")}
        {parts.map((part) => t(...NAMES[part])).join(", ")}.{" "}
        {t("Det kan se tomt ut selv om noe er registrert.", "It may look empty even though something is registered.")}
      </p>
      <Button tone="secondary" onClick={onRetry}>{t("Prøv igjen", "Try again")}</Button>
    </div>
  );
}
