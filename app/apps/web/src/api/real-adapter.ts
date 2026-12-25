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
import { ApiError, HttpClient } from "./http-client";

export type SetupLifecycleState =
  | "INITIALIZED"
  | "ACTIVATION_REQUIRED"
  | "ACTIVATION_VERIFIED"
  | "BOOTSTRAP_REQUIRED";

export interface SetupStatus {
  initialized: boolean;
  version?: string;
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
}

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
  encrypted: boolean;
  createdAt: string;
  status: string;
}

export interface RealWorkspaceMeta {
  canCreateVendor?: boolean;
  me: RealUserIdentity;
  householdName: string;
  versions: Record<string, number>;
  expenseServerShares: Record<string, Record<string, number>>;
  reconciliationByGroup: Record<
    string,
    {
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
    migrationsApplied?: number;
  } | null;
  backups: RealBackupSummary[];
  sessions: RealSessionSummary[];
  notifications: RealNotificationItem[];
  templateToSubscriptionId: Record<string, string>;
}

const minorToNum = (v: string | number | null | undefined): number => {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

const numToMinor = (v: number): string => String(Math.max(0, Math.round(v)));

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

async function optionalGet<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      return fallback;
    }
    throw err;
  }
}

export class RealBackendClient {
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

  async reauthenticate(password: string, totpCode?: string): Promise<void> {
    await this.http.request("POST", "/auth/reauthenticate", {
      body: { password, ...(totpCode ? { totpCode } : {}) },
    });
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

  async disableTotp(code: string, newPassword?: string): Promise<void> {
    await this.http.request("POST", "/auth/totp/disable", {
      body: { code, ...(newPassword ? { newPassword } : {}) },
    });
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

  async revokeSession(sessionId: string): Promise<void> {
    await this.http.request("DELETE", `/sessions/${encodeURIComponent(sessionId)}`);
  }

  async createInvitation(payload: {
    displayName: string;
    email?: string;
    roleKeys?: string[];
  }): Promise<{ token: string; invitationId: string }> {
    return this.http.request("POST", "/invitations", { body: payload });
  }

  async createBackup(password?: string): Promise<RealBackupSummary> {
    return this.http.request("POST", "/backups", {
      body: password ? { password } : {},
    });
  }

  async exportData(): Promise<Record<string, unknown>> {
    return this.http.request("GET", "/data/export");
  }

  async createVendor(name: string): Promise<RegistryItem> {
    const raw = await this.http.request<Record<string, unknown>>("POST", "/registers/vendors", { body: { name } });
    return mapRegistry(raw);
  }

  async getMe(): Promise<RealUserIdentity> {
    const raw = await this.http.request<Record<string, unknown>>("GET", "/auth/me");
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
    };
  }

  async loadWorkspace(requestedPeriod?: string): Promise<{
    data: Data;
    meta: RealWorkspaceMeta;
    activePeriodKey: string;
  }> {
    const me = await this.getMe();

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
      optionalGet(() => this.http.request<Record<string, unknown>>("GET", "/household"), {}),
      optionalGet(() => this.http.request<Record<string, unknown>>("GET", "/household/settings"), {}),
      optionalGet(() => this.http.request<Record<string, unknown>>("GET", "/me/preferences"), {}),
      optionalGet(() => this.http.request<unknown>("GET", "/participants?pageSize=100"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/users?pageSize=100"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/groups"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/registers/categories?pageSize=100"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/registers/vendors?pageSize=100"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/registers/methods?pageSize=100"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/allocation-rules"), []),
      optionalGet(
        () => this.http.request<Record<string, unknown>>("GET", `/salaries/me${salaryAsOfQuery}`),
        {},
      ),
      optionalGet(() => this.http.request<unknown>("GET", "/periods"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/recurring-templates"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/subscriptions"), []),
      optionalGet(() => this.http.request<Record<string, unknown> | unknown[]>("GET", "/loans"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/credit-cards"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/private-loans"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/audit?pageSize=100"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/sessions"), []),
      optionalGet(() => this.http.request<unknown>("GET", "/notifications"), []),
      optionalGet(() => this.http.request<Record<string, unknown> | null>("GET", "/system/status"), null),
      optionalGet(() => this.http.request<unknown>("GET", "/backups"), []),
    ]);

    const periodsList = safeArray<Record<string, unknown>>(periodsRaw);
    const periods: Period[] = periodsList.map((p) => ({
      id: String(p.periodKey ?? p.id),
      status: String(p.status).toUpperCase() === "CLOSED" ? "closed" : "open",
    }));
    const openPeriod =
      periods.find((p) => p.status === "open")?.id ??
      periods.at(-1)?.id ??
      new Date().toISOString().slice(0, 7);
    const activePeriodKey =
      requestedPeriod && periods.some((p) => p.id === requestedPeriod)
        ? requestedPeriod
        : openPeriod;

