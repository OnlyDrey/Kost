import type {
  Collection,
  Command,
  CreditCard,
  Data,
  Expense,
  Group,
  History,
  Loan,
  Person,
  Period,
  Preferences,
  PrivateLoan,
  RegistryItem,
  Rule,
  Settlement,
  Template,
} from "@kost/contracts";
import type { CoverProposal } from "../components/financialActions";
import { ApiError, HttpClient } from "./http-client";
import { WEB_VERSION } from "./compatibility";

export type SetupLifecycleState =
  | "INITIALIZED"
  | "ACTIVATION_REQUIRED"
  | "ACTIVATION_VERIFIED"
  | "BOOTSTRAP_REQUIRED";

export interface SetupStatus {
  initialized: boolean;
  version?: string;
  apiContract?: number;
  minimumWebContract?: number;
  setupMode?: "interactive" | "bootstrap";
  state?: SetupLifecycleState;
  activationVerified?: boolean;
  setupSessionExpiresAt?: string;
  bootstrapTokenRequired?: boolean;
}

export interface RealUserIdentity {
  userId: string;
  participantId: string;
  householdId: string;
  username: string;
  email: string | null;
  displayName: string;
  firstName: string;
  middleName: string;
  lastName: string;
  isAdmin: boolean;
  roles: string[];
  totpEnabled: boolean;
  mustChangePassword?: boolean;
  unusedRecoveryCodes?: number;
  /** Somebody has asked to recover this account. */
  pendingRecovery?: { requestedAt: string } | null;
}

/** Six digits come from the authenticator app; anything else is a personal recovery code. */
export function proofOf(code?: string): { totpCode?: string; recoveryCode?: string } {
  const given = code?.trim();
  if (!given) return {};
  const digits = given.replace(/\s/g, "");
  return /^\d{6}$/.test(digits) ? { totpCode: digits } : { recoveryCode: given };
}

export interface RecoveryReady { userId: string; resetToken: string; expiresAt: string; resetPath: string }
export interface RecoveryStatus { userId: string; hasFactor: boolean; recovery: { requestedAt: string; expiresAt: string } | null }

export interface RealNotificationItem {
  id: string;
  type: string;
  titleKey: string;
  params: Record<string, string>;
  deepLink: string;
  readAt: string | null;
  createdAt: string;
}

export interface RealSessionSummary {
  id: string;
  deviceLabel: string | null;
  ipAddress: string | null;
  rememberMe: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent?: boolean;
}

export interface RealBackupSummary {
  id: string;
  fileName: string;
  sizeBytes: number;
  isEncrypted: boolean;
  /** Only what is sealed with the server's key can be downloaded through Kost. */
  availability: "DOWNLOAD" | "SERVER_ONLY" | "MISSING";
  createdAt: string;
  status: string;
  /** What it was made for: MANUAL, SCHEDULED, PRE_MIGRATION or PRE_RESTORE. */
  trigger?: string;
}

export interface RealJobStatus {
  name: string;
  state: "ok" | "failed" | "stalled" | "overdue" | "none";
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
}

export type ReviewAction = "RECORD" | "REPLAN" | "REPLAN_FORMER_END" | "ADJUST" | "DISMISS";

/** An earlier record that looks wrong, and what can be done about it. */
export interface ReviewItem {
  id: string;
  kind: "MISSING_BILL" | "LOAN_SCHEDULE" | "DUPLICATE_BILLS" | "COVER";
  groupId: string;
  name: string;
  periodKey: string | null;
  expectedMinor: number | null;
  certainty: "CONFIRMED" | "AMBIGUOUS";
  doubts: string[];
  issues: Array<{ code: string; periodKey: string | null; amountMinor: number | null; months: number | null }>;
  count: number | null;
  formerLastPeriodKey: string | null;
  coveredByParticipantId: string | null;
  coveredForParticipantId: string | null;
  actions: ReviewAction[];
}

/** One person's part of a missed bill, when the records cannot tell how it was to be shared. */
export interface ReviewShare { participantId: string; parts: number }

export interface ReviewLoanFigures {
  status: string;
  balanceMinor: number;
  installmentsAhead: number;
  lastPeriodKey: string | null;
  nextInstallmentMinor: number | null;
  plannedTotalMinor: number;
}

export interface ReviewPreview {
  itemId: string;
  action: ReviewAction;
  fingerprint: string;
  outcome: {
    bookedInPeriodKey?: string;
    bill?: {
      name: string; dueDate: string; amountMinor: number; isEstimate: boolean; shares: Array<{ participantId: string; name?: string; shareMinor: number }>;
      /** Set for a bill from an earlier month: which one, and how its shares were decided. */
      originalPeriodKey?: string | null; allocationBasis?: "HISTORICAL" | "MANUAL" | null; allocationRuleName?: string | null;
    };
    loan?: { before: ReviewLoanFigures; after: ReviewLoanFigures };
    adjustments?: Array<{ participantId: string; previousBalanceMinor: number; newBalanceMinor: number }>;
  };
}

export interface RealWorkspaceMeta {
  canCreateVendor?: boolean;
  /** Where this user may make allocation rules: for the whole household, and in which groups. */
  ruleScopes?: { household: boolean; groupIds: string[] };
  /** Shared groups that this user manages. */
  managedGroupIds?: string[];
  unavailable?: WorkspacePart[];
  me: RealUserIdentity;
  householdName: string;
  versions: Record<string, number>;
  expenseServerShares: Record<string, Record<string, number>>;
  reconciliationByGroup: Record<
    string,
    {
      peerDebts?: { from: string; to: string; amount: number }[];
      /** What `person` has paid `with` beyond what was owed. */
      credits: { person: string; with: string; amount: number }[];
      unmatchedFundingMinor: number;
      settlementSuggestions: {
        fromParticipantId: string;
        toParticipantId: string;
        suggestedAmountMinor: number;
      }[];
      participants: {
        participantId: string;
        closingBalanceMinor: number;
        shareMinor: number;
        contributionsMinor: number;
      }[];
    }
  >;
  refinancingWarnings: {
    code: string;
    message: string;
    overlappingDebtMinor?: string;
  }[];
  systemStatus: {
    version?: string;
    database?: string;
    /** Unset when the server did not say; the interface then reports it as unknown. */
    databaseOk?: boolean;
    migrationsApplied?: number;
    backupEncryption?: { enabled: boolean; keyConfigured: boolean; keyId: string | null };
    lastBackupAt?: string;
    /** Unset when the server did not report jobs. */
    jobs?: RealJobStatus[];
  } | null;
  backups: RealBackupSummary[];
  sessions: RealSessionSummary[];
  notifications: RealNotificationItem[];
  templateToSubscriptionId: Record<string, string>;
}

const minorToNum = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v
    : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : NaN;
  if (!Number.isSafeInteger(n)) {
    throw new ApiError({ status: 422, code: "INVALID_MONEY_AMOUNT", message: "Missing or invalid monetary amount." });
  }
  return n;
};

export function householdDate(timeZone: string, date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: "year" | "month" | "day") => parts.find(part => part.type === type)!.value;
  return [get("year"), get("month"), get("day")].join("-");
}

const numToMinor = (v: number): string => String(minorToNum(v));

const loanParts = (raw: Record<string, unknown>) => ({
  principal: minorToNum(raw.principalMinor as string),
  interest: minorToNum(raw.interestMinor as string),
  fee: minorToNum(raw.feeMinor as string),
});

/** Only the fields the user changed, so that a save never writes over what somebody else changed. */
const changedOnly = (body: Record<string, unknown>, before: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(body).filter(([key, value]) => value !== before[key]));

