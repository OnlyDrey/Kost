import { useEffect, useState } from "react";
import { Button } from "@kost/ui";

export function BuildUpdateNotice({ canReload, t }: {
  canReload: () => boolean;
  t: (nb: string, en: string) => string;
}) {
  const [available, setAvailable] = useState<string>();
  const [deferred, setDeferred] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const original = document.querySelector<HTMLMetaElement>('meta[name="kost-build-id"]')?.content;
    if (!original || original === "development") return;
    const controller = new AbortController();
    let checking = false;
    const check = async () => {
      if (checking || document.hidden || !navigator.onLine) return;
      checking = true;
      const request = new AbortController();
      const abort = () => request.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      const timeout = window.setTimeout(abort, 5000);
      try {
        const response = await fetch("/build.json", {
          cache: "no-store", signal: request.signal,
        });
        if (!response.ok) return;
        const metadata = await response.json() as { buildId?: unknown; apiPrefix?: unknown };
        if (metadata.apiPrefix === "/api/v1" && typeof metadata.buildId === "string") {
          setAvailable(metadata.buildId === original ? undefined : metadata.buildId);
        }
      } catch {
        // A failed poll is not proof of a new deployment.
      } finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener("abort", abort);
        checking = false;
      }
    };
    const refresh = () => { void check(); };
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 120_000);
    refresh();
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  if (!available || deferred === available) return null;
  return (
    <div className="toast" role="status">
      <span>{busy
        ? t("Lukk åpne skjemaer og vent til lagring er ferdig.", "Close open forms and wait for saving to finish.")
        : t("En ny versjon av brukerflaten er tilgjengelig.", "A new frontend build is available.")}</span>
      <Button onClick={() => {
        if (canReload()) window.location.reload();
        else setBusy(true);
      }}>{t("Oppdater nå", "Update now")}</Button>
      <Button tone="ghost" onClick={() => { setDeferred(available); setBusy(false); }}>{t("Senere", "Later")}</Button>
    </div>
  );
}
