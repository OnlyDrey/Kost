import type { Loan } from "@kost/contracts";
import type { FormField } from "./formField";

/**
 * Forms for recorded financial operations that exist only against a real server. Each form turns into
 * one request; all figures that follow from it are worked out by the server.
 */
export type FormValues = Record<string, string | boolean>;
export interface ActionRequest { path: string; body: Record<string, unknown>; method?: "PATCH" }
export interface FinancialAction {
  title: string;
  submit: string;
  /** What the action means, above the fields. */
  intro?: string;
  fields: FormField[];
  initial: Record<string, unknown>;
  /** A request, or the reason the form cannot be sent. */
  build: (form: FormValues) => ActionRequest | string;
}
export interface ActionContext {
  t: (nb: string, en: string) => string;
  /** Minor units from a money field, or NaN. */
  minor: (text: string) => number;
  /** A stored amount as the money field shows it. */
  asInput: (minor: number) => string;
  decimal: (text: string) => number;
  showDecimal: (value: number) => string;
  today: string;
}

const text = (form: FormValues, key: string) => String(form[key] ?? "").trim();

function helpers({ t, minor }: ActionContext) {
  const amount = (form: FormValues, key: string, allowZero = false) => {
    const value = minor(text(form, key));
    return Number.isSafeInteger(value) && (allowZero ? value >= 0 : value > 0) ? String(value) : undefined;
  };
  return {
    amount,
    invalidAmount: t("Oppgi et gyldig beløp.", "Enter a valid amount."),
    reasonNeeded: t("Skriv en begrunnelse på minst tre tegn.", "Give a reason of at least three characters."),
    reason: { key: "reason", label: t("Begrunnelse", "Reason"), type: "textarea" } as FormField,
    mode: {
      key: "mode", label: t("Virkning", "Effect"), type: "select", options: [
        { value: "ADJUST_PAYMENT", label: t("Endre terminbeløpet", "Change the installment") },
        { value: "SHORTEN_TERM", label: t("Kortere løpetid", "Shorten the term") },
      ],
    } as FormField,
  };
}

export type LoanActionKind = "extraRepayment" | "rateChange" | "deferral" | "reconcile" | "close";

