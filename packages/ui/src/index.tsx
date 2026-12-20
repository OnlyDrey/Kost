import { useEffect, useRef } from "react";
import type {
  ReactNode,
  ButtonHTMLAttributes,
  InputHTMLAttributes,
} from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { cva } from "class-variance-authority";
import { X } from "lucide-react";
export const cn = (...inputs: Parameters<typeof clsx>) =>
  twMerge(clsx(...inputs));
const buttonStyles = cva("btn", {
  variants: {
    tone: {
      primary: "btn-primary",
      secondary: "btn-secondary",
      ghost: "btn-ghost",
      danger: "btn-danger",
      warning: "btn-warning",
    },
  },
  defaultVariants: { tone: "secondary" },
});
export function Button({
  tone = "secondary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "primary" | "secondary" | "ghost" | "danger" | "warning";
}) {
  return (
    <button
      type="button"
      className={cn(buttonStyles({ tone }), className)}
      {...props}
    />
  );
}
export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <section className={cn("card", className)}>{children}</section>;
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn("input", props.className)} />;
}
export function Chip({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "danger" | "warning";
}) {
  return <span className={"chip chip-" + tone}>{children}</span>;
}
export function Dialog({
  title,
  children,
  footer,
  layout,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  layout?: "form" | "full";
  onClose: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    node?.querySelector<HTMLElement>("button,input,select,textarea")?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div
      className={layout ? "overlay overlay-form" : "overlay"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className={
          layout
            ? "dialog dialog-form" + (layout === "full" ? " dialog-full" : "")
            : "dialog"
        }
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
          if (e.key === "Tab") {
            const nodes = Array.from(
              ref.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not([hidden]),select,textarea,[tabindex="0"]',
              ) ?? [],
            ).filter((n) => n.getClientRects().length > 0);
            const first = nodes[0],
              last = nodes.at(-1);
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header>
          <h2>{title}</h2>
          <Button
            className="icon-btn"
            aria-label="Close / Lukk"
            onClick={onClose}
          >
            <X size={19} />
          </Button>
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </section>
    </div>
  );
}
