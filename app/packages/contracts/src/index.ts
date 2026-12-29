export type Id = string;
export type Money = number; // Integer minor units in the demo; wire schema will be finalized in WP-07.
export type Language = "nb" | "en";
export type Theme = "system" | "light" | "dark";
export type RegistryType = "categories" | "vendors" | "methods";
export type Artwork = {
  kind: "auto" | "icon" | "text" | "image";
  value: string;
  color: string; // Background: 'auto', 'transparent', or six-digit #RRGGBB.
};
export interface RegistryItem {
  id: Id;
  name: string;
  description: string;
  artwork: Artwork;
}
export type AccountStatus =
  | "participant_only"
  | "pending_activation"
  | "active"
  | "disabled";
export interface Person {
  id: Id;
  userId?: Id;
  name: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  hasAccount?: boolean;
  accountStatus?: AccountStatus;
  /** Who can open this person's private finances to an administrator. Only administrators are told. */
  accessPolicy?: "OWNER_APPROVAL" | "NO_ACCOUNT" | "DEACTIVATED" | "NOT_ACTIVATED" | "UNKNOWN";
  /** Whether the signed-in administrator can set this person's salary now. */
  canSetSalary?: boolean;
  role: string;
  username: string;
  email?: string;
  totpEnabled?: boolean;
  activeSessionCount?: number;
  pendingActivationExpiresAt?: string | null;
  lastLoginAt?: string | null;
  userVersion?: number;
  salary: Money;
  tax: number;
  components: {
    name: string;
    amount: Money;
    kind?: "ADDITION" | "DEDUCTION";
    taxTreatment?: "PRE_TAX" | "POST_TAX";
  }[];
  active: boolean;
}
export interface Group {
  id: Id;
  name: string;
  members: Id[];
  private: boolean;
}
export interface Rule {
  effectiveFrom?: string;
  /** The group the rule belongs to. Without one it can be used by every group. */
  group?: Id;
  /** Whether this user may change the rule. Decided by the server. */
  canWrite?: boolean;
  id: Id;
  name: string;
  mode:
    | "income"
    | "equal"
    | "percent"
    | "fixed"
    | "weight"
    | "single"
    | "remainder";
  shares: Record<Id, number>;
}
export interface Payment {
  id: Id;
  amount: Money;
  date: string;
  payer: Id;
  reversed?: boolean;
  /** What the amount should have been, when a correction has been recorded. */
  correctedAmount?: Money;
  creditAsContribution?: boolean;
  loanPrincipal?: Money;
  /** The open month a payment for a closed month's bill is booked in. */
  accountingPeriodKey?: string;
}
export interface Expense {
  loanLinked?: boolean;
  id: Id;
  name: string;
  group: Id;
  category: Id | null;
  vendor: Id;
  method: Id;
  rule: Id;
  amount: Money | null;
  expected: Money;
  due: string;
  period: string;
  description: string;
  auto: boolean;
  responsiblePayerId?: Id | null;
  cancelled?: boolean;
  payments: Payment[];
  lines: { name: string; amount: Money }[];
  template?: Id;
  /** What a loan bill consists of. A changed amount needs all three parts. */
  loanParts?: { principal: Money; interest: Money; fee: Money };
  frozenShares?: Record<string, Money>;
  /** A bill recorded later than its month: which month, and how its shares were decided. */
  recovered?: { period: string; basis: "HISTORICAL" | "MANUAL" };
}
export interface Template {
  id: Id;
  name: string;
  group: Id;
  category: Id | null;
  vendor: Id;
  method: Id;
  rule: Id;
  amount: Money;
  day: number;
  interval: number;
  active: boolean;
  description: string;
  subscription: boolean;
  renewal: string;
  /** Only when creating: the first month it is billed. */
  start?: string;
}
export interface Contribution {
  id: Id;
  person: Id;
  group: Id;
  period: string;
  amount: Money;
  date: string;
  description: string;
  /** Set when the server recorded it with the payment of a bill: the name of that bill. */
  paidExpense?: string;
}
export interface Settlement {
  id: Id;
  from: Id;
  to: Id;
  group: Id;
  period: string;
  amount: Money;
  date: string;
  description: string;
  approved: boolean;
  correctedAmount?: Money;
  /** Set when confirming a settlement left pending in a closed month: the month to book it in. */
  bookIn?: string;
}
export interface Loan {
  id: Id;
  name: string;
  lender: Id;
  group: Id;
  principal: Money;
  balance: Money;
  rate: number;
  fee: Money;
  term: Money;
  months: number;
  day: number;
  rule: Id;
  debtRule: Id;
  type: "annuity" | "serial" | "interest-free" | "interest-only" | "standalone";
  active: boolean;
  /** Only when creating: the month of the first installment. */
  start?: string;
}
export interface PrivateLoan {
  id: Id;
  name: string;
  counterparty: string;
  direction: "lent" | "borrowed";
  balance: Money;
  original: Money;
  date: string;
  due: string;
}
export interface CreditCard {
  id: Id;
  name: string;
  vendor: Id;
  person: Id;
  limit: Money;
  balance: Money;
  rate: number;
  day: number;
}
export interface Period {
  id: string;
  status: "open" | "closed";
  snapshot?: {
    total: Money;
    funded: Money;
    shares: Record<string, Money>;
    balances: Record<string, Money>;
  };
}
export interface History {
  id: Id;
  date: string;
  subject: string;
  action: string;
  actor: string; // Display-name snapshot.
  actorId?: Id;
  collection?: Collection;
  before?: string;
  after?: string;
}
export interface Preferences {
  theme: Theme;
  language: Language;
  accent: string;
  widgets: string[];
  profileAvatar?: string; // Local fictional demo only.
}
export interface SystemSettings {
  currency: string;
  timeZone: string; // IANA zone for household local time.
}
export interface Data {
  people: Person[];
  groups: Group[];
  rules: Rule[];
  expenses: Expense[];
  templates: Template[];
  contributions: Contribution[];
  settlements: Settlement[];
  loans: Loan[];
  privateLoans: PrivateLoan[];
  cards: CreditCard[];
  periods: Period[];
  categories: RegistryItem[];
  vendors: RegistryItem[];
  methods: RegistryItem[];
  history: History[];
  preferences: Preferences;
  systemSettings: SystemSettings;
}
export type Collection = Exclude<
  keyof Data,
  "preferences" | "history" | "systemSettings"