export function loanAction(kind: LoanActionKind, loan: Loan, context: ActionContext): FinancialAction {
  const { t, asInput, today, decimal, showDecimal } = context;
  const { amount, invalidAmount, reasonNeeded, reason, mode } = helpers(context);
  const path = (operation: string) => `/loans/${encodeURIComponent(loan.id)}/${operation}`;
  const note = (form: FormValues) => text(form, "reason") || undefined;

  if (kind === "extraRepayment") return {
    title: t("Ekstra avdrag", "Extra repayment"), submit: t("Registrer avdrag", "Record repayment"),
    fields: [
      { key: "amount", label: t("Beløp", "Amount"), type: "amount" },
      { key: "date", label: t("Dato", "Date"), type: "date" },
      mode,
      { key: "expense", label: t("Opprett en utgift for avdraget", "Create an expense for the repayment"), type: "checkbox" },
      reason,
    ],
    initial: { amount: "", date: today, mode: "ADJUST_PAYMENT", expense: true, reason: "" },
    build: (form) => {
      const value = amount(form, "amount");
      return value ? { path: path("extra-repayment"), body: {
        amountMinor: value, effectiveDate: text(form, "date"), adjustmentMode: text(form, "mode"),
        createLinkedExpense: Boolean(form.expense), reason: note(form),
      } } : invalidAmount;
    },
  };

  if (kind === "rateChange") return {
    title: t("Endre rente og gebyr", "Change rate and fee"), submit: t("Registrer endring", "Record change"),
    fields: [
      { key: "date", label: t("Gjelder fra", "Effective from"), type: "date" },
      { key: "rate", label: t("Nominell rente", "Nominal rate"), type: "percent", min: 0, max: 1000 },
      { key: "fee", label: t("Termingebyr", "Installment fee"), type: "amount" },
      mode, reason,
    ],
    initial: { date: today, rate: showDecimal(loan.rate), fee: asInput(loan.fee), mode: "ADJUST_PAYMENT", reason: "" },
    build: (form) => {
      const fee = amount(form, "fee", true);
      const rate = Math.round(decimal(text(form, "rate")) * 100);
      if (!fee) return invalidAmount;
      if (!Number.isInteger(rate) || rate < 0 || rate > 100_000) return t("Oppgi en gyldig rente.", "Enter a valid rate.");
      return { path: path("rate-change"), body: {
        effectiveFrom: text(form, "date"), nominalRateBps: rate, termFeeMinor: fee,
        adjustmentMode: text(form, "mode"), reason: note(form),
      } };
    },
  };

  if (kind === "deferral") return {
    title: t("Avdragsfrihet", "Payment deferral"), submit: t("Registrer avdragsfrihet", "Record deferral"),
    fields: [
      { key: "date", label: t("Fra dato", "From date"), type: "date" },
      { key: "months", label: t("Antall måneder", "Number of months"), type: "number", min: 1, max: 36, integerOnly: true },
      { key: "mode", label: t("Renter i perioden", "Interest during the deferral"), type: "select", options: [
        { value: "INTEREST_ONLY", label: t("Betales underveis", "Paid as they fall due") },
        { value: "CAPITALIZED_INTEREST", label: t("Legges til gjelden", "Added to the debt") },
      ] },
      reason,
    ],
    initial: { date: today, months: 1, mode: "INTEREST_ONLY", reason: "" },
    build: (form) => ({ path: path("deferral"), body: {
      startDate: text(form, "date"), months: Number(text(form, "months")), mode: text(form, "mode"), reason: note(form),
    } }),
  };

  if (kind === "reconcile") return {
    title: t("Avstem restgjeld", "Reconcile balance"), submit: t("Lagre restgjeld", "Save balance"),
    fields: [
      { key: "amount", label: t("Faktisk restgjeld", "Actual balance"), type: "amount" },
      { key: "date", label: t("Dato", "Date"), type: "date" },
      reason,
    ],
    initial: { amount: asInput(loan.balance), date: today, reason: "" },
    build: (form) => {
      const value = amount(form, "amount", true);
      if (!value) return invalidAmount;
      if (text(form, "reason").length < 3) return reasonNeeded;
      return { path: path("reconcile"), body: { actualBalanceMinor: value, effectiveDate: text(form, "date"), reason: text(form, "reason") } };
    },
  };

  return {
    title: t("Avslutt lånet", "Close the loan"), submit: t("Avslutt lån", "Close loan"),
    fields: [reason],
    initial: { reason: "" },
    build: (form) => text(form, "reason").length < 3 ? reasonNeeded
      : { path: path("close"), body: { reason: text(form, "reason") } },
  };
}

export type CardActionKind = "invoice" | "repayment";

