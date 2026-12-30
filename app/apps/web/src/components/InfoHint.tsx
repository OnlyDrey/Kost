import { useId } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import { Button } from "@kost/ui";
import { useStatusPopup } from "./AccountStatus";

/** Explanatory text behind an information button. Never for a warning: those stay in view. */
export function InfoHint({ label, children }: { label: string; children: string }) {
  const { open, setOpen, anchor, panel } = useStatusPopup();
  const id = useId();
  return (
    <span ref={anchor} className="info-hint">
      <Button
        tone="ghost"
        className="icon-btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Info size={17} aria-hidden="true" />
      </Button>
      {open && createPortal(
        <div id={id} ref={panel} role="note" className="account-status-popup info-hint-popup">{children}</div>,
        document.body,
      )}
    </span>
  );
}
