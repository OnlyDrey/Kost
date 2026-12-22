import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  ReactNode,
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  CSSProperties,
} from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { cva } from "class-variance-authority";
import {
  Check,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";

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

export type SelectOption = {
  value: string;
  label: string;
  /** Optional concise trigger text (e.g. "Des. 2026" while option shows "Desember 2026"). */
  shortLabel?: string;
  /** Optional secondary metadata shown in the dropdown option (e.g. "2026-12"). */
  meta?: string;
};

export function Select({
  value,
  options,
  onChange,
  label,
  className,
  popoverClassName,
  minPopoverWidth,
  search,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  label: string;
  className?: string;
  popoverClassName?: string;
  minPopoverWidth?: number;
  search?: { placeholder: string; emptyLabel: string };
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const normalize = (text: string) =>
    text.toLocaleLowerCase().replaceAll("_", " ");
  const filtered =
    open && search && query.trim()
      ? options.filter(
          (option) =>
            normalize(option.label).includes(normalize(query.trim())) ||
            normalize(option.value).includes(normalize(query.trim())) ||
            (option.meta &&
              normalize(option.meta).includes(normalize(query.trim()))),
        )
      : options;
  const selected = options.findIndex((option) => option.value === value);
  const [active, setActive] = useState(Math.max(0, selected));
  const [position, setPosition] = useState<CSSProperties>({
    left: 0,
    top: 0,
    width: 0,
    maxHeight: 280,
  });

  const place = () => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isCompact = vw <= 760;
    const rowHeight = isCompact ? 48 : 40;
    const chromeHeight = 16 + (search ? 52 : 0);
    const estimated = Math.min(320, Math.max(64, options.length * rowHeight + chromeHeight));
    const below = Math.max(0, vh - rect.bottom - 12);
    const above = Math.max(0, rect.top - 12);
    const upward = below < estimated && above > below;
    const available = upward ? above : below;
    const maxHeight = Math.max(64, Math.min(320, available));
    const desiredWidth = Math.max(rect.width, minPopoverWidth ?? 168);
    const width = Math.min(vw - 16, desiredWidth);
    // Align with right edge of trigger when aligning left would overflow the viewport.
    const left =
      rect.left + width <= vw - 8
        ? Math.max(8, rect.left)
        : Math.max(8, Math.min(rect.right - width, vw - 8 - width));
    setPosition(
      upward
        ? { left, bottom: Math.max(8, vh - rect.top + 6), width, maxHeight }
        : { left, top: Math.max(8, rect.bottom + 6), width, maxHeight },
    );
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
      const target = event.target instanceof Node ? event.target : null;
      if (
        (!target || !trigger.current?.contains(target)) &&
        (!target || !panel.current?.contains(target))
      )
        setOpen(false);
    };
    const moved = (event: Event) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target || !panel.current?.contains(target)) setOpen(false);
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

  const currentOption = options[selected];
  const triggerText = currentOption?.shortLabel ?? currentOption?.label ?? value;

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
        <span>{triggerText}</span>
        <ChevronDown size={17} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            className={cn("select-popover", popoverClassName)}
            style={position}
          >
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
                  <span className="select-option-text">
                    <span>{option.label}</span>
                    {option.meta && (
                      <small className="select-option-meta">{option.meta}</small>
                    )}
                  </span>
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
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "danger" | "warning";
  className?: string;
}) {
  return <span className={cn("chip chip-" + tone, className)}>{children}</span>;
}