export function cardAction(kind: CardActionKind, cardId: string, context: ActionContext): FinancialAction {
  const { t, today } = context;
  const { amount, invalidAmount } = helpers(context);
  const path = (operation: string) => `/credit-cards/${encodeURIComponent(cardId)}/${operation}`;

  if (kind === "invoice") return {
    title: t("Månedens faktura", "Monthly invoice"), submit: t("Registrer faktura", "Record invoice"),
    fields: [
      { key: "date", label: t("Forfall", "Due date"), type: "date" },
      { key: "state", label: t("Beløpet er", "The amount is"), type: "select", options: [
        { value: "CONFIRMED", label: t("Bekreftet", "Confirmed") },
        { value: "ESTIMATED", label: t("Anslått", "Estimated") },
      ] },
      { key: "amount", label: t("Beløp", "Amount"), type: "amount" },
      { key: "description", label: t("Kommentar", "Comment"), type: "textarea" },
    ],
    initial: { date: today, state: "CONFIRMED", amount: "", description: "" },
    build: (form) => {
      const value = amount(form, "amount");
      if (!value) return invalidAmount;
      const state = text(form, "state");
      return { path: path("invoices"), body: {
        dueDate: text(form, "date"), amountState: state,
        ...(state === "CONFIRMED" ? { finalAmountMinor: value } : { expectedAmountMinor: value }),
        description: text(form, "description") || undefined,
      } };
    },
  };

  return {
    title: t("Nedbetal videreført gjeld", "Repay carried debt"), submit: t("Registrer nedbetaling", "Record repayment"),
    fields: [
      { key: "amount", label: t("Beløp", "Amount"), type: "amount" },
      { key: "date", label: t("Dato", "Date"), type: "date" },
      { key: "notes", label: t("Kommentar", "Comment"), type: "textarea" },
    ],
    initial: { amount: "", date: today, notes: "" },
    build: (form) => {
      const value = amount(form, "amount");
      return value ? { path: path("debt-repayments"), body: {
        amountMinor: value, paymentDate: text(form, "date"), notes: text(form, "notes") || undefined,
      } } : invalidAmount;
    },
  };
}

export type SettlementActionKind = "coverage" | "adjustment" | "plan";

export function settlementAction(kind: SettlementActionKind, scope: {
  groupId: string; period: string; me: string; members: { value: string; label: string }[];
}, context: ActionContext): FinancialAction {
  const { t } = context;
  const { amount, invalidAmount, reasonNeeded, reason } = helpers(context);
  const { groupId, period, me, members } = scope;
  const other = members.find((member) => member.value !== me)?.value ?? me;
  const person = (key: string, label: string): FormField => ({ key, label, type: "select", options: members });
  const samePerson = t("Velg to forskjellige personer.", "Choose two different people.");

  if (kind === "coverage") return {
    title: t("Registrer dekning", "Record cover"), submit: t("Registrer dekning", "Record cover"),
    intro: t("Gjelder dekningen to andre enn deg, eller er det gjeld den andre veien mellom de to, blir den et forslag. Saldoene endres først når begge har bekreftet.",
      "If the cover is between two people other than you, or there is a debt the other way between the two, it becomes a proposal. The balances change only when both have confirmed."),
    fields: [
      person("by", t("Betalt av", "Paid by")), person("for", t("På vegne av", "On behalf of")),
      { key: "amount", label: t("Beløp", "Amount"), type: "amount" }, reason,
    ],
    initial: { by: me, for: other, amount: "", reason: "" },
    build: (form) => {
      const value = amount(form, "amount");
      if (text(form, "by") === text(form, "for")) return samePerson;
      return value ? { path: "/contributions/coverage", body: {
        groupId, periodKey: period, coveredByParticipantId: text(form, "by"), coveredForParticipantId: text(form, "for"),
        amountMinor: value, reason: text(form, "reason") || undefined,
      } } : invalidAmount;
    },
  };

  if (kind === "adjustment") return {
    title: t("Juster saldo", "Adjust balance"), submit: t("Registrer justering", "Record adjustment"),
    fields: [
      person("participant", t("Deltaker", "Participant")),
      { key: "direction", label: t("Retning", "Direction"), type: "select", options: [
        { value: "add", label: t("Øk saldoen", "Increase the balance") },
        { value: "subtract", label: t("Reduser saldoen", "Reduce the balance") },
      ] },
      { key: "amount", label: t("Beløp", "Amount"), type: "amount" }, reason,
    ],
    initial: { participant: me, direction: "add", amount: "", reason: "" },
    build: (form) => {
      const value = amount(form, "amount");
      if (!value) return invalidAmount;
      if (text(form, "reason").length < 3) return reasonNeeded;
      return { path: "/balance-adjustments", body: {
        groupId, periodKey: period, participantId: text(form, "participant"),
        adjustmentMinor: text(form, "direction") === "subtract" ? "-" + value : value, reason: text(form, "reason"),
      } };
    },
  };

  return {
    title: t("Nedbetalingsplan", "Repayment plan"), submit: t("Opprett plan", "Create plan"),
    fields: [
      person("from", t("Fra", "From")), person("to", t("Til", "To")),
      { key: "total", label: t("Totalbeløp", "Total"), type: "amount" },
      { key: "monthly", label: t("Per måned", "Per month"), type: "amount" },
      { key: "start", label: t("Første måned (ÅÅÅÅ-MM)", "First month (YYYY-MM)") },
      { key: "description", label: t("Kommentar", "Comment"), type: "textarea" },
    ],
    initial: { from: other, to: me, total: "", monthly: "", start: period, description: "" },
    build: (form) => {
      const total = amount(form, "total");
      const monthly = amount(form, "monthly");
      if (text(form, "from") === text(form, "to")) return samePerson;
      if (!total || !monthly || Number(monthly) > Number(total)) return invalidAmount;
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text(form, "start"))) return t("Oppgi måneden som ÅÅÅÅ-MM.", "Enter the month as YYYY-MM.");
      return { path: "/repayment-plans", body: {
        groupId, fromParticipantId: text(form, "from"), toParticipantId: text(form, "to"),
        totalAmountMinor: total, monthlyAmountMinor: monthly, startPeriodKey: text(form, "start"),
        description: text(form, "description") || undefined,
      } };
    },
  };
}

