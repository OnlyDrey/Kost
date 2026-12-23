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
  CalendarDays,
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
  helper,
  children,
}: {
  label: string;
  group?: boolean;
  helper?: ReactNode;
  children: ReactNode;
}) {
  if (group)
    return (
      <div className="field">
        <span>{label}</span>
        {children}
        {helper && <small className="field-help">{helper}</small>}
      </div>
    );
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {helper && <small className="field-help">{helper}</small>}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn("input", props.className)} />;
}

export type UiLocale = "nb" | "en";

/**
 * Parses a localized currency/amount string into exact integer minor units.
 * Returns 0 for empty strings (callers supporting nullable/unknown amounts
 * should check `raw.trim() === ""` before calling) and NaN for malformed inputs.
 */
export function parseMoneyInput(
  input: string,
  locale: UiLocale = "nb",
): number {
  const cleaned = input
    .replace(/kr/gi, "")
    .replace(/[€$£]/g, "")
    .replace(/[\s\u00A0\u202F]+/g, "")
    .trim();
  if (!cleaned) return 0;

  let normalized = cleaned;
  if (locale === "en" && /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(cleaned)) {
    normalized = cleaned.replaceAll(",", "");
  }

  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(normalized);
  if (!match) return NaN;
  const minor = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : NaN;
}

/**
 * Formats integer minor units into a readable localized editable amount string
 * (e.g. "1 250,50" for nb, "1,250.50" for en) without floating-point rounding drift.
 */
export function formatMoneyInputValue(
  minor: number,
  locale: UiLocale = "nb",
): string {
  if (!Number.isSafeInteger(minor)) return "";
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const whole = Math.trunc(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const intFormatted = new Intl.NumberFormat(
    locale === "en" ? "en-US" : "nb-NO",
    { maximumFractionDigits: 0 },
  )
    .format(whole)
    .replace(/[\u00A0\u202F]/g, " ");
  const decimalSep = locale === "en" ? "." : ",";
  return `${sign}${intFormatted}${decimalSep}${frac}`;
}

export function CurrencyInput({
  value,
  onChange,
  currency,
  locale = "nb",
  placeholder,
  className,
  onBlur,
  onFocus,
  onPaste,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onChange: (value: string) => void;
  currency: string;
  locale?: UiLocale;
}) {
  const focusedRef = useRef(false);
  const lastLocaleRef = useRef(locale);

  useEffect(() => {
    if (lastLocaleRef.current === locale) return;
    lastLocaleRef.current = locale;
    if (focusedRef.current || !value.trim()) return;
    const prevLocale: UiLocale = locale === "en" ? "nb" : "en";
    const parsed = parseMoneyInput(value, prevLocale);
    if (Number.isSafeInteger(parsed)) {
      onChange(formatMoneyInputValue(parsed, locale));
    }
  }, [locale, value, onChange]);

  return (
    <div className={cn("currency-input-wrap", className)}>
      <input
        {...rest}
        type="text"
        inputMode="decimal"
        placeholder={placeholder}
        value={value}
        className="input currency-input"
        onFocus={(event) => {
          focusedRef.current = true;
          onFocus?.(event);
        }}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          onPaste?.(event);
          if (event.defaultPrevented) return;
          const pasted = event.clipboardData?.getData("text") ?? "";
          if (!pasted) return;
          const sanitized = pasted
            .replace(/kr/gi, "")
            .replace(/[€$£]/g, "")
            .trim();
          const parsed = parseMoneyInput(sanitized, locale);
          if (sanitized && Number.isSafeInteger(parsed)) {
            event.preventDefault();
            onChange(formatMoneyInputValue(parsed, locale));
          }
        }}
        onBlur={(event) => {
          focusedRef.current = false;
          const trimmed = value.trim();
          if (trimmed) {
            const parsed = parseMoneyInput(trimmed, locale);
            if (Number.isSafeInteger(parsed)) {
              const formatted = formatMoneyInputValue(parsed, locale);
              if (formatted !== value) {
                onChange(formatted);
              }
            }
          }
          onBlur?.(event);
        }}
      />
      <span
        className="currency-adornment"
        data-currency={currency}
        aria-hidden="true"
      />
    </div>
  );
}