export function FinancialAmount({
  children,
  tone = "default",
  className,
}: {
  children: ReactNode;
  tone?: "default" | "positive" | "negative" | "warning" | "muted";
  className?: string;
}) {
  return (
    <strong className={cn("financial-amount", "amount-" + tone, className)}>
      {children}
    </strong>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearLabel = "Clear / Tøm",
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  clearLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("search-field", className)}>
      <Search size={16} className="search-field-icon" aria-hidden="true" />
      <Input
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          className="search-field-clear"
          aria-label={clearLabel}
          onClick={() => onChange("")}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function ListToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder,
  searchLabel,
  clearSearchLabel,
  filterLabel,
  activeFilterCount = 0,
  onOpenFilters,
  secondaryControls,
  primaryAction,
  className,
}: {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  searchLabel: string;
  clearSearchLabel?: string;
  filterLabel?: string;
  activeFilterCount?: number;
  onOpenFilters?: () => void;
  secondaryControls?: ReactNode;
  primaryAction?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("list-toolbar", className)}>
      <div className="list-toolbar-main">
        <SearchField
          value={searchValue}
          onChange={onSearchChange}
          placeholder={searchPlaceholder}
          ariaLabel={searchLabel}
          clearLabel={clearSearchLabel}
        />
        {onOpenFilters && filterLabel && (
          <Button
            tone="secondary"
            className={cn(
              "filter-toggle-btn",
              activeFilterCount > 0 && "has-active-filters",
            )}
            aria-label={
              activeFilterCount > 0
                ? `${filterLabel} (${activeFilterCount})`
                : filterLabel
            }
            onClick={onOpenFilters}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            <span>{filterLabel}</span>
            {activeFilterCount > 0 && (
              <span className="filter-badge" aria-hidden="true">
                {activeFilterCount}
              </span>
            )}
          </Button>
        )}
      </div>
      {(secondaryControls || primaryAction) && (
        <div className="list-toolbar-sub">
          {secondaryControls}
          {primaryAction}
        </div>
      )}
    </div>
  );
}