/** Takes something back that was recorded by mistake. The original stays in the history. */
const takeBack = (title: string, path: string, context: ActionContext, proposal?: { submit: string; intro: string }): FinancialAction => {
  const { reason, reasonNeeded } = helpers(context);
  return {
    title, submit: context.t("Ta tilbake", "Take back"), fields: [reason], initial: { reason: "" }, ...proposal,
    build: (form) => text(form, "reason").length < 3 ? reasonNeeded : { path, body: { reason: text(form, "reason") } },
  };
};
/** Asks both people in the cover. It is taken back only when both have confirmed (PD-IPA-16). */
export const reverseCoverAction = (id: string, { t, ...rest }: ActionContext) =>
  takeBack(t("Ta tilbake dekning", "Take back cover"), `/contributions/coverage/${encodeURIComponent(id)}/reverse`, { t, ...rest }, {
    submit: t("Foreslå tilbakeføring", "Propose reversal"),
    intro: t("Begge dekningen gjelder, må bekrefte. Er du en av dem, teller forslaget som din bekreftelse. Ingen saldoer endres før begge har bekreftet.",
      "Both people in the cover must confirm. If you are one of them, the proposal counts as your confirmation. No balances change until both have confirmed."),
  });
export const reverseContributionAction = (id: string, context: ActionContext) =>
  takeBack(context.t("Ta tilbake innbetaling", "Take back contribution"), `/contributions/${encodeURIComponent(id)}/reverse`, context);

/** A new cover, or the taking back of one. It moves nothing until both people have confirmed it (PD-IPA-09, PD-IPA-16). */
export interface CoverProposal {
  id: string; version: number; period: string; originalPeriod: string; periodClosed: boolean;
  by: string; for: string; amount: number; reason: string; createdBy: string; confirmedBy: string[];
  canConfirm: boolean; canReject: boolean; canCancel: boolean; canChange: boolean;
  status: string; closedAt: string; closedReason: string;
  /** The code of what stands in the way of a confirmation now. */
  problem: string | null;
  /** The original cover, when this is about taking one back. */
  reverses: { id: string; period: string; by: string; for: string; amount: number; reason: string } | null;
  /** What the one paid for owes the one who paid, or has to their credit. Negative goes the other way. */
  effect: { debtBefore: number; debtAfter: number; creditBefore: number; creditAfter: number; movesBalances: boolean } | null;
}
export type CoverProposalActionKind = "confirm" | "reject" | "cancel" | "change" | "move";

