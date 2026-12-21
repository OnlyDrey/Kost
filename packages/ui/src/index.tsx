import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  ReactNode,
  ButtonHTMLAttributes,
  InputHTMLAttributes,
} from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { cva } from "class-variance-authority";
import { Check, ChevronDown, X } from "lucide-react";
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
  group = false,
  children,
}: {
  label: string;
  group?: boolean;
  children: ReactNode;
}) {
  if (group)
    return (
      <div className="field">
        <span>{label}</span>
        {children}
      </div>
    );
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
export function Select({
  value,
  options,
  onChange,
  label,
  className,
  search,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  label: string;
  className?: string;
  search?: { placeholder: string; emptyLabel: string };
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const normalize = (value: string) =>
    value.toLocaleLowerCase().replaceAll("_", " ");
  const filtered =
    open && search && query.trim()
      ? options.filter(
          (option) =>
            normalize(option.label).includes(normalize(query.trim())) ||
            normalize(option.value).includes(normalize(query.trim())),
        )
      : options;
  const selected = options.findIndex((option) => option.value === value);
  const [active, setActive] = useState(Math.max(0, selected));
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    width: 0,
    maxHeight: 240,
  });
  const place = () => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom - 10;
    const above = rect.top - 10;
    const desired = Math.min(280, options.length * 40 + 12 + (search ? 48 : 0));
    const upward = below < desired && above > below;
    const maxHeight = Math.max(0, Math.min(desired, upward ? above : below));
    const width = Math.min(window.innerWidth - 16, Math.max(rect.width, 122));
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 8 - width)),
      top: upward ? rect.top - maxHeight - 5 : rect.bottom + 5,
      width,
      maxHeight,
    });
  };
  const show = () => {
    setQuery("");
    setActive(Math.max(0, selected));
    place();
    setOpen(true);
  };
  const choose = (index: number) => {
    if (!filtered[index]) return;
    onChange(filtered[index].value);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !trigger.current?.contains(target) &&
        !panel.current?.contains(target)
      )
        setOpen(false);
    };
    // Close rather than leave an orphaned floating menu when its anchor moves.
    const moved = (event: Event) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", moved);
    window.addEventListener("scroll", moved, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", moved);
      window.removeEventListener("scroll", moved, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open || !panel.current) return;
    const list = listRef.current;
    if (!list) return;
    const option = list.querySelector<HTMLElement>('[data-active="true"]');
    if (!option) return;
    const bounds = list.getBoundingClientRect();
    const item = option.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top;
    else if (item.bottom > bounds.bottom)
      list.scrollTop += item.bottom - bounds.bottom;
  }, [open, active, query]);
  useEffect(() => {
    if (open) searchRef.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    <>
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={
          open && filtered[active] ? id + "-" + active : undefined
        }
        className={cn("select-control", className)}
        data-value={value}
        ref={trigger}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(event) => {
          const key = event.key;
          if (key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          } else if (key === "Tab") {
            setOpen(false);
          } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
            event.preventDefault();
            if (!open) show();
            else
              setActive((index) =>
                key === "Home"
                  ? 0
                  : key === "End"
                    ? Math.max(0, filtered.length - 1)
                    : Math.max(
                        0,
                        Math.min(
                          filtered.length - 1,
                          index + (key === "ArrowDown" ? 1 : -1),
                        ),
                      ),
              );
          } else if ((key === "Enter" || key === " ") && open) {
            event.preventDefault();
            choose(active);
          } else if (
            key.length === 1 &&
            key !== " " &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            const index = filtered.findIndex((option) =>
              option.label
                .toLocaleLowerCase()
                .startsWith(key.toLocaleLowerCase()),
            );
            if (index >= 0) {
              event.preventDefault();
              if (!open) show();
              setActive(index);
            }
          }
        }}
      >
        <span>{options[selected]?.label ?? value}</span>
        <ChevronDown size={17} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div ref={panel} className="select-popover" style={position}>
            {search && (
              <input
                ref={searchRef}
                className="input select-search"
                aria-label={search.placeholder}
                placeholder={search.placeholder}
                aria-controls={id}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setOpen(false);
                    trigger.current?.focus({ preventScroll: true });
                  } else if (
                    event.key === "ArrowDown" ||
                    event.key === "ArrowUp"
                  ) {
                    event.preventDefault();
                    setActive((index) =>
                      Math.max(
                        0,
                        Math.min(
                          filtered.length - 1,
                          index + (event.key === "ArrowDown" ? 1 : -1),
                        ),
                      ),
                    );
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    choose(active);
                  } else if (event.key === "Tab") {
                    setOpen(false);
                    trigger.current?.focus({ preventScroll: true });
                  }
                }}
              />
            )}
            <div
              ref={listRef}
              id={id}
              role="listbox"
              aria-label={label}
              className="select-options"
            >
              {filtered.map((option, index) => (
                <div
                  key={option.value}
                  id={id + "-" + index}
                  role="option"
                  aria-selected={option.value === value}
                  data-value={option.value}
                  data-active={index === active}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(index)}
                  className="select-option"
                >
                  <span>{option.label}</span>
                  {option.value === value && (
                    <Check size={16} aria-hidden="true" />
                  )}
                </div>
              ))}
            </div>
            {search && !filtered.length && (
              <div role="status" className="select-empty">
                {search.emptyLabel}
              </div>
            )}
          </div>,
          trigger.current?.closest('[role="dialog"]') ?? document.body,
        )}
    </>
  );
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
  anchorQuick = false,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  layout?: "form" | "full" | "quick" | "wide" | "center";
  anchorQuick?: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    node
      ?.querySelector<HTMLElement>("button,input,select,textarea")
      ?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      className={
        (layout === "quick"
          ? "overlay overlay-quick"
          : layout === "center"
            ? "overlay overlay-center"
            : layout && layout !== "wide"
              ? "overlay overlay-form"
              : "overlay") + (anchorQuick ? " overlay-quick-flow" : "")
      }
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className={
          (layout === "quick"
            ? "dialog dialog-quick"
            : layout === "center"
              ? "dialog dialog-center"
              : layout === "wide"
                ? "dialog dialog-wide"
                : layout
                  ? "dialog dialog-form" +
                    (layout === "full" ? " dialog-full" : "")
                  : "dialog") + (anchorQuick ? " dialog-quick-flow" : "")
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
                'button:not(:disabled),input:not([hidden]),select,textarea,summary,[tabindex="0"]',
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
