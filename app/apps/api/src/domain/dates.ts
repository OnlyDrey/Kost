import { HttpStatus } from "@nestjs/common";
import { DomainException } from "../common/errors";

export const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const PERIOD_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!ISO_DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number) as [number, number, number];
  return d >= 1 && d <= daysInMonth(y, m);
}

export function assertValidIsoDate(dateStr: string, field = "date"): void {
  if (!isValidIsoDate(dateStr)) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_DATE",
      `${field} must be a valid ISO calendar date (YYYY-MM-DD).`,
    );
  }
}

export function assertValidPeriodKey(periodKey: string, field = "periodKey"): void {
  if (!PERIOD_KEY_RE.test(periodKey)) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_PERIOD",
      `${field} must be a valid period key (YYYY-MM).`,
    );
  }
}

export function periodKeyFromDate(isoDate: string): string {
  assertValidIsoDate(isoDate);
  return isoDate.slice(0, 7);
}

export function anchoredDateForPeriod(periodKey: string, anchorDay: number): string {
  assertValidPeriodKey(periodKey);
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_ANCHOR_DAY",
      "anchorDay must be an integer between 1 and 31.",
    );
  }
  const [y, m] = periodKey.split("-").map(Number) as [number, number];
  const clamped = Math.min(anchorDay, daysInMonth(y, m));
  return `${periodKey}-${String(clamped).padStart(2, "0")}`;
}

export function addMonthsToPeriod(periodKey: string, deltaMonths: number): string {
  assertValidPeriodKey(periodKey);
  const [y, m] = periodKey.split("-").map(Number) as [number, number];
  const totalMonths = y * 12 + (m - 1) + deltaMonths;
  const nextY = Math.floor(totalMonths / 12);
  const nextM = (totalMonths % 12) + 1;
  return `${String(nextY).padStart(4, "0")}-${String(nextM).padStart(2, "0")}`;
}

export function nextPeriodKey(periodKey: string): string {
  return addMonthsToPeriod(periodKey, 1);
}

export function previousPeriodKey(periodKey: string): string {
  return addMonthsToPeriod(periodKey, -1);
}

export function addDaysIso(isoDate: string, days: number): string {
  assertValidIsoDate(isoDate);
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * The first renewal that has not passed yet, a whole number of billing intervals later. The template's
 * due day brings back the 31st after a shorter month.
 */
export function nextRenewal(date: string | null, today: string, rule: { recurrenceUnit: string; recurrenceInterval: number; anchorDay: number }): string | null {
  if (!date || !isValidIsoDate(date) || date >= today || rule.recurrenceInterval < 1) return date;
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const target = day === daysInMonth(year, month) ? Math.max(day, rule.anchorDay) : day;
  let next = date;
  for (let step = 1; next < today; step++) {
    const count = step * rule.recurrenceInterval;
    next = rule.recurrenceUnit === "DAY" || rule.recurrenceUnit === "WEEK"
      ? addDaysIso(date, count * (rule.recurrenceUnit === "WEEK" ? 7 : 1))
      : anchoredDateForPeriod(addMonthsToPeriod(periodKeyFromDate(date), count * (rule.recurrenceUnit === "YEAR" ? 12 : 1)), target);
  }
  return next;
}

export function todayInTimeZone(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export type RecurrenceUnit = "DAY" | "WEEK" | "MONTH" | "YEAR";

export interface RecurrenceRuleInput {
  templateId: string;
  unit: RecurrenceUnit;
  interval: number;
  anchorDay: number;
  startDate: string; // YYYY-MM-DD
  endDate?: string | null;
  maxOccurrences?: number | null;
}

export interface GeneratedOccurrence {
  occurrenceKey: string;
  dueDate: string;
  occurrenceIndex: number; // 1-based
}

/**
 * Deterministically generates all occurrences of a recurring template falling within
 * `targetPeriodKey` (YYYY-MM). Preserves anchor day across short months & leap years
 * (e.g. Jan 31 -> Feb 28/29 -> Mar 31) and generates stable occurrenceKey for idempotency.
 */
export function generateOccurrencesForPeriod(
  rule: RecurrenceRuleInput,
  targetPeriodKey: string,
): GeneratedOccurrence[] {
  assertValidIsoDate(rule.startDate, "startDate");
  assertValidPeriodKey(targetPeriodKey, "targetPeriodKey");
  if (rule.endDate) assertValidIsoDate(rule.endDate, "endDate");
  if (!Number.isInteger(rule.interval) || rule.interval < 1) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_RECURRENCE_INTERVAL",
      "Recurrence interval must be a positive integer.",
    );
  }

  const [targetY, targetM] = targetPeriodKey.split("-").map(Number) as [number, number];
  const periodStart = `${targetPeriodKey}-01`;
  const periodEnd = `${targetPeriodKey}-${String(daysInMonth(targetY, targetM)).padStart(2, "0")}`;

  if (rule.startDate > periodEnd) return [];
  if (rule.endDate && rule.endDate < periodStart) return [];

  const results: GeneratedOccurrence[] = [];
  const startY = Number(rule.startDate.slice(0, 4));
  const startM = Number(rule.startDate.slice(5, 7));

  if (rule.unit === "MONTH" || rule.unit === "YEAR") {
    const stepMonths = rule.unit === "YEAR" ? rule.interval * 12 : rule.interval;
    const monthsDiff = (targetY - startY) * 12 + (targetM - startM);
    if (monthsDiff < 0 || monthsDiff % stepMonths !== 0) return [];

    const startPeriod = rule.startDate.slice(0, 7);
    const startMonthSkipped = anchoredDateForPeriod(startPeriod, rule.anchorDay) < rule.startDate;
    const dueDate = anchoredDateForPeriod(targetPeriodKey, rule.anchorDay);
    if (dueDate < rule.startDate) return [];
    if (rule.endDate && dueDate > rule.endDate) return [];

    const rawIndex = Math.floor(monthsDiff / stepMonths) + 1;
    const occurrenceIndex = startMonthSkipped ? rawIndex - 1 : rawIndex;
    if (rule.maxOccurrences && occurrenceIndex > rule.maxOccurrences) return [];

    results.push({
      occurrenceKey: `${rule.templateId}:${dueDate}`,
      dueDate,
      occurrenceIndex,
    });
    return results;
  }

  // DAY or WEEK recurrence
  const stepDays = rule.unit === "WEEK" ? rule.interval * 7 : rule.interval;
  const [sy, sm, sd] = rule.startDate.split("-").map(Number) as [number, number, number];
  const startMs = Date.UTC(sy, sm - 1, sd);
  const periodStartMs = Date.UTC(targetY, targetM - 1, 1);
  const periodEndMs = Date.UTC(targetY, targetM - 1, daysInMonth(targetY, targetM));
  const dayMs = 86_400_000;

  let k =
    periodStartMs > startMs
      ? Math.ceil((periodStartMs - startMs) / (stepDays * dayMs))
      : 0;

  while (true) {
    const curMs = startMs + k * stepDays * dayMs;
    if (curMs > periodEndMs) break;
    const occurrenceIndex = k + 1;
    if (rule.maxOccurrences && occurrenceIndex > rule.maxOccurrences) break;
    const dueDate = new Date(curMs).toISOString().slice(0, 10);
    if (rule.endDate && dueDate > rule.endDate) break;
    if (dueDate >= periodStart && dueDate <= periodEnd) {
      results.push({
        occurrenceKey: `${rule.templateId}:${dueDate}`,
        dueDate,
        occurrenceIndex,
      });
    }
    k++;
  }

  return results;
}