const endOfPeriodIso = (periodKey: string): string => {
  const [yStr, mStr] = periodKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    return `${periodKey}-28`;
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${yStr}-${mStr}-${String(lastDay).padStart(2, "0")}`;
};

const roleDisplayFromKeys = (keys: string[]): string => {
  if (keys.includes("admin")) return "Administrator";
  if (keys.includes("group_manager")) return "Group Manager";
  if (keys.includes("viewer")) return "Viewer";
  if (keys.includes("member")) return "Member";
  return "Participant";
};

const uiRoleToKey = (
  role: string,
): "admin" | "group_manager" | "viewer" | "member" | "participant" => {
  if (role === "Administrator") return "admin";
  if (role === "Group Manager") return "group_manager";
  if (role === "Viewer") return "viewer";
  if (role === "Member") return "member";
  return "participant";
};

const extractRoleKeys = (
  userObj: Record<string, unknown> | undefined,
  designatedRoleKey?: unknown,
): string[] => {
  if (userObj) {
    if (Array.isArray(userObj.userRoles)) {
      const keys = (userObj.userRoles as { role?: { key?: string } }[])
        .map((ur) => String(ur.role?.key ?? ""))
        .filter(Boolean);
      if (keys.length) return keys;
    }
    if (Array.isArray(userObj.roles)) {
      const keys = (userObj.roles as ({ key?: string } | string)[])
        .map((r) => (typeof r === "string" ? r : String(r.key ?? "")))
        .filter(Boolean);
      if (keys.length) return keys;
    }
  }
  if (typeof designatedRoleKey === "string" && designatedRoleKey.trim()) {
    return [designatedRoleKey.trim()];
  }
  return [];
};

const ruleMethodToUi = (method: string): Rule["mode"] => {
  const m = method.toUpperCase();
  if (m === "INCOME") return "income";
  if (m === "EQUAL") return "equal";
  if (m === "PERCENT") return "percent";
  if (m === "FIXED") return "fixed";
  if (m === "WEIGHT") return "weight";
  if (m === "SINGLE") return "single";
  return "remainder";
};

const uiRuleModeToApi = (
  mode: Rule["mode"],
): "INCOME" | "EQUAL" | "PERCENT" | "FIXED" | "WEIGHT" | "SINGLE" => {
  if (mode === "income") return "INCOME";
  if (mode === "equal") return "EQUAL";
  if (mode === "percent") return "PERCENT";
  if (mode === "fixed") return "FIXED";
  if (mode === "weight") return "WEIGHT";
  if (mode === "single") return "SINGLE";
  return "EQUAL";
};

const uiLoanTypeToApi = (
  type: Loan["type"],
): "ANNUITY" | "SERIAL" | "INTEREST_FREE" | "INTEREST_ONLY" | "STANDALONE" => {
  if (type === "serial") return "SERIAL";
  if (type === "interest-free") return "INTEREST_FREE";
  if (type === "interest-only") return "INTEREST_ONLY";
  if (type === "standalone") return "STANDALONE";
  return "ANNUITY";
};

const apiLoanModelToUi = (model: string): Loan["type"] => {
  if (model === "SERIAL") return "serial";
  if (model === "INTEREST_FREE") return "interest-free";
  if (model === "INTEREST_ONLY") return "interest-only";
  if (model === "STANDALONE") return "standalone";
  return "annuity";
};

const mapRegistry = (raw: Record<string, unknown>): RegistryItem => ({
  id: String(raw.id),
  name: String(raw.name ?? ""),
  description: String(raw.description ?? ""),
  artwork: {
    kind: (String(raw.artworkKind ?? "auto").toLowerCase() as RegistryItem["artwork"]["kind"]) || "auto",
    value: String(raw.artworkValue ?? ""),
    color: String(raw.artworkColor ?? raw.artworkBgColor ?? "auto"),
  },
});

const defaultWidgets = [
  "income",
  "expenses",
  "share",
  "contributions",
  "settlement",
  "debt",
  "upcoming",
  "categories",
];

function safeArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && Array.isArray((value as { items?: unknown }).items)) {
    return (value as { items: T[] }).items;
  }
  return [];
}

/** A part of the workspace that could not be read. The interface names it, so that empty is never read as "none". */
export type WorkspacePart =
  | "household" | "settings" | "preferences" | "participants" | "users" | "groups" | "categories" | "vendors"
  | "methods" | "rules" | "salary" | "periods" | "templates" | "subscriptions" | "loans" | "cards" | "privateLoans"
  | "history" | "sessions" | "notifications" | "system" | "backups" | "expenses" | "contributions" | "settlements"
  | "corrections" | "reconciliation";

/**
 * Reads for one workspace load. A refusal means there is nothing this user may see; a missing route is
 * always reported. An outage is tolerated only for panels. The records a month's figures are made of,
 * and the reference data that forms save against, fail the whole load instead.
 */
function workspaceReads(signal?: AbortSignal) {
  const missing = new Set<WorkspacePart>();
  const read = async <T>(part: WorkspacePart, outage: "tolerate" | "fail", fn: () => Promise<T>, fallback: T) => {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof ApiError) || signal?.aborted) throw err;
      if (err.status === 403) return fallback;
      const unreachable = err.status === 0 || err.status >= 500;
      if (err.status !== 404 && !(unreachable && outage === "tolerate")) throw err;
      missing.add(part);
      return fallback;
    }
  };
  return {
    missing,
    panel: <T>(part: WorkspacePart, fn: () => Promise<T>, fallback: T) => read(part, "tolerate", fn, fallback),
    ledger: <T>(part: WorkspacePart, fn: () => Promise<T>, fallback: T) => read(part, "fail", fn, fallback),
  };
}

export interface PeriodStatement {
  revisions: Array<{
    number: number; closedAt: string; closedBy: string; note: string | null;
    groups: Array<{
      id: string; name: string; expensesMinor: number; paidMinor: number; contributionsMinor: number;
      participants: Array<{ id: string; shareMinor: number; closingBalanceMinor: number }>;
    }>;
  }>;
  corrections: Array<{ id: string; description: string; deltaMinor: number }>;
}

export interface CorrectableTransaction {
  type: "PAYMENT" | "SETTLEMENT";
  id: string;
  date: string;
  label: string;
  originalAmountMinor: number;
  currentAmountMinor: number;
}

export interface CorrectionPreview {
  mode: "REPLACE" | "ADJUST";
  currentAmountMinor: number;
  correctedAmountMinor: number;
  differenceMinor: number;
  originalDate: string;
  correctedDate: string;
  affectedPeriodKey: string;
  loanInstallment: boolean;
  effects: Array<{
    code: "PEER_SETTLEMENT" | "GROUP_PAID_TOTAL" | "CONTRIBUTION" | "LOAN_PRINCIPAL";
    deltaMinor: number; participantId?: string; fromParticipantId?: string; toParticipantId?: string;
  }>;
}

export interface TransactionCorrectionInput {
  type: CorrectableTransaction["type"];
  transactionId: string;
  correctedMinor: number;
  correctedDate?: string;
  principalMinor?: number;
}

export class RealBackendClient {
  private async loadPages(path: string, signal?: AbortSignal, onCapability?: (canWrite: boolean) => void): Promise<unknown[]> {
    const result: unknown[] = [];
    const ids = new Set<string>();
    let total: number | undefined;
    let pages: number | undefined;
    for (let page = 1; ; page++) {
      const response = await this.http.request<{ items: unknown[]; totalPages?: number; page?: number; total?: number; canWrite?: boolean } | unknown[]>(
        "GET", path + (path.includes("?") ? "&" : "?") + "page=" + page, { signal },
      ).catch((error: unknown) => {
        if (page === 1) throw error;
        throw new ApiError({ status: 502, code: "PAGE_LOAD_FAILED", message: "Could not load a complete collection." });
      });
      if (page === 1 && Array.isArray(response)) return response;
      if (!response || Array.isArray(response) || !Array.isArray(response.items)) {
        throw new ApiError({ status: 502, code: "INVALID_PAGE", message: "Invalid collection response." });
      }
      const reportedPages = response.totalPages ?? 1;
      if (!Number.isSafeInteger(reportedPages) || reportedPages < 1 || reportedPages > 10_000) {
        throw new ApiError({ status: 502, code: "INVALID_PAGE", message: "Invalid pagination metadata." });
      }
      if (page === 1) {
        onCapability?.(response.canWrite === true);
        total = response.total;
        pages = reportedPages;
      }
      const changed = () => new ApiError({
        status: 409, code: "COLLECTION_CHANGED", message: "The collection changed while loading. Reload to see a complete view.",
      });
      if (reportedPages !== pages || response.total !== total || (response.page !== undefined && response.page !== page)) {
        throw changed();
      }
      for (const item of response.items) {
        const id = (item as { id?: unknown } | null)?.id;
        if (typeof id === "string") {
          if (ids.has(id)) throw changed();
          ids.add(id);
        }
        result.push(item);
      }
      if (page >= reportedPages) {
        if (total !== undefined && result.length !== total) throw changed();
        return result;
      }
    }
  }

  readonly http: HttpClient;

  constructor(baseUrl: string) {
    this.http = new HttpClient(baseUrl);
  }

  async getSetupStatus(): Promise<SetupStatus> {
    return this.http.request<SetupStatus>("GET", "/setup/status");
  }

  async activateSetup(
    code: string,
  ): Promise<{ activated: boolean; state: SetupLifecycleState; expiresAt: string; csrfToken: string }> {
    const res = await this.http.request<{
      activated: boolean;
      state: SetupLifecycleState;
      expiresAt: string;
      csrfToken?: string;
    }>("POST", "/setup/activate", {
      body: { code },
    });
    if (res?.csrfToken) this.http.setSetupCsrfToken(res.csrfToken);
    return {
      activated: Boolean(res?.activated),
      state: res?.state ?? "ACTIVATION_VERIFIED",
      expiresAt: res?.expiresAt ?? "",
      csrfToken: res?.csrfToken ?? "",
    };
  }

  async initializeSetup(
    payload: {
      householdName: string;
      adminDisplayName: string;
      adminUsername: string;
      adminEmail?: string;
      adminPassword: string;
      currencySymbol: string;
      timeZone: string;
      language: "nb" | "en";
      initialPeriodKey: string;
    },
    setupToken?: string,
  ): Promise<{ csrfToken: string }> {
    const res = await this.http.request<{ csrfToken?: string }>(
      "POST",
      "/setup/initialize",
      {
        body: payload,
        headers: setupToken ? { "X-Setup-Token": setupToken } : undefined,
      },
    );
    this.http.setSetupCsrfToken("");
    if (res?.csrfToken) this.http.setCsrfToken(res.csrfToken);
    return { csrfToken: res?.csrfToken ?? "" };
  }

  onSessionLost(handler: (() => void) | undefined) {
    this.http.onSessionLost = handler;
  }

  async login(payload: {
    identifier: string;
    password: string;
    totpCode?: string;
    recoveryCode?: string;
    rememberMe?: boolean;
  }): Promise<{ csrfToken: string }> {
    const res = await this.http.request<{ csrfToken?: string }>(
      "POST",
      "/auth/login",
      { body: payload },
    );
    if (res?.csrfToken) this.http.setCsrfToken(res.csrfToken);
    return { csrfToken: res?.csrfToken ?? "" };
  }

  async logout(): Promise<void> {
    await this.http.request("POST", "/auth/logout");
    this.http.setCsrfToken("");
  }

  async logoutAll(): Promise<void> {
    await this.http.request("POST", "/auth/logout-all");
    this.http.setCsrfToken("");
  }

  /** `code` is from the authenticator app, or a personal recovery code. */
  async reauthenticate(password: string, code?: string): Promise<void> {
    await this.http.request("POST", "/auth/reauthenticate", { body: { password, ...proofOf(code) } });
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.http.request("POST", "/auth/password", {
      body: { currentPassword, newPassword },
    });
  }

  async setupTotp(): Promise<{ secret: string; otpauthUrl: string }> {
    return this.http.request("POST", "/auth/totp/setup");
  }

  async enableTotp(code: string): Promise<{ recoveryCodes: string[] }> {
    return this.http.request("POST", "/auth/totp/enable", { body: { code } });
  }

  /** Needs a confirmation of the password and a code just before, which `reauthenticate` gives. */
  async disableTotp(newPassword?: string): Promise<void> {
    await this.http.request("POST", "/auth/totp/disable", { body: newPassword ? { newPassword } : {} });
  }

  async uploadProfileAvatar(imageBase64: string): Promise<{
    avatarUrl: string;
    contentType: string;
    sizeBytes: number;
    width: number;
    height: number;
    version: number;
  }> {
    return this.http.request("PUT", "/me/avatar", {
      body: { imageBase64 },
    });
  }

  async deleteProfileAvatar(): Promise<void> {
    await this.http.request("DELETE", "/me/avatar");
  }

  async getPeriodCloseChecklist(periodKey: string): Promise<{
    periodKey: string;
    status: string;
    warningCount: number;
    warnings: Array<{
      code: string;
      message: string;
      entityId?: string;
      groupId?: string;
    }>;
    canCloseWithConfirmation: boolean;
    checklistVersion?: string;
  }> {
    return this.http.request(
      "GET",
      `/periods/${encodeURIComponent(periodKey)}/close-checklist`,
    );
  }

  async reopenPeriod(periodKey: string, reason: string): Promise<void> {
    await this.http.request(
      "POST",
      `/periods/${encodeURIComponent(periodKey)}/reopen`,
      { body: { reason } },
    );
  }

  async getPeriodStatement(periodKey: string): Promise<PeriodStatement> {
    const detail = await this.http.request<{
      revisions: Array<{ revisionNumber: number; createdAt: string; createdByName: string; reason: string | null; snapshotJson: string }>;
      sourceCorrections: Array<{ id: string; description: string; deltaMinor: string }>;
    }>("GET", `/periods/${encodeURIComponent(periodKey)}`);
    type StoredGroup = {
      groupName: string; totalAllocatedExpensesMinor: string; totalExpensesPaidMinor: string;
      totalContributionsMinor: string; closingBalances: Record<string, string>; shares: Record<string, string>;
    };
    return {
      revisions: detail.revisions.map((r) => ({
        number: r.revisionNumber,
        closedAt: r.createdAt,
        closedBy: r.createdByName,
        note: r.reason,
        groups: Object.entries((JSON.parse(r.snapshotJson) as { groups: Record<string, StoredGroup> }).groups)
          .map(([id, g]) => ({
            id,
            name: g.groupName,
            expensesMinor: Number(g.totalAllocatedExpensesMinor),
            paidMinor: Number(g.totalExpensesPaidMinor),
            contributionsMinor: Number(g.totalContributionsMinor),
            participants: Object.entries(g.closingBalances).map(([participantId, closing]) => ({
              id: participantId,
              shareMinor: Number(g.shares[participantId] ?? 0),
              closingBalanceMinor: Number(closing),
            })),
          })),
      })),
      corrections: detail.sourceCorrections.map((x) => ({ id: x.id, description: x.description, deltaMinor: Number(x.deltaMinor) })),
    };
  }

  async listCorrectableTransactions(periodKey: string): Promise<CorrectableTransaction[]> {
    const result = await this.http.request<{
      items: Array<Omit<CorrectableTransaction, "originalAmountMinor" | "currentAmountMinor"> &
        { originalAmountMinor: string; currentAmountMinor: string }>;
    }>("GET", `/periods/${encodeURIComponent(periodKey)}/transactions`);
    return result.items.map((item) => ({
      ...item,
      originalAmountMinor: Number(item.originalAmountMinor),
      currentAmountMinor: Number(item.currentAmountMinor),
    }));
  }

  private correctionBody(input: TransactionCorrectionInput) {
    return {
      type: input.type,
      transactionId: input.transactionId,
      correctedAmountMinor: numToMinor(input.correctedMinor),
      ...(input.correctedDate ? { correctedDate: input.correctedDate } : {}),
      ...(input.principalMinor !== undefined ? { loanPrincipalMinor: numToMinor(input.principalMinor) } : {}),
    };
  }

  async previewTransactionCorrection(input: TransactionCorrectionInput): Promise<CorrectionPreview> {
    const raw = await this.http.request<CorrectionPreview>("POST", "/transaction-corrections/preview", {
      body: this.correctionBody(input),
    });
    return {
      ...raw,
      currentAmountMinor: Number(raw.currentAmountMinor),
      correctedAmountMinor: Number(raw.correctedAmountMinor),
      differenceMinor: Number(raw.differenceMinor),
      effects: raw.effects.map((effect) => ({ ...effect, deltaMinor: Number(effect.deltaMinor) })),
    };
  }

  async applyTransactionCorrection(input: TransactionCorrectionInput & {
    expectedCurrentMinor: number; reason: string; idempotencyKey: string;
  }): Promise<{ appliedToPeriod: string | null }> {
    const result = await this.http.request<{ appliedToPeriodKey?: string }>("POST", "/transaction-corrections", {
      body: {
        ...this.correctionBody(input),
        expectedCurrentAmountMinor: numToMinor(input.expectedCurrentMinor),
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      },
    });
    return { appliedToPeriod: result.appliedToPeriodKey ?? null };
  }

  /** PD-06: the closed month stays unchanged; the difference lands in the open month. */
  async createExpenseCorrection(periodKey: string, input: {
    expenseId: string; deltaMinor: number; description: string; reason: string; idempotencyKey: string;
  }): Promise<{ appliedToPeriod: string | null }> {
    const result = await this.http.request<{ propagatedToPeriodKey?: string | null }>(
      "POST",
      `/periods/${encodeURIComponent(periodKey)}/corrections`,
      { body: {
        referenceType: "EXPENSE", referenceId: input.expenseId, deltaMinor: numToMinor(input.deltaMinor),
        description: input.description, reason: input.reason, idempotencyKey: input.idempotencyKey,
      } },
    );
    return { appliedToPeriod: result.propagatedToPeriodKey ?? null };
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.http.request("DELETE", `/sessions/${encodeURIComponent(sessionId)}`);
  }

  async checkUsernameAvailability(
    username: string,
    excludeUserId?: string,
  ): Promise<{
    valid: boolean;
    available: boolean;
    normalized: string;
    reason?: "EMPTY" | "TOO_SHORT" | "TOO_LONG" | "INVALID_CHARS" | "RESERVED" | "TAKEN";
  }> {
    const params = new URLSearchParams({ username });
    if (excludeUserId !== undefined) {
      params.set("excludeUserId", excludeUserId);
    }
    return this.http.request("GET", `/users/username-availability?${params.toString()}`);
  }

  async createParticipantAccount(
    participantId: string,
    payload: {
      username: string;
      email?: string;
      roleKeyOrId?: string;
      expiresInHours?: number;
    },
  ): Promise<{
    id: string;
    participantId: string;
    username: string;
    email: string | null;
    displayName: string;
    role: { id: string; key: string; name: string };
    accountStatus: "PENDING_ACTIVATION";
    version: number;
    activationToken: string;
    activationExpiresAt: string;
    activationPath: string;
  }> {
    return this.http.request(
      "POST",
      `/participants/${encodeURIComponent(participantId)}/account`,
      { body: payload },
    );
  }

  async reissueAccountActivation(
    userId: string,
    expiresInHours?: number,
  ): Promise<{
    userId: string;
    username: string;
    activationToken: string;
    activationExpiresAt: string;
    activationPath: string;
  }> {
    return this.http.request(
      "POST",
      `/users/${encodeURIComponent(userId)}/activation/reissue`,
      { body: expiresInHours ? { expiresInHours } : {} },
    );
  }

  async revokeAccountActivation(
    userId: string,
  ): Promise<{ revoked: boolean; userId: string; revokedCount: number }> {
    return this.http.request(
      "POST",
      `/users/${encodeURIComponent(userId)}/activation/revoke`,
      { body: {} },
    );
  }

  async activateAccount(
    token: string,
    newPassword: string,
  ): Promise<{ activated: boolean; userId: string; username: string }> {
    return this.http.request("POST", "/auth/activate-account", {
      body: { token, newPassword },
    });
  }

  async adminUpdateUser(
    userId: string,
    payload: { username?: string; email?: string | null; version?: number },
  ): Promise<{
    id: string;
    participantId: string;
    username: string;
    email: string | null;
    isActive: boolean;
    accountStatus: string;
    version: number;
  }> {
    return this.http.request("PATCH", `/users/${encodeURIComponent(userId)}`, {
      body: payload,
    });
  }

  async updateMyProfile(payload: {
    firstName?: string;
    middleName?: string;
    lastName?: string;
    displayName?: string;
    username?: string;
    email?: string | null;
    version?: number;
  }): Promise<{
    id: string;
    username: string;
    email: string | null;
    version: number;
  }> {
    return this.http.request("PATCH", "/me/profile", { body: payload });
  }

  async updateUserStatus(
    userId: string,
    isActive: boolean,
  ): Promise<{ id: string; version: number; isActive: boolean; deactivatedAt: string | null; accountStatus: string }> {
    return this.http.request("PATCH", `/users/${encodeURIComponent(userId)}/status`, {
      body: { isActive },
    });
  }

  /** Starts recovery of a member's account, or makes the link of one whose waiting period is over. */
  async startRecovery(userId: string): Promise<RecoveryReady> {
    return this.http.request("POST", "/auth/password-reset/issue", { body: { userId } });
  }

  async recoveryStatus(userId: string): Promise<RecoveryStatus> {
    return this.http.request("GET", `/users/${encodeURIComponent(userId)}/recovery`);
  }

  async cancelRecovery(userId: string): Promise<{ cancelled: boolean }> {
    return this.http.request("DELETE", `/users/${encodeURIComponent(userId)}/recovery`);
  }

  async cancelOwnRecovery(): Promise<{ cancelled: boolean }> {
    return this.http.request("POST", "/auth/recovery/cancel");
  }

  /** Redeems a one-time code. Sent with the code alone, it is refused with what else is needed. */
  async confirmRecovery(token: string, given: { newPassword?: string; code?: string; removeTotp?: boolean } = {}): Promise<{ reset: boolean; totpRemoved: boolean; codesLeft: number }> {
    const { newPassword, code, removeTotp } = given;
    return this.http.request("POST", "/auth/password-reset/confirm", {
      body: { token, ...(newPassword ? { newPassword } : {}), ...proofOf(code), ...(removeTotp ? { removeTotp } : {}) },
    });
  }

  async regenerateRecoveryCodes(): Promise<{ recoveryCodes: string[] }> {
    return this.http.request("POST", "/auth/recovery-codes/regenerate");
  }

  async listUserSessions(userId: string): Promise<RealSessionSummary[]> {
    const raw = await this.http.request<unknown>(
      "GET",
      `/users/${encodeURIComponent(userId)}/sessions`,
    );
    return safeArray<Record<string, unknown>>(raw)
      .filter((s) => s.isActive !== false && !s.revokedAt)
      .map((s) => ({
        id: String(s.id),
        deviceLabel: s.deviceLabel ? String(s.deviceLabel) : null,
        ipAddress: s.ipAddress ? String(s.ipAddress) : null,
        rememberMe: Boolean(s.rememberMe),
        createdAt: String(s.createdAt ?? ""),
        lastSeenAt: String(s.lastActiveAt ?? s.lastSeenAt ?? s.createdAt ?? ""),
        expiresAt: String(s.expiresAt ?? ""),
        isCurrent: Boolean(s.isCurrent),
      }));
  }

  async createInvitation(payload: {
    displayName: string;
    email?: string;
    roleKeys?: string[];
  }): Promise<{ token: string; invitationId: string }> {
    return this.http.request("POST", "/invitations", { body: payload });
  }

  async createBackup(): Promise<RealBackupSummary> {
    return this.http.request("POST", "/backups", { body: {} });
  }

  async setBackupEncryption(enabled: boolean): Promise<void> {
    await this.http.request("PUT", "/backups/encryption", {
      body: enabled ? { enabled } : { enabled, acknowledgeUnencrypted: true },
    });
  }

  async exportData(): Promise<Record<string, unknown>> {
    return this.http.request("GET", "/data/export");
  }

  /** One recorded financial operation. The same key sent again is the same operation, never a second one. */
  /** Asks what happened to writes that got no answer. Nothing is sent again. */
  async resolveOperations(keys: string[]) {
    const result = await this.http.request<{ operations: Array<{ key: string; status: "RECORDED" | "NOT_RECORDED"; operation?: string }> }>(
      "POST", "/operations/resolve", { body: { keys } },
    );
    return result.operations;
  }

  async postAction(path: string, body: Record<string, unknown>, intentKey: string, method: "POST" | "PATCH" = "POST"): Promise<void> {
    await this.http.request(method, path, { body, headers: { "Idempotency-Key": intentKey } });
  }

  async getRepaymentPlans(groupId: string, signal?: AbortSignal) {
    const raw = await this.http.request<unknown>("GET", `/repayment-plans?groupId=${encodeURIComponent(groupId)}`, { signal });
    return safeArray<Record<string, unknown>>(raw).map((plan) => ({
      id: String(plan.id), from: String(plan.fromParticipantId), to: String(plan.toParticipantId),
      total: minorToNum(plan.totalAmountMinor as string), monthly: minorToNum(plan.monthlyAmountMinor as string),
      start: String(plan.startPeriodKey),
    }));
  }

  /** The allocation permissions in force in one group. Only for those who may give them. */
  async getAllocationGrants(groupId: string, signal?: AbortSignal) {
    const raw = await this.http.request<unknown>("GET", `/access/grants?groupId=${encodeURIComponent(groupId)}`, { signal });
    return safeArray<Record<string, unknown>>(raw)
      .filter((grant) => grant.module === "allocation_rules" && grant.action === "write" && grant.effect === "ALLOW")
      .map((grant) => ({ id: String(grant.id), userId: String(grant.userId) }));
  }

  async grantAllocation(groupId: string, userId: string): Promise<void> {
    await this.http.request("POST", "/access/grants", { body: { userId, groupId, module: "allocation_rules", action: "write", effect: "ALLOW" } });
  }

  async revokeGrant(id: string): Promise<void> {
    await this.http.request("DELETE", `/access/grants/${encodeURIComponent(id)}`);
  }

  /** Administrators' time-limited access to private finances: one's own, and for an administrator the household's. */
  async getTemporaryAccess(signal?: AbortSignal) {
    const raw = await this.http.request<unknown>("GET", "/access/temporary-admin", { signal });
    return safeArray<Record<string, unknown>>(raw).map((row) => {
      const administrator = row.administrator as { userId: string; displayName: string };
      const person = row.person as { id: string; displayName: string };
      const text = (value: unknown) => (value ? String(value) : null);
      return {
        id: String(row.id), state: String(row.state) as "PENDING" | "ACTIVE" | "REJECTED" | "ENDED" | "EXPIRED",
        accessLevel: row.accessLevel === "WRITE" ? "WRITE" as const : "READ" as const, scopeModules: safeArray<string>(row.scopeModules),
        reason: String(row.reason ?? ""), durationMinutes: Number(row.durationMinutes), isException: row.isException === true,
        createdAt: String(row.createdAt), expiresAt: String(row.expiresAt), answeredAt: text(row.answeredAt), answerReason: text(row.answerReason),
        endedAt: text(row.endedAt), endedReason: text(row.endedReason), administrator, person,
      };
    });
  }

  async requestTemporaryAccess(body: { targetParticipantId: string; reason: string; durationMinutes: number; accessLevel: "READ" | "WRITE"; scopeModules: string[] }): Promise<void> {
    await this.http.request("POST", "/access/temporary-admin", { body });
  }

  async answerTemporaryAccess(id: string, decision: "APPROVED" | "REJECTED"): Promise<void> {
    await this.http.request("POST", `/access/temporary-admin/${encodeURIComponent(id)}/review`, { body: { decision } });
  }

  async endTemporaryAccess(id: string): Promise<void> {
    await this.http.request("DELETE", `/access/temporary-admin/${encodeURIComponent(id)}`);
  }

  async getCovers(groupId: string, period: string, signal?: AbortSignal) {
    const raw = await this.http.request<unknown>("GET",
      `/contributions/coverage?groupId=${encodeURIComponent(groupId)}&periodKey=${encodeURIComponent(period)}`, { signal });
    return safeArray<Record<string, unknown>>(raw).map((cover) => ({
      id: String(cover.id), by: String(cover.coveredByParticipantId), for: String(cover.coveredForParticipantId),
      amount: minorToNum(cover.amountMinor as string), reason: String(cover.reason ?? ""),
      isReversal: Boolean(cover.reversesId), isReversed: cover.isReversed === true,
    }));
  }

  /** Every cover, or taking back of one, that waits for somebody, whatever month it was proposed in, and the reversals decided lately. */
  async getCoverProposals(groupId: string, signal?: AbortSignal): Promise<CoverProposal[]> {
    const raw = await this.http.request<unknown>("GET", `/contributions/coverage/proposals?groupId=${encodeURIComponent(groupId)}`, { signal });
    const decided = safeArray<Record<string, unknown>>((raw as { closedReversals?: unknown } | null)?.closedReversals);
    return [...safeArray<Record<string, unknown>>(raw), ...decided].map((row) => {
      const cover = row.reverses as Record<string, string> | null | undefined;
      const effect = row.effect as Record<string, string | boolean> | null | undefined;
      const amount = (key: string) => minorToNum(effect?.[key] as string);
      return {
        id: String(row.id), version: Number(row.version), period: String(row.periodKey), originalPeriod: String(row.originalPeriodKey), periodClosed: row.periodClosed === true,
        by: String(row.coveredByParticipantId), for: String(row.coveredForParticipantId), amount: minorToNum(row.amountMinor as string), reason: String(row.reason ?? ""),
        createdBy: String(row.createdByParticipantId), confirmedBy: safeArray<string>(row.confirmedBy),
        canConfirm: row.canConfirm === true, canReject: row.canReject === true, canCancel: row.canCancel === true, canChange: row.canChange === true,
        status: String(row.status), closedAt: String(row.closedAt ?? ""), closedReason: String(row.closedReason ?? ""), problem: row.problem ? String(row.problem) : null,
        reverses: cover ? {
          id: String(cover.coverId), period: String(cover.periodKey), by: String(cover.coveredByParticipantId), for: String(cover.coveredForParticipantId),
          amount: minorToNum(cover.amountMinor), reason: String(cover.reason ?? ""),
        } : null,
        effect: effect ? {
          debtBefore: amount("debtBeforeMinor"), debtAfter: amount("debtAfterMinor"), creditBefore: amount("creditBeforeMinor"), creditAfter: amount("creditAfterMinor"), movesBalances: effect.movesBalances === true,
        } : null,
      };
    });
  }

  async getRecordReview(signal?: AbortSignal): Promise<ReviewItem[]> {
    const raw = await this.http.request<unknown>("GET", "/record-review", { signal });
    const optional = (value: unknown) => value === null || value === undefined ? null : minorToNum(value as string);
    return safeArray<ReviewItem>(raw).map((item) => ({
      ...item, expectedMinor: optional(item.expectedMinor),
      issues: item.issues.map((issue) => ({ ...issue, amountMinor: optional(issue.amountMinor) })),
    }));
  }

  async previewRecordReview(itemId: string, action: ReviewAction, shares?: ReviewShare[]): Promise<ReviewPreview> {
    const raw = await this.http.request<ReviewPreview>("POST", "/record-review/preview", { body: { itemId, action, ...(shares ? { shares } : {}) } });
    const { bill, loan, adjustments } = raw.outcome;
    const figures = (row: ReviewLoanFigures) => ({
      ...row, balanceMinor: minorToNum(row.balanceMinor), plannedTotalMinor: minorToNum(row.plannedTotalMinor),
      nextInstallmentMinor: row.nextInstallmentMinor === null ? null : minorToNum(row.nextInstallmentMinor),
    });
    return {
      ...raw,
      outcome: {
        ...raw.outcome,
        ...(bill ? { bill: { ...bill, amountMinor: minorToNum(bill.amountMinor ?? 0), shares: bill.shares.map((s) => ({ ...s, shareMinor: minorToNum(s.shareMinor) })) } } : {}),
        ...(loan ? { loan: { before: figures(loan.before), after: figures(loan.after) } } : {}),
        ...(adjustments ? { adjustments: adjustments.map((a) => ({
          participantId: a.participantId, previousBalanceMinor: minorToNum(a.previousBalanceMinor), newBalanceMinor: minorToNum(a.newBalanceMinor),
        })) } : {}),
      },
    };
  }

  async decideRecordReview(decision: { itemId: string; action: ReviewAction; fingerprint: string; reason: string; shares?: ReviewShare[] }): Promise<void> {
    await this.http.request("POST", "/record-review/decisions", { body: decision });
  }

  async createVendor(name: string): Promise<RegistryItem> {
    const raw = await this.http.request<Record<string, unknown>>("POST", "/registers/vendors", { body: { name } });
    return mapRegistry(raw);
  }

  async getLoanInstallments(loanId: string, signal?: AbortSignal) {
    const loan = await this.http.request<{ scheduleVersions: Array<{
      installments: Array<{
        installmentNumber: number; dueDate: string; interestMinor: string;
        principalMinor: string; feeMinor: string; closingBalanceMinor: string;
      }>;
    }> }>("GET", "/loans/" + encodeURIComponent(loanId), { signal });
    if (!Array.isArray(loan.scheduleVersions)) {
      throw new ApiError({ status: 502, code: "INVALID_SCHEDULE", message: "Kost returned an invalid schedule." });
    }
    return (loan.scheduleVersions[0]?.installments ?? []).map(row => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate) || !Number.isSafeInteger(row.installmentNumber)) {
        throw new ApiError({ status: 502, code: "INVALID_SCHEDULE", message: "Kost returned an invalid installment." });
      }
      return {
        date: row.dueDate, i: row.installmentNumber, interest: minorToNum(row.interestMinor),
        principal: minorToNum(row.principalMinor), fee: minorToNum(row.feeMinor),
        balance: minorToNum(row.closingBalanceMinor),
      };
    });
  }

  async getMe(signal?: AbortSignal): Promise<RealUserIdentity> {
    const raw = await this.http.request<Record<string, unknown>>("GET", "/auth/me", { signal });
    const user = (raw.user as Record<string, unknown>) ?? raw;
    const rawRoles = Array.isArray(raw.roleKeys)
      ? raw.roleKeys
      : Array.isArray(user.roles)
        ? user.roles
        : Array.isArray(raw.roles)
          ? raw.roles
          : [];
    const roles = rawRoles
      .map((r) =>
        typeof r === "string"
          ? r
          : String((r as { key?: string; roleKey?: string })?.key ?? (r as { roleKey?: string })?.roleKey ?? ""),
      )
      .filter(Boolean);
    return {
      userId: String(user.id ?? raw.userId ?? ""),
      participantId: String(user.participantId ?? raw.participantId ?? ""),
      householdId: String(user.householdId ?? raw.householdId ?? ""),
      username: String(user.username ?? ""),
      email: user.email ? String(user.email) : null,
      displayName: String(user.displayName ?? user.username ?? ""),
      firstName: String(user.firstName ?? ""),
      middleName: String(user.middleName ?? ""),
      lastName: String(user.lastName ?? ""),
      isAdmin: Boolean(raw.isAdmin ?? roles.includes("admin")),
      roles,
      totpEnabled: Boolean(user.totpEnabled),
      mustChangePassword: Boolean(user.mustChangePassword),
      unusedRecoveryCodes: Number(user.unusedRecoveryCodes ?? 0),
      pendingRecovery: (user.pendingRecovery as RealUserIdentity["pendingRecovery"]) ?? null,
    };
  }

  async loadWorkspace(requestedPeriod?: string, signal?: AbortSignal): Promise<{
    data: Data;
    meta: RealWorkspaceMeta;
    activePeriodKey: string;
  }> {
    const read = <T>(method: "GET", path: string) => this.http.request<T>(method, path, { signal });
    const me = await this.getMe(signal);
    this.http.operations.owner = me.userId;
    let canCreateVendor = false;
    const { missing, panel, ledger } = workspaceReads(signal);

    const salaryAsOfQuery =
      requestedPeriod && /^\d{4}-\d{2}$/.test(requestedPeriod)
        ? `?asOf=${encodeURIComponent(endOfPeriodIso(requestedPeriod))}`
        : "";
    const [
      householdRaw,
      settingsRaw,
      prefsRaw,
      participantsRaw,
      usersRaw,
      groupsRaw,
      categoriesRaw,
      vendorsRaw,
      methodsRaw,
      rulesRaw,
      ownSalaryRaw,
      periodsRaw,
      templatesRaw,
      subscriptionsRaw,
      loansRaw,
      cardsRaw,
      privateLoansRaw,
      auditRaw,
      sessionsRaw,
      notificationsRaw,
      systemStatusRaw,
      backupsRaw,
    ] = await Promise.all([
      ledger("household", () => read<Record<string, unknown>>("GET", "/household"), {}),
      ledger("settings", () => read<Record<string, unknown>>("GET", "/household/settings"), {}),
      ledger("preferences", () => read<Record<string, unknown>>("GET", "/me/preferences"), {}),
      ledger("participants", () => this.loadPages("/participants?pageSize=100", signal), []),
      panel("users", () => this.loadPages("/users?pageSize=100", signal), []),
      ledger("groups", () => read<unknown>("GET", "/groups"), []),
      ledger("categories", () => this.loadPages("/registers/categories?pageSize=100", signal), []),
      ledger("vendors", () => this.loadPages("/registers/vendors?pageSize=100", signal, canWrite => { canCreateVendor = canWrite; }), []),
      ledger("methods", () => this.loadPages("/registers/methods?pageSize=100", signal), []),
      ledger("rules", () => read<unknown>("GET", "/allocation-rules"), []),
      panel("salary",
        () => read<Record<string, unknown>>("GET", `/salaries/me${salaryAsOfQuery}`),
        {},
      ),
      ledger("periods", () => read<unknown>("GET", "/periods"), []),
      panel("templates", () => read<unknown>("GET", "/recurring-templates"), []),
      panel("subscriptions", () => read<unknown>("GET", "/subscriptions"), []),
      panel("loans", () => read<Record<string, unknown> | unknown[]>("GET", "/loans"), []),
      panel("cards", () => read<unknown>("GET", "/credit-cards"), []),
      panel("privateLoans", () => read<unknown>("GET", "/private-loans"), []),
      panel("history", () => this.loadPages("/audit?pageSize=100", signal), []),
      panel("sessions", () => read<unknown>("GET", "/sessions"), []),
      panel("notifications", () => read<unknown>("GET", "/notifications"), []),
      panel("system", () => read<Record<string, unknown> | null>("GET", "/system/status"), null),
      panel("backups", () => read<unknown>("GET", "/backups"), []),
    ]);

    const periodsList = safeArray<Record<string, unknown>>(periodsRaw);
    const periods: Period[] = periodsList.map((p) => ({
      id: String(p.periodKey ?? p.id),
      // The UI contract treats frozen periods as read-only, just like closed ones.
      status: String(p.status).toUpperCase() === "OPEN" ? "open" : "closed",
    }));
    const openPeriod =
      periods.find((p) => p.status === "open")?.id ??
      periods.at(-1)?.id ??
      householdDate(String(settingsRaw.timeZone ?? "Europe/Oslo")).slice(0, 7);
    const activePeriodKey =
      requestedPeriod && periods.some((p) => p.id === requestedPeriod)
        ? requestedPeriod
        : openPeriod;

    // Fetch period-scoped expenses, contributions, and settlements
    const [expensesRaw, contributionsRaw, settlementsRaw, transactionsRaw] = await Promise.all([
      ledger("expenses",
        () =>
          this.loadPages(`/expenses?periodKey=${encodeURIComponent(activePeriodKey)}&pageSize=200`, signal),
        [],
      ),
      ledger("contributions",
        () =>
          read<unknown>(
            "GET",
            `/contributions?periodKey=${encodeURIComponent(activePeriodKey)}`,
          ),
        [],
      ),
      ledger("settlements",
        () =>
          read<unknown>(
            "GET",
            `/settlements?periodKey=${encodeURIComponent(activePeriodKey)}`,
          ),
        [],
      ),
      ledger("corrections",
        () => read<{ items: Array<{ id: string; originalAmountMinor: string; currentAmountMinor: string }> }>(
          "GET", `/periods/${encodeURIComponent(activePeriodKey)}/transactions`),
        { items: [] },
      ),
    ]);
    const currentAmounts = new Map(
      safeArray<Record<string, unknown>>(transactionsRaw).map((item) => [String(item.id), Number(item.currentAmountMinor)]),
    );
    const corrected = (id: string, recorded: number) => {
      const current = currentAmounts.get(id);
      return current === undefined || current === recorded ? {} : { correctedAmount: current };
    };

    const versions: Record<string, number> = {};
    const recordVersion = (prefix: string, id: string, v: unknown) => {
      if (typeof v === "number") versions[`${prefix}:${id}`] = v;
    };

    const usersByParticipant = new Map<string, Record<string, unknown>>();
    for (const u of safeArray<Record<string, unknown>>(usersRaw)) {
      if (u.participantId) usersByParticipant.set(String(u.participantId), u);
    }

    const ownProfileRecord = ownSalaryRaw.profile as Record<string, unknown> | null | undefined;
    const ownSalaryVersions = safeArray<Record<string, unknown>>(
      ownProfileRecord?.versions ?? ownSalaryRaw.versions,
    );
    const ownActiveSalary =
      (ownSalaryRaw.effectiveVersion as Record<string, unknown> | null | undefined) ??
      (ownSalaryRaw.currentVersion as Record<string, unknown> | null | undefined) ??
      ownSalaryVersions[0];

    const participantList = safeArray<Record<string, unknown>>(participantsRaw);
    const managedSalaryByParticipant = new Map<string, Record<string, unknown>>();
    const canSetSalary = new Set<string>();
    if (me.isAdmin) {
      // An administrator sees another person's salary only while a temporary access to it is open.
      const open = (await panel("salary", () => this.getTemporaryAccess(signal), []))
        .filter((access) => access.state === "ACTIVE" && access.administrator.userId === me.userId && access.scopeModules.includes("salaries"));
      for (const access of open) if (access.accessLevel === "WRITE") canSetSalary.add(access.person.id);
      await Promise.all(
        [...new Set(open.map((access) => access.person.id))].map(async (pid) => {
          const salRaw = await panel("salary",
            () =>
              read<Record<string, unknown>>(
                "GET",
                `/salaries/${encodeURIComponent(pid)}${salaryAsOfQuery}`,
              ),
            {},
          );
          const profileRec = salRaw.profile as Record<string, unknown> | null | undefined;
          const salVersions = safeArray<Record<string, unknown>>(
            profileRec?.versions ?? salRaw.versions,
          );
          const activeSal =
            (salRaw.effectiveVersion as Record<string, unknown> | null | undefined) ??
            salVersions[0];
          if (activeSal) {
            managedSalaryByParticipant.set(pid, activeSal);
          }
        }),
      );
    }

    const people: Person[] = participantList.map((p) => {
      const id = String(p.id);
      recordVersion("participant", id, p.version);
      const embeddedUser = (p.user as Record<string, unknown> | null | undefined) ?? undefined;
      const user = usersByParticipant.get(id) ?? embeddedUser;
      const isMe = id === me.participantId;
      const hasAccount = isMe || Boolean(user);
      const roleKeys = isMe
        ? me.roles
        : extractRoleKeys(user, p.designatedRoleKey);
      const activeSal = isMe
        ? ownActiveSalary
        : managedSalaryByParticipant.get(id);
      const grossAnnual = activeSal
        ? minorToNum(activeSal.grossAnnualMinor as string)
        : 0;
      const taxPct = activeSal
        ? Math.round(Number(activeSal.taxPercentBps ?? 0)) / 100
        : 0;
      const salComponents = safeArray<Record<string, unknown>>(
        activeSal?.components,
      ).map((c) => {
        const rawAmount = minorToNum(c.amountMinor as string | number | undefined);
        const kind =
          String(c.kind ?? "").toUpperCase() === "DEDUCTION"
            ? ("DEDUCTION" as const)
            : ("ADDITION" as const);
        const taxTreatment =
          String(c.taxTreatment ?? "").toUpperCase() === "PRE_TAX"
            ? ("PRE_TAX" as const)
            : ("POST_TAX" as const);
        return {
          name: String(c.name ?? ""),
          amount: kind === "DEDUCTION" ? -Math.abs(rawAmount) : Math.abs(rawAmount),
          kind,
          taxTreatment,
        };
      });
      const displayName = String(p.displayName ?? p.name ?? "");
      const firstName = String(p.firstName ?? (isMe ? me.firstName : "") ?? "").trim();
      const middleName = String(p.middleName ?? (isMe ? me.middleName : "") ?? "").trim();
      const lastName = String(p.lastName ?? (isMe ? me.lastName : "") ?? "").trim();
      const effectiveDisplayName = firstName || displayName;
      const rawAccountStatus = String(
        p.accountStatus ?? user?.accountStatus ?? "",
      ).toUpperCase();
      const accountStatus: Person["accountStatus"] =
        rawAccountStatus === "ACTIVE"
          ? "active"
          : rawAccountStatus === "PENDING_ACTIVATION"
            ? "pending_activation"
            : rawAccountStatus === "DISABLED"
              ? "disabled"
              : rawAccountStatus === "PARTICIPANT_ONLY"
                ? "participant_only"
                : isMe
                  ? "active"
                  : user
                    ? user.isActive === false
                      ? user.deactivatedAt
                        ? "disabled"
                        : "pending_activation"
                      : "active"
                    : "participant_only";
      const totpEnabled = isMe
        ? me.totpEnabled
        : Boolean(
            user?.totpEnabled ??
              (user?.totpSecret as { isEnabled?: boolean } | null | undefined)?.isEnabled,
          );
      return {
        id,
        userId: isMe ? me.userId : user?.id ? String(user.id) : undefined,
        name: effectiveDisplayName,
        firstName: effectiveDisplayName,
        middleName,
        lastName,
        hasAccount,
        accountStatus,
        accessPolicy: isMe ? undefined : (p.accessPolicy as Person["accessPolicy"]),
        canSetSalary: canSetSalary.has(id),
        role: roleDisplayFromKeys(roleKeys),
        username: (isMe ? me.username : String(user?.username ?? ""))
          .trim()
          .replace(/^@+/, ""),
        email: isMe ? (me.email ?? undefined) : user?.email ? String(user.email) : undefined,
        totpEnabled,
        activeSessionCount:
          typeof user?.activeSessionCount === "number"
            ? user.activeSessionCount
            : undefined,
        pendingActivationExpiresAt:
          typeof user?.pendingActivationExpiresAt === "string"
            ? user.pendingActivationExpiresAt
            : null,
        lastLoginAt:
          typeof user?.lastLoginAt === "string" ? user.lastLoginAt : null,
        userVersion:
          typeof user?.version === "number" ? user.version : undefined,
        salary: grossAnnual,
        tax: taxPct,
        components: salComponents,
        active: !p.isArchived && String(p.status ?? "ACTIVE").toUpperCase() === "ACTIVE",
      };
    });

    const groupsList = safeArray<Record<string, unknown>>(groupsRaw);
    const groups: Group[] = groupsList.map((g) => {
      const id = String(g.id);
      recordVersion("group", id, g.version);
      const memberships = safeArray<Record<string, unknown>>(g.memberships ?? g.members);
      const memberIds = memberships
        .filter((m) => String(m.status ?? "ACTIVE").toUpperCase() === "ACTIVE")
        .map((m) => String(m.participantId ?? m.id));
      if (g.ownerParticipantId && !memberIds.includes(String(g.ownerParticipantId))) {
        memberIds.push(String(g.ownerParticipantId));
      }
      return {
        id,
        name: String(g.name ?? ""),
        members: memberIds,
        private: String(g.type ?? "").toUpperCase() === "PRIVATE",
      };
    });

    // Fetch authoritative server group reconciliations for shared groups
    const reconciliationByGroup: RealWorkspaceMeta["reconciliationByGroup"] = {};
    await Promise.all(
      groups
        .filter((g) => !g.private)
        .map(async (g) => {
          const rec = await panel("reconciliation",
            () =>
              read<Record<string, unknown>>(
                "GET",
                `/groups/${encodeURIComponent(g.id)}/reconciliation?periodKey=${encodeURIComponent(activePeriodKey)}`,
              ),
            null,
          );
          if (rec) {
            reconciliationByGroup[g.id] = {
              peerDebts: safeArray<Record<string, unknown>>(rec.peerDebts).map(debt => ({
                from: String(debt.fromParticipantId), to: String(debt.toParticipantId),
                amount: minorToNum(debt.amountMinor as string),
              })),
              credits: safeArray<Record<string, unknown>>(rec.settlementCredits).map((credit) => ({
                person: String(credit.participantId), with: String(credit.withParticipantId),
                amount: minorToNum(credit.amountMinor as string),
              })),
              unmatchedFundingMinor: minorToNum(rec.unmatchedFundingMinor as string),
              settlementSuggestions: safeArray<Record<string, unknown>>(
                rec.settlementSuggestions,
              ).map((s) => ({
                fromParticipantId: String(s.fromParticipantId),
                toParticipantId: String(s.toParticipantId),
                suggestedAmountMinor: minorToNum(s.suggestedAmountMinor as string),
              })),
              participants: safeArray<Record<string, unknown>>(
                rec.participantBalances ?? rec.participants,
              ).map((p) => ({
                participantId: String(p.participantId),
                closingBalanceMinor: minorToNum(p.closingBalanceMinor as string),
                shareMinor: minorToNum(
                  (p.periodShareMinor ?? p.shareMinor) as string,
                ),
                contributionsMinor: minorToNum(p.contributionsMinor as string),
              })),
            };
          }
        }),
    );

    const categories = safeArray<Record<string, unknown>>(categoriesRaw).map((c) => {
      recordVersion("categories", String(c.id), c.version);
      return mapRegistry(c);
    });
    const vendors = safeArray<Record<string, unknown>>(vendorsRaw).map((v) => {
      recordVersion("vendors", String(v.id), v.version);
      return mapRegistry(v);
    });
    const methods = safeArray<Record<string, unknown>>(methodsRaw).map((m) => {
      recordVersion("methods", String(m.id), m.version);
      return mapRegistry(m);
    });

    const rules: Rule[] = safeArray<Record<string, unknown>>(rulesRaw).map((r) => {
      const latestVersion =
        safeArray<Record<string, unknown>>(r.versions)[0] ??
        (r.activeVersion as Record<string, unknown> | undefined);
      const shares: Record<string, number> = {};
      for (const m of safeArray<Record<string, unknown>>(latestVersion?.members)) {
        const pid = String(m.participantId);
        if (m.percentBps !== null && m.percentBps !== undefined) {
          shares[pid] = Number(m.percentBps) / 100;
        } else if (m.fixedAmountMinor !== null && m.fixedAmountMinor !== undefined) {
          shares[pid] = minorToNum(m.fixedAmountMinor as string);
        } else if (m.weight !== null && m.weight !== undefined) {
          shares[pid] = Number(m.weight);
        } else if (m.isPrimary) {
          shares[pid] = 1;
        }
      }
      return {
        id: String(r.id),
        name: String(r.name ?? ""),
        mode: ruleMethodToUi(String(latestVersion?.method ?? "EQUAL")),
        shares,
        ...(r.groupId ? { group: String(r.groupId) } : {}),
        canWrite: r.canWrite === true,
      };
    });

    const expenseServerShares: Record<string, Record<string, number>> = {};
    const expenses: Expense[] = safeArray<Record<string, unknown>>(expensesRaw).map((e) => {
      const id = String(e.id);
      recordVersion("expense", id, e.version);
      const shareMap: Record<string, number> = {};
      for (const a of safeArray<Record<string, unknown>>(e.allocations)) {
        shareMap[String(a.participantId)] = minorToNum(a.shareMinor as string);
      }
      if (Object.keys(shareMap).length > 0) {
        expenseServerShares[id] = shareMap;
      }
      const finalAmt =
        e.finalAmountMinor !== null && e.finalAmountMinor !== undefined
          ? minorToNum(e.finalAmountMinor as string)
          : null;
      return {
        id,
        name: String(e.name ?? ""),
        loanLinked: Boolean(e.loanInstallmentId),
        ...(e.originalPeriodKey && e.allocationBasis ? { recovered: { period: String(e.originalPeriodKey), basis: e.allocationBasis as "HISTORICAL" | "MANUAL" } } : {}),
        ...(e.loanInstallment ? { loanParts: loanParts(e.loanInstallment as Record<string, unknown>) } : {}),
        group: String(e.groupId ?? ""),
        category: e.categoryId ? String(e.categoryId) : null,
        vendor: e.vendorId ? String(e.vendorId) : "",
        method: e.paymentMethodId ? String(e.paymentMethodId) : "",
        rule: e.allocationRuleId ? String(e.allocationRuleId) : "",
        amount: finalAmt,
        expected: minorToNum((e.expectedAmountMinor ?? "0") as string),
        due: String(e.dueDate ?? `${activePeriodKey}-15`),
        period: String(e.periodKey ?? activePeriodKey),
        description: String(e.description ?? ""),
        auto: Boolean(e.autoMarkPaid),
        responsiblePayerId: typeof e.responsiblePayerId === "string" ? e.responsiblePayerId : null,
        cancelled: e.isCancelled === true,
        payments: safeArray<Record<string, unknown>>(e.payments).map((p) => ({
          id: String(p.id),
          amount: minorToNum(p.amountMinor as string),
          date: String(p.paymentDate ?? ""),
          payer: String(p.payerParticipantId ?? ""),
          reversed: p.isReversed === true,
          ...(typeof p.accountingPeriodKey === "string" ? { accountingPeriodKey: p.accountingPeriodKey } : {}),
          ...(typeof p.correctedAmountMinor === "string"
            ? { correctedAmount: minorToNum(p.correctedAmountMinor) }
            : corrected(String(p.id), minorToNum(p.amountMinor as string))),
        })),
        lines: safeArray<Record<string, unknown>>(e.lines).map((l) => ({
          name: String(l.name ?? ""),
          amount: minorToNum(l.amountMinor as string),
        })),
        template: e.templateId ? String(e.templateId) : undefined,
        // Always the server's split, even when it is empty: the browser never works out its own.
        frozenShares: shareMap,
      };
    });

    const subsByTemplateId = new Map<string, Record<string, unknown>>();
    const templateToSubscriptionId: Record<string, string> = {};
    for (const s of safeArray<Record<string, unknown>>(subscriptionsRaw)) {
      if (s.templateId) {
        subsByTemplateId.set(String(s.templateId), s);
        templateToSubscriptionId[String(s.templateId)] = String(s.id);
        recordVersion("subscription", String(s.id), s.version);
      }
    }

    const templates: Template[] = safeArray<Record<string, unknown>>(templatesRaw).map((t) => {
      const id = String(t.id);
      recordVersion("template", id, t.version);
      const sub = subsByTemplateId.get(id);
      return {
        id,
        name: String(t.name ?? ""),
        group: String(t.groupId ?? ""),
        category: t.categoryId ? String(t.categoryId) : null,
        vendor: t.vendorId ? String(t.vendorId) : "",
        method: t.paymentMethodId ? String(t.paymentMethodId) : "",
        rule: t.allocationRuleId ? String(t.allocationRuleId) : "",
        amount: minorToNum(
          (t.amountMinor ??
            t.expectedMinor ??
            t.defaultFinalAmountMinor ??
            t.defaultExpectedAmountMinor) as string,
        ),
        day: Number(t.anchorDay ?? 1),
        interval: Number(t.recurrenceInterval ?? t.intervalCount ?? 1),
        active: String(t.status ?? "ACTIVE").toUpperCase() === "ACTIVE",
        description: String(t.description ?? ""),
        subscription: Boolean(sub),
        renewal: String(sub?.nextRenewalDate ?? t.startDate ?? `${activePeriodKey}-01`),
      };
    });

    const contributions = safeArray<Record<string, unknown>>(contributionsRaw).map((c) => ({
      id: String(c.id),
      person: String(c.participantId ?? ""),
      group: String(c.groupId ?? ""),
      period: String(c.periodKey ?? activePeriodKey),
      amount: minorToNum(c.amountMinor as string),
      date: String(c.contributionDate ?? ""),
      description: String(c.description ?? ""),
      paidExpense: paidExpenseOf(c),
    }));

    const settlements: Settlement[] = safeArray<Record<string, unknown>>(settlementsRaw).map(
      (s) => ({
        id: String(s.id),
        ...corrected(String(s.id), minorToNum(s.amountMinor as string)),
        from: String(s.fromParticipantId ?? ""),
        to: String(s.toParticipantId ?? ""),
        group: String(s.groupId ?? ""),
        period: String(s.periodKey ?? activePeriodKey),
        amount: minorToNum(s.amountMinor as string),
        date: String(s.settlementDate ?? ""),
        description: String(s.description ?? ""),
        approved: String(s.status ?? "").toUpperCase() === "CONFIRMED",
      }),
    );

    const loansContainer = loansRaw as { items?: unknown[]; warnings?: unknown[] };
    const loansList = safeArray<Record<string, unknown>>(loansRaw);
    const refinancingWarnings = Array.isArray(loansContainer?.warnings)
      ? (loansContainer.warnings as RealWorkspaceMeta["refinancingWarnings"])
      : [];
    for (const loan of loansList) recordVersion("loan", String(loan.id), loan.version);
    const cardRows = safeArray<Record<string, unknown>>(cardsRaw);
    for (const card of cardRows) recordVersion("card", String(card.id), card.version);
    const loans: Loan[] = loansList.map((l) => ({
      id: String(l.id),
      name: String(l.name ?? ""),
      lender: l.lenderVendorId ? String(l.lenderVendorId) : "",
      group: String(l.groupId ?? ""),
      principal: minorToNum(l.originalPrincipalMinor as string),
      balance: minorToNum(l.currentActualBalanceMinor as string),
      rate: Number(l.nominalRateBps ?? 0) / 100,
      fee: minorToNum((l.termFeeMinor ?? "0") as string),
      term: minorToNum(l.scheduledTermMinor as string),
      months: Number(l.remainingMonths ?? 0),
      day: Number(l.dueDay ?? 15),
      rule: l.termAllocationRuleId ? String(l.termAllocationRuleId) : "",
      debtRule: l.debtAllocationRuleId ? String(l.debtAllocationRuleId) : "",
      type: apiLoanModelToUi(String(l.repaymentModel ?? "ANNUITY")),
      active: String(l.status ?? "ACTIVE").toUpperCase() === "ACTIVE",
    }));

    const cards: CreditCard[] = cardRows.map((c) => ({
      id: String(c.id),
      name: String(c.name ?? ""),
      vendor: c.vendorId ? String(c.vendorId) : "",
      person: String(c.ownerParticipantId ?? me.participantId),
      limit: minorToNum(c.creditLimitMinor as string),
      balance: minorToNum((c.carriedDebtMinor ?? c.carriedDebtBalanceMinor) as string),
      rate: Number(c.nominalRateBps ?? 0) / 100,
      day: Number(c.dueDay ?? 15),
    }));

    const privateLoans: PrivateLoan[] = safeArray<Record<string, unknown>>(privateLoansRaw).map(
      (pl) => ({
        id: String(pl.id),
        name: String(pl.name ?? ""),
        counterparty: String(pl.counterpartyName ?? ""),
        direction:
          String(pl.direction ?? "LENT").toUpperCase() === "BORROWED"
            ? "borrowed"
            : "lent",
        balance: minorToNum((pl.remainingPrincipalMinor ?? pl.remainingBalanceMinor) as string),
        original: minorToNum((pl.initialPrincipalMinor ?? pl.originalAmountMinor) as string),
        date: String(pl.loanDate ?? ""),
        due: String(pl.dueDate ?? pl.loanDate ?? ""),
      }),
    );

    const history: History[] = safeArray<Record<string, unknown>>(auditRaw).map((h) => ({
      id: String(h.id),
      date: String(h.createdAt ?? ""),
      subject: String(h.subject ?? h.entityType ?? ""),
      action: String(h.action ?? ""),
      actor: String(h.actorDisplayName ?? "System"),
      actorId: h.actorUserId ? String(h.actorUserId) : undefined,
      collection: (String(h.module ?? "unknown") as Collection) || undefined,
      before: h.beforeJson ? String(h.beforeJson) : undefined,
      after: h.afterJson ? String(h.afterJson) : undefined,
    }));

    let parsedWidgets = defaultWidgets;
    if (typeof prefsRaw.dashboardLayoutJson === "string" && prefsRaw.dashboardLayoutJson) {
      try {
        const parsed = JSON.parse(prefsRaw.dashboardLayoutJson) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          parsedWidgets = parsed.map(String);
        }
      } catch {
        // Keep defaults
      }
    }

    const preferences: Preferences = {
      theme: (String(prefsRaw.theme ?? "system").toLowerCase() as Preferences["theme"]) || "system",
      language: String(prefsRaw.language ?? "nb") === "en" ? "en" : "nb",
      accent: String(prefsRaw.accentColor ?? "#356953"),
      widgets: parsedWidgets,
      profileAvatar:
        typeof prefsRaw.profileAvatarPath === "string" &&
        prefsRaw.profileAvatarPath.trim()
          ? `/api/v1/me/avatar?v=${String(prefsRaw.version ?? 1)}`
          : "",
    };

    recordVersion("householdSettings", "singleton", settingsRaw.version);
    const systemSettings = {
      currency: String(settingsRaw.currencySymbol ?? "kr"),
      timeZone: String(settingsRaw.timeZone ?? "Europe/Oslo"),
    };

    const data: Data = {
      people,
      groups,
      rules,
      expenses,
      templates,
      contributions,
      settlements,
      loans,
      privateLoans,
      cards,
      periods,
      categories,
      vendors,
      methods,
      history,
      preferences,
      systemSettings,
    };

    const meta: RealWorkspaceMeta = {
      canCreateVendor,
      managedGroupIds: groupsList.filter((g) => String(g.type).toUpperCase() !== "PRIVATE" &&
        safeArray<Record<string, unknown>>(g.memberships).some((m) => m.participantId === me.participantId && m.role === "MANAGER" && m.status === "ACTIVE"))
        .map((g) => String(g.id)),
      ruleScopes: {
        household: (rulesRaw as Record<string, unknown> | null)?.canCreateForHousehold === true,
        groupIds: safeArray<string>((rulesRaw as Record<string, unknown> | null)?.writableGroupIds),
      },
      unavailable: [...missing],
      me,
      householdName: String(householdRaw.name ?? "Kost"),
      versions,
      expenseServerShares,
      reconciliationByGroup,
      refinancingWarnings,
      systemStatus: systemStatusRaw
        ? {
            version: String(systemStatusRaw.version ?? WEB_VERSION),
            database:
              typeof systemStatusRaw.database === "object" &&
              systemStatusRaw.database !== null
                ? (systemStatusRaw.database as { ok?: boolean; latencyMs?: number }).ok
                  ? `SQLite (OK · ${(systemStatusRaw.database as { latencyMs?: number }).latencyMs ?? 0} ms)`
                  : "SQLite (error)"
                : typeof systemStatusRaw.database === "string" ? systemStatusRaw.database : undefined,
            databaseOk: typeof systemStatusRaw.database === "object" && systemStatusRaw.database !== null
              ? Boolean((systemStatusRaw.database as { ok?: boolean }).ok) : undefined,
            migrationsApplied:
              typeof systemStatusRaw.migrationsApplied === "number"
                ? systemStatusRaw.migrationsApplied
                : undefined,
            backupEncryption: systemStatusRaw.backupEncryption as
              { enabled: boolean; keyConfigured: boolean; keyId: string | null } | undefined,
            lastBackupAt: (systemStatusRaw.lastSuccessfulBackup as { createdAt?: string } | null | undefined)?.createdAt,
            jobs: Array.isArray(systemStatusRaw.jobs) ? systemStatusRaw.jobs as RealJobStatus[] : undefined,
          }
        : null,
      backups: safeArray<RealBackupSummary>(backupsRaw),
      sessions: safeArray<RealSessionSummary>(sessionsRaw),
      notifications: safeArray<Record<string, unknown>>(notificationsRaw).map((n) => {
        let params: Record<string, string> = {};
        if (typeof n.paramsJson === "string" && n.paramsJson) {
          try {
            const parsed = JSON.parse(n.paramsJson) as Record<string, unknown>;
            params = Object.fromEntries(
              Object.entries(parsed).map(([k, v]) => [k, String(v ?? "")]),
            );
          } catch {
            params = {};
          }
        }
        return {
          id: String(n.id),
          type: String(n.type ?? "SYSTEM"),
          titleKey: String(n.titleKey ?? ""),
          params,
          deepLink: String(n.deepLink ?? "/"),
          readAt: n.readAt ? String(n.readAt) : null,
          createdAt: String(n.createdAt ?? ""),
        };
      }),
      templateToSubscriptionId,
    };

    return { data, meta, activePeriodKey };
  }

  async saveParticipantSalary(
    participantId: string,
    payload: {
      validFrom: string;
      salaryMinor: number;
      taxPercent: number;
      adminConfirmed?: boolean;
      reason?: string;
    },
  ): Promise<void> {
    await this.http.request(
      "POST",
      `/salaries/${encodeURIComponent(participantId)}/versions`,
      {
        body: {
          validFrom: payload.validFrom,
          inputBasis: "ANNUAL",
          inputAmountMinor: numToMinor(payload.salaryMinor),
          taxPercentBps: Math.round(payload.taxPercent * 100),
          ...(payload.adminConfirmed ? { adminConfirmed: true } : {}),
          ...(payload.reason?.trim() ? { reason: payload.reason.trim() } : {}),
        },
      },
    );
  }

  async markNotificationRead(notificationId: string): Promise<void> {
    await this.http.request(
      "POST",
      `/notifications/${encodeURIComponent(notificationId)}/read`,
    );
  }

  async executeCommand(
    command: Command,
    currentData: Data,
    meta: RealWorkspaceMeta,
    activePeriod: string,
    intentKey?: string,
  ): Promise<void> {
    const replayHeaders = intentKey ? { "Idempotency-Key": intentKey } : undefined;
    if (command.type === "preferences") {
      await this.http.request("PATCH", "/me/preferences", {
        body: {
          language: command.value.language,
          theme: command.value.theme.toLowerCase(),
          accentColor: command.value.accent,
          dashboardLayout: command.value.widgets,
        },
      });
      return;
    }

    if (command.type === "systemSettings") {
      await this.http.request("PATCH", "/household/settings", {
        body: {
          currencySymbol: command.value.currency,
          timeZone: command.value.timeZone,
          version: meta.versions["householdSettings:singleton"] ?? 1,
        },
      });
      return;
    }

    if (command.type === "open") {
      await this.http.request("POST", "/periods/open", {
        body: { periodKey: command.period },
      });
      return;
    }

    if (command.type === "close") {
      await this.http.request(
        "POST",
        `/periods/${encodeURIComponent(command.period)}/close`,
        { body: { acknowledgeWarnings: true, checklistVersion: command.checklistVersion } },
      );
      return;
    }

    if (command.type === "reset" || command.type === "restore") {
      throw new ApiError({
        status: 400,
        code: "DEMO_ONLY_OPERATION",
        message: "Demo reset/restore is only available in mock mode.",
      });
    }

    // Collection save mutations mapped to real REST endpoints
    if (command.collection === "expenses") {
      const item = command.item;
      const existing = currentData.expenses.find((e) => e.id === item.id);
      if (!existing) {
        await this.http.request("POST", "/expenses", {
          body: {
            name: item.name,
            description: item.description || undefined,
            groupId: item.group,
            categoryId: item.category || null,
            vendorId: item.vendor || null,
            paymentMethodId: item.method || null,
            allocationRuleId: item.rule || null,
            dueDate: item.due,
            amountState: item.amount === null ? (item.expected > 0 ? "ESTIMATED" : "UNKNOWN") : "CONFIRMED",
            finalAmountMinor: item.amount === null ? null : numToMinor(item.amount),
            expectedAmountMinor: numToMinor(item.expected),
            autoMarkPaid: item.auto,
            responsiblePayerId: item.auto ? item.responsiblePayerId ?? null : null,
          },
          headers: replayHeaders,
          idempotent: !replayHeaders,
        });
        return;
      }
      // Detect cancellation
      if (item.cancelled && !existing.cancelled) {
        await this.http.request("POST", `/expenses/${encodeURIComponent(item.id)}/cancel`, {
          body: { reason: "Cancelled by user", version: meta.versions["expense:" + item.id] },
        });
        return;
      }
      // Detect newly added payment
      if (item.payments.length > existing.payments.length) {
        const added = item.payments.at(-1)!;
        await this.http.request(
          "POST",
          `/expenses/${encodeURIComponent(item.id)}/payments`,
          {
            body: {
              amountMinor: numToMinor(added.amount),
              paymentDate: added.date,
              payerParticipantId: added.payer || meta.me.participantId,
              creditAsContribution: added.creditAsContribution || undefined,
              loanPrincipalMinor: added.loanPrincipal === undefined ? undefined : numToMinor(added.loanPrincipal),
              accountingPeriodKey: added.accountingPeriodKey,
            },
            headers: replayHeaders,
            idempotent: !replayHeaders,
          },
        );
        return;
      }
      // Detect reversed payment
      const reversed = item.payments.find(
        (p) =>
          p.reversed &&
          !existing.payments.find((old) => old.id === p.id)?.reversed,
      );
      if (reversed) {
        await this.http.request(
          "POST",
          `/expenses/${encodeURIComponent(item.id)}/payments/${encodeURIComponent(reversed.id)}/reverse`,
          { body: { reason: "Reversed by user" } },
        );
        return;
      }
      // Regular expense update with optimistic concurrency version
      await this.http.request("PATCH", `/expenses/${encodeURIComponent(item.id)}`, {
        body: {
          name: item.name,
          description: item.description,
          categoryId: item.category || null,
          vendorId: item.vendor || null,
          paymentMethodId: item.method || null,
          allocationRuleId: item.rule || null,
          dueDate: item.due,
          amountState: item.amount === null ? (item.expected > 0 ? "ESTIMATED" : "UNKNOWN") : "CONFIRMED",
          finalAmountMinor: item.amount === null ? null : numToMinor(item.amount),
          expectedAmountMinor: numToMinor(item.expected),
          ...(item.loanParts && item.amount !== existing.amount ? {
            loanPrincipalMinor: numToMinor(item.loanParts.principal),
            loanInterestMinor: numToMinor(item.loanParts.interest),
            loanFeeMinor: numToMinor(item.loanParts.fee),
          } : {}),
          autoMarkPaid: item.auto,
          responsiblePayerId: item.auto ? item.responsiblePayerId ?? null : null,
          version: meta.versions[`expense:${item.id}`] ?? 1,
        },
      });
      return;
    }

    if (command.collection === "templates") {
      const item = command.item;
      const existing = currentData.templates.find((t) => t.id === item.id);
      if (!existing) {
        if (item.subscription) {
          await this.http.request("POST", "/subscriptions", {
            body: {
              name: item.name,
              groupId: item.group,
              categoryId: item.category || null,
              vendorId: item.vendor || null,
              paymentMethodId: item.method || null,
              allocationRuleId: item.rule || null,
              amountMinor: numToMinor(item.amount),
              recurrenceUnit: "MONTH",
              recurrenceInterval: item.interval,
              anchorDay: item.day,
              // The month decides which bill is the first; the renewal date is only a reminder.
              startDate: `${item.start ?? activePeriod}-01`,
              nextRenewalDate: item.renewal || undefined,
            },
            headers: replayHeaders,
            idempotent: !replayHeaders,
          });
        } else {
          await this.http.request("POST", "/recurring-templates", {
            body: {
              name: item.name,
              groupId: item.group,
              categoryId: item.category || null,
              vendorId: item.vendor || null,
              paymentMethodId: item.method || null,
              allocationRuleId: item.rule || null,
              amountMinor: numToMinor(item.amount),
              recurrenceUnit: "MONTH",
              recurrenceInterval: item.interval,
              anchorDay: item.day,
              startDate: `${item.start ?? activePeriod}-01`,
              description: item.description || undefined,
            },
            headers: replayHeaders,
            idempotent: !replayHeaders,
          });
        }
        return;
      }
      const fields = (template: Template) => ({
        name: template.name,
        categoryId: template.category || null,
        vendorId: template.vendor || null,
        paymentMethodId: template.method || null,
        allocationRuleId: template.rule || null,
        amountMinor: numToMinor(template.amount),
        anchorDay: template.day,
        description: template.description,
      });
      if (item.group !== existing.group || item.interval !== existing.interval) {
        throw new ApiError({ status: 400, code: "TEMPLATE_FIELD_FIXED", message: "The group and the interval cannot be changed." });
      }
      const changes = changedOnly(fields(item), fields(existing));
      if (Object.keys(changes).length) {
        await this.http.request("PATCH", `/recurring-templates/${encodeURIComponent(item.id)}`, {
          body: { ...changes, version: meta.versions[`template:${item.id}`] ?? 1 },
        });
      }
      const subscriptionId = meta.templateToSubscriptionId[item.id];
      if (subscriptionId && item.renewal !== existing.renewal) {
        await this.http.request("PATCH", `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
          body: { nextRenewalDate: item.renewal || null, version: meta.versions[`subscription:${subscriptionId}`] ?? 1 },
        });
      }
      if (item.active !== existing.active) {
        await this.http.request(
          "POST",
          `/recurring-templates/${encodeURIComponent(item.id)}/${item.active ? "resume" : "pause"}`,
        );
      }
      return;
    }

    if (command.collection === "contributions") {
      const item = command.item;
      if (currentData.contributions.some((c) => c.id === item.id)) {
        throw new ApiError({ status: 400, code: "UNSUPPORTED_EDIT", message: "Take the contribution back and record it again." });
      }
      await this.http.request("POST", "/contributions", {
        body: {
          groupId: item.group,
          participantId: item.person,
          periodKey: item.period,
          amountMinor: numToMinor(item.amount),
          contributionDate: item.date,
          description: item.description || undefined,
        },
        headers: replayHeaders,
        idempotent: !replayHeaders,
      });
      return;
    }

    if (command.collection === "settlements") {
      const item = command.item;
      const existing = currentData.settlements.find((s) => s.id === item.id);
      if (existing && item.approved && !existing.approved) {
        await this.http.request(
          "POST",
          `/settlements/${encodeURIComponent(item.id)}/approve`,
          { body: item.bookIn ? { accountingPeriodKey: item.bookIn } : {} },
        );
        return;
      }
      await this.http.request("POST", "/settlements", {
        body: {
          groupId: item.group,
          periodKey: item.period,
          fromParticipantId: item.from,
          toParticipantId: item.to,
          amountMinor: numToMinor(item.amount),
          settlementDate: item.date,
          description: item.description || undefined,
        },
        headers: replayHeaders,
        idempotent: !replayHeaders,
      });
      return;
    }

    if (command.collection === "loans") {
      const item = command.item;
      const previous = currentData.loans.find(row => row.id === item.id);
      if (previous || command.intent !== "create") {
        const version = meta.versions[`loan:${item.id}`];
        if (!previous || !version || command.intent === "create") {
          throw new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "Reload this record before editing." });
        }
        if ((["principal", "balance", "term", "fee", "months", "day", "rate", "rule", "debtRule", "type", "group", "active"] as const)
          .some(key => item[key] !== previous[key])) {
          throw new ApiError({ status: 400, code: "UNSUPPORTED_EDIT", message: "Use a dedicated financial operation." });
        }
        await this.http.request("PATCH", `/loans/${encodeURIComponent(item.id)}`, {
          body: { version, name: item.name, vendorId: item.lender || null,
          },
        });
        return;
      }
      await this.http.request("POST", "/loans", {
        headers: replayHeaders,
        body: {
          name: item.name,
          loanType: "OTHER",
          repaymentModel: uiLoanTypeToApi(item.type),
          lenderVendorId: item.lender || undefined,
          groupId: item.group,
          originalPrincipalMinor: numToMinor(item.principal),
          currentActualBalanceMinor: numToMinor(item.balance),
          nominalRateBps: Math.round(item.rate * 100),
          scheduledTermMinor: item.term > 0 ? numToMinor(item.term) : undefined,
          termFeeMinor: numToMinor(item.fee),
          dueDay: item.day,
          startDate: `${item.start ?? activePeriod}-01`,
          remainingMonths: item.months,
          termAllocationRuleId: item.rule || undefined,
          debtAllocationRuleId: item.debtRule || undefined,
        },
      });
      return;
    }

    if (command.collection === "cards") {
      const item = command.item;
      const previous = currentData.cards.find(row => row.id === item.id);
      if (previous || command.intent !== "create") {
        const version = meta.versions[`card:${item.id}`];
        if (!previous || !version || command.intent === "create") {
          throw new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "Reload this record before editing." });
        }
        if (item.person !== previous.person || item.balance !== previous.balance) {
          throw new ApiError({ status: 400, code: "UNSUPPORTED_EDIT", message: "Use a dedicated financial operation." });
        }
        await this.http.request("PATCH", `/credit-cards/${encodeURIComponent(item.id)}`, {
          body: { version, name: item.name, vendorId: item.vendor || null,
            creditLimitMinor: numToMinor(item.limit), nominalRateBps: Math.round(item.rate * 100), dueDay: item.day,
          },
        });
        return;
      }
      await this.http.request("POST", "/credit-cards", {
        headers: replayHeaders,
        body: {
          name: item.name,
          vendorId: item.vendor || undefined,
          creditLimitMinor: numToMinor(item.limit),
          carriedDebtMinor: numToMinor(item.balance),
          nominalRateBps: Math.round(item.rate * 100),
          dueDay: item.day,
        },
      });
      return;
    }

    if (command.collection === "privateLoans") {
      const item = command.item;
      const existing = currentData.privateLoans.find((pl) => pl.id === item.id);
      if (existing && item.balance < existing.balance) {
        const delta = existing.balance - item.balance;
        await this.http.request(
          "POST",
          `/private-loans/${encodeURIComponent(item.id)}/repayments`,
          {
            body: {
              amountMinor: numToMinor(delta),
              paymentDate: householdDate(currentData.systemSettings.timeZone),
            },
            headers: replayHeaders,
            idempotent: !replayHeaders,
          },
        );
        return;
      }
      if (existing) throw new ApiError({ status: 400, code: "UNSUPPORTED_EDIT", message: "Use the repayment action to adjust principal." });
      await this.http.request("POST", "/private-loans", {
        body: {
          name: item.name,
          counterpartyName: item.counterparty,
          direction: item.direction === "borrowed" ? "BORROWED" : "LENT",
          initialPrincipalMinor: numToMinor(item.original),
          remainingPrincipalMinor: numToMinor(item.balance),
          loanDate: item.date,
          dueDate: item.due,
        },
        headers: replayHeaders,
        idempotent: !replayHeaders,
      });
      return;
    }

    if (command.collection === "rules") {
      const item = command.item;
      const method = uiRuleModeToApi(item.mode);
      const members = Object.entries(item.shares)
        .filter(([, v]) => v > 0)
        .map(([participantId, v]) => ({
          participantId,
          ...(method === "PERCENT" ? { percentBps: Math.round(v * 100) } : {}),
          ...(method === "FIXED" ? { fixedAmountMinor: numToMinor(v) } : {}),
          ...(method === "WEIGHT" ? { weight: String(v) } : {}),
          ...(method === "SINGLE" ? { isPrimary: true } : {}),
        }));
      const existing = currentData.rules.find(rule => rule.id === item.id);
      if (existing) {
        if (existing.name !== item.name || !item.effectiveFrom) {
          throw new ApiError({ status: 400, code: "UNSUPPORTED_EDIT", message: "A rule revision requires an effective date and retains the original name." });
        }
        await this.http.request("POST", `/allocation-rules/${encodeURIComponent(item.id)}/versions`, {
          body: { method, effectiveFrom: item.effectiveFrom, members },
        });
        return;
      }
      await this.http.request("POST", "/allocation-rules", {
        body: {
          name: item.name,
          scopeType: item.group ? "GROUP" : "GENERAL",
          ...(item.group ? { groupId: item.group } : {}),
          method,
          effectiveFrom: `${activePeriod}-01`,
          ...(members.length ? { members } : {}),
        },
      });
      return;
    }

    if (command.collection === "people") {
      const item = command.item;
      const existing = currentData.people.find((p) => p.id === item.id);
      const firstName = item.firstName?.trim() || item.name.trim();
      const middleName = item.middleName?.trim() ?? "";
      const lastName = item.lastName?.trim() ?? "";
      if (!existing) {
        await this.http.request("POST", "/participants", {
          body: {
            firstName,
            middleName,
            lastName,
            displayName: firstName,
            designatedRoleKey: uiRoleToKey(item.role),
          },
        });
        return;
      }
      if (item.id === meta.me.participantId) {
        const profileChanged =
          firstName !== (existing.firstName ?? existing.name) ||
          middleName !== (existing.middleName ?? "") ||
          lastName !== (existing.lastName ?? "") ||
          item.email !== existing.email;
        if (profileChanged) {
          await this.http.request("PATCH", "/me/profile", {
            body: {
              firstName,
              middleName,
              lastName,
              displayName: firstName,
              ...(item.email ? { email: item.email } : {}),
              version: meta.versions[`participant:${item.id}`],
            },
          });
        }
        if (item.salary !== existing.salary || item.tax !== existing.tax) {
          await this.saveParticipantSalary(item.id, {
            validFrom: `${activePeriod}-01`,
            salaryMinor: item.salary,
            taxPercent: item.tax,
          });
        }
        return;
      }
      await this.http.request("PATCH", `/participants/${encodeURIComponent(item.id)}`, {
        body: {
          firstName,
          middleName,
          lastName,
          displayName: firstName,
          designatedRoleKey: uiRoleToKey(item.role),
          version: meta.versions[`participant:${item.id}`] ?? 1,
        },
      });
      return;
    }

    if (command.collection === "groups") {
      const item = command.item;
      const existing = currentData.groups.find((g) => g.id === item.id);
      if (!existing) {
        await this.http.request("POST", "/groups", {
          body: {
            name: item.name,
            type: item.private ? "PRIVATE" : "SHARED",
            memberParticipantIds: item.members,
          },
        });
        return;
      }
      if (item.private !== existing.private) {
        throw new ApiError({ status: 400, code: "GROUP_TYPE_FIXED", message: "An existing group cannot change its privacy type." });
      }
      await this.http.request("PATCH", `/groups/${encodeURIComponent(item.id)}`, {
        body: {
          name: item.name,
          version: meta.versions["group:" + item.id],
          ...(!item.private ? { memberParticipantIds: item.members } : {}),
        },
      });
      return;
    }

    if (
      command.collection === "categories" ||
      command.collection === "vendors" ||
      command.collection === "methods"
    ) {
      const item = command.item;
      const existing = currentData[command.collection].find((r) => r.id === item.id);
      const body = {
        name: item.name,
        description: item.description || undefined,
        artworkKind: item.artwork.kind,
        artworkValue: item.artwork.value || undefined,
        artworkColor: item.artwork.color || "auto",
      };
      if (!existing) {
        await this.http.request("POST", `/registers/${command.collection}`, { body });
      } else {
        await this.http.request(
          "PATCH",
          `/registers/${command.collection}/${encodeURIComponent(item.id)}`,
          {
            body: {
              ...body,
              version: meta.versions[`${command.collection}:${item.id}`] ?? 1,
            },
          },
        );
      }
    }
  }
}

/** The server writes this sentence itself, in English; only the bill's name is kept, and the page words the rest. */
function paidExpenseOf(contribution: Record<string, unknown>): string | undefined {
  const written = "Linked contribution from payment for ";
  const text = String(contribution.description ?? "");
  return contribution.sourceExpensePaymentId && text.startsWith(written) ? text.slice(written.length) : undefined;
}
