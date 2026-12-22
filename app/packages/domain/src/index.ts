import Decimal from "decimal.js";
import type {
  Data,
  Expense,
  Group,
  Money,
  Rule,
  Person,
  Loan,
} from "@kost/contracts";
export const amountOf = (e: Expense): Money => e.amount ?? e.expected;
export const paidOf = (e: Expense): Money =>
  e.payments.filter((p) => !p.reversed).reduce((s, p) => s + p.amount, 0);
export function statusOf(e: Expense, today = "2026-12-20") {
  if (e.cancelled) return "cancelled";
  if (e.amount === null) return "expected";
  const paid = paidOf(e);
  if (paid > e.amount) return "overpaid";
  if (paid === e.amount) return "paid";
  if (paid > 0) return "partial";
  return e.due < today ? "overdue" : "unpaid";
}
export function allocate(
  amount: Money,
  rule: Rule,
  group: Group,
  people: Person[],
): Record<string, Money> {
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw Error("Invalid amount");
  const ids = [...group.members].sort();
  if (!ids.length) throw Error("No participants");
  const weights = ids.map(
    (id) =>
      new Decimal(
        rule.mode === "income"
          ? (people.find((p) => p.id === id)?.salary ?? 0)
          : rule.mode === "equal"
            ? 1
            : (rule.shares[id] ?? 0),
      ),
  );
  if (
    weights.some((w) => w.isNegative()) ||
    (rule.mode === "income" && weights.some((w) => w.isZero()))
  )
    throw Error("Invalid allocation basis");
  if (rule.mode === "fixed") {
    if (!weights.reduce((s, w) => s.plus(w), new Decimal(0)).eq(amount))
      throw Error("Fixed amounts must match total");
    return Object.fromEntries(ids.map((id, i) => [id, weights[i]!.toNumber()]));
  }
  if (
    rule.mode === "percent" &&
    !weights.reduce((s, w) => s.plus(w), new Decimal(0)).eq(100)
  )
    throw Error("Percentages must total 100");
  if (rule.mode === "single" && weights.filter((w) => w.gt(0)).length !== 1)
    throw Error("Choose one participant");
  if (rule.mode === "remainder")
    throw Error("Mixed rules require approved production specification");
  const total = weights.reduce((a, b) => a.plus(b), new Decimal(0));
  if (total.isZero()) throw Error("Missing allocation basis");
  const entries = ids.map((id, i) => {
    const exact = weights[i]!.times(amount).div(total);
    return {
      id,
      base: exact.floor().toNumber(),
      rest: exact.minus(exact.floor()),
    };
  });
  let rest = amount - entries.reduce((s, e) => s + e.base, 0);
  entries.sort((a, b) => b.rest.comparedTo(a.rest) || a.id.localeCompare(b.id));
  for (const entry of entries) {
    if (rest > 0) {
      entry.base++;
      rest--;
    }
  }
  return Object.fromEntries(entries.map((e) => [e.id, e.base]));
}
export function expenseShares(e: Expense, data: Data) {
  if (e.frozenShares) return { ...e.frozenShares };
  const group = data.groups.find((g) => g.id === e.group);
  const rule = data.rules.find((r) => r.id === e.rule);
  if (!group || !rule) throw Error("Missing group or rule");
  return allocate(amountOf(e), rule, group, data.people);
}
export function periodSummary(data: Data, period: string, groupId?: string) {
  const expenses = data.expenses.filter(
    (e) =>
      e.period === period && !e.cancelled && (!groupId || e.group === groupId),
  );
  const contributions = data.contributions.filter(
    (c) => c.period === period && (!groupId || c.group === groupId),
  );
  const shares: Record<string, Money> = {};
  const funded: Record<string, Money> = {};
  const errors: string[] = [];
  for (const e of expenses) {
    try {
      for (const [id, v] of Object.entries(expenseShares(e, data)))
        shares[id] = (shares[id] ?? 0) + v;
    } catch {
      errors.push(e.name);
    }
  }
  for (const c of contributions)
    funded[c.person] = (funded[c.person] ?? 0) + c.amount;
  const total = expenses.reduce((s, e) => s + amountOf(e), 0);
  const paid = expenses.reduce((s, e) => s + paidOf(e), 0);
  const balances = Object.fromEntries(
    [...new Set([...Object.keys(shares), ...Object.keys(funded)])].map((id) => [
      id,
      (funded[id] ?? 0) - (shares[id] ?? 0),
    ]),
  );
  return { total, paid, shares, funded, balances, errors, expenses };
}
// Illustrative current-period matching only: never infer a debt from two shortfalls.
export function illustrativeDebts(balances: Record<string, Money>) {
  const credits = Object.entries(balances)
    .filter(([, v]) => v > 0)
    .map(([id, v]) => ({ id, v }));
  const deficits = Object.entries(balances)
    .filter(([, v]) => v < 0)
    .map(([id, v]) => ({ id, v: -v }));
  const result: { from: string; to: string; amount: Money }[] = [];
  for (const d of deficits)
    for (const c of credits) {
      const amount = Math.min(d.v, c.v);
      if (amount > 0) {
        result.push({ from: d.id, to: c.id, amount });
        d.v -= amount;
        c.v -= amount;
      }
    }
  return result;
}
export function anchoredDate(period: string, day: number) {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m || m > 12 || day < 1 || day > 31) throw Error("Invalid date");
  return (
    period +
    "-" +
    String(Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(
      2,
      "0",
    )
  );
}
export function nextPeriod(period: string) {
  const [y, m] = period.split("-").map(Number);
  return m === 12
    ? String(y! + 1) + "-01"
    : y + "-" + String(m! + 1).padStart(2, "0");
}
export function expectedNet(p: Person) {
  return (
    Math.round((p.salary / 12) * (1 - p.tax / 100)) +
    p.components.reduce((s, c) => s + c.amount, 0)
  );
}
export function schedule(loan: Loan) {
  let balance = loan.balance;
  const rows = [];
  for (let i = 1; i <= loan.months && balance > 0; i++) {
    const interest = Math.round((balance * loan.rate) / 1200);
    const principal =
      loan.type === "interest-only" || loan.type === "standalone"
        ? 0
        : Math.min(
            balance,
            loan.type === "serial"
              ? Math.ceil(loan.balance / loan.months)
              : Math.max(0, loan.term - interest - loan.fee),
          );
    balance -= principal;
    rows.push({
      i,
      interest,
      principal,
      fee: loan.fee,
      total: interest + principal + loan.fee,
      balance,
    });
  }
  return rows;
}