>;
export type Item<K extends Collection> = Data[K][number];
export type Command =
  | {
      [K in Collection]: { type: "save"; collection: K; item: Item<K>; intent?: "create" | "update" };
    }[Collection]
  | { type: "preferences"; value: Preferences }
  | { type: "systemSettings"; value: SystemSettings }
  | { type: "close"; period: string; checklistVersion?: string }
  | { type: "open"; period: string }
  | { type: "reset" }
  | { type: "restore"; data: Data };
export interface KostApi {
  read(): Data;
  execute(command: Command): Data;
}

/**
 * The writes the server keeps an operation receipt for, by operation name (PD-21).
 * A browser may only remember, and ask about, a write listed here.
 */
export const recordedOperations = {
  "create-expense": "/expenses",
  "duplicate-expense": "/expenses/:id/duplicate",
  "template-from-expense": "/expenses/:id/create-template",
  "create-template": "/recurring-templates",
  "create-subscription": "/subscriptions",
  "subscription-price-version": "/subscriptions/:id/price-versions",
  "expense-payment": "/expenses/:id/payments",
  contribution: "/contributions",
  "coverage-attribution": "/contributions/coverage",
  settlement: "/settlements",
  "balance-adjustment": "/balance-adjustments",
  "repayment-plan": "/repayment-plans",
  "transaction-correction": "/transaction-corrections",
  "period-correction": "/periods/:id/corrections",
  "create-loan": "/loans",
  refinance: "/loans/refinance",
  "loan-rate-change": "/loans/:id/rate-change",
  "loan-deferral": "/loans/:id/deferral",
  recordExtraRepayment: "/loans/:id/extra-repayment",
  "loan-reconcile": "/loans/:id/reconcile",
  "create-card": "/credit-cards",
  "credit-card-invoice": "/credit-cards/:id/invoices",
  repayCreditCardCarriedDebt: "/credit-cards/:id/debt-repayments",
  "create-private-loan": "/private-loans",
  recordPrivateLoanRepayment: "/private-loans/:id/repayments",
} as const;
export type RecordedOperation = keyof typeof recordedOperations;