    // Fetch period-scoped expenses, contributions, and settlements
    const [expensesRaw, contributionsRaw, settlementsRaw] = await Promise.all([
      optionalGet(
        () =>
          this.http.request<unknown>(
            "GET",
            `/expenses?periodKey=${encodeURIComponent(activePeriodKey)}&pageSize=200`,
          ),
        [],
      ),
      optionalGet(
        () =>
          this.http.request<unknown>(
            "GET",
            `/contributions?periodKey=${encodeURIComponent(activePeriodKey)}`,
          ),
        [],
      ),
      optionalGet(
        () =>
          this.http.request<unknown>(
            "GET",
            `/settlements?periodKey=${encodeURIComponent(activePeriodKey)}`,
          ),
        [],
      ),
    ]);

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
    if (me.isAdmin) {
      const preAccountIds = participantList
        .filter((p) => {
          const id = String(p.id);
          const embeddedUser = p.user as Record<string, unknown> | null | undefined;
          return id !== me.participantId && !embeddedUser && !usersByParticipant.has(id);
        })
        .map((p) => String(p.id));
      await Promise.all(
        preAccountIds.map(async (pid) => {
          const salRaw = await optionalGet(
            () =>
              this.http.request<Record<string, unknown>>(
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
      const displayName = String(p.displayName ?? p.name ?? "");
      const firstName = String(p.firstName ?? (isMe ? me.firstName : "") ?? "").trim();
      const middleName = String(p.middleName ?? (isMe ? me.middleName : "") ?? "").trim();
      const lastName = String(p.lastName ?? (isMe ? me.lastName : "") ?? "").trim();
      const effectiveDisplayName = firstName || displayName;
      return {
        id,
        name: effectiveDisplayName,
        firstName: effectiveDisplayName,
        middleName,
        lastName,
        hasAccount,
        role: roleDisplayFromKeys(roleKeys),
        username: isMe ? me.username : String(user?.username ?? ""),
        email: isMe ? (me.email ?? undefined) : user?.email ? String(user.email) : undefined,
        salary: grossAnnual,
        tax: taxPct,
        components: [],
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
          const rec = await optionalGet(
            () =>
              this.http.request<Record<string, unknown>>(
                "GET",
                `/groups/${encodeURIComponent(g.id)}/reconciliation?periodKey=${encodeURIComponent(activePeriodKey)}`,
              ),
            null,
          );
          if (rec) {
            reconciliationByGroup[g.id] = {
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
      };
    });

    const expenseServerShares: Record<string, Record<string, number>> = {};
    const expenses: Expense[] = safeArray<Record<string, unknown>>(expensesRaw).map((e) => {
      const id = String(e.id);
      recordVersion("expense", id, e.version);
      const shareMap: Record<string, number> = {};
      for (const a of safeArray<Record<string, unknown>>(e.allocations)) {
        shareMap[String(a.participantId)] = minorToNum(a.amountMinor as string);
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
        group: String(e.groupId ?? ""),
        category: e.categoryId ? String(e.categoryId) : null,
        vendor: e.vendorId ? String(e.vendorId) : "",
        method: e.paymentMethodId ? String(e.paymentMethodId) : "",
        rule: e.allocationRuleId ? String(e.allocationRuleId) : "",
        amount: finalAmt,
        expected: minorToNum(e.expectedAmountMinor as string),
        due: String(e.dueDate ?? `${activePeriodKey}-15`),
        period: String(e.periodKey ?? activePeriodKey),
        description: String(e.description ?? ""),
        auto: Boolean(e.autoMarkPaid),
        responsiblePayerId: typeof e.responsiblePayerId === "string" ? e.responsiblePayerId : null,
        cancelled: String(e.status ?? "").toUpperCase() === "CANCELLED",
        payments: safeArray<Record<string, unknown>>(e.payments).map((p) => ({
          id: String(p.id),
          amount: minorToNum(p.amountMinor as string),
          date: String(p.paymentDate ?? ""),
          payer: String(p.payerParticipantId ?? ""),
          reversed: String(p.status ?? "").toUpperCase() === "REVERSED",
        })),
        lines: safeArray<Record<string, unknown>>(e.lines).map((l) => ({
          name: String(l.name ?? ""),
          amount: minorToNum(l.amountMinor as string),
        })),
        template: e.templateId ? String(e.templateId) : undefined,
        frozenShares: Object.keys(shareMap).length > 0 ? shareMap : undefined,
      };
    });

    const subsByTemplateId = new Map<string, Record<string, unknown>>();
    const templateToSubscriptionId: Record<string, string> = {};
    for (const s of safeArray<Record<string, unknown>>(subscriptionsRaw)) {
      if (s.templateId) {
        subsByTemplateId.set(String(s.templateId), s);
        templateToSubscriptionId[String(s.templateId)] = String(s.id);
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
    }));

    const settlements: Settlement[] = safeArray<Record<string, unknown>>(settlementsRaw).map(
      (s) => ({
        id: String(s.id),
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
    const loans: Loan[] = loansList.map((l) => ({
      id: String(l.id),
      name: String(l.name ?? ""),
      lender: l.lenderVendorId ? String(l.lenderVendorId) : "",
      group: String(l.groupId ?? ""),
      principal: minorToNum(l.originalPrincipalMinor as string),
      balance: minorToNum(l.currentActualBalanceMinor as string),
      rate: Number(l.nominalRateBps ?? 0) / 100,
      fee: minorToNum(l.termFeeMinor as string),
      term: minorToNum(l.scheduledTermMinor as string),
      months: Number(l.remainingMonths ?? 0),
      day: Number(l.dueDay ?? 15),
      rule: l.termAllocationRuleId ? String(l.termAllocationRuleId) : "",
      debtRule: l.debtAllocationRuleId ? String(l.debtAllocationRuleId) : "",
      type: apiLoanModelToUi(String(l.repaymentModel ?? "ANNUITY")),
      active: String(l.status ?? "ACTIVE").toUpperCase() === "ACTIVE",
    }));

    const cards: CreditCard[] = safeArray<Record<string, unknown>>(cardsRaw).map((c) => ({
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
      canCreateVendor: (vendorsRaw as { canWrite?: boolean } | null)?.canWrite === true,
      me,
      householdName: String(householdRaw.name ?? "Kost"),
      versions,
      expenseServerShares,
      reconciliationByGroup,
      refinancingWarnings,
      systemStatus: systemStatusRaw
        ? {
            version: String(systemStatusRaw.version ?? "3.0.0-alpha.1"),
            database:
              typeof systemStatusRaw.database === "object" &&
              systemStatusRaw.database !== null
                ? (systemStatusRaw.database as { ok?: boolean; latencyMs?: number }).ok
                  ? `SQLite (OK · ${(systemStatusRaw.database as { latencyMs?: number }).latencyMs ?? 0} ms)`
                  : "SQLite (error)"
                : String(systemStatusRaw.database ?? "SQLite (connected)"),
            migrationsApplied:
              typeof systemStatusRaw.migrationsApplied === "number"
                ? systemStatusRaw.migrationsApplied
                : undefined,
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
  ): Promise<void> {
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
        { body: { acknowledgeWarnings: true } },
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
          idempotent: true,
        });
        return;
      }
      // Detect cancellation
      if (item.cancelled && !existing.cancelled) {
        await this.http.request("POST", `/expenses/${encodeURIComponent(item.id)}/cancel`, {
          body: { reason: "Cancelled by user" },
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
            },
            idempotent: true,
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
              startDate: item.renewal || `${activePeriod}-01`,
              nextRenewalDate: item.renewal || `${activePeriod}-01`,
            },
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
              startDate: `${activePeriod}-01`,
              description: item.description || undefined,
            },
          });
        }
        return;
      }
      await this.http.request(
        "PATCH",
        `/recurring-templates/${encodeURIComponent(item.id)}`,
        {
          body: {
            name: item.name,
            categoryId: item.category || null,
            vendorId: item.vendor || null,
            paymentMethodId: item.method || null,
            allocationRuleId: item.rule || null,
            amountMinor: numToMinor(item.amount),
            anchorDay: item.day,
            description: item.description,
            version: meta.versions[`template:${item.id}`] ?? 1,
          },
        },
      );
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
      await this.http.request("POST", "/contributions", {
        body: {
          groupId: item.group,
          participantId: item.person,
          periodKey: item.period,
          amountMinor: numToMinor(item.amount),
          contributionDate: item.date,
          description: item.description || undefined,
        },
        idempotent: true,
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
          { body: {} },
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
        idempotent: true,
      });
      return;
    }

    if (command.collection === "loans") {
      const item = command.item;
      await this.http.request("POST", "/loans", {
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
          startDate: `${activePeriod}-01`,
          remainingMonths: item.months,
          termAllocationRuleId: item.rule || undefined,
          debtAllocationRuleId: item.debtRule || undefined,
        },
      });
      return;
    }

    if (command.collection === "cards") {
      const item = command.item;
      await this.http.request("POST", "/credit-cards", {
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
              paymentDate: new Date().toISOString().slice(0, 10),
            },
            idempotent: true,
          },
        );
        return;
      }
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
      await this.http.request("POST", "/allocation-rules", {
        body: {
          name: item.name,
          scopeType: "GENERAL",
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
      await this.http.request("PATCH", `/groups/${encodeURIComponent(item.id)}`, {
        body: {
          name: item.name,
          version: meta.versions[`group:${item.id}`] ?? 1,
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
