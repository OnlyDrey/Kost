import { useState } from "react";
import { Button } from "@kost/ui";

export function BuildDiagnostics({ canReload, t }: {
  canReload: () => boolean;
  t: (nb: string, en: string) => string;
}) {
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const check = async () => {
    const installed = document.querySelector<HTMLMetaElement>('meta[name="kost-build-id"]')?.content;
    const request = new AbortController();
    const deadline = window.setTimeout(() => request.abort(), 5000);
    setChecking(true);
    try {
      const response = await fetch("/build.json", { cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error("Version unavailable");
      const build = await response.json() as { buildId?: unknown; apiPrefix?: unknown };
      if (typeof build.buildId !== "string" || build.apiPrefix !== "/api/v1" || !installed) {
        throw new Error("Version unavailable");
      }
      setMessage(build.buildId === installed
        ? t("Ingen ny frontend er distribuert.", "No new frontend is deployed.")
        : t("En ny frontend er distribuert. Oppdater når du er klar.", "A new frontend is deployed. Refresh when you are ready."));
    } catch {
      setMessage(t("Kunne ikke kontrollere distribuert frontend.", "Could not check the deployed frontend."));
    } finally {
      window.clearTimeout(deadline);
      setChecking(false);
    }
  };
  return (
    <div className="stack">
      <Button type="button" disabled={checking} onClick={() => void check()}>{t("Se etter oppdatering", "Check for updates")}</Button>
      <Button type="button" onClick={() => {
        if (canReload()) window.location.reload();
        else setMessage(t("Lagre eller lukk åpne skjemaer først.", "Save or close open forms first."));
      }}>{t("Last inn på nytt", "Refresh application")}</Button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
