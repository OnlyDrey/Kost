import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Clock, Info, Minus, X } from "lucide-react";
import type { AccountStatus } from "@kost/contracts";
import { Button } from "@kost/ui";

type Translate = (nb: string, en: string) => string;

const statuses = {
  active: { color: "#69BF91", icon: Check, nb: "Aktiv konto", en: "Active account" },
  pending_activation: { color: "#E5B34C", icon: Clock, nb: "Venter på aktivering", en: "Pending activation" },
  disabled: { color: "#D56A6A", icon: X, nb: "Deaktivert konto", en: "Disabled account" },
  participant_only: { color: "#8B9690", icon: Minus, nb: "Ingen brukerkonto", en: "No user account" },
} satisfies Record<AccountStatus, { color: string; icon: typeof Check; nb: string; en: string }>;

export function accountStatusText(status: AccountStatus, t: Translate) {
  const { nb, en } = statuses[status];
  return t(nb, en);
}

function StatusMark({ status }: { status: AccountStatus }) {
  const { color, icon: Icon } = statuses[status];
  return (
    <span className="account-status-mark" style={{ backgroundColor: color }} aria-hidden="true">
      <Icon size={12} strokeWidth={3} />
    </span>
  );
}

// The select menu also uses a body portal, but its listbox semantics and
// keyboard selection behavior aren't suitable for these read-only descriptions.
export function useStatusPopup() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const trigger = anchor.current;
    const popup = panel.current;
    if (!open || !trigger || !popup) return;
    const viewport = window.visualViewport;
    const style = getComputedStyle(document.documentElement);
    const inset = (side: string) => Math.max(12, parseFloat(style.getPropertyValue("--safe-" + side)) || 0);
    const place = (event?: Event) => {
      const rect = trigger.getBoundingClientRect();
      const x0 = viewport?.offsetLeft ?? 0;
      const y0 = viewport?.offsetTop ?? 0;
      const left = x0 + inset("left");
      const top = y0 + inset("top");
      const right = x0 + (viewport?.width ?? window.innerWidth) - inset("right");
      const bottom = y0 + (viewport?.height ?? window.innerHeight) - inset("bottom");
      if (event?.type === "scroll" && (rect.bottom < y0 || rect.top > bottom)) {
        setOpen(false);
        return;
      }
      popup.style.maxWidth = `${right - left}px`;
      popup.style.maxHeight = `${bottom - top}px`;
      const x = rect.left + (rect.width - popup.offsetWidth) / 2;
      const below = rect.bottom + 6;
      const y = below + popup.offsetHeight <= bottom
        ? below : rect.top - popup.offsetHeight - 6;
      popup.style.left = `${Math.max(left, Math.min(x, right - popup.offsetWidth))}px`;
      popup.style.top = `${Math.max(top, Math.min(y, bottom - popup.offsetHeight))}px`;
    };
    const outside = (event: Event) => {
      if (!trigger.contains(event.target as Node) && !popup.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    place();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [open]);
  return { open, setOpen, anchor, panel };
}

export function AccountStatusIndicator({ status, name, t }: {
  status: AccountStatus;
  name: string;
  t: Translate;
}) {
  const { open, setOpen, anchor, panel } = useStatusPopup();
  const label = accountStatusText(status, t);
  const closeTimer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const show = () => {
    window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  return (
    <span
      className="account-status-anchor"
      ref={anchor}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") show(); }}
      onPointerLeave={(event) => {
        // Allow crossing the gap to the portaled tooltip without dismissing it.
        if (event.pointerType === "mouse" && !anchor.current?.querySelector(":focus-visible")) {
          closeTimer.current = window.setTimeout(() => setOpen(false), 150);
        }
      }}
    >
      <button
        type="button"
        className="account-status-trigger"
        aria-label={`${name}: ${label}`}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={show}
      >
        <StatusMark status={status} />
      </button>
      {open && createPortal(
        // The button name already contains the status; don't announce it twice.
        <div ref={panel} role="tooltip" aria-hidden="true" className="account-status-popup">
          {label}
        </div>,
        document.body,
      )}
    </span>
  );
}

export function AccountStatusLegend({ t }: { t: Translate }) {
  const { open, setOpen, anchor, panel } = useStatusPopup();
  const id = useId();
  const title = t("Kontostatus", "Account status");
  return (
    <span ref={anchor} className="account-legend-anchor">
      <Button
        tone="ghost"
        className="icon-btn"
        aria-label={title}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Info size={17} aria-hidden="true" />
      </Button>
      {open && createPortal(
        <div id={id} ref={panel} role="region" aria-labelledby={id + "-title"}
          className="account-status-popup account-status-legend">
          <h3 id={id + "-title"}>{title}</h3>
          <ul>
            {(Object.keys(statuses) as AccountStatus[]).map((status) => (
              <li key={status}>
                <StatusMark status={status} />
                {accountStatusText(status, t)}
              </li>
            ))}
          </ul>
        </div>,
        document.body,
      )}
    </span>
  );
}