export function coverProposalAction(kind: CoverProposalActionKind, proposal: CoverProposal, scope: {
  /** "Nora for Ola, 500 kr", as the list shows it, and what a reversal leads to. */
  summary: string; openMonth: string | undefined; members: { value: string; label: string }[];
}, context: ActionContext): FinancialAction {
  const { t, asInput } = context;
  const { amount, invalidAmount, reason } = helpers(context);
  const path = `/contributions/coverage/proposals/${encodeURIComponent(proposal.id)}`;
  const { version } = proposal;
  const back = proposal.reverses !== null;
  if (kind === "confirm") return {
    title: back ? t("Bekreft tilbakeføring", "Confirm reversal") : t("Bekreft dekning", "Confirm cover"), submit: t("Bekreft", "Confirm"), fields: [], initial: {},
    intro: `${scope.summary}. ${t("Saldoene og gjelden mellom dere endres når begge har bekreftet.", "The balances and the debt between you change when both have confirmed.")}`,
    build: () => ({ path: `${path}/confirm`, body: { version } }),
  };
  if (kind === "reject" || kind === "cancel") {
    const label = kind === "cancel" ? t("Trekk forslaget", "Withdraw the proposal") : back ? t("Avvis tilbakeføring", "Reject reversal") : t("Avvis dekning", "Reject cover");
    return {
      title: label, submit: label, intro: `${scope.summary}. ${back ? t("Dekningen blir stående. Ingen saldoer endres.", "The cover stands. No balances change.") : t("Ingen saldoer endres.", "No balances change.")}`,
      fields: [{ ...reason, label: t("Begrunnelse (valgfritt)", "Reason (optional)") }], initial: { reason: "" },
      build: (form) => ({ path: `${path}/${kind}`, body: { reason: text(form, "reason") || undefined } }),
    };
  }
  const again = back ? t("Tidligere bekreftelser gjelder ikke lenger.", "Earlier confirmations no longer count.") : t("Begge må bekrefte på nytt.", "Both must confirm again.");
  if (kind === "move") return {
    title: t("Flytt til åpen måned", "Move to the open month"), submit: t("Flytt", "Move"), fields: [], initial: {},
    intro: `${scope.summary}. ${back
      ? t(`Tilbakeføringen føres i ${scope.openMonth}, ikke i ${proposal.period}, som er avsluttet.`, `The reversal is recorded in ${scope.openMonth}, not in ${proposal.period}, which is closed.`)
      : t(`Dekningen føres i ${scope.openMonth}, ikke i ${proposal.period}, som er avsluttet.`, `The cover is recorded in ${scope.openMonth}, not in ${proposal.period}, which is closed.`)} ${again}`,
    build: () => ({ method: "PATCH", path, body: { version, periodKey: scope.openMonth } }),
  };
  return {
    title: t("Endre forslaget", "Change the proposal"), submit: t("Lagre endringen", "Save the change"), intro: again,
    fields: [
      { key: "by", label: t("Betalt av", "Paid by"), type: "select", options: scope.members },
      { key: "for", label: t("På vegne av", "On behalf of"), type: "select", options: scope.members },
      { key: "amount", label: t("Beløp", "Amount"), type: "amount" }, reason,
    ],
    initial: { by: proposal.by, for: proposal.for, amount: asInput(proposal.amount), reason: proposal.reason },
    build: (form) => {
      const value = amount(form, "amount");
      if (text(form, "by") === text(form, "for")) return t("Velg to forskjellige personer.", "Choose two different people.");
      return value ? { method: "PATCH", path, body: {
        version, coveredByParticipantId: text(form, "by"), coveredForParticipantId: text(form, "for"), amountMinor: value, reason: text(form, "reason"),
      } } : invalidAmount;
    },
  };
}