export function PageActionToolbar({
  left,
  right,
  className,
}: {
  left?: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  if (!left && !right) return null;
  return (
    <div className={cn("page-action-toolbar", className)}>
      <div className="page-action-toolbar-left">{left}</div>
      {right && <div className="page-action-toolbar-right">{right}</div>}
    </div>
  );
}

export function CompactMetricCard({
  label,
  value,
  icon,
  tone = "default",
  subtext,
  progress,
  className,
  onClick,
}: {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  tone?: "default" | "positive" | "negative" | "warning" | "muted";
  subtext?: ReactNode;
  progress?: number;
  className?: string;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <div className="row metric-head">
        <span className="metric-label">{label}</span>
        {icon && <span className={cn("metric-icon", "tone-" + tone)}>{icon}</span>}
      </div>
      <FinancialAmount tone={tone} className="metric-value">
        {value}
      </FinancialAmount>
      {typeof progress === "number" && (
        <div className="bar metric-progress" aria-hidden="true">
          <i style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </div>
      )}
      {subtext && <small className="metric-subtext">{subtext}</small>}
      {onClick && (
        <ChevronRight
          size={15}
          className="metric-chevron"
          aria-hidden="true"
        />
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={cn("metric card compact-metric", "metric-tone-" + tone, className)}
        onClick={onClick}
      >
        {inner}
      </button>
    );
  }
  return (
    <section
      className={cn("metric card compact-metric", "metric-tone-" + tone, className)}
    >
      {inner}
    </section>
  );
}

export function ResponsiveListItem({
  leading,
  title,
  amount,
  subtitle,
  meta,
  status,
  actions,
  className,
  onClick,
}: {
  leading?: ReactNode;
  title: ReactNode;
  amount?: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      {leading && <div className="rlist-leading">{leading}</div>}
      <div className="rlist-content">
        <div className="rlist-primary">
          <div className="rlist-title">{title}</div>
          {amount && <div className="rlist-amount">{amount}</div>}
        </div>
        {subtitle && <div className="rlist-subtitle">{subtitle}</div>}
        {(meta || status || actions) && (
          <div className="rlist-footer">
            <div className="rlist-meta-group">
              {meta && <div className="rlist-meta">{meta}</div>}
              {status && <div className="rlist-status">{status}</div>}
            </div>
            {actions && <div className="rlist-actions">{actions}</div>}
          </div>
        )}
      </div>
      {onClick && !actions && (
        <ChevronRight size={16} className="rlist-chevron" aria-hidden="true" />
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={cn("list-row rlist-item rlist-actionable", className)}
        onClick={onClick}
      >
        {body}
      </button>
    );
  }
  return <div className={cn("list-row rlist-item", className)}>{body}</div>;
}

export type ActiveFilterChip = {
  id: string;
  label: string;
  removeLabel: string;
  onRemove: () => void;
};

export function ActiveFilterChips({
  chips,
  countText,
  clearLabel,
  onClearAll,
}: {
  chips: ActiveFilterChip[];
  countText?: string;
  clearLabel?: string;
  onClearAll?: () => void;
}) {
  if (!chips.length && !countText) return null;
  return (
    <div className="filter-summary-bar">
      {chips.length > 0 && (
        <div className="active-filter-chips" role="list">
          {chips.map((chip) => (
            <span key={chip.id} className="filter-chip" role="listitem">
              <span>{chip.label}</span>
              <button
                type="button"
                className="filter-chip-remove"
                aria-label={chip.removeLabel}
                onClick={chip.onRemove}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
      {(countText || (chips.length > 0 && onClearAll && clearLabel)) && (
        <div className="filter-summary-meta">
          {countText && <span className="muted filter-result-count">{countText}</span>}
          {chips.length > 0 && onClearAll && clearLabel && (
            <Button tone="ghost" className="filter-clear-btn" onClick={onClearAll}>
              {clearLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function ResponsiveTabs({
  items,
  value,
  onChange,
  ariaLabel = "Sections",
}: {
  items: { id: string; label: string; icon?: ReactNode }[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const updateEdges = () => {
    const el = navRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setEdges({
      left: el.scrollLeft > 4,
      right: maxScroll > 4 && el.scrollLeft < maxScroll - 4,
    });
  };

  useLayoutEffect(() => {
    const el = navRef.current;
    if (!el) return;
    updateEdges();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateEdges)
        : undefined;
    observer?.observe(el);
    window.addEventListener("resize", updateEdges);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateEdges);
    };
  }, [items.length]);

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const activeTab = el.querySelector<HTMLElement>('[aria-current="page"]');
    if (activeTab && typeof activeTab.scrollIntoView === "function") {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")
        ?.matches;
      activeTab.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        inline: "nearest",
        block: "nearest",
      });
    }
    updateEdges();
  }, [value]);

  return (
    <div
      className="tabs-shell"
      data-scroll-left={edges.left ? "true" : "false"}
      data-scroll-right={edges.right ? "true" : "false"}
    >
      <nav
        ref={navRef}
        className="tabs"
        aria-label={ariaLabel}
        onScroll={updateEdges}
      >
        {items.map(({ id, label, icon }) => (
          <button
            type="button"
            key={id}
            aria-current={id === value ? "page" : undefined}
            className={id === value ? "active" : ""}
            onClick={() => onChange(id)}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

export function MobileFilterDrawer({
  open,
  title,
  activeCount = 0,
  resetLabel,
  applyLabel,
  closeLabel = "Close / Lukk",
  onReset,
  onApply,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  activeCount?: number;
  resetLabel: string;
  applyLabel: string;
  closeLabel?: string;
  onReset: () => void;
  onApply: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current
      ?.querySelector<HTMLElement>("button,input,select,textarea")
      ?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="overlay overlay-drawer"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className="drawer"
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
        <header className="drawer-header">
          <div className="drawer-title">
            <h2>{title}</h2>
            {activeCount > 0 && (
              <span className="filter-badge" aria-hidden="true">
                {activeCount}
              </span>
            )}
          </div>
          <Button
            className="icon-btn"
            aria-label={closeLabel}
            onClick={onClose}
          >
            <X size={19} />
          </Button>
        </header>
        <div className="drawer-body">{children}</div>
        <footer className="drawer-footer">
          <Button
            tone="secondary"
            disabled={activeCount === 0}
            onClick={onReset}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {resetLabel}
          </Button>
          <Button tone="primary" onClick={onApply}>
            <Check size={16} aria-hidden="true" />
            {applyLabel}
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  );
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