export function isValidIsoDate(iso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    Number.isFinite(dt.getTime()) &&
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function formatLocalizedDate(iso: string, locale: UiLocale = "nb"): string {
  if (!isValidIsoDate(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "nb-NO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function getMonthNameMap(): Map<string, number> {
  const map = new Map<string, number>();
  for (const tag of ["nb-NO", "en-US"]) {
    const shortFmt = new Intl.DateTimeFormat(tag, {
      month: "short",
      timeZone: "UTC",
    });
    const longFmt = new Intl.DateTimeFormat(tag, {
      month: "long",
      timeZone: "UTC",
    });
    for (let m = 1; m <= 12; m++) {
      const sample = new Date(Date.UTC(2026, m - 1, 15));
      for (const fmt of [shortFmt, longFmt]) {
        const key = fmt
          .format(sample)
          .toLocaleLowerCase()
          .replace(/\./g, "")
          .trim();
        if (key) map.set(key, m);
      }
    }
  }
  return map;
}

const MONTH_NAME_MAP = getMonthNameMap();

export function parseFlexibleDateInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (isValidIsoDate(trimmed)) return trimmed;

  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
    return isValidIsoDate(iso) ? iso : "";
  }

  // Norwegian localized display e.g. "22. des. 2026" or "1. januar 2027"
  const nbLocalized = /^(\d{1,2})\.?\s+([\p{L}]+)\.?\s+(\d{4})$/u.exec(trimmed);
  if (nbLocalized) {
    const month = MONTH_NAME_MAP.get(nbLocalized[2]!.toLocaleLowerCase());
    if (month) {
      const iso = `${nbLocalized[3]}-${String(month).padStart(2, "0")}-${nbLocalized[1]!.padStart(2, "0")}`;
      return isValidIsoDate(iso) ? iso : "";
    }
  }

  // English localized display e.g. "Dec 22, 2026" or "Jan 1, 2027"
  const enLocalized = /^([\p{L}]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/u.exec(trimmed);
  if (enLocalized) {
    const month = MONTH_NAME_MAP.get(enLocalized[1]!.toLocaleLowerCase());
    if (month) {
      const iso = `${enLocalized[3]}-${String(month).padStart(2, "0")}-${enLocalized[2]!.padStart(2, "0")}`;
      return isValidIsoDate(iso) ? iso : "";
    }
  }

  return "";
}

export function DateField({
  value,
  onChange,
  label,
  locale = "nb",
  required = true,
  min,
  max,
  placeholder,
  calendarLabel,
  clearLabel,
  invalidMessage,
  className,
}: {
  value: string;
  onChange: (iso: string) => void;
  label: string;
  locale?: UiLocale;
  required?: boolean;
  min?: string;
  max?: string;
  placeholder?: string;
  calendarLabel?: string;
  clearLabel?: string;
  invalidMessage?: string;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const editingRef = useRef(false);
  const [draft, setDraft] = useState(() =>
    value && isValidIsoDate(value) ? formatLocalizedDate(value, locale) : "",
  );

  const resolvedPlaceholder =
    placeholder ?? (locale === "en" ? "Select date" : "Velg dato");
  const resolvedCalendarLabel =
    calendarLabel ?? (locale === "en" ? "Calendar" : "Kalender");
  const resolvedClearLabel =
    clearLabel ?? (locale === "en" ? `Clear ${label}` : `Tøm ${label}`);
  const resolvedInvalidMessage =
    invalidMessage ??
    (locale === "en" ? "Enter a valid date" : "Skriv inn en gyldig dato");

  useEffect(() => {
    if (editingRef.current) return;
    if (value && isValidIsoDate(value)) {
      setDraft(formatLocalizedDate(value, locale));
      inputRef.current?.setCustomValidity("");
    } else if (!value) {
      setDraft("");
      inputRef.current?.setCustomValidity("");
    }
  }, [value, locale]);

  const validIso = parseFlexibleDateInput(draft);

  const applyValue = (nextText: string, formatValidImmediately = false) => {
    const iso = parseFlexibleDateInput(nextText);
    const trimmed = nextText.trim();
    const outOfRange =
      Boolean(iso) &&
      ((Boolean(min) && iso < min!) || (Boolean(max) && iso > max!));
    const isInvalid = Boolean(trimmed) && (!iso || outOfRange);
    inputRef.current?.setCustomValidity(isInvalid ? resolvedInvalidMessage : "");
    setDraft(
      formatValidImmediately && iso && !outOfRange
        ? formatLocalizedDate(iso, locale)
        : nextText,
    );
    onChange(outOfRange ? "" : iso);
  };

  const openNativePicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    if (typeof picker.showPicker === "function") {
      try {
        picker.showPicker();
        return;
      } catch {
        // Fallback below if showPicker is restricted
      }
    }
    picker.focus();
    picker.click();
  };

  const isCoarsePointer =
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(hover: none) and (pointer: coarse)")?.matches);

  const showClear = !required && Boolean(draft || value);

  return (
    <div
      className={cn(
        "date-field",
        showClear && "has-clear",
        isCoarsePointer && "is-touch",
        !draft && "is-empty",
        className,
      )}
    >
      <input
        ref={inputRef}
        type="text"
        className="input date-field-input"
        required={required}
        readOnly={isCoarsePointer}
        inputMode={isCoarsePointer ? "none" : undefined}
        aria-label={label}
        placeholder={resolvedPlaceholder}
        value={draft}
        onFocus={() => {
          if (!isCoarsePointer) editingRef.current = true;
        }}
        onClick={() => {
          if (isCoarsePointer) {
            openNativePicker();
          }
        }}
        onChange={(event) => {
          const entered = event.target.value;
          applyValue(entered, false);
        }}
        onBlur={() => {
          editingRef.current = false;
          const iso = parseFlexibleDateInput(draft);
          if (iso && (!min || iso >= min) && (!max || iso <= max)) {
            setDraft(formatLocalizedDate(iso, locale));
            inputRef.current?.setCustomValidity("");
          }
        }}
      />
      {showClear && (
        <button
          type="button"
          className="date-clear-btn"
          aria-label={resolvedClearLabel}
          onClick={() => {
            editingRef.current = false;
            setDraft("");
            inputRef.current?.setCustomValidity("");
            onChange("");
            inputRef.current?.focus({ preventScroll: true });
          }}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
      <div className="date-picker-button" title={resolvedCalendarLabel}>
        <CalendarDays size={18} aria-hidden="true" />
        <input
          ref={pickerRef}
          type="date"
          aria-label={`${resolvedCalendarLabel} – ${label}`}
          tabIndex={0}
          min={min}
          max={max}
          value={validIso}
          onChange={(event) => {
            editingRef.current = false;
            const picked = event.target.value;
            applyValue(picked, true);
          }}
        />
      </div>
    </div>
  );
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
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const vw = vv?.width ?? window.innerWidth;
    const vh = vv?.height ?? window.innerHeight;
    const isCompact = vw <= 760;
    const rowHeight = isCompact ? 50 : 42;
    const optionGap = 6;
    const chromeHeight = 20 + (search ? 52 : 0);
    const estimated = Math.min(
      320,
      Math.max(
        64,
        options.length * rowHeight +
          Math.max(0, options.length - 1) * optionGap +
          chromeHeight,
      ),
    );
    const below = Math.max(0, vh - rect.bottom - 12);
    const above = Math.max(0, rect.top - 12);
    const upward = below < estimated && above > below;
    const available = upward ? above : below;
    const maxHeight = Math.max(72, Math.min(320, available));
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

function useVisualViewportOverlay(active: boolean): {
  style: CSSProperties | undefined;
  keyboardOpen: boolean;
} {
  const [state, setState] = useState<{
    style: CSSProperties | undefined;
    keyboardOpen: boolean;
  }>({ style: undefined, keyboardOpen: false });

  useEffect(() => {
    if (!active || typeof window === "undefined") {
      setState({ style: undefined, keyboardOpen: false });
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;

    let rafId: number | null = null;
    const sync = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const height = Math.round(vv.height);
        const top = Math.max(0, Math.round(vv.offsetTop));
        const keyboardOpen = height < window.innerHeight - 100;
        setState({
          style: {
            "--vv-height": `${height}px`,
            "--vv-top": `${top}px`,
          } as CSSProperties,
          keyboardOpen,
        });
      });
    };

    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, [active]);

  return state;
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
  const vv = useVisualViewportOverlay(open);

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
      style={vv.style}
      data-keyboard-open={vv.keyboardOpen ? "true" : undefined}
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
        <div className="sheet-handle" aria-hidden="true">
          <span />
        </div>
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
  const vv = useVisualViewportOverlay(true);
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
      style={vv.style}
      data-keyboard-open={vv.keyboardOpen ? "true" : undefined}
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
