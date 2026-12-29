import {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type CSSProperties,
  createContext,
  useContext,
  useCallback,
} from "react";
import * as Icons from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  ActiveFilterChips,
  Button,
  Card,
  Chip,
  CompactMetricCard,
  CurrencyInput,
  DateField,
  Dialog,
  Field,
  FinancialAmount,
  Input,
  ListToolbar,
  MobileFilterDrawer,
  NumberInput,
  PageActionToolbar,
  PercentageInput,
  ResponsiveListItem,
  ResponsiveTabs,
  Select,
  UserAvatar,
  UserIdentity,
  buildDisambiguatedShortNames,
  composeFullName,
  formatDecimalInputValue,
  formatLocalizedDate,
  formatMoneyInputValue,
  parseDecimalInput,
  parseFlexibleDateInput,
  parseMoneyInput,
  type ActiveFilterChip,
  type DialogSize,
  type SelectOption,
  type UiLocale,
} from "@kost/ui";
import { SalaryModal } from "./components/SalaryModal";
import { GroupEditor } from "./components/GroupEditor";
import { AllocationPermissions } from "./components/AllocationPermissions";
import { IllustrationPicker } from "./components/IllustrationPicker";
import { createMockApi, uid, fixtures } from "@kost/mock-api";
import {
  allocate,
  amountOf,
  paidOf,
  statusOf,
  expenseShares,
  periodSummary,
  illustrativeDebts,
  expectedNet,
  schedule,
  nextPeriod,
} from "@kost/domain";
import type {
  Data,
  KostApi,
  Command,
  Expense,
  RegistryType,
  RegistryItem,
  Preferences,
  SystemSettings,
  Contribution,
  Loan,
  Template,
  Person,
  Rule,
  Group,
  PrivateLoan,
  CreditCard,
} from "@kost/contracts";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./styles.css";
import "./register-layout.css";
import {
  resolveApiBaseUrl,
  resolveApiMode,
  type ApiMode,
} from "./api/config";
import { householdDate } from "./api/real-adapter";
import { BuildUpdateNotice } from "./components/BuildUpdateNotice";
import { BuildDiagnostics } from "./components/BuildDiagnostics";
import { BackupEncryption } from "./components/BackupEncryption";
import { RefinanceEditor } from "./components/RefinanceEditor";
import { ApiError, isSessionLost, randomIdempotencyKey } from "./api/http-client";
import { errorMessage } from "./api/error-messages";
import { readableAccent } from "./accent";
import {
  RealBackendClient,
  type RealWorkspaceMeta,
  type SetupStatus,
} from "./api/real-adapter";
import { jobName, jobStateName, needsAttention } from "./components/jobText";
import {
  ActivateAccountScreen,
  ActivationScreen,
  AuthLoadingScreen,
  BackendUnavailableScreen,
  LoginScreen,
  ResetPasswordScreen,
  SetupScreen,
} from "./auth/AuthScreens";
import { EditProfileModal } from "./components/EditProfileModal";
import { RoleIndicator } from "./components/RoleIndicator";
import { UserAccountModal } from "./components/UserAccountModal";
import { AccountStatusIndicator, AccountStatusLegend } from "./components/AccountStatus";
import {
  applyThemeToDocument,
  readStoredLanguage,
  readStoredTheme,
  writeStoredLanguage,
  writeStoredTheme,
  type UiLanguage,
  type UiTheme,
} from "./auth/ui-preferences";
import { ClosePeriodModal } from "./components/ClosePeriodModal";
import { ImageCropModal } from "./components/ImageCropModal";
import { RecoveryCodesModal } from "./components/RecoveryCodesModal";
import {
  getImageErrorMessage,
  ImageProcessingError,
  PROFILE_AVATAR_CONSTRAINTS,
  validateAndDecodeImage,
  type DecodedImageSource,
  type ProcessedImageResult,
} from "./lib/image-processor";
import { incompatibleWith, WEB_VERSION } from "./api/compatibility";
import { MakeRecoveryCodes, RecoveryEnrolment } from "./components/AccountRecovery";
import { ReauthDialog } from "./components/ReauthDialog";
import { TemporaryAccess } from "./components/TemporaryAccess";
import { FeatureBoundary, PageContent } from "./components/FeatureBoundary";
import type { FormField } from "./components/formField";
import { cardAction, coverProposalAction, loanAction as loanOperation, reverseContributionAction, reverseCoverAction, settlementAction, type ActionContext, type ActionRequest, type FinancialAction } from "./components/financialActions";
import { RepaymentPlans } from "./components/RepaymentPlans";
import { GroupCovers } from "./components/GroupCovers";
import { RecordReview } from "./components/RecordReview";
import { UnavailableParts } from "./components/UnavailableParts";
import { UnconfirmedSaves } from "./components/UnconfirmedSaves";
import { notificationTitle } from "./components/notificationText";
import { EditConflictDialog } from "./components/EditConflictDialog";
import { conflictRows, reapplyDraft, type ConflictChoices, type ConflictField, type ConflictRow } from "./components/editConflict";
import { ClosedStatement } from "./components/ClosedStatement";
import { TransactionCorrectionDialog } from "./components/TransactionCorrectionDialog";
const {
  LayoutDashboard,
  CalendarDays,
  ReceiptText,
  Wallet,
  Landmark,
  ArrowLeftRight,
  ChartNoAxesCombined,
  Settings,
  FolderOpen,
  Plus,
  Search,
  Sun,
  Moon,
  Monitor,
  ChevronDown,
  ChevronRight,
  Menu,
  X,
  Check,
  MoreHorizontal,
  Pencil,
  Repeat2,
  Users,
  Shield,
  History,
  Download,
  Upload,
  Bell,
  ArrowUpRight,
  ArrowDownLeft,
  Briefcase,
  CreditCard,
  SlidersHorizontal,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Filter,
} = Icons;
const defaultApi = createMockApi(
  (() => {
    try {
      return typeof window !== "undefined" ? window.localStorage : undefined;
    } catch {
      return undefined;
    }
  })(),
);
const demoToday = "2026-12-20";
const registryLabels = {
  categories: ["Kategorier", "Categories"],
  vendors: ["Leverandører", "Vendors"],
  methods: ["Betalingsmåter", "Payment methods"],
} as const;
const nav = [
  { id: "home", nb: "Hjem", en: "Home", icon: LayoutDashboard, tabs: [] },
  {
    id: "month",
    nb: "Måned",
    en: "Month",
    icon: CalendarDays,
    tabs: [
      ["overview", "Oversikt", "Overview", LayoutDashboard],
      ["expenses", "Utgifter", "Expenses", ReceiptText],
      ["contributions", "Innbetalinger", "Contributions", Wallet],
      ["settlement", "Oppgjør", "Settlements", ArrowLeftRight],
    ],
  },
  {
    id: "expenses",
    nb: "Utgifter",
    en: "Expenses",
    icon: ReceiptText,
    tabs: [
      ["list", "Utgiftsregister", "Expense register", ReceiptText],
      ["templates", "Faste utgifter", "Recurring expenses", Repeat2],
      ["subscriptions", "Abonnementer", "Subscriptions", CalendarDays],
      ["rules", "Fordelingsregler", "Allocation rules", Users],
    ],
  },
  {
    id: "income",
    nb: "Lønn",
    en: "Income",
    icon: Briefcase,
    tabs: [["salary", "Lønn", "Salary", Wallet]],
  },
  {
    id: "loans",
    nb: "Lån og gjeld",
    en: "Loans & debt",
    icon: Landmark,
    tabs: [
      ["loans", "Lån", "Loans", Landmark],
      ["cards", "Kredittkort", "Credit cards", CreditCard],
      ["private", "Private lån", "Private loans", Users],
      ["refinance", "Refinansiering", "Refinancing", ArrowLeftRight],
      ["forecast", "Gjeldsutvikling", "Debt development", ChartNoAxesCombined],
    ],
  },
  {
    id: "settlements",
    nb: "Oppgjør",
    en: "Settlements",
    icon: ArrowLeftRight,
    tabs: [["contributions", "Oversikt", "Overview", LayoutDashboard]],
  },
  {
    id: "reports",
    nb: "Rapporter",
    en: "Reports",
    icon: ChartNoAxesCombined,
    tabs: [
      ["report", "Rapporter", "Reports", ChartNoAxesCombined],
      ["forecast", "Prognoser", "Forecasts", CalendarDays],
    ],
  },
  { id: "history", nb: "Historikk", en: "History", icon: History, tabs: [] },
  {
    id: "settings",
    nb: "Innstillinger",
    en: "Settings",
    icon: Settings,
    tabs: [
      ["household", "Husholdning og tilgang", "Household & access", Shield],
      ["registers", "Registre", "Registers", FolderOpen],
      ["system", "Data og system", "Data & system", Settings],
    ],
  },
  {
    id: "profile",
    nb: "Min profil",
    en: "My profile",
    icon: Icons.UserRound,
    tabs: [],
  },
] as const;
const iconMap: Record<string, LucideIcon> = {
  house: Icons.House,
  car: Icons.Car,
  users: Users,
  shield: Shield,
  "shield-check": Icons.ShieldCheck,
  "shopping-basket": Icons.ShoppingBasket,
  "shopping-cart": Icons.ShoppingCart,
  repeat: Repeat2,
  landmark: Landmark,
  smartphone: Icons.Smartphone,
  sun: Sun,
  zap: Icons.Zap,
  wifi: Icons.Wifi,
  receipt: ReceiptText,
  "credit-card": CreditCard,
  heart: Icons.Heart,
  coffee: Icons.Coffee,
  music: Icons.Music,
  plane: Icons.Plane,
  train: Icons.Train,
  gift: Icons.Gift,
  book: Icons.Book,
  globe: Icons.Globe,
  bike: Icons.Bike,
  briefcase: Briefcase,
  wallet: Wallet,
  plug: Icons.Plug,
  droplet: Icons.Droplet,
  star: Icons.Star,
  home: Icons.House,
  phone: Icons.Phone,
  building: Icons.Building2,
  "shopping-bag": Icons.ShoppingBag,
  circle: Icons.Circle,
  film: Icons.Film,
  gamepad: Icons.Gamepad2,
  truck: Icons.Truck,
  laptop: Icons.Laptop,
  leaf: Icons.Leaf,
  "paw-print": Icons.PawPrint,
  "graduation-cap": Icons.GraduationCap,
};
const palette = [
  "#356953",
  "#42698f",
  "#7662a6",
  "#a65d46",
  "#a58036",
  "#596c78",
  "#a54e68",
  "#367b83",
];
const paletteNames: Record<string, [string, string]> = {
  "#356953": ["Skoggrønn", "Forest green"],
  "#42698f": ["Fjordblå", "Fjord blue"],
  "#7662a6": ["Lavendel", "Lavender"],
  "#a65d46": ["Terrakotta", "Terracotta"],
  "#a58036": ["Rav", "Amber"],
  "#596c78": ["Skifer", "Slate"],
  "#a54e68": ["Bær", "Berry"],
  "#367b83": ["Sjøgrønn", "Teal"],
};
const statusLabels: Record<string, [string, string]> = {
  paid: ["Betalt", "Paid"],
  partial: ["Delbetalt", "Part paid"],
  overpaid: ["Overbetalt", "Overpaid"],
  unpaid: ["Ubetalt", "Unpaid"],
  overdue: ["Forfalt", "Overdue"],
  expected: ["Forventet", "Expected"],
  cancelled: ["Kansellert", "Cancelled"],
};
type ExpenseSortKey = "name" | "due" | "status" | "amount";
type ExpenseSort = { key: ExpenseSortKey; direction: "asc" | "desc" };
const defaultExpenseSort: ExpenseSort = { key: "due", direction: "asc" };
const emptyExpenseFilters = { vendor: "", from: "", to: "", min: "", max: "" };
const availableTimeZones = () =>
  Array.from(
    new Set([
      "UTC",
      "Europe/Oslo",
      ...(Intl.supportedValuesOf?.("timeZone") ?? [
        "Europe/London",
        "America/New_York",
        "Asia/Tokyo",
      ]),
    ]),
  ).sort();
/** Records saved with a version check, and therefore able to refuse a stale draft. */
const conflictCollections = ["expenses", "templates", "loans", "cards", "people", "groups", "categories", "vendors", "methods"] as const;
type ConflictCollection = (typeof conflictCollections)[number];
type EditConflict = {
  collection: ConflictCollection;
  draft: { id: string };
  latest?: { id: string };
  rows: ConflictRow[];
};
type Modal = {
  title: string;
  description?: string;
  body: ReactNode;
  footer?: ReactNode;
  layout?: "form" | "full" | "wide" | "center";
  size?: DialogSize;
  stableSize?: boolean;
  fromQuick?: boolean;
};
const expenseColumnsStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "36px minmax(0, 1fr) 94px 90px 144px 18px",
  alignItems: "center",
  gap: 8,
  paddingInline: 8,
};
const expenseRowStyle: CSSProperties = {
  ...expenseColumnsStyle,
  gridTemplateAreas: '"art name date status amount arrow"',
};
function ExpenseRegisterLayout({
  children,
}: {
  children: (columns: boolean) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(() => window.innerWidth >= 960);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      setColumns(width > 0 ? width >= 600 : window.innerWidth >= 960);
    };
    measure();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : undefined;
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return (
    <div
      ref={ref}
      className="expense-register-layout"
      data-layout={columns ? "columns" : "compact"}
    >
      {children(columns)}
    </div>
  );
}
type Route = { page: string; tab: string; category?: string };
const getRoute = (): Route => {
  const [page = "home", tab = "", filterKind, categoryId = ""] = location.hash
    .replace(/^#\/?/, "")
    .split("/");
  if (["income", "settlements", "reports"].includes(page) && tab === "history")
    return { page: "history", tab: "" };
  if (page === "settings" && tab === "profile")
    return { page: "profile", tab: "" };
  const result: Route = {
    page: nav.some((n) => n.id === page) ? page : "home",
    tab,
  };
  if (page === "month" && tab === "expenses" && filterKind === "category") {
    try {
      result.category = decodeURIComponent(categoryId);
    } catch {
      // Malformed deep links must not break the expense register.
    }
  }
  return result;
};
export function App({
  api,
  mode,
  baseUrl,
}: {
  api?: KostApi;
  mode?: ApiMode;
  baseUrl?: string;
} = {}) {
  const effectiveMode: ApiMode = api ? "mock" : resolveApiMode(mode);
  if (effectiveMode === "real") {
    return <RealAppGate baseUrl={baseUrl ?? resolveApiBaseUrl()} />;
  }
  return <AppWorkspace api={api ?? defaultApi} />;
}

function RealAppGate({ baseUrl }: { baseUrl: string }) {
  const [client] = useState(() => new RealBackendClient(baseUrl));
  const workspaceGeneration = useRef(0);
  const workspaceRequest = useRef<AbortController | null>(null);
  useEffect(() => () => workspaceRequest.current?.abort(), []);
  const [stage, setStage] = useState<
    "loading" | "unavailable" | "activate" | "setup" | "login" | "ready"
  >("loading");
  const [setupStatus, setSetupStatus] = useState<SetupStatus>({
    initialized: true,
  });
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [incompatible, setIncompatible] = useState(false);
  const [workspace, setWorkspace] = useState<{
    data: Data;
    meta: RealWorkspaceMeta;
    activePeriodKey: string;
  } | null>(null);
  // The session ran out while the app was in use. The app stays mounted, unseen, so that
  // what was typed survives in memory until the same person signs in again.
  const [expired, setExpired] = useState(false);
  const [resumeProblem, setResumeProblem] = useState("");
  const [appNotice, setAppNotice] = useState("");
  // A discard remounts the app, so nothing typed can outlive it however fast the reload is.
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);
  const current = useRef(workspace);
  current.current = workspace;
  const wasExpired = useRef(expired);
  wasExpired.current = expired;
  const [authLang, setAuthLang] = useState<UiLanguage>(() => readStoredLanguage());
  const [authTheme, setAuthTheme] = useState<UiTheme>(() => readStoredTheme());
  const t = (nb: string, enText: string) => (authLang === "en" ? enText : nb);
  const handleChangeLang = (next: UiLanguage) => {
    setAuthLang(next);
    writeStoredLanguage(next);
  };
  const handleChangeTheme = (next: UiTheme) => {
    setAuthTheme(next);
    writeStoredTheme(next);
    applyThemeToDocument(next);
  };

  useEffect(() => {
    document.documentElement.lang = authLang;
  }, [authLang]);

  useEffect(() => {
    if (stage === "ready") return;
    const apply = () => applyThemeToDocument(authTheme);
    apply();
    if (authTheme !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [authTheme, stage]);

  const bootstrap = async (requestedPeriod?: string) => {
    setErrorMsg("");
    setIncompatible(false);
    try {
      const status = await client.getSetupStatus();
      setSetupStatus(status);
      // Checked before anything is loaded or written.
      const mismatch = incompatibleWith(status);
      setIncompatible(Boolean(mismatch));
      if (mismatch) {
        setErrorMsg(mismatch === "web-older"
          ? t("Appen er eldre enn serveren. Last inn siden på nytt; hjelper ikke det, må appen oppdateres.", "This app is older than the server. Reload the page; if that does not help, the app must be updated.")
          : t("Serveren er eldre enn appen. Serveren må oppdateres.", "The server is older than this app. The server must be updated."));
        setStage("unavailable");
        return;
      }
      if (!status.initialized) {
        const needsActivation =
          status.state === "ACTIVATION_REQUIRED" ||
          (status.setupMode === "interactive" && !status.activationVerified);
        if (needsActivation) {
          setStage("activate");
        } else {
          setSessionExpiredNotice(false);
          setStage("setup");
        }
        return;
      }
      try {
        const loaded = await client.loadWorkspace(requestedPeriod);
        setWorkspace(loaded);
        setAuthLang(loaded.data.preferences.language);
        setAuthTheme(loaded.data.preferences.theme);
        setStage("ready");
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setWorkspace(null);
          setStage("login");
          return;
        }
        throw err;
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : t("Ukjent tilkoblingsfeil.", "Unknown connectivity error."),
      );
      setStage("unavailable");
    }
  };

  const [authHash, setAuthHash] = useState(() => location.hash);

  useEffect(() => {
    void bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  useEffect(() => {
    // Keep the one-time credential in memory, not in the browser history entry.
    if (authHash === location.hash && /^#\/?(activate-account|reset-password)\?/.test(authHash)) {
      history.replaceState(history.state, "", authHash.split("?")[0]);
    }
  }, [authHash]);

  useEffect(() => {
    const onHash = () => setAuthHash(location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (stage !== "unavailable" || incompatible) return;
    const retry = () => { setStage("loading"); void bootstrap(); };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, incompatible, client]);

  /** Forgets everything typed or loaded in this tab. */
  const discardWorkspace = () => {
    client.http.operations.releaseAll();
    client.http.operations.owner = "";
    workspaceGeneration.current++;
    workspaceRequest.current?.abort();
    current.current = null;
    setWorkspaceEpoch((epoch) => epoch + 1);
    setWorkspace(null);
    setExpired(false);
    setResumeProblem("");
    setAppNotice("");
    location.hash = "#/home";
  };
  const signedOut = () => {
    announceSession("signed-out");
    discardWorkspace();
    setStage("login");
  };
  /** After a new sign-in: the draft returns only to the same person with no right taken away. */
  const resume = async () => {
    const previous = current.current;
    if (!previous) return;
    setResumeProblem("");
    try {
      const identity = await client.getMe();
      const samePerson = identity.userId === previous.meta.me.userId &&
        identity.participantId === previous.meta.me.participantId &&
        identity.householdId === previous.meta.me.householdId;
      const loaded = samePerson ? await client.loadWorkspace(previous.activePeriodKey) : undefined;
      if (!loaded || !keepsAccess(previous, loaded)) {
        discardWorkspace();
        setAppNotice(samePerson
          ? t("Tilgangen din er endret. Det ulagrede utkastet er forkastet.", "Your access has changed. The unsaved draft was discarded.")
          : t("En annen bruker logget inn. Det ulagrede utkastet er forkastet.", "Another user signed in. The unsaved draft was discarded."));
        setStage("loading");
        void bootstrap();
        return;
      }
      setWorkspace(loaded);
      setExpired(false);
      // A sign-in in another tab can reach here while this one was never signed out.
      if (wasExpired.current) {
        setAppNotice(t("Logget inn igjen. Utkastet er beholdt; kontroller det og lagre.", "Signed in again. Your draft is kept; check it and save."));
      }
    } catch (err) {
      if (isSessionLost(err)) return;
      setResumeProblem(t("Kunne ikke hente dataene. Utkastet er beholdt; prøv å logge inn igjen.",
        "Could not load the data. Your draft is kept; try signing in again."));
    }
  };

  useEffect(() => {
    client.onSessionLost(() => {
      if (!current.current) return;
      setAppNotice("");
      setExpired(true);
    });
    return () => client.onSessionLost(undefined);
  }, [client]);

  // Signing out or in from another tab applies here too.
  const sessionChanged = useRef<(kind: string) => void>(() => undefined);
  sessionChanged.current = (kind) => {
    if (!current.current) return;
    if (kind === "signed-out") { discardWorkspace(); setStage("login"); }
    else void resume();
  };
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_CHANGE_KEY && event.newValue) sessionChanged.current(event.newValue.split(":")[0]!);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const chrome = {
    lang: authLang,
    onChangeLang: handleChangeLang,
    theme: authTheme,
    onChangeTheme: handleChangeTheme,
    version: setupStatus.version ?? WEB_VERSION,
    t,
  };

  if (stage === "loading") {
    return <AuthLoadingScreen {...chrome} />;
  }
  if (stage === "unavailable") {
    return (
      <BackendUnavailableScreen
        {...chrome}
        message={errorMsg}
        incompatible={incompatible}
        onRetry={() => {
          setStage("loading");
          void bootstrap();
        }}
      />
    );
  }
  if (stage === "activate") {
    return (
      <ActivationScreen
        {...chrome}
        client={client}
        status={setupStatus}
        sessionExpiredNotice={sessionExpiredNotice}
        onActivated={() => {
          setSessionExpiredNotice(false);
          setSetupStatus((prev) => ({
            ...prev,
            state: "ACTIVATION_VERIFIED",
            activationVerified: true,
            bootstrapTokenRequired: false,
          }));
          setStage("setup");
        }}
      />
    );
  }
  if (stage === "setup") {
    return (
      <SetupScreen
        {...chrome}
        client={client}
        status={setupStatus}
        onComplete={() => {
          setStage("loading");
          void bootstrap();
        }}
        onSessionExpired={() => {
          setSessionExpiredNotice(true);
          setSetupStatus((prev) => ({
            ...prev,
            state: "ACTIVATION_REQUIRED",
            activationVerified: false,
          }));
          setStage("activate");
        }}
      />
    );
  }
  if (stage === "login" || !workspace) {
    const hashBody = authHash.replace(/^#\/?/, "");
    const [hashPath, hashQuery] = hashBody.split("?");
    const tokenParam = hashQuery
      ? new URLSearchParams(hashQuery).get("token") ?? ""
      : "";
    if (hashPath === "activate-account") {
      return (
        <ActivateAccountScreen
          {...chrome}
          client={client}
          initialToken={tokenParam}
          onDone={() => setAuthHash("#/login")}
        />
      );
    }
    if (hashPath === "reset-password") {
      return (
        <ResetPasswordScreen
          {...chrome}
          client={client}
          initialToken={tokenParam}
          onDone={() => setAuthHash("#/login")}
        />
      );
    }
    return (
      <LoginScreen
        {...chrome}
        client={client}
        onAuthenticated={() => {
          announceSession("signed-in");
          setStage("loading");
          void bootstrap();
        }}
      />
    );
  }

  return (
    <>
    {expired && (
      <LoginScreen
        {...chrome}
        client={client}
        initialIdentifier={workspace.meta.me.username}
        notice={resumeProblem || t(
          "Økten er utløpt. Logg inn igjen for å fortsette. Det du ikke har lagret, ligger bare i minnet i denne fanen.",
          "Your session has expired. Sign in again to continue. What you have not saved is kept only in this tab's memory.",
        )}
        onAuthenticated={() => {
          announceSession("signed-in");
          void resume();
        }}
        onAbandon={() => {
          void client.logout().catch(() => undefined).then(signedOut);
        }}
      />
    )}
    <div style={{ display: expired ? "none" : "contents" }} inert={expired}>
    <AppWorkspace
      key={workspaceEpoch}
      suspended={expired}
      sessionNotice={appNotice}
      api={defaultApi}
      realClient={client}
      realMeta={workspace.meta}
      initialData={workspace.data}
      initialPeriod={workspace.activePeriodKey}
      onReloadWorkspace={async (periodKey) => {
        workspaceRequest.current?.abort();
        const request = new AbortController();
        workspaceRequest.current = request;
        const generation = ++workspaceGeneration.current;
        try {
          const loaded = await client.loadWorkspace(periodKey, request.signal);
          if (generation === workspaceGeneration.current) {
            setWorkspace(loaded);
            return loaded;
          }
        } catch (error) {
          if (generation === workspaceGeneration.current) throw error;
        } finally {
          if (workspaceRequest.current === request) workspaceRequest.current = null;
        }
        throw new ApiError({ status: 409, code: "WORKSPACE_SUPERSEDED", message: "A newer workspace request is active." });
      }}
      onSignedOut={signedOut}
    />
    </div>
    </>
  );
}

const SESSION_CHANGE_KEY = "kost.session-change";
/** Tells other tabs that someone signed in or out. It names no one and holds no data. */
function announceSession(kind: "signed-in" | "signed-out") {
  try {
    localStorage.setItem(SESSION_CHANGE_KEY, `${kind}:${Date.now()}`);
  } catch {
    // Storage can be unavailable; the server still refuses a session that has ended.
  }
}
/** True when everything the person could reach before can still be reached. */
function keepsAccess(
  before: { data: Data; meta: RealWorkspaceMeta },
  after: { data: Data; meta: RealWorkspaceMeta },
) {
  const groups = new Set(after.data.groups.map((g) => g.id));
  return (after.meta.me.isAdmin || !before.meta.me.isAdmin) &&
    before.meta.me.roles.every((role) => after.meta.me.roles.includes(role)) &&
    before.data.groups.every((g) => groups.has(g.id));
}

function AppWorkspace({
  api = defaultApi,
  realClient,
  realMeta,
  initialData,
  initialPeriod,
  onReloadWorkspace,
  onSignedOut,
  suspended = false,
  sessionNotice = "",
}: {
  /** Signed out underneath: hidden, and nothing sensitive may float outside the hidden tree. */
  suspended?: boolean;
  sessionNotice?: string;
  api?: KostApi;
  realClient?: RealBackendClient;
  realMeta?: RealWorkspaceMeta;
  initialData?: Data;
  initialPeriod?: string;
  onReloadWorkspace?: (
    periodKey?: string,
  ) => Promise<{
    data: Data;
    meta: RealWorkspaceMeta;
    activePeriodKey: string;
  }>;
  onSignedOut?: () => void;
}) {
  const isRealMode = Boolean(realClient && realMeta);
  const [data, setData] = useState<Data>(() => initialData ?? api.read());
  useEffect(() => {
    if (initialData) setData(initialData);
  }, [initialData]);
  const [route, setRoute] = useState(getRoute);
  const [period, setPeriodState] = useState(
    () =>
      initialPeriod ??
      data.periods.find((p) => p.status === "open")?.id ??
      data.periods.at(-1)?.id ??
      "2026-12",
  );
  const setPeriod = (next: string) => {
    if (isRealMode && onReloadWorkspace) {
      void onReloadWorkspace(next).then(loaded => setPeriodState(loaded.activePeriodKey)).catch((err: unknown) => {
        if (err instanceof ApiError && err.code === "WORKSPACE_SUPERSEDED") return;
        if (!isSessionLost(err)) fail(err);
      });
    } else {
      setPeriodState(next);
    }
  };
  const [scope, setScope] = useState("mine");
  const [modal, setModalState] = useState<Modal | null>(null);
  const openingQuick = useRef(false);
  const editorDirty = useRef(false);
  const formOpen = useRef(false);
  useEffect(() => {
    if (!isRealMode) return;
    const protectDraft = (event: BeforeUnloadEvent) => {
      if (editorDirty.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [isRealMode]);
  function setModal(next: Modal | null) {
    editorDirty.current = false;
    formOpen.current = next !== null;
    setConflict(undefined);
    setSaveError("");
    const fromQuick = openingQuick.current;
    setModalState((previous) =>
      next ? { ...next, fromQuick: fromQuick || previous?.fromQuick } : null,
    );
  }
  function closeEditor() {
    if (isRealMode && pendingSave.current) return;
    if (isRealMode && editorDirty.current &&
        !window.confirm(t("Forkaste ulagrede endringer?", "Discard unsaved changes?"))) return;
    setModal(null);
  }
  const [toast, setToast] = useState("");
  useEffect(() => { if (sessionNotice) setToast(sessionNotice); }, [sessionNotice]);
  // Shown inside the open form until the next attempt; the toast alone disappears.
  const [saveError, setSaveError] = useState("");
  const clearSaveError = useCallback(() => setSaveError(""), []);
  const [correcting, setCorrecting] = useState<{ period: string; transactionId?: string }>();
  const [reauthNeeded, setReauthNeeded] = useState(false);
  const [conflict, setConflict] = useState<EditConflict>();
  // A new revision remounts the open form with the values chosen after a conflict.
  const [draftRevision, setDraftRevision] = useState(0);
  const restoredDraft = useRef(false);
  const askForReauth = (err: unknown) => {
    if (isRealMode && err instanceof ApiError && err.code === "REAUTH_REQUIRED") setReauthNeeded(true);
  };
  const [makingCodes, setMakingCodes] = useState(false);
  const [recoveryCodesModal, setRecoveryCodesModal] = useState<{
    codes: string[];
    generatedAt: string;
  } | null>(null);
  const [cropSource, setCropSource] = useState<DecodedImageSource | null>(null);
  const [closePeriodOpen, setClosePeriodOpen] = useState(false);
  // A connection that returns may have missed changes. Read again, but never underneath an open form
  // or an inline editor: saving that could then overwrite something the user has not seen.
  const [reconnected, setReconnected] = useState(false);
  useEffect(() => {
    if (!isRealMode) return;
    const mark = () => setReconnected(true);
    window.addEventListener("online", mark);
    return () => window.removeEventListener("online", mark);
  }, [isRealMode]);
  useEffect(() => {
    if (!reconnected || modal || closePeriodOpen || route.page === "settings" || route.page === "profile" ||
      document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    setReconnected(false);
    void onReloadWorkspace?.(period).catch((err: unknown) => {
      if (err instanceof ApiError && err.code === "WORKSPACE_SUPERSEDED") return;
      if (!isSessionLost(err)) setReconnected(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reconnected, modal, closePeriodOpen, route.page]);
  useEffect(() => {
    return () => {
      cropSource?.cleanup();
    };
  }, [cropSource]);
  const [more, setMore] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [historyType, setHistoryType] = useState("");
  const [historyActor, setHistoryActor] = useState("");
  const [historyCollection, setHistoryCollection] = useState("");
  const [expenseSort, setExpenseSort] =
    useState<ExpenseSort>(defaultExpenseSort);
  const [expenseColumn, setExpenseColumn] = useState<ExpenseSortKey | "">("");
  const [expenseFilters, setExpenseFilters] = useState(emptyExpenseFilters);
  const [expenseDrawerOpen, setExpenseDrawerOpen] = useState(false);
  const [expenseDraft, setExpenseDraft] = useState({
    status: "all",
    ...emptyExpenseFilters,
  });
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [historyDraft, setHistoryDraft] = useState({
    type: "",
    actor: "",
    collection: "",
  });
  const [templateStatus, setTemplateStatus] = useState("all");
  const [templateGroup, setTemplateGroup] = useState("");
  const [templateDrawerOpen, setTemplateDrawerOpen] = useState(false);
  const [templateDraft, setTemplateDraft] = useState({
    status: "all",
    group: "",
  });
  const [loanStatus, setLoanStatus] = useState("all");
  const [loanDrawerOpen, setLoanDrawerOpen] = useState(false);
  const [loanDraft, setLoanDraft] = useState({ status: "all" });
  const [isMobile, setIsMobile] = useState(
    () => matchMedia("(max-width: 760px)").matches,
  );
  const [headerCompact, setHeaderCompact] = useState(false);
  useEffect(() => {
    const media = matchMedia("(max-width: 760px)");
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!isMobile || searchOpen) {
      setHeaderCompact(false);
      return;
    }
    let lastY = window.scrollY;
    let compactState = false;
    let ignoreUntil = 0;
    const onScroll = () => {
      const now = performance.now();
      const y = Math.max(0, window.scrollY);
      const docHeight = document.documentElement.scrollHeight;
      const scrollableRange =
        docHeight > 0 ? Math.max(0, docHeight - window.innerHeight) : 400;
      if (y <= 16) {
        if (compactState) {
          compactState = false;
          ignoreUntil = now + 260;
          setHeaderCompact(false);
        }
        lastY = y;
        return;
      }
      if (now < ignoreUntil) {
        lastY = y;
        return;
      }
      let nextCompact = compactState;
      if (!compactState && scrollableRange < 200) {
        nextCompact = false;
      } else if (!compactState && scrollableRange >= 200 && y >= 96 && y > lastY + 14) {
        nextCompact = true;
      } else if (compactState && y < lastY - 18) {
        nextCompact = false;
      }
      if (nextCompact !== compactState) {
        compactState = nextCompact;
        // Ignore browser scroll-clamping events caused by the sticky topbar height change.
        ignoreUntil = now + 260;
        setHeaderCompact(nextCompact);
      }
      lastY = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [isMobile, searchOpen, route.page, route.tab]);
  const [timeZones] = useState(availableTimeZones);
  const [reg, setReg] = useState<RegistryType>("categories");
  const [wideRegistry, setWideRegistry] = useState(
    () => matchMedia("(min-width: 1280px)").matches,
  );
  useEffect(() => {
    const media = matchMedia("(min-width: 1280px)");
    const update = () => setWideRegistry(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [sidebarExpanded, setSidebarExpanded] = useState<string[]>([]);
  useEffect(() => {
    if (!sidebarExpanded.length) return;
    const outside = (event: PointerEvent) => {
      if (
        !(event.target instanceof Element) ||
        !event.target.closest(".sidebar .nav-chevron, .sidebar .subnav")
      ) {
        setSidebarExpanded([]);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarExpanded([]);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [sidebarExpanded]);
  useEffect(() => {
    if (!expenseColumn) return;
    const outside = (event: PointerEvent) => {
      if (!document.querySelector(".expense-filter-popover")) return;
      if (
        !(event.target instanceof Element) ||
        !event.target.closest(".expense-filter-popover, .expense-filter-button")
      ) {
        setExpenseColumn("");
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        document.querySelector(".expense-filter-popover")
      ) {
        document
          .querySelector<HTMLButtonElement>(
            '.expense-filter-button[aria-expanded="true"]',
          )
          ?.focus();
        setExpenseColumn("");
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [expenseColumn]);
  const [notice, setNotice] = useState(false);
  const currentParticipantId = realMeta?.me.participantId ?? "emma";
  const defaultSharedGroupId =
    data.groups.find((g) => !g.private)?.id ?? data.groups[0]?.id ?? "house";
  const profile = data.people.find((p) => p.id === currentParticipantId);
  const profileName = profile ? composeFullName({ ...profile, username: "" }) : "";
  const isAdmin = realMeta
    ? realMeta.me.isAdmin
    : profile?.role === "Administrator";
  const isGroupAdmin = realMeta
    ? realMeta.me.roles.includes("group_manager")
    : profile?.role === "Group Manager";
  const canAccessSettings = isAdmin || isGroupAdmin;
  const allowedNav = nav.filter(
    (n) => n.id !== "settings" || canAccessSettings,
  );
  const tabsFor = (n: (typeof nav)[number]) =>
    n.tabs.filter(([id]) => n.id !== "settings" || id !== "system" || isAdmin);
  const profileFile = useRef<HTMLInputElement>(null);
  const en = data.preferences.language === "en";
  const t = (nb: string, enText: string) => (en ? enText : nb);
  const fail = (err: unknown) => {
    const message = errorMessage(err, t);
    setToast(message);
    setSaveError(message);
    askForReauth(err);
  };
  const roleLabel = (role: string) =>
    (
      ({
        Administrator: t("Administrator", "Administrator"),
        Member: t("Medlem", "Member"),
        Viewer: t("Leser", "Viewer"),
        "Group Manager": t("Gruppeadministrator", "Group Manager"),
        Participant: t("Deltaker", "Participant"),
      }) as Record<string, string>
    )[role] ?? role;
  const fmt = (a: number, dec = 2) =>
    new Intl.NumberFormat(en ? "en-GB" : "nb-NO", {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    }).format(a / 100);
  const money = (a: number, dec = 2) =>
    data.systemSettings.currency === "kr"
      ? fmt(a, dec) + " kr"
      : data.systemSettings.currency + fmt(a, dec);
  const shortNames = useMemo(
    () => buildDisambiguatedShortNames(data.people),
    [data.people],
  );
  const person = (id: string) =>
    shortNames.get(id) ?? data.people.find((p) => p.id === id)?.name ?? id;
  const personFullName = (id: string) => {
    const found = data.people.find((p) => p.id === id);
    return found ? composeFullName(found) : id;
  };
  const groupName = (id: string) =>
    data.groups.find((g) => g.id === id)?.name ?? id;
  const page = nav.find((n) => n.id === route.page) ?? nav[0];
  const pageTabs = tabsFor(page);
  const tab =
    pageTabs.find((x) => x[0] === route.tab)?.[0] ?? pageTabs[0]?.[0] ?? "";
  const today = isRealMode ? householdDate(data.systemSettings.timeZone) : demoToday;
  const open = data.periods.find((p) => p.id === period)?.status === "open";
  const navigate = (p: string, s = "", category?: string) => {
    if (
      p === "settings" &&
      (!canAccessSettings || (s === "system" && !isAdmin))
    )
      return;
    location.hash =
      "/" +
      p +
      (s ? "/" + s : "") +
      (category !== undefined
        ? "/category/" + encodeURIComponent(category)
        : "");
    setRoute({ page: p, tab: s, category });
    setMore(false);
    setExpanded([]);
    setSidebarExpanded([]);
    setNewOpen(false);
    setQuery("");
    setFilter("all");
    setHistoryType("");
    setHistoryActor("");
    setHistoryCollection("");
    setExpenseFilters(emptyExpenseFilters);
    setExpenseColumn("");
    setExpenseSort(defaultExpenseSort);
    setExpenseDrawerOpen(false);
    setHistoryDrawerOpen(false);
    setTemplateStatus("all");
    setTemplateGroup("");
    setTemplateDrawerOpen(false);
    setLoanStatus("all");
    setLoanDrawerOpen(false);
    setHeaderCompact(false);
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    const listener = () => {
      setRoute(getRoute());
      setSidebarExpanded([]);
      setExpanded([]);
      setExpenseColumn("");
    };
    window.addEventListener("hashchange", listener);
    return () => window.removeEventListener("hashchange", listener);
  }, []);
  useEffect(() => {
    const apply = () => {
      applyThemeToDocument(data.preferences.theme);
      document.documentElement.style.setProperty(
        "--accent",
        readableAccent(data.preferences.accent),
      );
      document.documentElement.lang = data.preferences.language;
      if (isRealMode) {
        writeStoredTheme(data.preferences.theme);
        writeStoredLanguage(data.preferences.language);
      }
    };
    apply();
    const m = matchMedia("(prefers-color-scheme: dark)");
    m.addEventListener("change", apply);
    return () => m.removeEventListener("change", apply);
  }, [data.preferences, isRealMode]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  const pendingSave = useRef(false);
  const canReloadApplication = () =>
    !editorDirty.current && !pendingSave.current && !document.querySelector('[role="dialog"], form');
  const unconfirmedSave = useRef<{ signature: string; key: string } | undefined>(undefined);
  const [saveCheck, setSaveCheck] = useState(0);
  /** This page gives up on an identity: find out whether it was recorded (PD-21). */
  const giveUpOn = (key: string) => {
    realClient?.http.operations.release(key);
    setSaveCheck((n) => n + 1);
  };
  /**
   * The server refused a save made from stale values. Keeps the draft, loads the
   * latest authorized version and, for an edit in a form, opens the comparison.
   */
  const loadLatestAfterConflict = async (c: Command, fromForm: boolean) => {
    try {
      const latest = await onReloadWorkspace!(period);
      setData(latest.data);
      const collection = c.type === "save"
        ? conflictCollections.find((name) => name === c.collection)
        : undefined;
      if (fromForm && formOpen.current && c.type === "save" && collection) {
        const draft = c.item as { id: string; cancelled?: boolean };
        const find = (source: Data) =>
          (source[collection] as { id: string; cancelled?: boolean }[]).find((row) => row.id === draft.id);
        const base = find(data);
        // Cancelling is an action, not a draft to compare.
        if (base && Boolean(base.cancelled) === Boolean(draft.cancelled)) {
          const theirs = find(latest.data);
          setConflict({
            collection,
            draft,
            latest: theirs,
            rows: theirs ? conflictRows(base, draft, theirs, conflictFields(collection, latest.data)) : [],
          });
          setSaveError(errorMessage(new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "" }), t));
          return;
        }
        if (base) setModal(null);
      }
      setToast(t("Noen andre har endret dette. Gjeldende verdier er lastet inn; prøv igjen.",
        "Someone else changed this. The current values are loaded; try again."));
    } catch {
      const message = t("Kunne ikke hente siste versjon. Utkastet er beholdt; prøv å lagre igjen.",
        "Could not load the latest version. Your draft is kept; try saving again.");
      setToast(message);
      setSaveError(message);
    }
  };
  /** One save against the server: one at a time, the same identity until answered, then a fresh read. */
  const submit = (
    signature: string,
    send: (key: string) => Promise<void>,
    close: boolean,
    targetPeriod: string,
    onConflict?: () => Promise<void>,
  ) => {
    if (!onReloadWorkspace || pendingSave.current) return false;
    pendingSave.current = true;
    let accepted = false;
    const prior = unconfirmedSave.current;
    const key = prior?.signature === signature ? prior.key : randomIdempotencyKey();
    // A different save replaces one that never got an answer; that one is not retried.
    if (prior && prior.key !== key) giveUpOn(prior.key);
    unconfirmedSave.current = { signature, key };
    void send(key)
      .then(async () => {
        accepted = true;
        unconfirmedSave.current = undefined;
        if (close) setModal(null);
        const refreshed = await onReloadWorkspace(targetPeriod);
        setData(refreshed.data);
        setPeriodState(refreshed.activePeriodKey);
        setToast(t("Endring lagret", "Changes saved"));
      })
      .catch(async (err) => {
        // A refused session says nothing about an earlier step of the same save, so its identity is kept.
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && !isSessionLost(err)) {
          unconfirmedSave.current = undefined;
          if (!accepted) giveUpOn(key);
        }
        if (!accepted && onConflict && err instanceof ApiError && err.code === "VERSION_CONFLICT") {
          await onConflict();
          return;
        }
        // The sign-in screen covers the form, which is kept; nothing is sent again by itself.
        if (isSessionLost(err)) return;
        setToast(accepted ? t("Endringen er lagret. Last inn siden på nytt for å se den.", "Change saved. Reload to see it.")
          : errorMessage(err, t));
        if (!accepted) {
          setSaveError(errorMessage(err, t));
          askForReauth(err);
        }
      })
      .finally(() => { pendingSave.current = false; });
    return true;
  };
  const run = (c: Command, close = true) => {
    if (isRealMode && realClient && realMeta && onReloadWorkspace) {
      // UI-generated IDs can change between clicks even though the draft did not, so a new record
      // or payment is identified by its content. A retry then reaches the server as the same operation.
      const signature = JSON.stringify(c.type !== "save" ? c : { ...c, item: {
        ...c.item,
        id: (data[c.collection] as Array<{ id: string }>).some((row) => row.id === c.item.id) ? c.item.id : undefined,
        payments: c.collection === "expenses" ? c.item.payments.map((payment) => ({ ...payment, id: undefined })) : undefined,
      } });
      return submit(
        signature,
        (key) => realClient.executeCommand(c, data, realMeta, period, key),
        close,
        c.type === "open" ? c.period : period,
        () => loadLatestAfterConflict(c, close),
      );
    }
    try {
      setData(api.execute(c));
      if (close) setModal(null);
      setToast(t("Endring lagret", "Changes saved"));
      return true;
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  const prefs = (value: Partial<Preferences>) =>
    run(
      { type: "preferences", value: { ...data.preferences, ...value } },
      false,
    );
  const systemPrefs = (value: Partial<SystemSettings>) =>
    run(
      { type: "systemSettings", value: { ...data.systemSettings, ...value } },
      false,
    );
  const groups =
    scope === "mine"
      ? data.groups
          .filter((g) => g.members.includes(currentParticipantId))
          .map((g) => g.id)
      : scope === "all"
        ? data.groups
            .filter(
              (g) => !g.private || g.members.includes(currentParticipantId),
            )
            .map((g) => g.id)
        : [scope];
  const matchesCategory = (e: Expense, id: string) =>
    !e.cancelled &&
    (id
      ? e.category === id
      : !data.categories.some((category) => category.id === e.category));
  const visibleExpenses = data.expenses.filter(
    (e) => e.period === period && groups.includes(e.group),
  );
  const notifications = visibleExpenses
    .filter(
      (e) =>
        !e.cancelled &&
        (statusOf(e, today) === "overdue" ||
          (e.due >= today && (e.amount === null || paidOf(e) < e.amount)) ||
          (e.due < today && statusOf(e, today) === "partial")),
    )
    .sort((a, b) => a.due.localeCompare(b.due));
  const scoped = {
    ...data,
    expenses: data.expenses.filter((e) => groups.includes(e.group)),
    contributions: data.contributions.filter((c) => groups.includes(c.group)),
  };
  const summary = periodSummary(scoped, period);
  const activeSharedGroupId =
    scope !== "mine" && scope !== "all" ? scope : defaultSharedGroupId;
  // Each shared group has its own balance, and nothing is set off between groups. A view that
  // covers several shows them all; it never lets the first one speak for the rest.
  const coveredGroupIds = data.groups.filter((g) => !g.private && groups.includes(g.id)).map((g) => g.id);
  const standings = (scope !== "mine" && scope !== "all" ? [scope]
    : coveredGroupIds.length > 0 ? coveredGroupIds : [defaultSharedGroupId]
  ).map((groupId) => {
    if (isRealMode) {
      // Real mode shows only server figures; a missing reconciliation is stated, never estimated here.
      const rec = realMeta?.reconciliationByGroup[groupId];
      const mine = rec?.participants.find((p) => p.participantId === currentParticipantId);
      return {
        groupId,
        unavailable: !rec,
        debts: rec?.peerDebts ?? [],
        credits: rec?.credits ?? [],
        balances: (rec?.participants ?? []).map((p) => [p.participantId, p.closingBalanceMinor] as const),
        myBalance: mine?.closingBalanceMinor ?? 0,
        myFunded: mine?.contributionsMinor ?? 0,
      };
    }
    const illustrative = periodSummary(data, period, groupId);
    return {
      groupId,
      unavailable: false,
      debts: illustrativeDebts(illustrative.balances)
        .map((d) => ({
          ...d,
          amount: Math.max(0, d.amount - data.settlements
            .filter((s) => s.period === period && s.from === d.from && s.to === d.to && s.group === groupId && s.approved)
            .reduce((sum, s) => sum + s.amount, 0)),
        }))
        .filter((d) => d.amount > 0),
      credits: [],
      balances: Object.entries(illustrative.balances),
      myBalance: illustrative.balances[currentParticipantId] ?? 0,
      myFunded: illustrative.funded[currentParticipantId] ?? 0,
    };
  });
  type Standing = (typeof standings)[number];
  const severalStandings = standings.length > 1;
  /** One group without an answer leaves every total across groups unknown. */
  const reconciliationUnavailable = standings.some((s) => s.unavailable);
  const debts = standings.flatMap((standing) => standing.debts.map((d) => ({ ...d, standing })));
  const opts = (list: { id: string; name: string }[]) =>
    list.map((x) => ({ value: x.id, label: x.name }));
  const openMonth = data.periods.find((p) => p.status === "open")?.id;
  /** A later month waits, read-only, while the one before it is reopened. */
  const waiting = isRealMode && openMonth !== undefined && period > openMonth;
  const reopened = openMonth !== undefined && data.periods.some((p) => p.id > openMonth);
  const lastClosedMonth = data.periods.filter((p) => p.status === "closed" && !(openMonth && p.id > openMonth)).map((p) => p.id).sort().at(-1);
  const canReopen = !reopened && period === lastClosedMonth;
  const latestMonth = data.periods.map((p) => p.id).sort().at(-1) ?? period;
  /** Something new is billed from the open month, or from one that is still to come. */
  const startMonths = Array.from({ length: 13 }).reduce<string[]>(
    (months) => [...months, months.length ? nextPeriod(months.at(-1)!) : openMonth ?? nextPeriod(latestMonth)], [])
    .map((value) => ({ value, label: formatPeriodLabel(value, en, "long") }));
  /** People money in the group can concern; `also` adds a former member with an old debt. */
  const groupPeople = (groupId: string, ...also: string[]) => {
    const members = data.groups.find((g) => g.id === groupId)?.members ?? [];
    const known = data.people.filter((p) => also.includes(p.id) || (p.active && members.includes(p.id)));
    return opts(isRealMode ? known : data.people.filter((p) => p.active));
  };
  const options = {
    group: opts(data.groups.filter((g) => groups.includes(g.id))),
    category: [
      { value: "", label: t("Ingen kategori", "No category") },
      ...opts(data.categories),
    ],
    vendor: [
      { value: "", label: t("Ingen leverandør", "No vendor") },
      ...opts(data.vendors),
    ],
    method: [
      { value: "", label: t("Ingen betalingsmåte", "No payment method") },
      ...opts(data.methods),
    ],
    rule: [
      { value: "", label: t("Standard for gruppe", "Group default") },
      ...data.rules.map((rule) => ({
        value: rule.id, label: rule.group ? `${rule.name} · ${data.groups.find((g) => g.id === rule.group)?.name ?? ""}` : rule.name,
      })),
    ],
    person: opts(data.people.filter((p) => p.active)),
  };
  const uiLocale: UiLocale = en ? "en" : "nb";
  const currencySymbol = data.systemSettings.currency;
  const moneyInput = (v: number | null) =>
    v === null ? "" : formatMoneyInputValue(v, uiLocale);
  function edit(
    title: string,
    fields: FormField[],
    initial: Record<string, unknown>,
    save: (form: Record<string, string | boolean>) => void,
    intro?: ReactNode,
    submitLabel?: string,
  ) {
    const restored = restoredDraft.current;
    setModal({
      title,
      layout: fields.length > 6 ? "full" : "form",
      body: (
        <Editor
          fields={fields}
          intro={intro}
          submitLabel={submitLabel}
          initial={Object.fromEntries(
            fields.map((f) => [
              f.key,
              f.type === "checkbox"
                ? Boolean(initial[f.key])
                : String(initial[f.key] ?? ""),
            ]),
          )}
          save={save}
          createVendor={(isRealMode ? realMeta?.canCreateVendor === true : isAdmin) ? async (name) => {
            if (isRealMode && realClient) {
              const vendor = await realClient.createVendor(name);
              setData(current => current.vendors.some(item => item.id === vendor.id)
                ? current : { ...current, vendors: [...current.vendors, vendor] });
              return vendor;
            }
            const vendor: RegistryItem = { id: uid(), name, description: "",
              artwork: { kind: "auto", value: "", color: "auto" } };
            setData(api.execute({ type: "save", collection: "vendors", item: vendor }));
            return vendor;
          } : undefined}
          close={closeEditor}
          onDirty={dirty => { editorDirty.current = dirty || restored; }}
          currency={currencySymbol}
          locale={uiLocale}
          t={t}
        />
      ),
    });
  }
  const val = (f: Record<string, string | boolean>, key: string) =>
    String(f[key] ?? "");
  const cent = (f: Record<string, string | boolean>, key: string) =>
    parseMoneyInput(val(f, key), uiLocale);
  const field = (
    key: string,
    label: string,
    type?: FormField["type"],
    options?: FormField["options"],
  ): FormField => ({ key, label, type, options });
  const pair = (name: string, ...fields: FormField[]): FormField[] =>
    fields.map((field) => ({ ...field, pair: name }));
  const actionContext: ActionContext = {
    t,
    today,
    minor: (text) => parseMoneyInput(text, uiLocale),
    asInput: (minor) => moneyInput(minor),
    decimal: (text) => parseDecimalInput(text, uiLocale),
    showDecimal: (value) => formatDecimalInputValue(value, uiLocale, { maximumFractionDigits: 2 }),
  };
  const [refusedActions, setRefusedActions] = useState(0);
  function openAction(action: FinancialAction) {
    edit(action.title, action.fields, action.initial, (form) => {
      const request: ActionRequest | string = action.build(form);
      if (typeof request === "string") setSaveError(request);
      else if (realClient) {
        submit(JSON.stringify(request), (key) => realClient.postAction(request.path, request.body, key, request.method).catch((err: unknown) => {
          // A refusal can mean that the list behind the form is out of date.
          if (err instanceof ApiError && err.status === 409) setRefusedActions((n) => n + 1);
          throw err;
        }), true, period);
      }
    }, action.intro && <p className="muted">{action.intro}</p>, action.submit);
  }
  const commonFields = [
    field("name", t("Navn", "Name")),
    field("group", t("Gruppe", "Group"), "select", options.group),
    field("category", t("Kategori", "Category"), "select", options.category),
    field("vendor", t("Leverandør", "Vendor"), "select", options.vendor),
    field(
      "method",
      t("Betalingsmåte", "Payment method"),
      "select",
      options.method,
    ),
    field("rule", t("Fordeling", "Allocation"), "select", options.rule),
  ];
  function editExpense(e?: Expense) {
    if (!open) {
      setToast(t("Perioden er lukket", "Period is closed"));
      return;
    }
    const def = e ?? {
      id: uid(),
      name: "",
      group: options.group[0]?.value ?? defaultSharedGroupId,
      category: null,
      vendor: data.vendors[0]?.id ?? "",
      method: data.methods[0]?.id ?? "",
      rule: isRealMode ? "" : data.rules[0]?.id ?? "",
      amount: null,
      expected: 0,
      due: period + "-20",
      period,
      description: "",
      auto: false,
      payments: [],
      lines: [],
    };
    // The principal of a loan bill reduces the debt, so its amount is stated in parts.
    const splitBill = def.loanParts;
    edit(
      t(e ? "Rediger utgift" : "Ny utgift", e ? "Edit expense" : "New expense"),
      [
        commonFields[0]!,
        ...pair("registers", commonFields[2]!, commonFields[3]!),
        ...(splitBill ? [
          ...pair("parts", field("loanPrincipal", t("Avdrag", "Principal"), "amount"), field("loanInterest", t("Renter", "Interest"), "amount")),
          field("loanFee", t("Gebyr", "Fee"), "amount"),
        ] : pair(
          "amounts",
          {
            ...field("amount", t("Endelig beløp", "Final amount"), "amount"),
            placeholder: t("Ukjent", "Unknown"),
          },
          {
            ...field("expected", t("Forventet beløp", "Expected amount"), "amount"),
            placeholder: formatMoneyInputValue(0, uiLocale),
            pairHelper: t(
              "Forventet beløp brukes frem til endelig beløp er registrert.",
              "The expected amount is used until the final amount is recorded.",
            ),
          },
        )),
        field("due", t("Forfall", "Due date"), "date"),
        commonFields[1]!,
        commonFields[5]!,
        commonFields[4]!,
        field("description", t("Beskrivelse", "Description"), "textarea"),
        field(
          "auto",
          isRealMode ? t("Merk automatisk som betalt", "Automatically mark as paid")
            : t("Automatisk betaling (demo)", "Automatic payment (demo)"),
          "checkbox",
        ),
        ...(isRealMode ? [field("responsiblePayerId", t("Ansvarlig betaler", "Responsible payer"), "select", [
          { value: "", label: t("Velg betaler", "Select payer") }, ...options.person,
        ])] : []),
      ],
      {
        ...def,
        amount: moneyInput(def.amount),
        expected: moneyInput(def.expected),
        ...(splitBill ? {
          loanPrincipal: moneyInput(splitBill.principal), loanInterest: moneyInput(splitBill.interest), loanFee: moneyInput(splitBill.fee),
        } : {}),
      },
      (f) => {
        const due = val(f, "due");
        if (!due.startsWith(period)) {
          setToast(
            t(
              "Forfall må være i valgt periode",
              "Due date must belong to selected period",
            ),
          );
          return;
        }
        const loanParts = splitBill && { principal: cent(f, "loanPrincipal"), interest: cent(f, "loanInterest"), fee: cent(f, "loanFee") };
        const total = loanParts && loanParts.principal + loanParts.interest + loanParts.fee;
        if (loanParts && !Object.values(loanParts).every((part) => Number.isSafeInteger(part) && part >= 0)) {
          setSaveError(t("Oppgi gyldige beløp.", "Enter valid amounts."));
          return;
        }
        run({
          type: "save",
          collection: "expenses",
          item: {
            ...def,
            loanParts,
            name: val(f, "name"),
            group: val(f, "group"),
            category: val(f, "category") || null,
            vendor: val(f, "vendor"),
            method: val(f, "method"),
            rule: val(f, "rule"),
            amount: total ?? (val(f, "amount") === "" ? null : cent(f, "amount")),
            expected: total === undefined ? cent(f, "expected") : def.expected,
            due,
            description: val(f, "description"),
            auto: Boolean(f.auto),
            responsiblePayerId: isRealMode && f.auto ? val(f, "responsiblePayerId") || null : null,
          },
        });
      },
    );
  }
  /** The open month a payment for this bill is booked in, when the bill's month is closed. */
  const bookingMonth = (e: Expense) =>
    isRealMode && data.periods.find((p) => p.id === e.period)?.status === "closed"
      ? data.periods.find((p) => p.status === "open")?.id
      : undefined;
  function addPayment(e?: Expense) {
    const bookIn = e ? bookingMonth(e) : undefined;
    if (!open && !bookIn) return;
    if (e && (e.cancelled || e.amount === null || e.amount === 0)) {
      setToast(
        t(
          "Utgiften har ikke et bekreftet betalingsbeløp",
          "Expense has no confirmed payable amount",
        ),
      );
      return;
    }
    if (!e) {
      const payable = visibleExpenses
        .filter(
          (e) => e.amount !== null && !e.cancelled && paidOf(e) < e.amount,
        )
        .sort((a, b) => a.due.localeCompare(b.due));
      setModal({
        title: t("Velg utgift", "Choose expense"),
        body: (
          <div className="expense-list">
            {payable.map((e) =>
              expenseRow(e, () => addPayment(e), "remaining"),
            )}
            {!payable.length &&
              empty(t("Ingen utgifter å betale", "No expenses to pay"))}
          </div>
        ),
      });
      return;
    }
    edit(
      t("Registrer betaling", "Record payment"),
      [
        field("amount", t("Beløp", "Amount"), "amount"),
        field("date", t("Betalingsdato", "Payment date"), "date"),
        field("payer", t("Betaler", "Payer"), "select", groupPeople(e.group)),
        ...(isRealMode ? [
          field("creditAsContribution", t("Registrer også som innbetaling", "Also record as a contribution"), "checkbox"),
          ...(e.loanLinked ? [field("loanPrincipal", t("Avdragsdel ved delbetaling", "Principal for a partial payment"), "amount")] : []),
        ] : []),
      ],
      {
        amount: moneyInput(Math.max(0, amountOf(e) - paidOf(e))),
        date: today,
        payer: currentParticipantId,
      },
      (f) => {
        if (cent(f, "amount") <= 0)
          return setToast(
            t("Beløpet må være positivt", "Amount must be positive"),
          );
        run({
          type: "save",
          collection: "expenses",
          item: {
            ...e,
            payments: [
              ...e.payments,
              {
                id: uid(),
                amount: cent(f, "amount"),
                date: val(f, "date"),
                payer: val(f, "payer"),
                creditAsContribution: isRealMode ? Boolean(f.creditAsContribution) : undefined,
                loanPrincipal: isRealMode && e.loanLinked && val(f, "loanPrincipal").trim()
                  ? cent(f, "loanPrincipal") : undefined,
                accountingPeriodKey: bookIn,
              },
            ],
          },
        });
      },
      <div className="payment-context">
        <ExpenseArtwork
          vendor={data.vendors.find((v) => v.id === e.vendor)}
          category={data.categories.find((c) => c.id === e.category)}
          name={e.name}
        />
        <div className="payment-context-name">
          <strong>{e.name}</strong>
          <small>{data.vendors.find((v) => v.id === e.vendor)?.name}</small>
        </div>
        <div className="payment-context-total">
          <small>{t("Gjenstår", "Remaining")}</small>
          <strong>{money(Math.max(0, amountOf(e) - paidOf(e)))}</strong>
        </div>
        {bookIn && (
          <p className="payment-context-note">
            {t("Bokføres i", "Booked in")} {formatPeriodLabel(bookIn, en, "long")}.{" "}
            {t("Regnskapet for den avsluttede måneden endres ikke.", "The closed month's statement is not changed.")}
          </p>
        )}
      </div>,
    );
  }
  function correctExpense(e: Expense) {
    if (!isRealMode || !realClient) return;
    // One key per dialog, so that retrying a lost response cannot post twice.
    const idempotencyKey = uid();
    edit(
      t("Korriger avsluttet måned", "Correct closed month"),
      [
        field("direction", t("Endring", "Change"), "select", [
          { value: "increase", label: t("Økning", "Increase") },
          { value: "decrease", label: t("Reduksjon", "Decrease") },
        ]),
        field("amount", t("Beløp", "Amount"), "amount"),
        field("description", t("Beskrivelse", "Description")),
        field("reason", t("Begrunnelse", "Reason")),
      ],
      { direction: "increase", amount: "", description: "", reason: "" },
      (f) => {
        const amount = cent(f, "amount");
        const description = val(f, "description").trim();
        const reason = val(f, "reason").trim();
        if (!(amount > 0) || description.length < 2 || reason.length < 5) {
          setToast(t("Oppgi beløp, beskrivelse og begrunnelse (min. 5 tegn)", "Enter an amount, description and reason (min. 5 characters)"));
          return;
        }
        void realClient
          .createExpenseCorrection(e.period, {
            expenseId: e.id, description, reason, idempotencyKey,
            deltaMinor: f.direction === "decrease" ? -amount : amount,
          })
          .then(async ({ appliedToPeriod }) => {
            await onReloadWorkspace?.(period);
            setModal(null);
            setToast(t("Korreksjon registrert", "Correction recorded") +
              (appliedToPeriod ? " · " + formatPeriodLabel(appliedToPeriod, en, "long") : ""));
          })
          .catch((err) => fail(err));
      },
      <p className="muted">{t(
        "Den avsluttede måneden endres ikke. Differansen føres i den åpne måneden.",
        "The closed month is not changed. The difference is applied to the open month.",
      )}</p>,
    );
  }
  function detail(e: Expense, layout?: "center") {
    let shares: Record<string, number> = {};
    try {
      shares = expenseShares(e, data);
    } catch {
      /* unresolved */
    }
    setModal({
      title: e.name,
      layout,
      body: (
        <div className="stack">
          <div className="detail-total">
            <Status expense={e} />
            <h2>{money(amountOf(e))}</h2>
          </div>
          <Line label={t("Betalt", "Paid")} value={money(paidOf(e))} />
          <Line
            label={t("Gjenstår", "Remaining")}
            value={money(Math.max(0, amountOf(e) - paidOf(e)))}
          />
          <Line label={t("Forfall", "Due")} value={displayDate(e.due)} />
          <Line
            label={t("Betalingsmåte", "Payment method")}
            value={
              <ArtworkItem
                item={data.methods.find((x) => x.id === e.method)}
                showName
              />
            }
          />
          <h3>{t("Fordeling", "Allocation")}</h3>
          {e.recovered && (
            <p className="muted">
              {t("Gjelder", "Belongs to")} {formatPeriodLabel(e.recovered.period, en, "long")}.{" "}
              {e.recovered.basis === "HISTORICAL"
                ? t("Fordelt etter regelen som gjaldt da.", "Shared by the rule in force then.")
                : t("Fordelingen er valgt manuelt.", "The shares were chosen by hand.")}
            </p>
          )}
          {Object.entries(shares).map(([id, a]) => (
            <Line key={id} label={person(id)} value={money(a)} />
          ))}
          <h3>{t("Betalingshistorikk", "Payment history")}</h3>
          {e.payments.length === 0 && (
            <p className="muted">{t("Ingen betalinger", "No payments")}</p>
          )}
          {e.payments.map((p) => (
            <div className="row" key={p.id}>
              <div>
                <strong>{money(p.amount)}</strong>
                <div className="muted">
                  {displayDate(p.date)} · {person(p.payer)}{" "}
                  {p.reversed && t("· Reversert", "· Reversed")}
                  {p.correctedAmount !== undefined &&
                    `· ${t("Korrigert til", "Corrected to")} ${money(p.correctedAmount)}`}
                  {p.accountingPeriodKey !== undefined &&
                    ` · ${t("Bokført i", "Booked in")} ${formatPeriodLabel(p.accountingPeriodKey, en, "long")}`}
                </div>
              </div>
              {isRealMode && realClient && !p.reversed && (
                <Button
                  onClick={() => {
                    setModal(null);
                    setCorrecting({ period: e.period, transactionId: p.id });
                  }}
                >
                  <Pencil size={16} />
                  {t("Korriger betaling", "Correct payment")}
                </Button>
              )}
              {!p.reversed && (p.accountingPeriodKey
                ? data.periods.find((m) => m.id === p.accountingPeriodKey)?.status === "open"
                : open) && (
                <Button
                  tone="danger"
                  onClick={() => {
                    if (confirm(t("Reverser betaling?", "Reverse payment?")))
                      run({
                        type: "save",
                        collection: "expenses",
                        item: {
                          ...e,
                          payments: e.payments.map((x) =>
                            x.id === p.id ? { ...x, reversed: true } : x,
                          ),
                        },
                      });
                  }}
                >
                  <History size={16} />
                  {t("Reverser", "Reverse")}
                </Button>
              )}
            </div>
          ))}
          {e.description && <p>{e.description}</p>}
        </div>
      ),
      footer: (
        <>
          {isRealMode && isAdmin && realClient && !e.cancelled &&
            data.periods.find((p) => p.id === e.period)?.status === "closed" && (
              <Button onClick={() => correctExpense(e)}>
                <Pencil size={17} />
                {t("Korriger", "Correct")}
              </Button>
            )}
          {bookingMonth(e) && !e.cancelled && e.amount !== null && paidOf(e) < e.amount && (
            <Button tone="primary" onClick={() => addPayment(e)}>
              <Check size={17} />
              {t("Registrer betaling", "Record payment")}
            </Button>
          )}
          {open && !bookingMonth(e) && (
            <>
              <Button
                tone="primary"
                disabled={e.cancelled || e.amount === null || e.amount === 0}
                onClick={() => addPayment(e)}
              >
                <Check size={17} />
                {t("Betal", "Pay")}
              </Button>
              <Button onClick={() => editExpense(e)}>
                <Pencil size={17} />
                {t("Rediger", "Edit")}
              </Button>
              <ExpenseActions label={t("Flere handlinger", "More actions")}>
                <Button
                  onClick={() =>
                    editExpense({
                      ...e,
                      id: uid(),
                      name: e.name + " – " + t("kopi", "copy"),
                      payments: [],
                      cancelled: false,
                      loanLinked: undefined,
                      loanParts: undefined,
                      frozenShares: undefined,
                    })
                  }
                >
                  <Icons.Copy size={17} />
                  {t("Dupliser", "Duplicate")}
                </Button>
                <Button
                  onClick={() =>
                    editTemplate({
                      id: uid(),
                      name: e.name,
                      group: e.group,
                      category: e.category,
                      vendor: e.vendor,
                      method: e.method,
                      rule: e.rule,
                      amount: amountOf(e),
                      day: Number(e.due.slice(-2)),
                      interval: 1,
                      active: true,
                      description: e.description,
                      subscription: false,
                      renewal: e.due,
                    })
                  }
                >
                  <Icons.FilePlus size={17} />
                  {t("Lag mal", "Create template")}
                </Button>
                <Button
                  tone="danger"
                  onClick={() => {
                    if (confirm(t("Kanseller utgiften?", "Cancel expense?")))
                      run({
                        type: "save",
                        collection: "expenses",
                        item: { ...e, cancelled: true },
                      });
                  }}
                >
                  <Icons.Ban size={17} />
                  {t("Kanseller", "Cancel")}
                </Button>
              </ExpenseActions>
            </>
          )}
        </>
      ),
    });
  }
  function Status({ expense: e }: { expense: Expense }) {
    const status = statusOf(e, today);
    const labels = statusLabels[status]!;
    return (
      <Chip
        tone={
          status === "paid"
            ? "success"
            : status === "overdue"
              ? "danger"
              : ["partial", "expected", "overpaid"].includes(status)
                ? "warning"
                : "neutral"
        }
      >
        {status === "paid" && <Check size={13} />} {labels[en ? 1 : 0]}
      </Chip>
    );
  }
  const startField = (label: string): FormField => ({
    ...field("start", label, "select", startMonths),
    helper: t("Den åpne måneden får regningen med en gang. Avsluttede måneder endres ikke.",
      "The open month gets its bill at once. Closed months are not changed."),
  });
  function editTemplate(existing?: Template, subscription = false) {
    const a = existing ?? {
      id: uid(),
      name: "",
      group: options.group[0]?.value ?? defaultSharedGroupId,
      category: null,
      vendor: data.vendors[0]?.id ?? "",
      method: data.methods[0]?.id ?? "",
      rule: data.rules[0]?.id ?? "",
      amount: 0,
      day: 1,
      interval: 1,
      active: true,
      description: "",
      subscription,
      renewal: today,
    };
    const creating = !data.templates.some((row) => row.id === a.id);
    // The server keeps the group and the interval of a template it has billed from.
    const fixed = isRealMode && !creating;
    edit(
      t("Utgiftsmal", "Expense template"),
      [
        ...(fixed ? commonFields.filter((entry) => entry.key !== "group") : commonFields),
        field("amount", t("Beløp", "Amount"), "amount"),
        ...(creating ? [startField(t("Første måned", "First month"))] : []),
        ...(fixed ? [field("day", t("Forfallsdag", "Due day"), "number")] : pair(
          "recurrence",
          field("day", t("Forfallsdag", "Due day"), "number"),
          field(
            "interval",
            t("Intervall i måneder", "Interval in months"),
            "number",
          ),
        )),
        ...(a.subscription || !isRealMode ? [field("renewal", t("Fornyelse", "Renewal"), "date")] : []),
        field("description", t("Beskrivelse", "Description"), "textarea"),
        field("active", t("Aktiv", "Active"), "checkbox"),
      ],
      {
        ...a,
        amount: moneyInput(a.amount),
        day: String(a.day),
        interval: String(a.interval),
        start: startMonths[0]!.value,
      },
      (f) => {
        const day = Number(f.day),
          interval = fixed ? a.interval : Number(f.interval);
        if (
          !Number.isInteger(day) ||
          !Number.isInteger(interval) ||
          day < 1 ||
          day > 31 ||
          interval < 1
        )
          return setToast(
            t("Ugyldig intervall eller dag", "Invalid interval or day"),
          );
        run({
          type: "save",
          collection: "templates",
          item: {
            ...a,
            name: val(f, "name"),
            group: fixed ? a.group : val(f, "group"),
            category: val(f, "category") || null,
            vendor: val(f, "vendor"),
            method: val(f, "method"),
            rule: val(f, "rule"),
            amount: cent(f, "amount"),
            day,
            interval,
            start: creating ? val(f, "start") : undefined,
            renewal: "renewal" in f ? val(f, "renewal") : a.renewal,
            description: val(f, "description"),
            active: Boolean(f.active),
          },
        });
      },
    );
  }
  function addContribution(existing?: Contribution) {
    if (!open) return;
    const a = existing ?? {
      id: uid(),
      person: currentParticipantId,
      group:
        data.groups.find((g) => groups.includes(g.id) && !g.private)?.id ??
        defaultSharedGroupId,
      period,
      amount: 0,
      date: today,
      description: "",
    };
    edit(
      t("Registrer innbetaling", "Record contribution"),
      [
        field("person", t("Deltaker", "Participant"), "select", options.person),
        field(
          "group",
          t("Gruppe", "Group"),
          "select",
          opts(data.groups.filter((g) => !g.private)),
        ),
        field("amount", t("Beløp", "Amount"), "amount"),
        field("date", t("Dato", "Date"), "date"),
        field("description", t("Kommentar", "Comment"), "textarea"),
      ],
      { ...a, amount: moneyInput(a.amount) },
      (f) => {
        if (cent(f, "amount") <= 0)
          return setToast(
            t("Beløpet må være positivt", "Amount must be positive"),
          );
        run({
          type: "save",
          collection: "contributions",
          item: {
            ...a,
            person: val(f, "person"),
            group: val(f, "group"),
            amount: cent(f, "amount"),
            date: val(f, "date"),
            description: val(f, "description"),
          },
        });
      },
    );
  }
  const creditLines = (standing: Standing) => standing.credits.map((c) => (
    <Line key={standing.groupId + c.person + c.with} label={`${person(c.person)} ${t("har til gode hos", "has a credit with")} ${person(c.with)}`} value={money(c.amount)} />
  ));
  /** Paying more than is owed is allowed, but only after seeing the credit it leaves (PD-IPA-06). */
  const acceptCredit = ({ unavailable, debts, credits }: Standing, from: string, to: string, amount: number) => {
    if (unavailable || !isRealMode) return true;
    const owed = debts.filter((d) => d.from === from && d.to === to).reduce((sum, d) => sum + d.amount, 0) +
      credits.filter((c) => c.person === to && c.with === from).reduce((sum, c) => sum + c.amount, 0);
    const before = credits.filter((c) => c.person === from && c.with === to).reduce((sum, c) => sum + c.amount, 0);
    if (amount <= owed) return true;
    return confirm(t(
      `${person(from)} skylder ${person(to)} ${money(owed)}. Med ${money(amount)} blir gjelden 0, og ${person(from)} får ${money(before + amount - owed)} til gode hos ${person(to)}. Registrere oppgjøret?`,
      `${person(from)} owes ${person(to)} ${money(owed)}. With ${money(amount)} the debt becomes 0, and ${person(from)} has a credit of ${money(before + amount - owed)} with ${person(to)}. Record the settlement?`,
    ));
  };
  function addSettlement(
    standing: Standing,
    from = data.people.find((p) => p.id !== currentParticipantId)?.id ??
      currentParticipantId,
    to = currentParticipantId,
    amount = 0,
  ) {
    if (!open) return;
    const { groupId, debts, credits } = standing;
    const people = groupPeople(groupId, from, to, ...debts.flatMap((d) => [d.from, d.to]), ...credits.flatMap((c) => [c.person, c.with]));
    edit(
      t("Registrer oppgjør", "Record settlement") + (severalStandings ? ` · ${groupName(groupId)}` : ""),
      [
        ...pair(
          "people",
          field("from", t("Fra", "From"), "select", people),
          field("to", t("Til", "To"), "select", people),
        ),
        field("amount", t("Beløp", "Amount"), "amount"),
        field("date", t("Dato", "Date"), "date"),
        field("description", t("Kommentar", "Comment"), "textarea"),
      ],
      { from, to, amount: moneyInput(amount), date: today, description: "" },
      (f) => {
        if (f.from === f.to || cent(f, "amount") <= 0)
          return setToast(t("Ugyldig oppgjør", "Invalid settlement"));
        if (!acceptCredit(standing, val(f, "from"), val(f, "to"), cent(f, "amount"))) return;
        run({
          type: "save",
          collection: "settlements",
          item: {
            id: uid(),
            from: val(f, "from"),
            to: val(f, "to"),
            group: groupId,
            period,
            amount: cent(f, "amount"),
            date: val(f, "date"),
            description: val(f, "description"),
            approved: f.to === currentParticipantId,
          },
        });
      },
      isRealMode && (debts.length > 0 || credits.length > 0) ? (
        <div>
          {debts.map((d) => <Line key={d.from + d.to} label={`${person(d.from)} ${t("skylder", "owes")} ${person(d.to)}`} value={money(d.amount)} />)}
          {creditLines(standing)}
        </div>
      ) : undefined,
    );
  }
  function editSalary(p: Person) {
    const isOtherPerson = p.id !== currentParticipantId;
    const requiresMemberConfirmation = isOtherPerson && p.role !== "Participant";
    const persistSalary = (
      salaryMinor: number,
      taxPercent: number,
      opts?: { adminConfirmed?: boolean; reason?: string },
    ) => {
      if (isRealMode && realClient && isOtherPerson) {
        void realClient
          .saveParticipantSalary(p.id, {
            validFrom: `${period}-01`,
            salaryMinor,
            taxPercent,
            adminConfirmed: opts?.adminConfirmed,
            reason: opts?.reason,
          })
          .then(async () => {
            await onReloadWorkspace?.(period);
            setModal(null);
            setToast(
              requiresMemberConfirmation
                ? t(
                    "Lønn oppdatert, loggført og varsel sendt",
                    "Salary updated, logged and notification sent",
                  )
                : t("Lønn oppdatert", "Salary updated"),
            );
          })
          .catch((err) =>
            fail(err),
          );
        return;
      }
      run({
        type: "save",
        collection: "people",
        item: { ...p, salary: salaryMinor, tax: taxPercent },
      });
      if (requiresMemberConfirmation) {
        setToast(
          t(
            "Lønn oppdatert, loggført og varsel sendt",
            "Salary updated, logged and notification sent",
          ),
        );
      }
    };

    const isEditingExisting = p.salary > 0 || p.tax > 0;
    const targetFullName = composeFullName(p);
    const salaryTitle = isOtherPerson
      ? isEditingExisting
        ? t(`Rediger lønn · ${targetFullName}`, `Edit salary · ${targetFullName}`)
        : t(`Definer lønn · ${targetFullName}`, `Set salary · ${targetFullName}`)
      : isEditingExisting
        ? t("Rediger lønn", "Edit salary")
        : t("Registrer lønn", "Register salary");

    setModal({
      title: salaryTitle,
      layout: "form",
      size: "md",
      body: (
        <SalaryModal
          person={p}
          currency={currencySymbol}
          locale={uiLocale}
          money={money}
          t={t}
          onClose={() => setModal(null)}
          onSave={(salaryMinor, taxNum) => {
            if (requiresMemberConfirmation) {
              edit(
                t("Bekreft lønnsendring for medlem", "Confirm member salary change"),
                [
                  field(
                    "reason",
                    t("Begrunnelse (valgfritt)", "Reason (optional)"),
                  ),
                ],
                { reason: "" },
                (confirmForm) => {
                  persistSalary(salaryMinor, taxNum, {
                    adminConfirmed: true,
                    reason: val(confirmForm, "reason").trim() || undefined,
                  });
                },
                <div className="confirm-callout" role="alert">
                  <strong>
                    {t(
                      `Du er i ferd med å endre lønn for ${targetFullName} (${roleLabel(p.role)}).`,
                      `You are about to change salary for ${targetFullName} (${roleLabel(p.role)}).`,
                    )}
                  </strong>
                  <p className="muted">
                    {t(
                      `Ny brutto årslønn: ${money(salaryMinor)} · Skatt: ${formatDecimalInputValue(taxNum, uiLocale)} %. Endringen blir loggført i endringsloggen, og brukeren vil få et varsel om at en administrator har endret lønnen.`,
                      `New gross annual salary: ${money(salaryMinor)} · Tax: ${formatDecimalInputValue(taxNum, uiLocale)}%. This change will be recorded in the audit log, and the user will be notified that an administrator changed their salary.`,
                    )}
                  </p>
                </div>,
                t("Bekreft og lagre", "Confirm and save"),
              );
              return;
            }
            persistSalary(salaryMinor, taxNum);
          }}
        />
      ),
    });
  }
  function editRule(r?: Rule) {
    const a = r ?? { id: uid(), name: "", mode: "equal", shares: {} };
    const revising = isRealMode && Boolean(r);
    const isPercentMode = a.mode === "percent";
    const scopes = realMeta?.ruleScopes;
    const scopeOptions = [
      ...(scopes?.household ? [{ value: "", label: t("Hele husholdningen", "The whole household") }] : []),
      ...opts(data.groups.filter((g) => scopes?.groupIds.includes(g.id))),
    ];
    edit(
      t("Fordelingsregel", "Allocation rule"),
      [
        ...(revising ? [field("effectiveFrom", t("Gjelder fra", "Effective from"), "date")]
          : [field("name", t("Navn", "Name")),
            ...(isRealMode ? [field("group", t("Gjelder for", "Applies to"), "select", scopeOptions)] : [])]),
        field(
          "mode",
          t("Metode", "Method"),
          "select",
          [
            ["income", t("Inntektsbasert", "Income based")],
            ["equal", t("Lik fordeling", "Equal")],
            ["percent", t("Prosent", "Percentage")],
            ["fixed", t("Faste beløp (øre)", "Fixed amounts (minor units)")],
            ["weight", t("Vekt", "Weight")],
            ["single", t("Én deltaker", "Single participant")],
          ].map(([value, label]) => ({ value: value!, label: label! })),
        ),
        ...data.people
          .filter((p) => isRealMode ? p.active : p.salary > 0)
          .map((p) => ({
            ...field(
              p.id,
              person(p.id),
              isPercentMode ? "percent" : "number",
            ),
            min: 0,
            max: isPercentMode ? 100 : undefined,
          })),
      ],
      {
        name: a.name,
        effectiveFrom: today,
        group: scopeOptions.find((option) => option.value === defaultSharedGroupId)?.value ?? scopeOptions[0]?.value ?? "",
        mode: a.mode,
        ...Object.fromEntries(
          data.people.map((p) => [
            p.id,
            formatDecimalInputValue(a.shares[p.id] ?? 0, uiLocale, {
              maximumFractionDigits: 2,
              useGrouping: false,
            }),
          ]),
        ),
      },
      (f) =>
        run({
          type: "save",
          collection: "rules",
          item: {
            ...a,
            name: revising ? a.name : val(f, "name"),
            effectiveFrom: revising ? val(f, "effectiveFrom") : undefined,
            ...(isRealMode && !revising ? { group: val(f, "group") || undefined } : {}),
            mode: val(f, "mode") as Rule["mode"],
            shares: Object.fromEntries(
              data.people.map((p) => {
                const parsed = parseDecimalInput(String(f[p.id] ?? "0"), uiLocale);
                return [p.id, Number.isFinite(parsed) ? parsed : 0];
              }),
            ),
          },
        }),
    );
  }
  function editLoan(l?: Loan, creating = !l) {
    if (isRealMode && l && !creating) {
      edit(t("Rediger lån", "Edit loan"), [
        field("name", t("Navn", "Name")),
        field("lender", t("Långiver", "Lender"), "select", options.vendor),
      ], { ...l }, (f) => run({
        type: "save", collection: "loans", intent: "update",
        item: { ...l, name: val(f, "name"), lender: val(f, "lender") },
      }), <p className="muted">{t(
        "Saldo og lånevilkår endres med egne historikkførte handlinger.",
        "Balance and loan terms require separate, recorded operations.",
      )}</p>);
      return;
    }
    const a = l ?? {
      id: uid(),
      name: "",
      lender: options.vendor[0]?.value ?? "",
      group: options.group[0]?.value ?? defaultSharedGroupId,
      principal: 0,
      balance: 0,
      rate: 0,
      fee: 0,
      term: 0,
      months: 12,
      day: 15,
      rule: options.rule[0]?.value ?? "",
      debtRule: options.rule[0]?.value ?? "",
      type: "annuity",
      active: true,
    };
    edit(
      t("Lån", "Loan"),
      [
        field("name", t("Navn", "Name")),
        field("lender", t("Långiver", "Lender"), "select", options.vendor),
        field("group", t("Gruppe", "Group"), "select", options.group),
        ...(["principal", "balance", "term", "fee"] as const).map((k, i) => ({
          ...field(
            k,
            [
              t("Opprinnelig gjeld", "Original principal"),
              t("Restgjeld", "Outstanding balance"),
              t("Terminbeløp", "Installment"),
              t("Gebyr", "Fee"),
            ][i]!,
            "amount",
          ),
          pair: i < 2 ? "principal" : "installment",
        })),
        ...pair(
          "terms",
          {
            ...field("rate", t("Nominell rente", "Nominal rate"), "percent"),
            min: 0,
          },
          {
            ...field("months", t("Måneder", "Months"), "number"),
            min: 1,
            max: 1200,
            integerOnly: true,
          },
        ),
        {
          ...field("day", t("Forfallsdag", "Due day"), "number"),
          min: 1,
          max: 31,
          integerOnly: true,
        },
        ...(creating ? [startField(t("Første termin", "First installment"))] : []),
        field(
          "rule",
          t("Terminfordeling", "Installment rule"),
          "select",
          options.rule,
        ),
        field(
          "debtRule",
          t("Restgjeldfordeling", "Debt rule"),
          "select",
          options.rule,
        ),
      ],
      {
        ...a,
        principal: moneyInput(a.principal),
        balance: moneyInput(a.balance),
        term: moneyInput(a.term),
        fee: moneyInput(a.fee),
        rate: formatDecimalInputValue(a.rate, uiLocale, {
          maximumFractionDigits: 2,
          useGrouping: false,
        }),
        months: String(a.months),
        day: String(a.day),
        start: startMonths[0]!.value,
      },
      (f) =>
        run({
          type: "save",
          collection: "loans",
          intent: creating ? "create" : "update",
          item: {
            ...a,
            name: val(f, "name"),
            lender: val(f, "lender"),
            group: val(f, "group"),
            principal: cent(f, "principal"),
            balance: cent(f, "balance"),
            term: cent(f, "term"),
            fee: cent(f, "fee"),
            rate: parseDecimalInput(val(f, "rate"), uiLocale),
            months: Math.round(parseDecimalInput(val(f, "months"), uiLocale)),
            day: Math.round(parseDecimalInput(val(f, "day"), uiLocale)),
            start: creating ? val(f, "start") : undefined,
            rule: val(f, "rule"),
            debtRule: val(f, "debtRule"),
          },
        }),
    );
  }
  function editPrivate(
    l?: PrivateLoan,
    direction: PrivateLoan["direction"] = "lent",
  ) {
    const a = l ?? {
      id: uid(),
      name: "",
      counterparty: "",
      direction,
      balance: 0,
      original: 0,
      date: today,
      due: today,
    };
    edit(
      t("Privat lån", "Private loan"),
      [
        field("name", t("Navn", "Name")),
        field("counterparty", t("Motpart", "Counterparty")),
        field("direction", t("Type", "Type"), "select", [
          { value: "lent", label: t("Lånt bort", "Lent out") },
          { value: "borrowed", label: t("Lånt fra", "Borrowed") },
        ]),
        ...pair(
          "principal",
          field(
            "original",
            t("Opprinnelig beløp", "Original amount"),
            "amount",
          ),
          field("balance", t("Gjenværende", "Remaining"), "amount"),
        ),
        field("date", t("Dato", "Date"), "date"),
        field("due", t("Forfall", "Due"), "date"),
      ],
      {
        ...a,
        original: moneyInput(a.original),
        balance: moneyInput(a.balance),
      },
      (f) =>
        run({
          type: "save",
          collection: "privateLoans",
          item: {
            ...a,
            name: val(f, "name"),
            counterparty: val(f, "counterparty"),
            direction: val(f, "direction") as PrivateLoan["direction"],
            original: cent(f, "original"),
            balance: cent(f, "balance"),
            date: val(f, "date"),
            due: val(f, "due"),
          },
        }),
    );
  }
  function editCard(c?: CreditCard) {
    const a = c ?? {
      id: uid(),
      name: "",
      vendor: options.vendor[0]?.value ?? "",
      person: currentParticipantId,
      limit: 0,
      balance: 0,
      rate: 0,
      day: 1,
    };
    edit(
      t("Kredittkort", "Credit card"),
      [
        field("name", t("Navn", "Name")),
        field("vendor", t("Leverandør", "Vendor"), "select", options.vendor),
        ...(!isRealMode ? [field("person", t("Ansvarlig", "Owner"), "select", options.person)] : []),
        ...(isRealMode && c ? [field("limit", t("Kredittgrense", "Credit limit"), "amount")] : pair(
          "credit",
          field("limit", t("Kredittgrense", "Credit limit"), "amount"),
          field("balance", t("Videreført gjeld", "Carried debt"), "amount"),
        )),
        ...pair(
          "terms",
          {
            ...field("rate", t("Rente", "Interest"), "percent"),
            min: 0,
          },
          {
            ...field("day", t("Forfallsdag", "Due day"), "number"),
            min: 1,
            max: 31,
            integerOnly: true,
          },
        ),
      ],
      {
        ...a,
        limit: moneyInput(a.limit),
        balance: moneyInput(a.balance),
        rate: formatDecimalInputValue(a.rate, uiLocale, {
          maximumFractionDigits: 2,
          useGrouping: false,
        }),
        day: String(a.day),
      },
      (f) =>
        run({
          type: "save",
          collection: "cards",
          intent: c ? "update" : "create",
          item: {
            ...a,
            name: val(f, "name"),
            vendor: val(f, "vendor"),
            person: isRealMode ? a.person : val(f, "person"),
            limit: cent(f, "limit"),
            balance: isRealMode && c ? c.balance : cent(f, "balance"),
            rate: parseDecimalInput(val(f, "rate"), uiLocale),
            day: Math.round(parseDecimalInput(val(f, "day"), uiLocale)),
          },
        }),
    );
  }
  function editPerson(p?: Person) {
    if (p) {
      let participantMeta = realMeta;
      setModal({
        layout: "form",
        size: "md",
        title: t("Rediger bruker", "Edit user"),
        body: (
          <UserAccountModal
            person={p}
            people={data.people}
            isRealMode={isRealMode}
            isCurrentUser={p.id === currentParticipantId}
            actorTotpEnabled={Boolean(realMeta?.me.totpEnabled)}
            avatarSrc={
              p.id === profile?.id ? data.preferences.profileAvatar : undefined
            }
            realClient={realClient}
            roleLabel={roleLabel}
            t={t}
            onSavePersonal={async (updated) => {
              const command: Command = { type: "save", collection: "people", item: updated };
              if (realClient && participantMeta && onReloadWorkspace) {
                try {
                  await realClient.executeCommand(command, data, participantMeta, period);
                } catch (err) {
                  if (err instanceof ApiError && err.code === "VERSION_CONFLICT") {
                    await loadLatestAfterConflict(command, true);
                  }
                  throw err;
                }
                await onReloadWorkspace(period);
                setModal(null);
              } else {
                setData(api.execute(command));
                setModal(null);
              }
            }}
            onRefreshWorkspace={
              onReloadWorkspace
                ? async () => {
                    const loaded = await onReloadWorkspace(period);
                    participantMeta = loaded.meta;
                    setData(loaded.data);
                  }
                : undefined
            }
            onToast={(message) => setToast(message)}
            onClose={() => setModal(null)}
          />
        ),
      });
      return;
    }
    const a: Person = {
      id: uid(),
      name: "",
      firstName: "",
      middleName: "",
      lastName: "",
      hasAccount: false,
      accountStatus: "participant_only",
      role: "Participant",
      username: "",
      salary: 0,
      tax: 0,
      components: [],
      active: true,
    };
    edit(
      t("Ny deltaker", "New participant"),
      [
        field("firstName", t("Fornavn *", "First name *")),
        ...pair(
          "person-extra-names",
          field("middleName", t("Mellomnavn", "Middle name")),
          field("lastName", t("Etternavn", "Last name")),
        ),
        field(
          "role",
          t("Rolle", "Role"),
          "select",
          [
            "Administrator",
            "Member",
            "Viewer",
            "Group Manager",
            "Participant",
          ].map((value) => ({ value, label: roleLabel(value) })),
        ),
        field("active", t("Aktiv", "Active"), "checkbox"),
      ],
      {
        firstName: "",
        middleName: "",
        lastName: "",
        role: a.role,
        active: a.active,
      },
      (f) => {
        const firstName = val(f, "firstName").trim();
        const middleName = val(f, "middleName").trim();
        const lastName = val(f, "lastName").trim();
        if (!firstName) {
          setToast(t("Fornavn er påkrevd", "First name is required"));
          return;
        }
        run({
          type: "save",
          collection: "people",
          item: {
            ...a,
            firstName,
            middleName,
            lastName,
            name: firstName,
            role: val(f, "role"),
            active: Boolean(f.active),
          },
        });
      },
    );
  }
  function openAllocationPermissions(g: Group) {
    if (!realClient) return;
    setModal({
      layout: "form",
      size: "md",
      title: `${t("Fordeling i", "Allocation in")} ${g.name}`,
      body: (
        <AllocationPermissions client={realClient} groupId={g.id} onFail={fail} t={t}
          members={data.people.filter((p) => g.members.includes(p.id))} />
      ),
    });
  }
  /** With a person: what an administrator can ask of them. Without: requests and access that concern oneself. */
  function openPrivateAccess(person?: Person) {
    if (!realClient || !realMeta) return;
    setModal({
      size: "md",
      title: person
        ? `${t("Tilgang til privatøkonomien til", "Access to the private finances of")} ${composeFullName(person)}`
        : t("Tilgang til privatøkonomi", "Access to private finances"),
      body: (
        <TemporaryAccess client={realClient} me={realMeta.me} person={person} onFail={fail} t={t}
          date={(iso) => displayTimestamp(iso, data.systemSettings.timeZone)}
          onChanged={(message) => {
            setSaveError("");
            setToast(message);
            void onReloadWorkspace?.(period).catch(fail);
          }}
          onSetSalary={(id) => void onReloadWorkspace?.(period).then((loaded) => {
            const current = loaded.data.people.find((entry) => entry.id === id);
            if (current?.canSetSalary) editSalary(current);
            else openPrivateAccess(current);
          }).catch(fail)} />
      ),
    });
  }
  function editGroup(g?: Group) {
    const a = g ?? { id: uid(), name: "", members: [], private: false };
    setModal({
      layout: "form",
      size: "md",
      title: g
        ? t("Rediger økonomisk gruppe", "Edit economic group")
        : t("Ny økonomisk gruppe", "New economic group"),
      body: (
        <GroupEditor
          initial={a}
          people={data.people}
          currentParticipantId={currentParticipantId}
          profileAvatar={data.preferences.profileAvatar}
          roleLabel={roleLabel}
          t={t}
          onClose={() => setModal(null)}
          onSave={(group) => run({ type: "save", collection: "groups", item: group })}
        />
      ),
    });
  }
  function editRegistry(type: RegistryType, item?: RegistryItem) {
    const entityTitle =
      type === "categories"
        ? item
          ? t("Rediger kategori", "Edit category")
          : t("Ny kategori", "New category")
        : type === "vendors"
          ? item
            ? t("Rediger leverandør", "Edit vendor")
            : t("Ny leverandør", "New vendor")
          : item
            ? t("Rediger betalingsmetode", "Edit payment method")
            : t("Ny betalingsmetode", "New payment method");
    setModal({
      layout: "form",
      size: "lg",
      stableSize: true,
      title: entityTitle,
      body: (
        <IllustrationPicker
          registryType={type}
          initial={
            item ?? {
              id: uid(),
              name: "",
              description: "",
              artwork: { kind: "auto", value: "", color: "auto" },
            }
          }
          iconMap={iconMap}
          palette={palette}
          renderPreview={(previewItem) => (
            <ArtworkItem
              item={previewItem}
              category={type === "categories" ? previewItem : undefined}
              showName
            />
          )}
          t={t}
          onClose={() => setModal(null)}
          onSave={(saved) => run({ type: "save", collection: type, item: saved })}
        />
      ),
    });
  }
  const download = (
    name: string,
    content: string,
    type = "application/json",
  ) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  function closePeriod() {
    setClosePeriodOpen(true);
  }
  function reopenPeriodDialog() {
    if (!isRealMode || !realClient) return;
    edit(
      t("Gjenåpne periode", "Reopen period"),
      [
        field("password", t("Passord (bekreft identitet)", "Password (confirm identity)")),
        field("reason", t("Begrunnelse", "Reason")),
      ],
      { password: "", reason: "" },
      (f) => {
        const reason = val(f, "reason");
        if (reason.length < 3) {
          setToast(t("Oppgi en begrunnelse (min. 3 tegn)", "Enter a reason (min. 3 chars)"));
          return;
        }
        void realClient
          .reauthenticate(val(f, "password"))
          .then(() => realClient.reopenPeriod(period, reason))
          .then(async () => {
            await onReloadWorkspace?.(period);
            setModal(null);
            setToast(t("Periode gjenåpnet", "Period reopened"));
          })
          .catch((err) =>
            fail(err),
          );
      },
    );
  }
  function conflictFields(collection: ConflictCollection, source: Data): ConflictField[] {
    const named = (list: readonly { id: string; name: string }[]) => (value: unknown) =>
      list.find((row) => row.id === value)?.name ?? String(value ?? "");
    const amount = (value: unknown) =>
      typeof value === "number" ? money(value) : t("Ukjent", "Unknown");
    const yesNo = (value: unknown) => (value ? t("Ja", "Yes") : t("Nei", "No"));
    const date = (value: unknown) => (value ? displayDate(String(value)) : "");
    const text = (key: string, label: string): ConflictField => ({ key, label });
    const as = (key: string, label: string, format: (value: unknown) => string): ConflictField =>
      ({ key, label, format });
    const name = text("name", t("Navn", "Name"));
    const description = text("description", t("Beskrivelse", "Description"));
    const vendor = as("vendor", t("Leverandør", "Vendor"), named(source.vendors));
    const registers = [
      as("group", t("Gruppe", "Group"), named(source.groups)),
      as("category", t("Kategori", "Category"), named(source.categories)),
      vendor,
      as("method", t("Betalingsmåte", "Payment method"), named(source.methods)),
      as("rule", t("Fordeling", "Allocation"), (value) =>
        value ? named(source.rules)(value) : t("Standard for gruppe", "Group default")),
    ];
    const rate = as("rate", t("Rente", "Interest"), (value) =>
      formatDecimalInputValue(Number(value), uiLocale, { maximumFractionDigits: 2, useGrouping: false }));
    switch (collection) {
      case "expenses":
        return [
          name,
          ...registers,
          as("amount", t("Endelig beløp", "Final amount"), amount),
          as("expected", t("Forventet beløp", "Expected amount"), amount),
          as("due", t("Forfall", "Due date"), date),
          description,
          as("auto", t("Merk automatisk som betalt", "Automatically mark as paid"), yesNo),
          as("responsiblePayerId", t("Ansvarlig betaler", "Responsible payer"), named(source.people)),
        ];
      case "templates":
        return [
          name,
          ...registers,
          as("amount", t("Beløp", "Amount"), amount),
          text("day", t("Forfallsdag", "Due day")),
          text("interval", t("Intervall i måneder", "Interval in months")),
          as("renewal", t("Fornyelse", "Renewal"), date),
          description,
          as("active", t("Aktiv", "Active"), yesNo),
        ];
      case "loans":
        return [name, as("lender", t("Långiver", "Lender"), named(source.vendors))];
      case "cards":
        return [name, vendor, as("limit", t("Kredittgrense", "Credit limit"), amount), rate,
          text("day", t("Forfallsdag", "Due day"))];
      case "people":
        return [
          text("firstName", t("Fornavn", "First name")),
          text("middleName", t("Mellomnavn", "Middle name")),
          text("lastName", t("Etternavn", "Last name")),
          as("role", t("Rolle", "Role"), (value) => roleLabel(String(value))),
        ];
      case "groups":
        return [name, as("members", t("Medlemmer", "Members"), (value) =>
          (value as string[]).map(named(source.people)).sort().join(", "))];
      default:
        return [name, description, as("artwork", t("Symbol", "Artwork"), (value) => {
          const artwork = value as RegistryItem["artwork"];
          return [artwork.kind, artwork.value, artwork.color].filter(Boolean).join(" · ");
        })];
    }
  }
  /** Reopens the form on the latest record; nothing is saved until the user saves. */
  function resolveConflict(choices?: ConflictChoices) {
    if (!conflict?.latest) return;
    const { collection, latest, draft, rows } = conflict;
    const item = choices ? reapplyDraft(latest, draft, rows, choices) : latest;
    setConflict(undefined);
    restoredDraft.current = Boolean(choices);
    setDraftRevision((value) => value + 1);
    if (collection === "expenses") editExpense(item as Expense);
    else if (collection === "templates") editTemplate(item as Template);
    else if (collection === "loans") editLoan(item as Loan);
    else if (collection === "cards") editCard(item as CreditCard);
    else if (collection === "people") editPerson(item as Person);
    else if (collection === "groups") editGroup(item as Group);
    else editRegistry(collection, item as RegistryItem);
    if (restoredDraft.current) editorDirty.current = true;
    restoredDraft.current = false;
  }
  const head = (title: string, action?: ReactNode) => (
    <div className="section-head">
      <h2>{title}</h2>
      {action}
    </div>
  );
  const editButton = (fn: () => void) => (
    <Button className="icon-btn" aria-label={t("Rediger", "Edit")} onClick={fn}>
      <Pencil size={16} />
    </Button>
  );
  const empty = (label: string) => <p className="empty muted">{label}</p>;
  const newButton = (label: string, fn: () => void) => (
    <Button tone="primary" onClick={fn}>
      <Plus size={17} />
      {label}
    </Button>
  );
  function expenseRow(
    e: Expense,
    onClick: () => void,
    mode: "share" | "remaining" = "share",
    columns = false,
  ) {
    const category = data.categories.find((c) => c.id === e.category);
    const vendor = data.vendors.find((v) => v.id === e.vendor);
    const total = amountOf(e);
    const paid = paidOf(e);
    const remaining = Math.max(0, total - paid);
    let share = 0;
    if (mode === "share") {
      if (realMeta?.expenseServerShares[e.id]) {
        share = realMeta.expenseServerShares[e.id]![currentParticipantId] ?? 0;
      } else {
        try {
          share = expenseShares(e, data)[currentParticipantId] ?? 0;
        } catch {
          /* Missing allocation basis in demo. */
        }
      }
    }
    return (
      <button
        type="button"
        className={
          "expense-row" + (mode === "remaining" ? " expense-preview" : "")
        }
        key={e.id}
        style={columns ? expenseRowStyle : undefined}
        onClick={onClick}
      >
        <ExpenseArtwork vendor={vendor} category={category} name={e.name} />
        <div className="expense-name">
          <strong>{e.name}</strong>
          {vendor && (
            <span className="expense-vendor muted">{vendor.name}</span>
          )}
        </div>
        {columns ? (
          <>
            <div className="expense-date">
              <time dateTime={e.due}>{displayDate(e.due)}</time>
            </div>
            <Status expense={e} />
          </>
        ) : (
          <div className="expense-meta-row">
            <div className="expense-date">
              <span className="muted">{t("Forfall", "Due")}</span>
              <time dateTime={e.due}>{displayDate(e.due)}</time>
            </div>
            <Status expense={e} />
          </div>
        )}
        <div className="expense-amount">
          <strong>{money(mode === "share" ? total : remaining)}</strong>
          {mode === "share" ? (
            <small>
              {t("Min andel", "My share")}: {money(share)}
            </small>
          ) : e.amount === null ? (
            <small>{t("Estimert", "Estimated")}</small>
          ) : paid > 0 ? (
            <small>
              {t("Av", "Of")} {money(total)}
            </small>
          ) : null}
        </div>
        <ChevronRight size={17} />
      </button>
    );
  }
  const listExpenses = () => {
    const columns: { key: ExpenseSortKey; label: string }[] = [
      { key: "name", label: t("Utgift", "Expense") },
      { key: "due", label: t("Forfall", "Due") },
      { key: "status", label: t("Status", "Status") },
      { key: "amount", label: t("Beløp", "Amount") },
    ];
    const statusOptions = [
      { value: "all", label: t("Alle statuser", "All statuses") },
      ...Object.entries(statusLabels).map(([value, v]) => ({
        value,
        label: v[en ? 1 : 0],
      })),
    ];
    const collator = new Intl.Collator(en ? "en-GB" : "nb-NO", {
      numeric: true,
      sensitivity: "base",
    });
    const term = query.trim().toLocaleLowerCase();
    const from = parseFlexibleDateInput(expenseFilters.from);
    const to = parseFlexibleDateInput(expenseFilters.to);
    const min = expenseFilters.min.trim()
      ? parseMoneyInput(expenseFilters.min, uiLocale)
      : undefined;
    const max = expenseFilters.max.trim()
      ? parseMoneyInput(expenseFilters.max, uiLocale)
      : undefined;
    const invalid = !!(
      (expenseFilters.from && !from) ||
      (expenseFilters.to && !to) ||
      (from && to && from > to) ||
      (min !== undefined && !Number.isFinite(min)) ||
      (max !== undefined && !Number.isFinite(max)) ||
      (min !== undefined && max !== undefined && min > max)
    );
    const items = visibleExpenses
      .filter((e) => {
        const vendor = data.vendors.find((v) => v.id === e.vendor);
        const category = data.categories.find((c) => c.id === e.category);
        return (
          (route.category === undefined ||
            matchesCategory(e, route.category)) &&
          (filter === "all" || filter === statusOf(e, today)) &&
          (!term ||
            [e.name, e.description, vendor?.name, category?.name].some(
              (value) => value?.toLocaleLowerCase().includes(term),
            )) &&
          (!expenseFilters.vendor || e.vendor === expenseFilters.vendor) &&
          (!from || e.due >= from) &&
          (!to || e.due <= to) &&
          (min === undefined || !Number.isFinite(min) || amountOf(e) >= min) &&
          (max === undefined || !Number.isFinite(max) || amountOf(e) <= max)
        );
      })
      .sort((a, b) => {
        const key = expenseSort.key;
        const compare =
          key === "amount"
            ? amountOf(a) - amountOf(b)
            : key === "status"
              ? collator.compare(
                  statusLabels[statusOf(a, today)]![en ? 1 : 0],
                  statusLabels[statusOf(b, today)]![en ? 1 : 0],
                )
              : key === "due"
                ? a.due.localeCompare(b.due)
                : collator.compare(a.name, b.name);
        return (
          compare * (expenseSort.direction === "asc" ? 1 : -1) ||
          a.due.localeCompare(b.due) ||
          a.id.localeCompare(b.id)
        );
      });
    const active = (key: ExpenseSortKey) =>
      key === "name"
        ? !!(query || expenseFilters.vendor)
        : key === "due"
          ? !!(expenseFilters.from || expenseFilters.to)
          : key === "status"
            ? filter !== "all"
            : !!(expenseFilters.min || expenseFilters.max);
    const changeFilter = (
      key: keyof typeof emptyExpenseFilters,
      value: string,
    ) => setExpenseFilters((old) => ({ ...old, [key]: value }));
    const clearFilters = () => {
      if (route.category !== undefined) {
        navigate(route.page, route.tab);
        return;
      }
      setQuery("");
      setFilter("all");
      setExpenseFilters(emptyExpenseFilters);
      setExpenseColumn("");
    };
    const filterField = (
      key: "from" | "to" | "min" | "max",
      label: string,
      date = false,
    ) => (
      <Field label={label} group={date}>
        {date ? (
          <DateField
            label={label}
            locale={uiLocale}
            required={false}
            value={parseFlexibleDateInput(expenseFilters[key])}
            onChange={(iso) => changeFilter(key, iso)}
          />
        ) : (
          <CurrencyInput
            aria-label={label}
            currency={currencySymbol}
            locale={uiLocale}
            placeholder={formatMoneyInputValue(0, uiLocale)}
            value={expenseFilters[key]}
            onChange={(value) => changeFilter(key, value)}
          />
        )}
      </Field>
    );
    const closeColumnFilter = () => {
      document
        .querySelector<HTMLButtonElement>(
          '.expense-filter-button[aria-expanded="true"]',
        )
        ?.focus();
      setExpenseColumn("");
    };
    const filterOptions = (
      options: { value: string; label: string }[],
      value: string,
      update: (value: string) => void,
    ) => (
      <div className="expense-filter-options">
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            aria-pressed={option.value === value}
            onClick={() => {
              update(option.value);
              closeColumnFilter();
            }}
          >
            <span>{option.label}</span>
            {option.value === value && <Check size={14} aria-hidden="true" />}
          </button>
        ))}
      </div>
    );
    const columnFilter = (key: ExpenseSortKey, label: string) => (
      <div
        className="expense-filter-popover"
        role="group"
        aria-label={t("Filtrer etter", "Filter by") + " " + label}
      >
        {key === "status" ? (
          filterOptions(statusOptions, filter, setFilter)
        ) : key === "name" ? (
          filterOptions(
            [
              { value: "", label: t("Alle leverandører", "All vendors") },
              ...data.vendors.map((v) => ({ value: v.id, label: v.name })),
            ],
            expenseFilters.vendor,
            (value) => changeFilter("vendor", value),
          )
        ) : (
          <>
            {key === "due" ? (
              <>
                {filterField("from", t("Fra dato", "From date"), true)}
                {filterField("to", t("Til dato", "To date"), true)}
              </>
            ) : (
              <>
                {filterField("min", t("Minste beløp", "Minimum amount"))}
                {filterField("max", t("Største beløp", "Maximum amount"))}
              </>
            )}
            <div className="expense-filter-actions">
              <Button
                tone="ghost"
                onClick={() =>
                  setExpenseFilters((old) =>
                    key === "due"
                      ? { ...old, from: "", to: "" }
                      : { ...old, min: "", max: "" },
                  )
                }
              >
                {t("Nullstill", "Clear")}
              </Button>
              <Button tone="primary" onClick={closeColumnFilter}>
                {t("Ferdig", "Done")}
              </Button>
            </div>
          </>
        )}
      </div>
    );
    const activeExpenseChips: ActiveFilterChip[] = [];
    if (route.category !== undefined) {
      const catName =
        route.category === ""
          ? t("Uten kategori", "Uncategorized")
          : (data.categories.find((c) => c.id === route.category)?.name ??
            route.category);
      activeExpenseChips.push({
        id: "category",
        label: `${t("Kategori", "Category")}: ${catName}`,
        removeLabel: t("Fjern kategorifilter", "Remove category filter"),
        onRemove: () => navigate(route.page, route.tab),
      });
    }
    if (filter !== "all") {
      const statusText = statusLabels[filter]?.[en ? 1 : 0] ?? filter;
      activeExpenseChips.push({
        id: "status",
        label: statusText,
        removeLabel: t("Fjern statusfilter", "Remove status filter"),
        onRemove: () => setFilter("all"),
      });
    }
    if (expenseFilters.vendor) {
      const vendorName =
        data.vendors.find((v) => v.id === expenseFilters.vendor)?.name ??
        expenseFilters.vendor;
      activeExpenseChips.push({
        id: "vendor",
        label: `${t("Leverandør", "Vendor")}: ${vendorName}`,
        removeLabel: t("Fjern leverandørfilter", "Remove vendor filter"),
        onRemove: () => changeFilter("vendor", ""),
      });
    }
    if (expenseFilters.from || expenseFilters.to) {
      const fromText = from ? formatLocalizedDate(from, uiLocale) : expenseFilters.from || "…";
      const toText = to ? formatLocalizedDate(to, uiLocale) : expenseFilters.to || "…";
      activeExpenseChips.push({
        id: "due",
        label: `${t("Forfall", "Due")}: ${fromText}–${toText}`,
        removeLabel: t("Fjern datofilter", "Remove date filter"),
        onRemove: () =>
          setExpenseFilters((old) => ({ ...old, from: "", to: "" })),
      });
    }
    if (expenseFilters.min || expenseFilters.max) {
      activeExpenseChips.push({
        id: "amount",
        label: `${t("Beløp", "Amount")}: ${expenseFilters.min || formatMoneyInputValue(0, uiLocale)}–${expenseFilters.max || "∞"} ${currencySymbol}`,
        removeLabel: t("Fjern beløpsfilter", "Remove amount filter"),
        onRemove: () =>
          setExpenseFilters((old) => ({ ...old, min: "", max: "" })),
      });
    }
    const drawerFilterCount =
      (filter !== "all" ? 1 : 0) +
      (expenseFilters.vendor ? 1 : 0) +
      (expenseFilters.from || expenseFilters.to ? 1 : 0) +
      (expenseFilters.min || expenseFilters.max ? 1 : 0);
    const draftFilterCount =
      (expenseDraft.status !== "all" ? 1 : 0) +
      (expenseDraft.vendor ? 1 : 0) +
      (expenseDraft.from || expenseDraft.to ? 1 : 0) +
      (expenseDraft.min || expenseDraft.max ? 1 : 0);
    const openExpenseFilterDrawer = () => {
      setExpenseDraft({ status: filter, ...expenseFilters });
      setExpenseDrawerOpen(true);
    };
    const applyExpenseFilterDrawer = () => {
      setFilter(expenseDraft.status);
      setExpenseFilters({
        vendor: expenseDraft.vendor,
        from: expenseDraft.from,
        to: expenseDraft.to,
        min: expenseDraft.min,
        max: expenseDraft.max,
      });
      setExpenseDrawerOpen(false);
    };
    const resetExpenseFilterDrawer = () => {
      setExpenseDraft({ status: "all", ...emptyExpenseFilters });
      setFilter("all");
      setExpenseFilters(emptyExpenseFilters);
    };
    const hasAnyExpenseFilter =
      route.category !== undefined ||
      columns.some(({ key }) => active(key));
    const expenseCountLabel = `${items.length} ${t("av", "of")} ${visibleExpenses.length} ${t("utgifter", "expenses")}`;
    return (
      <Card className="compact-card expense-register-card">
        <ExpenseRegisterLayout>
          {(showColumns) => (
            <>
              {showColumns ? (
                <>
                  <div className="toolbar">
                    <Input
                      aria-label={t("Søk utgifter", "Search expenses")}
                      placeholder={t("Søk etter utgift…", "Search expenses…")}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <Select
                      label={t("Status", "Status")}
                      value={filter}
                      onChange={setFilter}
                      options={statusOptions}
                    />
                    {open &&
                      newButton(t("Ny utgift", "New expense"), () =>
                        editExpense(),
                      )}
                  </div>
                  <div
                    className="expense-table-header"
                    style={expenseColumnsStyle}
                    role="group"
                    aria-label={t("Kolonneoverskrifter", "Column headings")}
                  >
                    {columns.map(({ key, label }) => {
                      const selected = expenseSort.key === key;
                      const SortIcon = selected
                        ? expenseSort.direction === "asc"
                          ? ArrowUp
                          : ArrowDown
                        : ArrowUpDown;
                      return (
                        <div
                          className={"expense-column expense-column-" + key}
                          key={key}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 2,
                            gridColumn: key === "name" ? "1 / 3" : undefined,
                            paddingLeft: key === "name" ? 44 : undefined,
                            justifyContent:
                              key === "amount" ? "flex-end" : undefined,
                          }}
                        >
                          <button
                            type="button"
                            className="expense-sort"
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                            }}
                            aria-label={
                              t("Sorter etter", "Sort by") + " " + label
                            }
                            aria-pressed={selected}
                            title={
                              selected
                                ? expenseSort.direction === "asc"
                                  ? t("Stigende", "Ascending")
                                  : t("Synkende", "Descending")
                                : label
                            }
                            onClick={() =>
                              setExpenseSort({
                                key,
                                direction:
                                  selected && expenseSort.direction === "asc"
                                    ? "desc"
                                    : "asc",
                              })
                            }
                          >
                            {label}
                            <SortIcon size={12} aria-hidden="true" />
                          </button>
                          <div className="expense-filter-anchor">
                            <button
                              type="button"
                              className={
                                "expense-filter-button" +
                                (active(key) ? " filtered" : "")
                              }
                              aria-label={
                                t("Filtrer etter", "Filter by") + " " + label
                              }
                              aria-expanded={expenseColumn === key}
                              onClick={() =>
                                setExpenseColumn(
                                  expenseColumn === key ? "" : key,
                                )
                              }
                            >
                              <Filter size={13} aria-hidden="true" />
                            </button>
                            {expenseColumn === key && columnFilter(key, label)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  <ListToolbar
                    searchValue={query}
                    onSearchChange={setQuery}
                    searchPlaceholder={t("Søk etter utgift…", "Search expenses…")}
                    searchLabel={t("Søk utgifter", "Search expenses")}
                    clearSearchLabel={t("Tøm søk", "Clear search")}
                    filterLabel={t("Filter", "Filter")}
                    activeFilterCount={drawerFilterCount}
                    onOpenFilters={openExpenseFilterDrawer}
                    secondaryControls={
                      <Select
                        label={t("Sortering", "Sort order")}
                        value={expenseSort.key + ":" + expenseSort.direction}
                        onChange={(value) => {
                          const [key, direction] = value.split(":") as [
                            ExpenseSortKey,
                            ExpenseSort["direction"],
                          ];
                          setExpenseSort({ key, direction });
                        }}
                        options={columns.flatMap(({ key, label }) => [
                          { value: key + ":asc", label: label + " ↑" },
                          { value: key + ":desc", label: label + " ↓" },
                        ])}
                      />
                    }
                    primaryAction={
                      open &&
                      newButton(t("Ny utgift", "New expense"), () =>
                        editExpense(),
                      )
                    }
                  />
                  <MobileFilterDrawer
                    open={expenseDrawerOpen}
                    title={t("Filtrer utgifter", "Filter expenses")}
                    activeCount={draftFilterCount}
                    resetLabel={t("Nullstill", "Reset")}
                    applyLabel={t("Bruk", "Apply")}
                    closeLabel={t("Lukk filter", "Close filters")}
                    onReset={resetExpenseFilterDrawer}
                    onApply={applyExpenseFilterDrawer}
                    onClose={() => setExpenseDrawerOpen(false)}
                  >
                    <Field label={t("Status", "Status")}>
                      <Select
                        label={t("Status", "Status")}
                        value={expenseDraft.status}
                        onChange={(value) =>
                          setExpenseDraft((old) => ({ ...old, status: value }))
                        }
                        options={statusOptions}
                      />
                    </Field>
                    <Field label={t("Leverandør", "Vendor")}>
                      <Select
                        label={t("Leverandør", "Vendor")}
                        value={expenseDraft.vendor}
                        onChange={(value) =>
                          setExpenseDraft((old) => ({ ...old, vendor: value }))
                        }
                        options={[
                          {
                            value: "",
                            label: t("Alle leverandører", "All vendors"),
                          },
                          ...data.vendors.map((v) => ({
                            value: v.id,
                            label: v.name,
                          })),
                        ]}
                      />
                    </Field>
                    <div className="drawer-field-pair">
                      <Field label={t("Fra dato", "From date")} group>
                        <DateField
                          label={t("Fra dato", "From date")}
                          locale={uiLocale}
                          required={false}
                          value={parseFlexibleDateInput(expenseDraft.from)}
                          max={parseFlexibleDateInput(expenseDraft.to) || undefined}
                          onChange={(iso) =>
                            setExpenseDraft((old) => ({
                              ...old,
                              from: iso,
                            }))
                          }
                        />
                      </Field>
                      <Field label={t("Til dato", "To date")} group>
                        <DateField
                          label={t("Til dato", "To date")}
                          locale={uiLocale}
                          required={false}
                          value={parseFlexibleDateInput(expenseDraft.to)}
                          min={parseFlexibleDateInput(expenseDraft.from) || undefined}
                          onChange={(iso) =>
                            setExpenseDraft((old) => ({
                              ...old,
                              to: iso,
                            }))
                          }
                        />
                      </Field>
                    </div>
                    <div className="drawer-field-pair">
                      <Field label={t("Minste beløp", "Minimum amount")}>
                        <CurrencyInput
                          aria-label={t("Minste beløp", "Minimum amount")}
                          currency={currencySymbol}
                          locale={uiLocale}
                          placeholder={formatMoneyInputValue(0, uiLocale)}
                          value={expenseDraft.min}
                          onChange={(value) =>
                            setExpenseDraft((old) => ({
                              ...old,
                              min: value,
                            }))
                          }
                        />
                      </Field>
                      <Field label={t("Største beløp", "Maximum amount")}>
                        <CurrencyInput
                          aria-label={t("Største beløp", "Maximum amount")}
                          currency={currencySymbol}
                          locale={uiLocale}
                          placeholder={formatMoneyInputValue(0, uiLocale)}
                          value={expenseDraft.max}
                          onChange={(value) =>
                            setExpenseDraft((old) => ({
                              ...old,
                              max: value,
                            }))
                          }
                        />
                      </Field>
                    </div>
                  </MobileFilterDrawer>
                </>
              )}
              {invalid && (
                <p role="alert" className="expense-filter-alert">
                  {t(
                    "Kontroller filterverdiene og intervallene.",
                    "Check the filter values and ranges.",
                  )}
                </p>
              )}
              {(hasAnyExpenseFilter || !showColumns) && (
                <ActiveFilterChips
                  chips={activeExpenseChips}
                  countText={expenseCountLabel}
                  clearLabel={
                    hasAnyExpenseFilter
                      ? t("Nullstill filtre", "Clear filters")
                      : undefined
                  }
                  onClearAll={hasAnyExpenseFilter ? clearFilters : undefined}
                />
              )}
              {hasAnyExpenseFilter && !activeExpenseChips.length && (
                <div className="expense-filter-summary">
                  <Button tone="ghost" onClick={clearFilters}>
                    {t("Nullstill filtre", "Clear filters")}
                  </Button>
                </div>
              )}
              <div className="expense-list">
                {items.map((e) =>
                  expenseRow(e, () => detail(e), "share", showColumns),
                )}
                {!items.length &&
                  empty(t("Ingen utgifter funnet", "No expenses found"))}
              </div>
            </>
          )}
        </ExpenseRegisterLayout>
      </Card>
    );
  };
  const contributions = () => {
    const items = data.contributions.filter(
      (c) => c.period === period && groups.includes(c.group),
    );
    return (
      <Card className="compact-card">
        {head(
          t("Innbetalinger", "Contributions"),
          open && newButton(t("Registrer", "Record"), () => addContribution()),
        )}
        {items.map((c) => (
          <ResponsiveListItem
            key={c.id}
            leading={
              <div className="tile">
                <Wallet size={18} />
              </div>
            }
            title={person(c.person)}
            amount={<FinancialAmount>{money(c.amount)}</FinancialAmount>}
            subtitle={
              groupName(c.group) + (c.paidExpense !== undefined
                ? " · " + t("Betaling av", "Payment of") + " " + c.paidExpense
                : c.description ? " · " + c.description : "")
            }
            meta={<span className="date-value">{displayDate(c.date)}</span>}
            actions={!open ? undefined : isRealMode
              // A recorded contribution is taken back, not rewritten.
              ? <Button onClick={() => openAction(reverseContributionAction(c.id, actionContext))}>{t("Ta tilbake", "Take back")}</Button>
              : editButton(() => addContribution(c))}
          />
        ))}
        {!items.length && empty(t("Ingen innbetalinger", "No contributions"))}
      </Card>
    );
  };
  const settlementBalance = (standing: Standing) => (
    <Card key={standing.groupId}>
      {head(
        t("Oppgjørssaldo", "Settlement balance") + (severalStandings ? ` · ${groupName(standing.groupId)}` : ""),
        open &&
          newButton(t("Registrer oppgjør", "Record settlement"), () =>
            addSettlement(standing),
          ),
      )}
      <p className="muted">
        {standing.unavailable
          ? t("Serverberegningen er ikke tilgjengelig for denne gruppen.", "The server calculation is not available for this group.")
          : isRealMode
            ? t("Beregnet av serveren fra bidrag og ansvar, ikke banktransaksjoner.", "Calculated by the server from contributions and responsibility, not bank transactions.")
            : t("Illustrativt oppgjør basert på bidrag og ansvar, ikke banktransaksjoner.", "Illustrative settlement based on contributions and responsibility, not bank transactions.")}
      </p>
      {standing.debts.map((d) => (
        <div className="list-row finance-list-row" key={d.from + d.to}>
          <div className="tile">
            <ArrowLeftRight size={18} />
          </div>
          <div className="grow">
            <strong>
              {person(d.from)} → {person(d.to)}
            </strong>
            <small>{t("Skylder", "Owes")}</small>
          </div>
          <strong className="negative">{money(d.amount)}</strong>
          {open && (
            <Button onClick={() => addSettlement(standing, d.from, d.to, d.amount)}>
              {t("Gjør opp", "Settle")}
              <ChevronRight size={15} />
            </Button>
          )}
        </div>
      ))}
      {!standing.debts.length && !standing.unavailable &&
        empty(
          t(
            "Ingen beregnet gjeld mellom deltakere",
            "No calculated participant debt",
          ),
        )}
      {creditLines(standing)}
      {standing.balances.map(([p, v]) => (
        <Line
          key={p}
          label={
            person(p) +
            " · " +
            (isRealMode ? t("Saldo", "Balance") : t("Bidrag minus ansvar", "Contribution less share"))
          }
          value={money(v)}
        />
      ))}
      {isRealMode && realClient && (() => {
        const group = data.groups.find((item) => item.id === standing.groupId);
        if (!group || group.private) return null;
        const members = data.people.filter((p) => group.members.includes(p.id)).map((p) => ({ value: p.id, label: p.name }));
        const scope = { groupId: group.id, period, me: currentParticipantId, members };
        return (
          <>
            {open && members.length > 1 && (
              <div className="action-row">
                {([
                  ["coverage", t("Registrer dekning", "Record cover")],
                  ["adjustment", t("Juster saldo", "Adjust balance")],
                  ["plan", t("Ny nedbetalingsplan", "New repayment plan")],
                ] as const).map(([kind, label]) => (
                  <Button key={kind} tone="secondary" onClick={() => openAction(settlementAction(kind, scope, actionContext))}>
                    {label}
                  </Button>
                ))}
              </div>
            )}
            <GroupCovers client={realClient} groupId={group.id} period={period} revision={data} person={person} money={money} date={displayDate} t={t}
              key={`${group.id}:${refusedActions}`} openMonth={openMonth}
              onProposal={(kind, proposal, summary) => openAction(coverProposalAction(kind, proposal, { summary, openMonth, members }, actionContext))}
              onReverse={openMonth ? (cover) => openAction(reverseCoverAction(cover.id, actionContext)) : undefined} />
            <RepaymentPlans client={realClient} groupId={group.id} revision={data} person={person} money={money} t={t} />
          </>
        );
      })()}
    </Card>
  );
  const recordedSettlements = () => (
    <Card>
      {head(
        t("Registrerte oppgjør", "Recorded settlements"),
        isRealMode && realClient ? (
          <Button onClick={() => setCorrecting({ period })}>
            {t("Korriger transaksjon", "Correct transaction")}
          </Button>
        ) : undefined,
      )}
      {!data.settlements.some(
        (s) => s.period === period && groups.includes(s.group),
      ) && empty(t("Ingen registrerte oppgjør", "No recorded settlements"))}
      {data.settlements
        .filter((s) => s.period === period && groups.includes(s.group))
        .map((s) => (
          <div className="list-row" key={s.id}>
            <div className="grow">
              <strong>
                {person(s.from)} → {person(s.to)}
              </strong>
              <small className="date-value">{displayDate(s.date)}</small>
              {s.correctedAmount !== undefined && (
                <small>{t("Korrigert til", "Corrected to")} {money(s.correctedAmount)}</small>
              )}
            </div>
            <strong>{money(s.amount)}</strong>
            {isRealMode && realClient && s.approved && s.from !== realMeta?.me.participantId && (isAdmin || s.to === realMeta?.me.participantId) && (
              <Button
                className="icon-btn"
                aria-label={t("Korriger oppgjør", "Correct settlement")}
                onClick={() => setCorrecting({ period: s.period, transactionId: s.id })}
              >
                <Pencil size={16} />
              </Button>
            )}
            <Chip tone={s.approved ? "success" : "warning"}>
              {s.approved ? t("Godkjent", "Approved") : t("Venter", "Pending")}
            </Chip>
            {!s.approved && !(isRealMode && s.from === realMeta?.me.participantId) && (open || (isRealMode && data.periods.some((p) => p.status === "open"))) && (
              <Button
                onClick={() => {
                  const standing = standings.find((item) => item.groupId === s.group);
                  if (standing && !acceptCredit(standing, s.from, s.to, s.amount)) return;
                  run({
                    type: "save",
                    collection: "settlements",
                    item: {
                      ...s,
                      approved: true,
                      // A settlement left pending in a closed month is booked in the open one.
                      bookIn: open ? undefined : data.periods.find((p) => p.status === "open")?.id,
                    },
                  });
                }}
              >
                <Check size={17} />
                {!isRealMode
                  ? t("Bekreft (demo)", "Confirm (demo)")
                  : open
                    ? t("Bekreft", "Confirm")
                    : `${t("Bekreft i", "Confirm in")} ${formatPeriodLabel(data.periods.find((p) => p.status === "open")!.id, en, "long")}`}
              </Button>
            )}
          </div>
        ))}
    </Card>
  );
  const settlement = () => (
    <div className="two-col settlement-grid">
      {severalStandings ? <div className="stack">{standings.map(settlementBalance)}</div> : standings.map(settlementBalance)}
      {recordedSettlements()}
    </div>
  );
  const settlementOverview = () => (
    <div className="two-col settlement-grid">
      {contributions()}
      <div className="stack">
        {standings.map(settlementBalance)}
        {recordedSettlements()}
      </div>
    </div>
  );
  const historyView = () => {
    const historyAction = (action: string) =>
      (
        ({
          "Period opened": t("Periode åpnet", "Period opened"),
          open: t("Periode åpnet", "Period opened"),
          close: t("Periode avsluttet", "Period closed"),
          save: t("Registrering lagret", "Record saved"),
        }) as Record<string, string>
      )[action] ?? action;
    const formatHistory = (value: string) => {
      try {
        return JSON.stringify(JSON.parse(value), null, 2);
      } catch {
        return value;
      }
    };
    const eventType = (action: string) =>
      action === "Period opened" ? "open" : action;
    const types = Array.from(
      new Set(data.history.map((h) => eventType(h.action))),
    );
    const actorKey = (h: Data["history"][number]) =>
      h.actorId ? "id:" + h.actorId : "legacy:" + h.actor;
    const actorName = (h: Data["history"][number]) =>
      h.actorId ? personFullName(h.actorId) : h.actor;
    const actors = Array.from(
      new Map(
        data.history.map((h) => [
          actorKey(h),
          { value: actorKey(h), label: actorName(h) },
        ]),
      ).values(),
    ).sort((a, b) => a.label.localeCompare(b.label));
    const collectionLabel = (key: string) =>
      (
        ({
          people: t("Brukere", "Users"),
          groups: t("Grupper", "Groups"),
          rules: t("Fordelingsregler", "Allocation rules"),
          expenses: t("Utgifter", "Expenses"),
          templates: t("Utgiftsmaler", "Expense templates"),
          contributions: t("Innbetalinger", "Contributions"),
          settlements: t("Oppgjør", "Settlements"),
          loans: t("Lån", "Loans"),
          privateLoans: t("Private lån", "Private loans"),
          cards: t("Kredittkort", "Credit cards"),
          periods: t("Perioder", "Periods"),
          categories: t("Kategorier", "Categories"),
          vendors: t("Leverandører", "Vendors"),
          methods: t("Betalingsmåter", "Payment methods"),
          unknown: t("Uspesifisert", "Unspecified"),
        }) as Record<string, string>
      )[key] ?? key;
    const collectionKey = (h: Data["history"][number]) =>
      h.collection ??
      (["open", "close"].includes(eventType(h.action)) ? "periods" : "unknown");
    const collections = Array.from(new Set(data.history.map(collectionKey)));
    const term = query.trim().toLocaleLowerCase();
    const history = data.history
      .filter(
        (h) =>
          (!historyType || eventType(h.action) === historyType) &&
          (!historyActor || actorKey(h) === historyActor) &&
          (!historyCollection || collectionKey(h) === historyCollection) &&
          (!term ||
            [
              h.subject,
              h.actor,
              historyAction(h.action),
              collectionLabel(collectionKey(h)),
              h.before,
              h.after,
            ].some((value) => value?.toLocaleLowerCase().includes(term))),
      )
      .sort((a, b) => b.date.localeCompare(a.date));
    const historyChips: ActiveFilterChip[] = [];
    if (historyType) {
      historyChips.push({
        id: "type",
        label: historyAction(historyType),
        removeLabel: t("Fjern hendelsestypefilter", "Remove event type filter"),
        onRemove: () => setHistoryType(""),
      });
    }
    if (historyActor) {
      const actorName =
        actors.find((a) => a.value === historyActor)?.label ?? historyActor;
      historyChips.push({
        id: "actor",
        label: `${t("Bruker", "User")}: ${actorName}`,
        removeLabel: t("Fjern brukerfilter", "Remove user filter"),
        onRemove: () => setHistoryActor(""),
      });
    }
    if (historyCollection) {
      historyChips.push({
        id: "collection",
        label: collectionLabel(historyCollection),
        removeLabel: t("Fjern objekttypefilter", "Remove object type filter"),
        onRemove: () => setHistoryCollection(""),
      });
    }
    const historyFilterCount = historyChips.length;
    const historyDraftCount =
      (historyDraft.type ? 1 : 0) +
      (historyDraft.actor ? 1 : 0) +
      (historyDraft.collection ? 1 : 0);
    const historyCountText = `${history.length} ${t("av", "of")} ${data.history.length} ${t("hendelser", "events")}`;
    return (
      <Card className="compact-card">
        {head(t("Endringshistorikk", "Change history"))}
        {isMobile ? (
          <>
            <ListToolbar
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={t("Søk i historikk…", "Search history…")}
              searchLabel={t("Søk historikk", "Search history")}
              clearSearchLabel={t("Tøm søk", "Clear search")}
              filterLabel={t("Filter", "Filter")}
              activeFilterCount={historyFilterCount}
              onOpenFilters={() => {
                setHistoryDraft({
                  type: historyType,
                  actor: historyActor,
                  collection: historyCollection,
                });
                setHistoryDrawerOpen(true);
              }}
            />
            <MobileFilterDrawer
              open={historyDrawerOpen}
              title={t("Filtrer historikk", "Filter history")}
              activeCount={historyDraftCount}
              resetLabel={t("Nullstill", "Reset")}
              applyLabel={t("Bruk", "Apply")}
              closeLabel={t("Lukk filter", "Close filters")}
              onReset={() => {
                setHistoryDraft({ type: "", actor: "", collection: "" });
                setHistoryType("");
                setHistoryActor("");
                setHistoryCollection("");
              }}
              onApply={() => {
                setHistoryType(historyDraft.type);
                setHistoryActor(historyDraft.actor);
                setHistoryCollection(historyDraft.collection);
                setHistoryDrawerOpen(false);
              }}
              onClose={() => setHistoryDrawerOpen(false)}
            >
              <Field label={t("Hendelsestype", "Event type")}>
                <Select
                  label={t("Hendelsestype", "Event type")}
                  value={historyDraft.type}
                  onChange={(value) =>
                    setHistoryDraft((old) => ({ ...old, type: value }))
                  }
                  options={[
                    { value: "", label: t("Alle hendelser", "All events") },
                    ...types.map((value) => ({
                      value,
                      label: historyAction(value),
                    })),
                  ]}
                />
              </Field>
              <Field label={t("Bruker", "User")}>
                <Select
                  label={t("Bruker", "User")}
                  value={historyDraft.actor}
                  onChange={(value) =>
                    setHistoryDraft((old) => ({ ...old, actor: value }))
                  }
                  options={[
                    { value: "", label: t("Alle brukere", "All users") },
                    ...actors,
                  ]}
                />
              </Field>
              <Field label={t("Objekttype", "Object type")}>
                <Select
                  label={t("Objekttype", "Object type")}
                  value={historyDraft.collection}
                  onChange={(value) =>
                    setHistoryDraft((old) => ({ ...old, collection: value }))
                  }
                  options={[
                    {
                      value: "",
                      label: t("Alle objekttyper", "All object types"),
                    },
                    ...collections.map((value) => ({
                      value,
                      label: collectionLabel(value),
                    })),
                  ]}
                />
              </Field>
            </MobileFilterDrawer>
            <ActiveFilterChips
              chips={historyChips}
              countText={historyCountText}
              clearLabel={
                historyFilterCount > 0 || query
                  ? t("Nullstill filtre", "Clear filters")
                  : undefined
              }
              onClearAll={() => {
                setQuery("");
                setHistoryType("");
                setHistoryActor("");
                setHistoryCollection("");
              }}
            />
          </>
        ) : (
          <div className="history-filters">
            <Input
              aria-label={t("Søk historikk", "Search history")}
              placeholder={t("Søk i historikk…", "Search history…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Select
              label={t("Hendelsestype", "Event type")}
              value={historyType}
              onChange={setHistoryType}
              options={[
                { value: "", label: t("Alle hendelser", "All events") },
                ...types.map((value) => ({
                  value,
                  label: historyAction(value),
                })),
              ]}
            />
            <Select
              label={t("Bruker", "User")}
              value={historyActor}
              onChange={setHistoryActor}
              options={[
                { value: "", label: t("Alle brukere", "All users") },
                ...actors,
              ]}
            />
            <Select
              label={t("Objekttype", "Object type")}
              value={historyCollection}
              onChange={setHistoryCollection}
              options={[
                {
                  value: "",
                  label: t("Alle objekttyper", "All object types"),
                },
                ...collections.map((value) => ({
                  value,
                  label: collectionLabel(value),
                })),
              ]}
            />
          </div>
        )}
        {history.length === 0 && empty(t("Ingen hendelser", "No events"))}
        {history.map((h) => (
          <details className="history-row" key={h.id}>
            <summary>
              <span className="tile">
                <History size={18} />
              </span>
              <span className="history-summary-copy">
                <strong>{historyAction(h.action)}</strong>
                <small>
                  {h.subject} · {actorName(h)}
                </small>
              </span>
              <time dateTime={h.date} className="date-value">
                {displayTimestamp(h.date, data.systemSettings.timeZone, false)}
              </time>
              <ChevronDown
                size={18}
                className="history-chevron"
                aria-hidden="true"
              />
            </summary>
            <div className="history-details">
              <Line label={t("Objekt", "Subject")} value={h.subject} />
              <Line
                label={t("Objekttype", "Object type")}
                value={collectionLabel(collectionKey(h))}
              />
              <Line label={t("Utført av", "Performed by")} value={actorName(h)} />
              <Line
                label={
                  t("Tidspunkt", "Timestamp") +
                  " (" +
                  data.systemSettings.timeZone +
                  ")"
                }
                value={displayTimestamp(h.date, data.systemSettings.timeZone)}
              />
              {h.before || h.after ? (
                <div className="history-diff">
                  {h.before && (
                    <div>
                      <h3>{t("Før", "Before")}</h3>
                      <pre>{formatHistory(h.before)}</pre>
                    </div>
                  )}
                  {h.after && (
                    <div>
                      <h3>{t("Etter", "After")}</h3>
                      <pre>{formatHistory(h.after)}</pre>
                    </div>
                  )}
                </div>
              ) : (
                <p className="muted">
                  {t(
                    "Ingen før- eller etterverdier er lagret for denne hendelsen.",
                    "No before or after values are stored for this event.",
                  )}
                </p>
              )}
            </div>
          </details>
        ))}
      </Card>
    );
  };
  const settlementNet = debts.reduce(
    (sum, d) =>
      sum +
      (d.to === currentParticipantId
        ? d.amount
        : d.from === currentParticipantId
          ? -d.amount
          : 0),
    0,
  );
  const unpaidTotal = summary.expenses.reduce(
    (s, e) => s + Math.max(0, amountOf(e) - paidOf(e)),
    0,
  );
  const myFunded = standings.reduce((sum, standing) => sum + standing.myFunded, 0);
  const reconciled = (value: string) => reconciliationUnavailable ? "–" : value;
  // What is missing in one group is not covered by a surplus in another.
  const remainingContribution = standings.reduce((sum, standing) => sum + Math.max(0, -standing.myBalance), 0);
  const cards: {
    id: string;
    label: string;
    value: string;
    icon: LucideIcon;
    tone: "default" | "positive" | "negative" | "warning" | "muted";
    go: () => void;
  }[] = [
    {
      id: "income",
      label: t("Forventet nettoinntekt", "Expected net income"),
      value: money(
        profile ? expectedNet(profile) : 0,
        0,
      ),
      icon: Wallet,
      tone: "default",
      go: () => navigate("income"),
    },
    {
      id: "expenses",
      label: t("Totale utgifter", "Total expenses"),
      value: money(summary.total, 0),
      icon: ReceiptText,
      tone: "default",
      go: () => navigate("month", "expenses"),
    },
    {
      id: "share",
      label: t("Min andel", "My share"),
      value: money(summary.shares[currentParticipantId] ?? 0, 0),
      icon: Users,
      tone: "default",
      go: () => navigate("month", "overview"),
    },
    {
      id: "contributions",
      label: t("Innbetalt", "Contributed"),
      value: reconciled(money(myFunded, 0)),
      icon: ArrowDownLeft,
      tone: "default",
      go: () => navigate("settlements"),
    },
    {
      id: "settlement",
      label: t("Oppgjørssaldo", "Settlement balance"),
      value: reconciled(
        (settlementNet > 0 ? "+" : "") + money(settlementNet, 0)),
      icon: ArrowLeftRight,
      tone:
        settlementNet > 0
          ? "positive"
          : settlementNet < 0
            ? "negative"
            : "default",
      go: () => navigate("settlements", "contributions"),
    },
    {
      id: "debt",
      label: t("Samlet restgjeld", "Outstanding debt"),
      value: money(
        data.loans
          .filter((l) => groups.includes(l.group) && l.active)
          .reduce((s, l) => s + l.balance, 0),
        0,
      ),
      icon: Landmark,
      tone: "default",
      go: () => navigate("loans"),
    },
    {
      id: "upcoming",
      label: t("Ubetalte utgifter", "Unpaid expenses"),
      value: money(unpaidTotal, 0),
      icon: CalendarDays,
      tone: unpaidTotal > 0 ? "warning" : "positive",
      go: () => {
        navigate("expenses");
        setFilter("unpaid");
      },
    },
    {
      id: "categories",
      label: t("Gjenstående innbetaling", "Remaining contribution"),
      value: reconciled(money(remainingContribution, 0)),
      icon: ChartNoAxesCombined,
      tone: reconciliationUnavailable ? "muted" : remainingContribution > 0 ? "warning" : "positive",
      go: () => navigate("settlements"),
    },
  ];
  function customize() {
    setModal({
      layout: "full",
      title: t("Tilpass dashboard", "Customize dashboard"),
      body: (
        <WidgetEditor
          items={cards.map((c) => ({ id: c.id, label: c.label }))}
          initial={data.preferences.widgets}
          t={t}
          save={(widgets) => {
            prefs({ widgets });
            setModal(null);
          }}
          close={() => setModal(null)}
        />
      ),
    });
  }
  const categoryChart = () => (
    <Card>
      {head(t("Kategori", "Category"))}
      <div className="category-chart-list">
        {[
          ...data.categories,
          {
            id: "",
            name: t("Uten kategori", "Uncategorized"),
            description: "",
            artwork: { kind: "icon" as const, value: "folder", color: "auto" },
          },
        ].map((c) => {
          const v = visibleExpenses
            .filter((e) => matchesCategory(e, c.id))
            .reduce((s, e) => s + amountOf(e), 0);
          return (
            v > 0 && (
              <button
                type="button"
                className="category-chart-row"
                key={c.id}
                aria-label={
                  t("Se utgifter i", "View expenses in") +
                  " " +
                  c.name +
                  " · " +
                  money(v, 0)
                }
                onClick={() => navigate("month", "expenses", c.id)}
              >
                <span className="row">
                  <ArtworkItem item={c} category={c} showName compact />{" "}
                  <span className="category-chart-value">
                    <strong>{money(v, 0)}</strong>
                    <ChevronRight size={15} aria-hidden="true" />
                  </span>
                </span>
                <span className="bar">
                  <i
                    style={{
                      width: (v / Math.max(1, summary.total)) * 100 + "%",
                      background: isHexColor(c.artwork.color)
                        ? c.artwork.color
                        : "var(--accent)",
                    }}
                  />
                </span>
              </button>
            )
          );
        })}
      </div>
    </Card>
  );
  const troubledJobs = isAdmin ? (realMeta?.systemStatus?.jobs ?? []).filter(needsAttention) : [];
  const dashboard = () => (
    <>
      <div className="welcome">
        <div>
          <p className="muted">
            {t("Din økonomi ·", "Your finances ·")}{" "}
            {formatPeriodLabel(period, en, "long")}
          </p>
          <h2>
            {t("Oversikt", "Overview")},{" "}
            {profile?.name.trim().split(/\s+/)[0] ?? ""}
          </h2>
        </div>
        <Button onClick={customize}>
          <SlidersHorizontal size={16} />
          {t("Tilpass", "Customize")}
        </Button>
      </div>
      {realMeta?.me.pendingRecovery && realClient && (
        <div className="job-alert" role="alert">
          <span>
            {t("Noen har bedt om å gjenopprette kontoen din. Stopp det hvis det ikke er deg.",
              "Somebody has asked to recover your account. Stop it if it is not you.")}
          </span>
          <Button onClick={() => void realClient.cancelOwnRecovery().then(async () => {
            await onReloadWorkspace?.(period);
            setToast(t("Gjenopprettingen er stoppet", "The recovery is stopped"));
          }).catch(fail)}>{t("Stopp gjenoppretting", "Stop recovery")}</Button>
        </div>
      )}
      {realMeta && realClient && <RecoveryEnrolment me={realMeta.me} t={t} onMake={() => setMakingCodes(true)} />}
      {troubledJobs.length > 0 && (
        <div className="job-alert" role="status">
          <span>
            {t("Bakgrunnsjobber trenger oppmerksomhet", "Background jobs need attention")}:{" "}
            {troubledJobs.map((job) => `${jobName(job.name, t)} (${jobStateName(job.state, t).toLowerCase()})`).join(", ")}
          </span>
          <Button onClick={() => navigate("settings", "system")}>{t("Vis status", "Show status")}</Button>
        </div>
      )}
      <div className="metric-grid">
        {data.preferences.widgets.map((id) => {
          const c = cards.find((c) => c.id === id);
          return (
            c && (
              <CompactMetricCard
                key={id}
                label={c.label}
                value={c.value}
                tone={c.tone}
                icon={<c.icon size={16} aria-hidden="true" />}
                onClick={c.go}
              />
            )
          );
        })}
      </div>
      <div className="two-col aligned-cards dashboard-summary-grid">
        {categoryChart()}
        <div className="dashboard-right-stack">
          <Card className="dashboard-settlement">
            {head(
              t("Oppgjør", "Settlements"),
              <Button
                className="dashboard-details-button"
                onClick={() => navigate("settlements")}
              >
                {t("Se detaljer", "Details")}
                <ChevronRight size={15} />
              </Button>,
            )}
            {debts.map((d) => (
              <div className="list-row finance-list-row" key={d.standing.groupId + d.from + d.to}>
                <div className="tile">
                  <ArrowLeftRight size={18} />
                </div>
                <div className="grow">
                  <strong>
                    {person(d.from)} → {person(d.to)}
                  </strong>
                  <small>
                    {isRealMode ? t("Oppgjørsforslag", "Suggested settlement") : t("Illustrativt oppgjør", "Illustrative settlement")}
                    {severalStandings && ` · ${groupName(d.standing.groupId)}`}
                  </small>
                </div>
                <strong>{money(d.amount)}</strong>
              </div>
            ))}
            {(!debts.length || reconciliationUnavailable) &&
              empty(reconciliationUnavailable
                ? t("Serverberegningen er ikke tilgjengelig", "The server calculation is not available")
                : t("Ingen beregnet gjeld", "No calculated debt"))}
            {standings.map(creditLines)}
          </Card>
          <Card className="dashboard-upcoming">
            {head(t("Kommende betalinger", "Upcoming payments"))}
            {notifications
              .filter((e) => e.due >= today)
              .slice(0, 5)
              .map((e) => (
                <button
                  className="plain-row"
                  key={e.id}
                  onClick={() => detail(e, "center")}
                >
                  <ExpenseArtwork
                    vendor={data.vendors.find((v) => v.id === e.vendor)}
                    category={data.categories.find((c) => c.id === e.category)}
                    name={e.name}
                  />
                  <span className="grow">
                    <strong>{e.name}</strong>
                    <small className="date-value">{displayDate(e.due)}</small>
                  </span>
                  <strong>{money(amountOf(e))}</strong>
                  <ChevronRight size={15} />
                </button>
              ))}
            {!notifications.some((e) => e.due >= today) &&
              empty(t("Ingen kommende betalinger", "No upcoming payments"))}
          </Card>
        </div>
      </div>
    </>
  );
  const monthView = () =>
    tab === "expenses" ? (
      listExpenses()
    ) : tab === "contributions" ? (
      contributions()
    ) : tab === "settlement" ? (
      settlement()
    ) : (
      <>
        {(() => {
          const remaining = Math.max(0, summary.total - summary.paid);
          const paidPct =
            summary.total > 0
              ? Math.min(100, Math.round((summary.paid / summary.total) * 100))
              : 100;
          return (
            <div className="month-summary-grid">
              <CompactMetricCard
                className="month-summary-hero"
                label={t("Totale utgifter", "Total expenses")}
                value={money(summary.total)}
                icon={<ReceiptText size={16} aria-hidden="true" />}
                progress={paidPct}
                subtext={`${paidPct}% ${t("betalt", "paid")}`}
              />
              <CompactMetricCard
                label={t("Betalt", "Paid")}
                value={money(summary.paid)}
                tone={summary.paid > 0 ? "positive" : "default"}
                icon={<Check size={16} aria-hidden="true" />}
              />
              <CompactMetricCard
                label={t("Gjenstår", "Remaining")}
                value={money(remaining)}
                tone={remaining > 0 ? "warning" : "positive"}
                icon={<CalendarDays size={16} aria-hidden="true" />}
              />
            </div>
          );
        })()}
        <div className="two-col">
          <Card>
            {head(t("Andeler", "Shares"))}
            {Object.entries(summary.shares).map(([id, v]) => (
              <Line key={id} label={person(id)} value={money(v)} />
            ))}
          </Card>
          {categoryChart()}
        </div>
        {summary.errors.length > 0 && (
          <Card className="compact-card">
            <p className="negative">
              {t("Ugyldig fordeling", "Invalid allocation")}:{" "}
              {summary.errors.join(", ")}
            </p>
          </Card>
        )}
      </>
    );
  const templatesView = (sub: boolean) => {
    const allTemplates = data.templates.filter(
      (x) => x.subscription === sub && groups.includes(x.group),
    );
    const term = query.trim().toLocaleLowerCase();
    const filteredTemplates = allTemplates.filter((x) => {
      const vendor = data.vendors.find((v) => v.id === x.vendor);
      return (
        (!term ||
          [x.name, vendor?.name, groupName(x.group), x.description].some((v) =>
            v?.toLocaleLowerCase().includes(term),
          )) &&
        (templateStatus === "all" ||
          (templateStatus === "active" ? x.active : !x.active)) &&
        (!templateGroup || x.group === templateGroup)
      );
    });
    const templateChips: ActiveFilterChip[] = [];
    if (templateStatus !== "all") {
      templateChips.push({
        id: "status",
        label:
          templateStatus === "active"
            ? t("Aktiv", "Active")
            : t("Pause", "Paused"),
        removeLabel: t("Fjern statusfilter", "Remove status filter"),
        onRemove: () => setTemplateStatus("all"),
      });
    }
    if (templateGroup) {
      templateChips.push({
        id: "group",
        label: groupName(templateGroup),
        removeLabel: t("Fjern gruppefilter", "Remove group filter"),
        onRemove: () => setTemplateGroup(""),
      });
    }
    const availableTemplateGroups = Array.from(
      new Set(allTemplates.map((x) => x.group)),
    );
    const templateDraftCount =
      (templateDraft.status !== "all" ? 1 : 0) +
      (templateDraft.group ? 1 : 0);
    const showTemplateToolbar =
      allTemplates.length > 1 || !!query || templateChips.length > 0;
    return (
      <Card className="compact-card">
        {head(
          sub
            ? t("Abonnementer", "Subscriptions")
            : t("Faste utgiftsmaler", "Recurring templates"),
          newButton(
            sub
              ? t("Nytt abonnement", "New subscription")
              : t("Ny mal", "New template"),
            () => editTemplate(undefined, sub),
          ),
        )}
        {showTemplateToolbar && (
          <>
            <ListToolbar
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={
                sub
                  ? t("Søk abonnementer…", "Search subscriptions…")
                  : t("Søk faste utgifter…", "Search recurring expenses…")
              }
              searchLabel={
                sub
                  ? t("Søk abonnementer", "Search subscriptions")
                  : t("Søk faste utgifter", "Search recurring expenses")
              }
              clearSearchLabel={t("Tøm søk", "Clear search")}
              filterLabel={t("Filter", "Filter")}
              activeFilterCount={templateChips.length}
              onOpenFilters={() => {
                setTemplateDraft({
                  status: templateStatus,
                  group: templateGroup,
                });
                setTemplateDrawerOpen(true);
              }}
            />
            <MobileFilterDrawer
              open={templateDrawerOpen}
              title={
                sub
                  ? t("Filtrer abonnementer", "Filter subscriptions")
                  : t("Filtrer faste utgifter", "Filter recurring expenses")
              }
              activeCount={templateDraftCount}
              resetLabel={t("Nullstill", "Reset")}
              applyLabel={t("Bruk", "Apply")}
              closeLabel={t("Lukk filter", "Close filters")}
              onReset={() => {
                setTemplateDraft({ status: "all", group: "" });
                setTemplateStatus("all");
                setTemplateGroup("");
              }}
              onApply={() => {
                setTemplateStatus(templateDraft.status);
                setTemplateGroup(templateDraft.group);
                setTemplateDrawerOpen(false);
              }}
              onClose={() => setTemplateDrawerOpen(false)}
            >
              <Field label={t("Status", "Status")}>
                <Select
                  label={t("Status", "Status")}
                  value={templateDraft.status}
                  onChange={(value) =>
                    setTemplateDraft((old) => ({ ...old, status: value }))
                  }
                  options={[
                    { value: "all", label: t("Alle statuser", "All statuses") },
                    { value: "active", label: t("Aktiv", "Active") },
                    { value: "paused", label: t("Pause", "Paused") },
                  ]}
                />
              </Field>
              {availableTemplateGroups.length > 1 && (
                <Field label={t("Gruppe", "Group")}>
                  <Select
                    label={t("Gruppe", "Group")}
                    value={templateDraft.group}
                    onChange={(value) =>
                      setTemplateDraft((old) => ({ ...old, group: value }))
                    }
                    options={[
                      { value: "", label: t("Alle grupper", "All groups") },
                      ...availableTemplateGroups.map((id) => ({
                        value: id,
                        label: groupName(id),
                      })),
                    ]}
                  />
                </Field>
              )}
            </MobileFilterDrawer>
            {(templateChips.length > 0 || query) && (
              <ActiveFilterChips
                chips={templateChips}
                countText={`${filteredTemplates.length} ${t("av", "of")} ${allTemplates.length}`}
                clearLabel={t("Nullstill filtre", "Clear filters")}
                onClearAll={() => {
                  setQuery("");
                  setTemplateStatus("all");
                  setTemplateGroup("");
                }}
              />
            )}
          </>
        )}
        {filteredTemplates.map((x) => {
          const recurrenceText =
            x.interval === 1
              ? t("Månedlig", "Monthly")
              : `${t("Hver", "Every")} ${x.interval}. ${t("mnd.", "mo.")}`;
          return (
            <ResponsiveListItem
              key={x.id}
              className="template-item"
              leading={
                <ArtworkItem
                  item={data.vendors.find((v) => v.id === x.vendor)}
                  category={data.categories.find((c) => c.id === x.category)}
                  fallbackName={x.name}
                />
              }
              title={x.name}
              amount={<FinancialAmount>{money(x.amount)}</FinancialAmount>}
              subtitle={groupName(x.group)}
              meta={
                sub ? (
                  <span className="template-date">
                    {t("Fornyelse", "Renewal")}{" "}
                    <time dateTime={x.renewal}>{displayDate(x.renewal)}</time>
                  </span>
                ) : (
                  <span>
                    {recurrenceText} · {t("Forfall den", "Due day")} {x.day}.
                  </span>
                )
              }
              status={
                <Chip tone={x.active ? "success" : "neutral"}>
                  {x.active ? t("Aktiv", "Active") : t("Pause", "Paused")}
                </Chip>
              }
              actions={editButton(() => editTemplate(x))}
            />
          );
        })}
        {!filteredTemplates.length &&
          empty(
            sub
              ? t("Ingen abonnementer funnet", "No subscriptions found")
              : t("Ingen faste utgifter funnet", "No recurring expenses found"),
          )}
      </Card>
    );
  };
  const ruleModeLabel = (mode: Rule["mode"]) =>
    (
      ({
        income: t("Inntektsbasert", "Income based"),
        equal: t("Lik fordeling", "Equal"),
        percent: t("Prosent", "Percentage"),
        fixed: t("Faste beløp", "Fixed amounts"),
        weight: t("Vekt", "Weight"),
        single: t("Én deltaker", "Single participant"),
      }) as Record<string, string>
    )[mode] ?? mode;
  const rulesView = () => (
    <Card className="compact-card">
      {head(
        t("Fordelingsregler", "Allocation rules"),
        !isRealMode || realMeta?.ruleScopes?.household || realMeta?.ruleScopes?.groupIds.length
          ? newButton(t("Ny regel", "New rule"), () => editRule()) : undefined,
      )}
      {isRealMode && data.rules.some((r) => !r.canWrite) && (
        <p className="muted">
          {t(
            "Du kan endre reglene i grupper der du har tillatelse. En administrator eller den som styrer gruppen kan gi den.",
            "You can change the rules in groups where you have permission. An administrator or the group's manager can give it.",
          )}
        </p>
      )}
      <p className="muted">
        {t(
          "Lønnsbeløp vises ikke her. Inntektsandeler kan indirekte avsløre lønnsforhold.",
          "Salary amounts are not shown here. Income shares can indirectly reveal salary ratios.",
        )}
      </p>
      {data.rules.map((r) => (
        <ResponsiveListItem
          key={r.id}
          leading={
            <div className="tile">
              <Users size={18} />
            </div>
          }
          title={r.name}
          subtitle={[ruleModeLabel(r.mode), isRealMode
            ? r.group ? data.groups.find((g) => g.id === r.group)?.name : t("Hele husholdningen", "The whole household")
            : undefined].filter(Boolean).join(" · ")}
          meta={(() => {
            // Other people's income is private; only the server can split by it.
            if (isRealMode && r.mode === "income") return t("Fordeles av serveren etter inntekt", "Split by income on the server");
            try {
              const g =
                data.groups.find((g) => g.id === defaultSharedGroupId) ??
                data.groups[0];
              if (!g) return "";
              return Object.entries(allocate(10000, r, g, data.people))
                .map(
                  ([id, v]) => person(id) + ": " + (v / 100).toFixed(2) + "%",
                )
                .join(" · ");
            } catch {
              return t("Krever gyldig grunnlag", "Requires valid basis");
            }
          })()}
          actions={!isRealMode || r.canWrite ? editButton(() => editRule(r)) : undefined}
        />
      ))}
    </Card>
  );
  function editProfile(p: Person) {
    setModal({
      layout: "form",
      size: "md",
      title: t("Rediger profil", "Edit profile"),
      body: (
        <EditProfileModal
          person={p}
          version={realMeta?.versions[`participant:${p.id}`]}
          loadLatest={
            onReloadWorkspace
              ? async () => {
                  const loaded = await onReloadWorkspace(period);
                  setData(loaded.data);
                  const latest = loaded.data.people.find((row) => row.id === p.id);
                  if (!latest) throw new Error("Profile is no longer available");
                  return { person: latest, version: loaded.meta.versions[`participant:${p.id}`] };
                }
              : undefined
          }
          people={data.people}
          isRealMode={isRealMode}
          totpEnabled={Boolean(realMeta?.me.totpEnabled)}
          realClient={realClient}
          t={t}
          onSaveMock={(updated) => {
            run({
              type: "save",
              collection: "people",
              item: updated,
            });
          }}
          onSavedReal={
            onReloadWorkspace
              ? async () => {
                  const loaded = await onReloadWorkspace(period);
                  setData(loaded.data);
                }
              : undefined
          }
          onToast={(message) => setToast(message)}
          onClose={() => setModal(null)}
        />
      ),
    });
  }
  const profileEntry = (placement: "sidebar-person" | "more-profile") =>
    profile && (
      <button
        type="button"
        className={`${placement} profile-entry`}
        aria-label={`${profileName}, ${roleLabel(profile.role)} – ${t("Åpne min profil", "Open my profile")}`}
        onClick={() => navigate("profile")}
      >
        <UserAvatar
          user={profile}
          src={data.preferences.profileAvatar}
          size="sm"
        />
        <span className="grow">
          <strong>{profileName}</strong>{" "}
          <small>
            <RoleIndicator role={profile.role} label={roleLabel(profile.role)} />
          </small>
        </span>
        <ChevronRight className="profile-chevron" size={17} aria-hidden="true" />
      </button>
    );
  const handleProfileImageSelected = async (file: File) => {
    try {
      const decoded = await validateAndDecodeImage(
        file,
        PROFILE_AVATAR_CONSTRAINTS,
      );
      setCropSource((prev) => {
        prev?.cleanup();
        return decoded;
      });
    } catch (err) {
      if (err instanceof ImageProcessingError) {
        setToast(
          getImageErrorMessage(err.code, en, PROFILE_AVATAR_CONSTRAINTS),
        );
      } else {
        setToast(t("Kunne ikke lese bildet", "Could not read image"));
      }
    }
  };
  const handleSaveCroppedAvatar = async (processed: ProcessedImageResult) => {
    if (isRealMode && realClient) {
      await realClient.uploadProfileAvatar(processed.dataUrl);
      await onReloadWorkspace?.(period);
      setCropSource((prev) => {
        prev?.cleanup();
        return null;
      });
      setToast(t("Profilbilde oppdatert", "Profile picture updated"));
      return;
    }
    run(
      {
        type: "preferences",
        value: {
          ...api.read().preferences,
          profileAvatar: processed.dataUrl,
        },
      },
      false,
    );
    setCropSource((prev) => {
      prev?.cleanup();
      return null;
    });
    setToast(t("Profilbilde oppdatert", "Profile picture updated"));
  };
  const handleRemoveAvatar = () => {
    if (isRealMode && realClient) {
      void realClient
        .deleteProfileAvatar()
        .then(() => onReloadWorkspace?.(period))
        .then(() => setToast(t("Profilbilde fjernet", "Profile picture removed")))
        .catch((err) =>
          fail(err),
        );
      return;
    }
    prefs({ profileAvatar: "" });
  };
  const openAvatarDialog = () => {
    if (!profile) return;
    const hasAvatar = Boolean(data.preferences.profileAvatar);
    setModal({
      title: t("Profilbilde", "Profile picture"),
      layout: "center",
      size: "sm",
      body: (
        <div className="avatar-manage-modal">
          <div className="avatar-manage-preview">
            <UserAvatar
              user={profile}
              src={data.preferences.profileAvatar}
              size="xl"
            />
            <p className="muted">
              {hasAvatar
                ? t(
                    "Bytt til et nytt bilde eller fjern gjeldende profilbilde.",
                    "Replace with a new image or remove your current profile picture.",
                  )
                : t(
                    "Last opp et profilbilde. Initialene dine vises hvis du ikke velger et bilde.",
                    "Upload a profile picture. Your initials are shown when no picture is set.",
                  )}
            </p>
          </div>
          <div className="avatar-manage-actions">
            <Button
              tone="primary"
              onClick={() => {
                setModal(null);
                profileFile.current?.click();
              }}
            >
              <Upload size={16} aria-hidden="true" />
              {hasAvatar
                ? t("Bytt profilbilde", "Replace picture")
                : t("Last opp bilde", "Upload picture")}
            </Button>
            {hasAvatar && (
              <Button
                tone="danger"
                onClick={() => {
                  handleRemoveAvatar();
                  setModal(null);
                }}
              >
                <Trash2 size={16} aria-hidden="true" />
                {t("Fjern bilde", "Remove image")}
              </Button>
            )}
          </div>
        </div>
      ),
    });
  };
  const profileView = () => {
    if (!profile) return empty(t("Ingen demoprofil", "No demo profile"));
    const myGroups = data.groups.filter((g) =>
      g.members.includes(currentParticipantId),
    );
    const formattedTax = `${formatDecimalInputValue(profile.tax, uiLocale, {
      maximumFractionDigits: 2,
      useGrouping: false,
    })} %`;

    return (
      <div className="profile-control-center">
        <input
          ref={profileFile}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            void handleProfileImageSelected(file);
          }}
        />

        <Card className="profile-header-card">
          <div className="profile-header-content">
            <div className="profile-header-identity">
              <UserAvatar
                user={profile}
                src={data.preferences.profileAvatar}
                size="xl"
                interactive
                onClick={openAvatarDialog}
                ariaLabel={
                  data.preferences.profileAvatar
                    ? t("Administrer profilbilde", "Manage profile picture")
                    : t("Last opp profilbilde", "Upload profile picture")
                }
                badge={<Icons.Camera size={14} />}
              />
              <div className="profile-header-details">
                <h2 className="profile-header-name">{profileName}</h2>
                <div className="profile-header-meta">
                  {profile.username && (
                    <span className="profile-header-username">
                      @{profile.username}
                    </span>
                  )}
                  <span className="profile-header-role">
                    {profile.username && (
                      <span className="profile-meta-sep" aria-hidden="true">·</span>
                    )}
                    <RoleIndicator role={profile.role} label={roleLabel(profile.role)} variant="badge" />
                  </span>
                </div>
                <p className="profile-header-email muted">
                  {profile.email || t("Ingen e-post registrert", "No email set")}
                </p>
              </div>
            </div>
            <div className="profile-header-actions">
              <Button
                tone="secondary"
                className="profile-edit-btn"
                onClick={() => editProfile(profile)}
              >
                <Pencil size={15} aria-hidden="true" />
                {t("Rediger profil", "Edit profile")}
              </Button>
            </div>
          </div>
        </Card>

        <div className="profile-grid-shell">
          <div className="profile-cards-grid">
            <Card className="profile-section-card profile-salary-card">
              <div className="profile-card-head">
                <span className="profile-card-title">
                  <Wallet size={17} aria-hidden="true" />
                  <h2>{t("Min lønn", "My salary")}</h2>
                </span>
              </div>
              <div className="profile-salary">
                <span className="muted">
                  {t("Forventet netto per måned", "Expected monthly net")}
                </span>
                <strong>{money(expectedNet(profile))}</strong>
              </div>
              <dl className="profile-facts profile-salary-facts">
                <div>
                  <dt>{t("Brutto årslønn", "Gross annual salary")}</dt>
                  <dd>{money(profile.salary)}</dd>
                </div>
                <div>
                  <dt>{t("Skatteprosent", "Tax percentage")}</dt>
                  <dd>{formattedTax}</dd>
                </div>
              </dl>
              <Button
                tone="secondary"
                className="profile-card-action-btn"
                onClick={() => navigate("income", "salary")}
              >
                <Wallet size={16} aria-hidden="true" />
                <span>{t("Administrer lønn", "Manage salary")}</span>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </Card>

            <Card className="profile-section-card profile-security-card">
              <div className="profile-card-head">
                <span className="profile-card-title">
                  <Shield size={17} aria-hidden="true" />
                  <h2>{t("Sikkerhet", "Security")}</h2>
                </span>
              </div>
              <div className="profile-security-body">
                {isRealMode && realClient && realMeta ? (
                  <div className="profile-settings-list">
                    <Button
                      tone="ghost"
                      className="profile-link profile-security-row"
                      aria-label={t("Endre passord", "Change password")}
                      onClick={() =>
                        edit(
                          t("Endre passord", "Change password"),
                          [
                            field(
                              "currentPassword",
                              t("Nåværende passord", "Current password"),
                            ),
                            field(
                              "newPassword",
                              realMeta.me.totpEnabled
                                ? t("Nytt passord (min. 8 tegn)", "New password (min. 8 chars)")
                                : t("Nytt passord (min. 15 tegn)", "New password (min. 15 chars)"),
                            ),
                          ],
                          { currentPassword: "", newPassword: "" },
                          (f) => {
                            void realClient
                              .reauthenticate(val(f, "currentPassword"))
                              .then(() =>
                                realClient.changePassword(
                                  val(f, "currentPassword"),
                                  val(f, "newPassword"),
                                ),
                              )
                              .then(() => {
                                setModal(null);
                                setToast(t("Passord oppdatert", "Password updated"));
                              })
                              .catch((err) =>
                                fail(err),
                              );
                          },
                        )
                      }
                    >
                      <span className="profile-security-row-inner">
                        <Icons.KeyRound
                          size={17}
                          className="profile-security-leading-icon"
                          aria-hidden="true"
                        />
                        <span className="profile-security-row-copy">
                          <span className="profile-security-row-label">
                            {t("Endre passord", "Change password")}
                          </span>
                        </span>
                        <span
                          className="profile-security-trailing"
                          aria-hidden="true"
                        />
                        <ChevronRight
                          size={16}
                          className="profile-security-chevron"
                          aria-hidden="true"
                        />
                      </span>
                    </Button>
                    <Button
                      tone="ghost"
                      className="profile-link profile-security-row"
                      onClick={() => {
                        if (realMeta.me.totpEnabled) {
                          edit(
                            t("Deaktiver 2FA", "Disable 2FA"),
                            [
                              field("password", t("Passord", "Password")),
                              field("code", t("Tofaktorkode eller gjenopprettingskode", "2FA code or recovery code")),
                              field(
                                "newPassword",
                                t(
                                  "Nytt passord (påkrevd hvis < 15 tegn)",
                                  "New password (required if < 15 chars)",
                                ),
                              ),
                            ],
                            { password: "", code: "", newPassword: "" },
                            (f) => {
                              void realClient
                                .reauthenticate(val(f, "password"), val(f, "code"))
                                .then(() =>
                                  realClient.disableTotp(val(f, "newPassword") || undefined),
                                )
                                .then(async () => {
                                  await onReloadWorkspace?.(period);
                                  setModal(null);
                                  setToast(t("2FA deaktivert", "2FA disabled"));
                                })
                                .catch((err) =>
                                  fail(err),
                                );
                            },
                          );
                        } else {
                          void realClient
                            .setupTotp()
                            .then(({ secret }) => {
                              edit(
                                t("Aktiver 2FA (TOTP)", "Enable 2FA (TOTP)"),
                                [field("code", t("6-sifret kode fra app", "6-digit authenticator code"))],
                                { code: "" },
                                (f) => {
                                  void realClient
                                    .enableTotp(val(f, "code"))
                                    .then(async ({ recoveryCodes }) => {
                                      await onReloadWorkspace?.(period);
                                      setModal(null);
                                      setRecoveryCodesModal({
                                        codes: recoveryCodes,
                                        generatedAt: new Date().toISOString(),
                                      });
                                    })
                                    .catch((err) =>
                                      fail(err),
                                    );
                                },
                                <div className="stack">
                                  <small className="muted">
                                    {t("TOTP-hemmelighet", "TOTP secret")}
                                  </small>
                                  <code>{secret}</code>
                                </div>,
                              );
                            })
                            .catch((err) =>
                              fail(err),
                            );
                        }
                      }}
                    >
                      <span className="profile-security-row-inner">
                        <Shield
                          size={17}
                          className="profile-security-leading-icon"
                          aria-hidden="true"
                        />
                        <span className="profile-security-row-copy">
                          <span className="profile-security-row-label">
                            {t(
                              "Tofaktorautentisering (2FA)",
                              "Two-factor authentication (2FA)",
                            )}
                          </span>
                          <span
                            className={`profile-security-status ${
                              realMeta.me.totpEnabled
                                ? "is-enabled"
                                : "is-disabled"
                            }`}
                          >
                            {realMeta.me.totpEnabled ? (
                              <Icons.CheckCircle2
                                size={13}
                                className="profile-security-status-icon"
                                aria-hidden="true"
                              />
                            ) : (
                              <Icons.CircleOff
                                size={13}
                                className="profile-security-status-icon"
                                aria-hidden="true"
                              />
                            )}
                            <span className="profile-security-status-text">
                              {realMeta.me.totpEnabled
                                ? t("Aktivert", "Enabled")
                                : t("Deaktivert", "Disabled")}
                            </span>
                          </span>
                        </span>
                        <span
                          className="profile-security-trailing"
                          aria-hidden="true"
                        />
                        <ChevronRight
                          size={16}
                          className="profile-security-chevron"
                          aria-hidden="true"
                        />
                      </span>
                    </Button>
                    <Button
                      tone="ghost"
                      className="profile-link profile-security-row"
                      onClick={() => setMakingCodes(true)}
                    >
                      <span className="profile-security-row-inner">
                        <Icons.LifeBuoy size={17} className="profile-security-leading-icon" aria-hidden="true" />
                        <span className="profile-security-row-copy">
                          <span className="profile-security-row-label">{t("Gjenopprettingskoder", "Recovery codes")}</span>
                        </span>
                        <span className="profile-security-count">{realMeta.me.unusedRecoveryCodes ?? 0}</span>
                        <ChevronRight size={16} className="profile-security-chevron" aria-hidden="true" />
                      </span>
                    </Button>
                    <Button
                      tone="ghost"
                      className="profile-link profile-security-row"
                      onClick={() => openPrivateAccess()}
                    >
                      <span className="profile-security-row-inner">
                        <Shield size={17} className="profile-security-leading-icon" aria-hidden="true" />
                        <span className="profile-security-row-copy">
                          <span className="profile-security-row-label">{t("Tilgang til privatøkonomien din", "Access to your private finances")}</span>
                        </span>
                        <ChevronRight size={16} className="profile-security-chevron" aria-hidden="true" />
                      </span>
                    </Button>
                    <Button
                      tone="ghost"
                      className="profile-link profile-security-row"
                      onClick={() =>
                        setModal({
                          title: t("Aktive økter", "Active sessions"),
                          size: "md",
                          body: (
                            <div className="stack">
                              {realMeta.sessions.map((s) => (
                                <div className="row" key={s.id}>
                                  <div className="grow">
                                    <strong>
                                      {s.deviceLabel || t("Nettleserøkt", "Browser session")}
                                    </strong>
                                    <small className="muted">
                                      {s.ipAddress || "—"} ·{" "}
                                      {displayTimestamp(s.lastSeenAt, data.systemSettings.timeZone)}
                                    </small>
                                  </div>
                                  {!s.isCurrent && (
                                    <Button
                                      tone="danger"
                                      onClick={() => {
                                        void realClient
                                          .revokeSession(s.id)
                                          .then(() => onReloadWorkspace?.(period))
                                          .then(() => {
                                            setModal(null);
                                            setToast(t("Økt avsluttet", "Session revoked"));
                                          })
                                          .catch((err) =>
                                            setToast(
                                              err instanceof Error ? err.message : String(err),
                                            ),
                                          );
                                      }}
                                    >
                                      {t("Avslutt", "Revoke")}
                                    </Button>
                                  )}
                                </div>
                              ))}
                              <Button
                                tone="danger"
                                onClick={() => {
                                  void realClient
                                    .logoutAll()
                                    .then(() => {
                                      setModal(null);
                                      onSignedOut?.();
                                    })
                                    .catch((err) =>
                                      isSessionLost(err) ? onSignedOut?.() : fail(err),
                                    );
                                }}
                              >
                                {t("Logg ut alle økter", "Sign out all sessions")}
                              </Button>
                            </div>
                          ),
                        })
                      }
                    >
                      <span className="profile-security-row-inner">
                        <Monitor
                          size={17}
                          className="profile-security-leading-icon"
                          aria-hidden="true"
                        />
                        <span className="profile-security-row-copy">
                          <span className="profile-security-row-label">
                            {t("Aktive økter", "Active sessions")}
                          </span>
                        </span>
                        <span className="profile-security-count">
                          {realMeta.sessions.length}
                        </span>
                        <ChevronRight
                          size={16}
                          className="profile-security-chevron"
                          aria-hidden="true"
                        />
                      </span>
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="profile-settings-list">
                      {(
                        [
                          [Icons.KeyRound, t("Endre passord", "Change password")],
                          [
                            Shield,
                            t(
                              "Tofaktorautentisering (2FA)",
                              "Two-factor authentication (2FA)",
                            ),
                          ],
                          [Monitor, t("Aktive økter", "Active sessions")],
                        ] as const
                      ).map(([Icon, label]) => (
                        <Button
                          key={label}
                          disabled
                          tone="ghost"
                          className="profile-link profile-security-row"
                          aria-label={label}
                        >
                          <span className="profile-security-row-inner">
                            <Icon
                              size={17}
                              className="profile-security-leading-icon"
                              aria-hidden="true"
                            />
                            <span className="profile-security-row-copy">
                              <span className="profile-security-row-label">
                                {label}
                              </span>
                            </span>
                            <span
                              className="profile-security-trailing"
                              aria-hidden="true"
                            />
                            <Icons.LockKeyhole
                              size={15}
                              className="profile-security-chevron"
                              aria-hidden="true"
                            />
                          </span>
                        </Button>
                      ))}
                    </div>
                    <small className="profile-note">
                      {t(
                        "Passord, 2FA og økter krever ekte innlogging og er ikke tilgjengelig i demoen.",
                        "Passwords, 2FA and sessions require real sign-in and are unavailable in the demo.",
                      )}
                    </small>
                  </>
                )}
              </div>
            </Card>

            <Card className="profile-section-card profile-appearance-card">
              <div className="profile-card-head">
                <span className="profile-card-title">
                  <Icons.Palette size={17} aria-hidden="true" />
                  <h2>{t("Utseende", "Appearance")}</h2>
                </span>
              </div>
              <Field label={t("Tema", "Theme")} group>
                <div className="segmented profile-theme-segmented" role="group" aria-label={t("Tema", "Theme")}>
                  {(
                    [
                      ["system", Monitor, t("System", "System")],
                      ["light", Sun, t("Lys", "Light")],
                      ["dark", Moon, t("Mørk", "Dark")],
                    ] as const
                  ).map(([id, Icon, label]) => (
                    <button
                      type="button"
                      key={id}
                      aria-pressed={data.preferences.theme === id}
                      onClick={() => prefs({ theme: id })}
                    >
                      <Icon size={16} aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label={t("Aksentfarge", "Accent color")} group>
                <div
                  className="swatches profile-accent-swatches"
                  role="group"
                  aria-label={t("Aksentfarge", "Accent color")}
                >
                  {palette.map((c) => {
                    const colorLabel = paletteNames[c]
                      ? t(paletteNames[c][0], paletteNames[c][1])
                      : c;
                    return (
                      <button
                        type="button"
                        key={c}
                        title={colorLabel}
                        aria-label={colorLabel}
                        aria-pressed={data.preferences.accent === c}
                        style={{ background: c }}
                        onClick={() => prefs({ accent: c })}
                      >
                        {data.preferences.accent === c && (
                          <Check size={16} strokeWidth={2.75} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </Field>
            </Card>

            <Card className="profile-section-card profile-preferences-card">
              <div className="profile-card-head">
                <span className="profile-card-title">
                  <Icons.SlidersHorizontal size={17} aria-hidden="true" />
                  <h2>{t("Preferanser", "Preferences")}</h2>
                </span>
              </div>
              <Field label={t("Språk", "Language")} group>
                <Select
                  label={t("Språk", "Language")}
                  value={data.preferences.language}
                  onChange={(v) =>
                    prefs({ language: v as Preferences["language"] })
                  }
                  options={[
                    { value: "nb", label: "Norsk bokmål" },
                    { value: "en", label: "English" },
                  ]}
                />
              </Field>
              <Button
                tone="ghost"
                className="profile-link profile-security-row"
                onClick={customize}
              >
                <span className="profile-security-row-inner">
                  <Icons.LayoutGrid
                    size={17}
                    className="profile-security-leading-icon"
                    aria-hidden="true"
                  />
                  <span className="profile-security-row-copy">
                    <span className="profile-security-row-label">
                      {t("Tilpass dashboard", "Customize dashboard")}
                    </span>
                  </span>
                  <ChevronRight
                    size={16}
                    className="profile-security-chevron"
                    aria-hidden="true"
                  />
                </span>
              </Button>
            </Card>

            {myGroups.length > 0 && (
              <Card className="profile-section-card profile-groups-card">
                <div className="profile-card-head">
                  <span className="profile-card-title">
                    <Users size={17} aria-hidden="true" />
                    <h2>{t("Mine grupper", "My groups")}</h2>
                  </span>
                </div>
                <div className="profile-settings-list">
                  {myGroups.map((g) => (
                    <button
                      type="button"
                      key={g.id}
                      className="btn btn-ghost profile-link profile-group-row"
                      onClick={() => {
                        setScope(g.id);
                        navigate("home");
                      }}
                    >
                      {g.private ? (
                        <Icons.Lock size={15} aria-hidden="true" />
                      ) : (
                        <Users size={15} aria-hidden="true" />
                      )}
                      <span className="profile-security-row-copy">
                        {g.name}
                        <small>
                          {g.private
                            ? t("Privat", "Private")
                            : t("Felles", "Shared")}{" "}
                          ·{" "}
                          {t(
                            `${g.members.length} ${g.members.length === 1 ? "medlem" : "medlemmer"}`,
                            `${g.members.length} ${g.members.length === 1 ? "member" : "members"}`,
                          )}
                        </small>
                      </span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </Card>
            )}
          </div>
        </div>

        {isRealMode && realClient && (
          <div className="profile-account-footer">
            <Button
              tone="secondary"
              className="profile-signout-btn"
              onClick={() => {
                void realClient
                  .logout()
                  .then(() => onSignedOut?.())
                  .catch((err) =>
                    isSessionLost(err) ? onSignedOut?.() : fail(err),
                  );
              }}
            >
              <Icons.LogOut size={16} aria-hidden="true" />
              {t("Logg ut", "Sign out")}
            </Button>
          </div>
        )}
      </div>
    );
  };
  const salaryView = () => (
    <Card className="compact-card profile-card">
      {head(
        t("Min lønn", "My salary"),
        profile && editButton(() => editSalary(profile)),
      )}
      {profile && (
        <>
          <div className="profile-identity">
            <UserAvatar
              user={profile}
              src={data.preferences.profileAvatar}
              size="md"
            />
            <strong>{composeFullName(profile)}</strong>
          </div>
          <div className="profile-salary">
            <span className="muted">
              {t("Forventet netto per måned", "Expected monthly net")}
            </span>
            <strong>{money(expectedNet(profile))}</strong>
          </div>
          <dl className="profile-facts">
            <div>
              <dt>{t("Brutto årslønn", "Gross annual salary")}</dt>
              <dd>{money(profile.salary)}</dd>
            </div>
            <div>
              <dt>{t("Skatteprosent", "Tax percentage")}</dt>
              <dd>
                {formatDecimalInputValue(profile.tax, uiLocale, {
                  maximumFractionDigits: 2,
                  useGrouping: false,
                })}{" "}
                %
              </dd>
            </div>
          </dl>
          <small className="profile-note">
            {t(
              "Beregnes fra brutto årslønn, skattesats og eventuelle faste tillegg og trekk.",
              "Calculated from gross annual salary, tax rate and any recurring adjustments.",
            )}
          </small>
        </>
      )}
    </Card>
  );
  const loansView = () => {
    const scopedLoans = data.loans.filter((l) => groups.includes(l.group));
    const term = query.trim().toLocaleLowerCase();
    const filteredLoans = scopedLoans.filter((l) => {
      const lender = data.vendors.find((v) => v.id === l.lender);
      return (
        (!term ||
          [l.name, lender?.name, groupName(l.group)].some((v) =>
            v?.toLocaleLowerCase().includes(term),
          )) &&
        (loanStatus === "all" ||
          (loanStatus === "active" ? l.active : !l.active))
      );
    });
    const loanChips: ActiveFilterChip[] =
      loanStatus !== "all"
        ? [
            {
              id: "status",
              label:
                loanStatus === "active"
                  ? t("Aktivt", "Active")
                  : t("Avsluttet", "Ended"),
              removeLabel: t("Fjern statusfilter", "Remove status filter"),
              onRemove: () => setLoanStatus("all"),
            },
          ]
        : [];
    return (
      <>
        <PageActionToolbar
          left={
            scopedLoans.length > 0 || query || loanChips.length > 0 ? (
              <ListToolbar
                className="loans-toolbar-search"
                searchValue={query}
                onSearchChange={setQuery}
                searchPlaceholder={t("Søk lån…", "Search loans…")}
                searchLabel={t("Søk lån", "Search loans")}
                clearSearchLabel={t("Tøm søk", "Clear search")}
                filterLabel={t("Filter", "Filter")}
                activeFilterCount={loanChips.length}
                onOpenFilters={() => {
                  setLoanDraft({ status: loanStatus });
                  setLoanDrawerOpen(true);
                }}
              />
            ) : (
              <span className="muted">
                {t("Oversikt over aktive og avsluttede lån", "Overview of active and closed loans")}
              </span>
            )
          }
          right={newButton(t("Nytt lån", "New loan"), () => editLoan())}
        />
        <MobileFilterDrawer
          open={loanDrawerOpen}
          title={t("Filtrer lån", "Filter loans")}
          activeCount={loanDraft.status !== "all" ? 1 : 0}
          resetLabel={t("Nullstill", "Reset")}
          applyLabel={t("Bruk", "Apply")}
          closeLabel={t("Lukk filter", "Close filters")}
          onReset={() => {
            setLoanDraft({ status: "all" });
            setLoanStatus("all");
          }}
          onApply={() => {
            setLoanStatus(loanDraft.status);
            setLoanDrawerOpen(false);
          }}
          onClose={() => setLoanDrawerOpen(false)}
        >
          <Field label={t("Status", "Status")}>
            <Select
              label={t("Status", "Status")}
              value={loanDraft.status}
              onChange={(value) => setLoanDraft({ status: value })}
              options={[
                { value: "all", label: t("Alle statuser", "All statuses") },
                { value: "active", label: t("Aktivt", "Active") },
                { value: "ended", label: t("Avsluttet", "Ended") },
              ]}
            />
          </Field>
        </MobileFilterDrawer>
        {(loanChips.length > 0 || query) && (
          <ActiveFilterChips
            chips={loanChips}
            countText={`${filteredLoans.length} ${t("av", "of")} ${scopedLoans.length}`}
            clearLabel={t("Nullstill filtre", "Clear filters")}
            onClearAll={() => {
              setQuery("");
              setLoanStatus("all");
            }}
          />
        )}
        <div className="two-col">
          {filteredLoans.map((l) => (
            <Card key={l.id}>
              <div className="loan-card-header">
                <div className="loan-card-title">
                  <h3>{l.name}</h3>
                  <ArtworkItem
                    item={data.vendors.find((v) => v.id === l.lender)}
                    showName
                    compact
                  />
                </div>
                <Chip tone={l.active ? "success" : "neutral"}>
                  {l.active ? t("Aktivt", "Active") : t("Avsluttet", "Ended")}
                </Chip>
              </div>
              <h2 className="loan-total">
                <FinancialAmount>{money(l.balance, 0)}</FinancialAmount>
              </h2>
              <div className="bar">
                <i
                  style={{
                    width:
                      Math.max(
                        0,
                        100 - (l.balance / Math.max(1, l.principal)) * 100,
                      ) + "%",
                  }}
                />
              </div>
              <div className="loan-metrics-strip">
                <div className="loan-metric-cell">
                  <span>{t("Terminbeløp", "Installment")}</span>
                  <strong>{money(l.term, 0)}</strong>
                </div>
                <div className="loan-metric-cell">
                  <span>{t("Rente", "Rate")}</span>
                  <strong>{l.rate}%</strong>
                </div>
                <div className="loan-metric-cell">
                  <span>{t("Løpetid", "Term")}</span>
                  <strong>
                    {l.months} {t("mnd.", "mo.")}
                  </strong>
                </div>
              </div>
              <div className="card-actions">
                <Button
                  onClick={() =>
                    setModal({
                      title: l.name,
                      layout: "wide",
                      body: (
                        <>
                          {isRealMode && realClient && l.active && (
                            <div className="action-row">
                              {([
                                ["extraRepayment", t("Ekstra avdrag", "Extra repayment")],
                                ["rateChange", t("Endre rente", "Change rate")],
                                ["deferral", t("Avdragsfrihet", "Deferral")],
                                ["reconcile", t("Avstem saldo", "Reconcile balance")],
                                ["close", t("Avslutt lån", "Close loan")],
                              ] as const).map(([kind, label]) => (
                                <Button key={kind} tone="secondary" onClick={() => openAction(loanOperation(kind, l, actionContext))}>
                                  {label}
                                </Button>
                              ))}
                            </div>
                          )}
                          <LoanSchedule referenceDate={today} loan={l} client={realClient} money={money} t={t} en={en} />
                        </>
                      ),
                      footer: (
                        <Button onClick={() => editLoan(l)}>
                          <Pencil size={16} />
                          {t("Rediger", "Edit")}
                        </Button>
                      ),
                    })
                  }
                >
                  {t("Se detaljer", "View details")}
                  <ChevronRight size={16} />
                </Button>
              </div>
            </Card>
          ))}
        </div>
        {!filteredLoans.length &&
          empty(t("Ingen lån funnet", "No loans found"))}
      </>
    );
  };
  const privateView = () => (
    <div className="two-col">
      {(["lent", "borrowed"] as const).map((dir) => {
        const items = data.privateLoans.filter((l) => l.direction === dir);
        return (
          <Card key={dir}>
            {head(
              dir === "lent"
                ? t("Lånt bort", "Lent out")
                : t("Lånt fra", "Borrowed"),
              <Button onClick={() => editPrivate(undefined, dir)}>
                <Plus size={16} />
                {t("Nytt", "New")}
              </Button>,
            )}
            {items.map((l) => (
              <ResponsiveListItem
                key={l.id}
                className="private-loan-item"
                leading={
                  <div
                    className={
                      "tile " + (dir === "lent" ? "tile-lent" : "tile-borrowed")
                    }
                  >
                    {dir === "lent" ? (
                      <ArrowUpRight size={18} />
                    ) : (
                      <ArrowDownLeft size={18} />
                    )}
                  </div>
                }
                title={l.name}
                amount={
                  <FinancialAmount
                    tone={dir === "lent" ? "positive" : "default"}
                  >
                    {money(l.balance)}
                  </FinancialAmount>
                }
                subtitle={l.counterparty}
                meta={
                  <span className="template-date">
                    {t("Forfall", "Due")}{" "}
                    <time dateTime={l.due}>{displayDate(l.due)}</time>
                  </span>
                }
                actions={
                  <>
                    <Button
                      className="rlist-action-compact"
                      aria-label={t("Registrer avdrag", "Repay: record repayment")}
                      onClick={() =>
                        edit(
                          t("Registrer avdrag", "Record repayment"),
                          [field("amount", t("Beløp", "Amount"), "amount")],
                          { amount: "" },
                          (f) => {
                            const v = cent(f, "amount");
                            if (v <= 0 || v > l.balance)
                              return setToast(
                                t("Ugyldig beløp", "Invalid amount"),
                              );
                            run({
                              type: "save",
                              collection: "privateLoans",
                              item: { ...l, balance: l.balance - v },
                            });
                          },
                        )
                      }
                    >
                      <Plus size={15} aria-hidden="true" />
                      {t("Avdrag", "Repay")}
                    </Button>
                    {!isRealMode && editButton(() => editPrivate(l))}
                  </>
                }
              />
            ))}
            {!items.length &&
              empty(t("Ingen private lån", "No private loans"))}
          </Card>
        );
      })}
    </div>
  );
  const loanContent = () =>
    tab === "private" ? (
      privateView()
    ) : tab === "cards" ? (
      <>
        <PageActionToolbar
          left={
            <span className="muted">
              {t("Kredittkort og videreført saldo", "Credit cards and carried balances")}
            </span>
          }
          right={newButton(t("Nytt kort", "New card"), () => editCard())}
        />
        <Card className="compact-card">
          {head(t("Kredittkort", "Credit cards"))}
          {data.cards.map((c) => (
            <ResponsiveListItem
              key={c.id}
              leading={
                <div className="tile">
                  <CreditCard size={18} />
                </div>
              }
              title={c.name}
              amount={
                <FinancialAmount tone={c.balance > 0 ? "warning" : "default"}>
                  {money(c.balance)}
                </FinancialAmount>
              }
              subtitle={`${t("Videreført gjeld", "Carried debt")} · ${person(c.person)}`}
              meta={
                c.limit > 0
                  ? `${t("Grense", "Limit")}: ${money(c.limit, 0)}`
                  : undefined
              }
              actions={<>
                {isRealMode && realClient && (
                  <Button
                    className="rlist-action-compact"
                    aria-label={t("Registrer faktura og nedbetaling", "Record invoice and repayment") + ": " + c.name}
                    onClick={() => setModal({
                      title: c.name,
                      body: (
                        <div className="action-row">
                          <Button tone="secondary" onClick={() => openAction(cardAction("invoice", c.id, actionContext))}>
                            {t("Månedens faktura", "Monthly invoice")}
                          </Button>
                          <Button tone="secondary" onClick={() => openAction(cardAction("repayment", c.id, actionContext))}>
                            {t("Nedbetal gjeld", "Repay debt")}
                          </Button>
                        </div>
                      ),
                    })}
                  >
                    <Plus size={15} aria-hidden="true" />
                    {t("Registrer", "Record")}
                  </Button>
                )}
                {editButton(() => editCard(c))}
              </>}
            />
          ))}
          {!data.cards.length && empty(t("Ingen kredittkort", "No credit cards"))}
        </Card>
      </>
    ) : tab === "refinance" ? isRealMode ? (
      (() => {
        const group = data.groups.find(item => item.id === activeSharedGroupId);
        return group && realClient && onReloadWorkspace ? (
          <RefinanceEditor key={group.id} client={realClient} group={group} loans={data.loans}
            t={t} person={person} today={today} locale={uiLocale}
            onSaved={async () => { await onReloadWorkspace(period); }} />
        ) : empty(t("Velg en tilgjengelig gruppe.", "Select an available group."));
      })()
    ) : (
      <Refinance
        t={t}
        money={money}
        currency={currencySymbol}
        locale={uiLocale}
        create={(a, b, c) =>
          editLoan({
            id: uid(),
            name: t("Refinansiering", "Refinancing"),
            lender: "bank",
            group: "house",
            principal: a + b + c,
            balance: a + b + c,
            rate: 0,
            fee: 0,
            term: 0,
            months: 60,
            day: 15,
            rule: "income",
            debtRule: "equal",
            type: "annuity",
            active: true,
          }, true)
        }
      />
    ) : tab === "forecast" ? (
      <div className="two-col debt-forecast-grid">
        {data.loans
          .filter((l) => groups.includes(l.group))
          .map((l) => {
            if (isRealMode && realClient) return (
              <Card key={l.id} className="debt-forecast-card">
                {head(l.name)}
                <LoanSchedule referenceDate={today} loan={l} client={realClient} money={money} t={t} en={en} />
              </Card>
            );
            const milestones = schedule(l).filter(
              (r) => r.i === 1 || r.i % 12 === 0 || r.i === l.months,
            );
            return (
              <Card key={l.id} className="debt-forecast-card">
                {head(l.name)}
                <div className="profile-salary">
                  <span className="muted">
                    {t("Nåværende restgjeld", "Current balance")}
                  </span>
                  <strong>{money(l.balance)}</strong>
                </div>
                <div className="forecast-table-head">
                  <span>{t("Måned", "Month")}</span>
                  <span>{t("Forventet restgjeld", "Expected balance")}</span>
                </div>
                <div
                  className="debt-milestones"
                  tabIndex={0}
                  aria-label={
                    t(
                      "Illustrativ gjeldsutvikling",
                      "Illustrative debt projection",
                    ) +
                    " – " +
                    l.name
                  }
                >
                  {milestones.map((r) => (
                    <div key={r.i} className="debt-milestone">
                      <div className="row">
                        <span className="muted">{r.i}</span>
                        <strong>{money(r.balance, 0)}</strong>
                      </div>
                      <div className="bar">
                        <i
                          style={{
                            width:
                              Math.max(
                                0,
                                Math.min(
                                  100,
                                  (r.balance / Math.max(1, l.balance)) * 100,
                                ),
                              ) + "%",
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <small className="profile-note">
                  {t(
                    "Illustrativ terminplan · første, årlige og siste termin",
                    "Illustrative schedule · first, annual and final term",
                  )}
                </small>
              </Card>
            );
          })}
      </div>
    ) : (
      loansView()
    );
  const registryView = () => (
    <>
      {!wideRegistry && (
        <Select
          label={t("Velg register", "Choose registry")}
          value={reg}
          onChange={(v) => setReg(v as RegistryType)}
          options={(Object.keys(registryLabels) as RegistryType[]).map(
            (value) => ({ value, label: registryLabels[value][en ? 1 : 0] }),
          )}
        />
      )}
      <div className="registry-grid">
        {(wideRegistry
          ? (Object.keys(registryLabels) as RegistryType[])
          : [reg]
        ).map((k) => (
          <Card key={k} className="registry-card">
            {head(
              registryLabels[k][en ? 1 : 0],
              newButton(t("Legg til", "Add"), () => editRegistry(k)),
            )}
            <SearchList
              items={data[k]}
              placeholder={t("Søk i register…", "Search registry…")}
              render={(item) => (
                <div className="list-row" key={item.id}>
                  <ArtworkItem
                    item={item}
                    category={k === "categories" ? item : undefined}
                  />
                  <div className="grow">
                    <strong>{item.name}</strong>
                    {item.description && <small>{item.description}</small>}
                  </div>
                  {editButton(() => editRegistry(k, item))}
                </div>
              )}
            />
          </Card>
        ))}
      </div>
    </>
  );
  const settingsView = () =>
    tab === "registers" ? (
      registryView()
    ) : tab === "household" ? (
      <div className="two-col aligned-cards">
        {isGroupAdmin && (
          <p className="muted group-admin-note">
            {t(
              "Gruppeoversikten er begrenset til demogruppene dine. Endring av roller og gruppetilganger krever backend.",
              "Group overview is limited to your demo groups. Changing roles and group grants requires the backend.",
            )}
          </p>
        )}
        <Card className="user-admin">
          <div className="section-head">
            <div className="user-admin-heading">
              <h2>{t("Brukere og deltakere", "Users and participants")}</h2>
              <AccountStatusLegend t={t} />
            </div>
            {isAdmin && newButton(t("Ny deltaker", "New participant"), () => editPerson())}
          </div>
          <SearchList
            items={
              isAdmin
                ? data.people
                : data.people.filter((p) =>
                    data.groups.some(
                      (g) =>
                        g.members.includes(currentParticipantId) &&
                        g.members.includes(p.id),
                    ),
                  )
            }
            placeholder={t("Søk deltakere…", "Search participants…")}
            render={(p) => {
              const canAdminSetSalary =
                isAdmin &&
                p.id !== currentParticipantId &&
                (isRealMode ? p.canSetSalary === true : !p.username);
              const fullName = composeFullName(p);
              return (
                <div className="list-row" key={p.id}>
                  <div className="grow">
                    <UserIdentity
                      user={p}
                      avatarSrc={
                        p.id === profile?.id
                          ? data.preferences.profileAvatar
                          : undefined
                      }
                      avatarSize="md"
                      nameFormat="full"
                      showUsername
                      secondary={<RoleIndicator role={p.role} label={roleLabel(p.role)} />}
                      wrap
                      avatarStatus={
                        p.accountStatus && (
                          <AccountStatusIndicator status={p.accountStatus} name={fullName} t={t} />
                        )
                      }
                    />
                  </div>
                  {isAdmin && (
                    <div className="list-row-actions">
                      {canAdminSetSalary && (
                        <Button
                          tone="ghost"
                          className="icon-btn"
                          aria-label={t(`Definer lønn for ${fullName}`, `Set salary for ${fullName}`)}
                          title={t("Definer lønn", "Set salary")}
                          onClick={() => editSalary(p)}
                        >
                          <Wallet size={17} />
                        </Button>
                      )}
                      {isRealMode && p.id !== currentParticipantId && (
                        <Button
                          tone="ghost"
                          className="icon-btn"
                          aria-label={t(`Tilgang til privatøkonomien til ${fullName}`, `Access to the private finances of ${fullName}`)}
                          title={t("Tilgang til privatøkonomi", "Access to private finances")}
                          onClick={() => openPrivateAccess(p)}
                        >
                          <Shield size={17} />
                        </Button>
                      )}
                      {editButton(() => editPerson(p))}
                    </div>
                  )}
                </div>
              );
            }}
          />
        </Card>
        <Card>
          {head(
            t("Økonomiske grupper", "Financial groups"),
            isAdmin
              ? newButton(t("Ny gruppe", "New group"), () => editGroup())
              : undefined,
          )}
          <SearchList
            items={
              isAdmin
                ? data.groups
                : data.groups.filter((g) =>
                    g.members.includes(currentParticipantId),
                  )
            }
            placeholder={t("Søk grupper…", "Search groups…")}
            render={(g) => (
              <div className="list-row" key={g.id}>
                <div className="tile">
                  <Users size={18} />
                </div>
                <div className="grow">
                  <strong>{g.name}</strong>
                  <small>
                    {g.private ? t("Privat", "Private") : t("Felles", "Shared")}{" "}
                    · {g.members.length}
                  </small>
                </div>
                {realClient && !g.private && (isAdmin || realMeta?.managedGroupIds?.includes(g.id)) && (
                  <Button tone="ghost" className="icon-btn" title={t("Hvem kan endre fordelingen", "Who may change the allocation")}
                    aria-label={t(`Hvem kan endre fordelingen i ${g.name}`, `Who may change the allocation in ${g.name}`)}
                    onClick={() => openAllocationPermissions(g)}>
                    <Shield size={17} />
                  </Button>
                )}
                {isAdmin && editButton(() => editGroup(g))}
              </div>
            )}
          />
        </Card>
      </div>
    ) : tab === "system" ? (
      <div className="three-col-shell system-layout-shell">
        <div className="three-col-cards system-layout">
          <Card className="system-card">
            {isRealMode && realClient && realMeta ? (
              <>
                {head(t("Data og sikkerhetskopi", "Data & backups"))}
                <p className="muted system-card-desc">
                  {t(
                    "Eksporter data du selv har tilgang til, eller opprett en sikkerhetskopi på serveren.",
                    "Export the data you have access to yourself, or create a backup on the server.",
                  )}
                </p>
                <div className="system-data-actions">
                  <Button
                    tone="primary"
                    onClick={() => {
                      void realClient
                        .createBackup()
                        .then(async () => {
                          await onReloadWorkspace?.(period);
                          setToast(t("Sikkerhetskopi opprettet", "Backup created"));
                        })
                        .catch((err) =>
                          fail(err),
                        );
                    }}
                  >
                    <Shield size={17} />
                    {t("Opprett sikkerhetskopi", "Create backup")}
                  </Button>
                  <Button
                    tone="secondary"
                    onClick={() => {
                      void realClient
                        .exportData()
                        .then((payload) =>
                          download(
                            `kost-export-${period}.json`,
                            JSON.stringify(payload, null, 2),
                          ),
                        )
                        .catch((err) =>
                          fail(err),
                        );
                    }}
                  >
                    <Download size={17} />
                    {t("Eksporter data", "Export data")}
                  </Button>
                </div>
                {realMeta.systemStatus?.backupEncryption && (
                  <BackupEncryption
                    state={realMeta.systemStatus.backupEncryption}
                    t={t}
                    onChange={(enabled) => {
                      void realClient
                        .setBackupEncryption(enabled)
                        .then(async () => {
                          await onReloadWorkspace?.(period);
                          setToast(enabled ? t("Kryptering slått på", "Encryption turned on") : t("Kryptering slått av", "Encryption turned off"));
                        })
                        .catch(fail);
                    }}
                  />
                )}
                {realMeta.backups.length > 0 && (
                  <div className="stack system-backup-list">
                    {realMeta.backups.slice(0, 5).map((b) => (
                      <Line
                        key={b.id}
                        label={b.fileName}
                        value={`${Math.max(1, Math.round(b.sizeBytes / 1024))} KB · ${b.isEncrypted ? t("kryptert", "encrypted") : t("ikke kryptert", "not encrypted")}${b.availability === "SERVER_ONLY" ? t(" · bare på serveren", " · on the server only") : b.availability === "MISSING" ? t(" · filen mangler", " · file missing") : ""}`}
                      />
                    ))}
                    {realMeta.backups.slice(0, 5).some((b) => b.availability === "SERVER_ONLY") && (
                      <p className="muted">
                        {t(
                          "Kopier merket «bare på serveren» er ikke kryptert med serverens nøkkel og kan ikke lastes ned gjennom Kost. Bare den som drifter serveren, kan hente dem.",
                          "Copies marked “on the server only” are not encrypted with the server's key and cannot be downloaded through Kost. Only whoever runs the server can fetch them.",
                        )}
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {head(t("Demodata", "Demo data"))}
                <p className="muted system-card-desc">
                  {t(
                    "Eksporter eller importer fiktive data fra demoen.",
                    "Export or import fictional demo data.",
                  )}
                </p>
                <div className="system-data-actions">
                  <Button
                    tone="secondary"
                    onClick={() =>
                      download(
                        "kost-demo.json",
                        JSON.stringify({ format: "kost-demo-v1", data }, null, 2),
                      )
                    }
                  >
                    <Download size={17} />
                    {t("Eksporter demo", "Export demo")}
                  </Button>
                  <label className="btn btn-secondary file-action">
                    <Upload size={17} />
                    {t("Importer demo", "Import demo")}
                    <input
                      aria-label={t("Importer demo", "Import demo")}
                      type="file"
                      accept=".json"
                      onChange={async (e) => {
                        try {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          e.target.value = "";
                          const v = JSON.parse(await f.text());
                          if (v.format !== "kost-demo-v1")
                            throw Error("Invalid format");
                          run({ type: "restore", data: v.data });
                        } catch {
                          setToast(t("Ugyldig demofil", "Invalid demo file"));
                        }
                      }}
                    />
                  </label>
                  <Button
                    className="demo-reset"
                    tone="danger"
                    onClick={() => {
                      if (
                        confirm(
                          t("Nullstill alle demodata?", "Reset all demo data?"),
                        )
                      ) {
                        run({ type: "reset" });
                        setPeriod("2026-12");
                        setScope("mine");
                      }
                    }}
                  >
                    <Trash2 size={17} />
                    {t("Nullstill demo", "Reset demo")}
                  </Button>
                </div>
              </>
            )}
          </Card>
          <Card className="system-card">
            {head(t("Systeminnstillinger", "System settings"))}
            <Field label={t("Tidssone", "Time zone")}>
              <Select
                label={t("Tidssone", "Time zone")}
                value={data.systemSettings.timeZone}
                search={{
                  placeholder: t("Søk tidssone…", "Search time zone…"),
                  emptyLabel: t("Ingen tidssoner funnet", "No time zones found"),
                }}
                onChange={(timeZone) => systemPrefs({ timeZone })}
                options={Array.from(
                  new Set([...timeZones, data.systemSettings.timeZone]),
                )
                  .sort()
                  .map((value) => ({ value, label: value }))}
              />
            </Field>
            <Field label={t("Valutasymbol", "Currency symbol")}>
              <Select
                label={t("Valutasymbol", "Currency symbol")}
                value={data.systemSettings.currency}
                onChange={(currency) => systemPrefs({ currency })}
                options={["kr", "€", "$", "£"].map((value) => ({
                  value,
                  label: value,
                }))}
              />
            </Field>
            <p className="muted system-card-note">
              {t(
                "Endrer kun visningen, ingen valutakonvertering.",
                "Display only, no currency conversion.",
              )}
            </p>
          </Card>
          <Card className="system-card">
            {head(t("Om Kost", "About Kost"))}
            <div className="system-status-rows">
              <Line
                label={t("Versjon", "Version")}
                value={realMeta?.systemStatus?.version ?? WEB_VERSION}
              />
              <Line
                label={t("Frontendbygg", "Frontend build")}
                value={document.querySelector<HTMLMetaElement>('meta[name="kost-build-id"]')?.content ?? t("Ukjent", "Unknown")}
              />
              <Line
                label="API"
                value={
                  isRealMode ? (
                    <Chip tone="success">{t("Backend API (v1)", "Backend API (v1)")}</Chip>
                  ) : (
                    <Chip>{t("Demo", "Demo")}</Chip>
                  )
                }
              />
              <Line
                label={t("Database", "Database")}
                value={
                  isRealMode ? (
                    realMeta?.systemStatus?.database ? (
                      <Chip tone={realMeta.systemStatus.databaseOk === false ? "warning" : "success"}>
                        {realMeta.systemStatus.database}
                      </Chip>
                    ) : (
                      <Chip>{t("Ukjent", "Unknown")}</Chip>
                    )
                  ) : (
                    <Chip>{t("Ikke tilkoblet", "Not connected")}</Chip>
                  )
                }
              />
              {realMeta?.systemStatus?.jobs && (
                <>
                  <Line
                    label={t("Siste sikkerhetskopi", "Latest backup")}
                    value={realMeta.systemStatus.lastBackupAt
                      ? displayTimestamp(realMeta.systemStatus.lastBackupAt, data.systemSettings.timeZone)
                      : t("Ingen ennå", "None yet")}
                  />
                  {realMeta.systemStatus.jobs.map((job) => (
                    <Line
                      key={job.name}
                      label={jobName(job.name, t)}
                      value={
                        <span className="job-state">
                          <Chip tone={needsAttention(job) ? "warning" : job.state === "ok" ? "success" : "neutral"}>
                            {jobStateName(job.state, t)}
                          </Chip>
                          <small className="muted">
                            {job.lastSuccessAt
                              ? `${t("Sist vellykket", "Last successful")} ${displayTimestamp(job.lastSuccessAt, data.systemSettings.timeZone)}`
                              : t("Ingen vellykket kjøring ennå", "No successful run yet")}
                          </small>
                        </span>
                      }
                    />
                  ))}
                </>
              )}
            </div>
            <Button onClick={async () => {
              try {
                await navigator.clipboard.writeText(JSON.stringify({
                  frontendBuild: document.querySelector<HTMLMetaElement>('meta[name="kost-build-id"]')?.content ?? null,
                  backendVersion: realMeta?.systemStatus?.version ?? null,
                  mode: isRealMode ? "real" : "demo",
                }, null, 2));
                setToast(t("Diagnostikk kopiert", "Diagnostics copied"));
              } catch {
                setToast(t("Kunne ikke kopiere diagnostikk", "Could not copy diagnostics"));
              }
            }}>{t("Kopier diagnostikk", "Copy diagnostics")}</Button>
            {isRealMode && <BuildDiagnostics t={t} canReload={canReloadApplication} />}
          </Card>
        </div>
      </div>
    ) : null;
  const reportsView = () =>
    tab === "forecast" ? (
      <Card className="compact-card forecast-card">
        {head(t("Forventede utgifter", "Expected expenses"))}
        <div className="forecast-table-head" aria-hidden="true">
          <span>{t("Periode", "Period")}</span>
          <span>{t("Beløp", "Amount")}</span>
        </div>
        {Array.from({ length: 12 }, (_, i) => {
          let p = period;
          for (let j = 0; j < i; j++) p = nextPeriod(p);
          return (
            <Line
              key={p}
              label={p}
              value={money(
                data.templates
                  .filter((x) => x.active && groups.includes(x.group))
                  .reduce((s, x) => s + x.amount, 0),
              )}
            />
          );
        })}
        <p className="muted forecast-note">
          {t(
            "Illustrativ prognose fra aktive maler.",
            "Illustrative forecast from active templates.",
          )}
        </p>
      </Card>
    ) : (
      <div className="two-col report-grid">
        {isRealMode && realClient && data.periods.find((p) => p.id === period)?.status === "closed" && (
          <ClosedStatement
            client={realClient}
            periodKey={period}
            t={t}
            money={(minor) => money(minor)}
            personName={personFullName}
            dateTime={(iso) => new Date(iso).toLocaleDateString(en ? "en-GB" : "nb-NO")}
          />
        )}
        <Card>
          {head(
            t("Månedsrapport", "Monthly report"),
            <Button
              onClick={() =>
                download(
                  "kost-" + period + ".csv",
                  "Name;Due;Amount minor units\n" +
                    visibleExpenses
                      .map((e) =>
                        [
                          e.name.replace(/[;\r\n]/g, " "),
                          e.due,
                          amountOf(e),
                        ].join(";"),
                      )
                      .join("\n"),
                  "text/csv",
                )
              }
            >
              <Download size={16} />
              CSV
            </Button>,
          )}
          <Line label={t("Totalt", "Total")} value={money(summary.total)} />
          <Line label={t("Betalt", "Paid")} value={money(summary.paid)} />
          <Line
            label={t("Oppgjør", "Settlement")}
            value={reconciled(money(debts.reduce((s, d) => s + d.amount, 0)))}
          />
        </Card>
        {categoryChart()}
      </div>
    );
  const content = () =>
    route.page === "settings" &&
    (!canAccessSettings || (route.tab === "system" && !isAdmin))
      ? empty(
          t("Krever administratortilgang.", "Administrator access required."),
        )
      : route.page === "history"
        ? historyView()
        : route.page === "profile"
          ? profileView()
          : route.page === "home"
            ? dashboard()
            : route.page === "month"
              ? monthView()
              : route.page === "expenses"
                ? tab === "templates"
                  ? templatesView(false)
                  : tab === "subscriptions"
                    ? templatesView(true)
                    : tab === "rules"
                      ? rulesView()
                      : listExpenses()
                : route.page === "income"
                  ? salaryView()
                  : route.page === "loans"
                    ? loanContent()
                    : route.page === "settlements"
                      ? settlementOverview()
                      : route.page === "reports"
                        ? reportsView()
                        : settingsView();
  const navItem = (n: (typeof nav)[number]) => {
    const active = route.page === n.id;
    const label = t(n.nb, n.en);
    const menuTabs = tabsFor(n);
    const hasTabs = menuTabs.length > 1;
    const submenuOpen = hasTabs && !collapsed && sidebarExpanded.includes(n.id);
    const submenuId = `sidebar-subnav-${n.id}`;
    return (
      <div key={n.id}>
        <div
          className={
            "nav-row" +
            (active ? " active" : "") +
            (hasTabs && !collapsed ? " has-submenu" : "")
          }
          style={{
            display: "grid",
            gridTemplateColumns:
              hasTabs && !collapsed ? "minmax(0, 1fr) 40px" : "minmax(0, 1fr)",
            alignItems: "stretch",
            gap: 0,
          }}
        >
          <button
            type="button"
            className={"nav-item " + (active ? "active" : "")}
            style={{ gridColumn: 1, gridRow: 1, minWidth: 0 }}
            aria-label={label}
            title={collapsed ? label : undefined}
            onClick={() => navigate(n.id)}
          >
            <n.icon size={20} />
            <span>{label}</span>
          </button>
          {hasTabs && !collapsed && (
            <button
              type="button"
              className="nav-chevron"
              style={{
                gridColumn: 2,
                gridRow: 1,
                width: 40,
                minHeight: 42,
                display: "grid",
                placeItems: "center",
              }}
              aria-label={
                submenuOpen
                  ? t(
                      `Lukk undermeny for ${label}`,
                      `Collapse submenu for ${label}`,
                    )
                  : t(
                      `Åpne undermeny for ${label}`,
                      `Expand submenu for ${label}`,
                    )
              }
              aria-expanded={submenuOpen}
              aria-controls={submenuOpen ? submenuId : undefined}
              onClick={() =>
                setSidebarExpanded((previous) =>
                  previous.includes(n.id) ? [] : [n.id],
                )
              }
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {submenuOpen && (
          <div className="subnav" id={submenuId}>
            {menuTabs.map(([id, nb, eng, Icon]) => (
              <button
                type="button"
                key={id}
                className={active && tab === id ? "active" : ""}
                aria-current={active && tab === id ? "page" : undefined}
                onClick={() => navigate(n.id, id)}
              >
                <Icon size={15} />
                {t(nb, eng)}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };
  const quickAction = (
    label: string,
    Icon: LucideIcon,
    action: () => void,
    disabled = false,
  ) => (
    <Button
      className="quick-destination"
      tone="ghost"
      disabled={disabled}
      onClick={() => {
        setNewOpen(false);
        openingQuick.current = true;
        try {
          action();
        } finally {
          openingQuick.current = false;
        }
      }}
    >
      <Icon size={19} />
      <span>{label}</span>
      <ChevronRight size={16} />
    </Button>
  );
  const expenseAction = quickAction(
    t("Utgift", "Expense"),
    ReceiptText,
    () => editExpense(),
    !open,
  );
  const contributionAction = quickAction(
    t("Innbetaling", "Contribution"),
    Wallet,
    () => addContribution(),
    !open,
  );
  const paymentAction = quickAction(
    t("Betaling", "Payment"),
    Check,
    () => addPayment(),
    !open,
  );
  const loanAction = quickAction(t("Lån", "Loan"), Landmark, () => editLoan());
  const quickActions = (
    <div className="quick-actions">
      {route.page === "loans" ? (
        <>
          {loanAction}
          {quickAction(t("Privat lån", "Private loan"), ArrowLeftRight, () =>
            editPrivate(),
          )}
          {expenseAction}
        </>
      ) : route.page === "settlements" ||
        (route.page === "month" &&
          ["settlement", "contributions"].includes(tab)) ? (
        <>
          {contributionAction}
          {debts[0] &&
            quickAction(
              t("Oppgjør", "Settlement"),
              ArrowLeftRight,
              () =>
                addSettlement(debts[0]!.standing, debts[0]!.from, debts[0]!.to, debts[0]!.amount),
              !open,
            )}
          {paymentAction}
          {expenseAction}
        </>
      ) : route.page === "expenses" && tab === "subscriptions" ? (
        <>
          {quickAction(t("Abonnement", "Subscription"), Repeat2, () =>
            editTemplate(undefined, true),
          )}
          {expenseAction}
          {paymentAction}
        </>
      ) : (
        <>
          {expenseAction}
          {contributionAction}
          {paymentAction}
          {loanAction}
        </>
      )}
    </div>
  );
  return (
    <div className={"shell " + (collapsed ? "collapsed" : "")}>
      <aside className="sidebar">
        <div className="brand">
          <button
            type="button"
            className="brand-home"
            aria-label={t("Kost – Hjem", "Kost – Home")}
            onClick={() => navigate("home")}
          >
            <span className="brand-mark" />
            <b>Kost</b>
          </button>
          <Button
            tone="ghost"
            className="icon-btn collapse"
            aria-label={
              collapsed
                ? t("Utvid meny", "Expand menu")
                : t("Minimer meny", "Collapse menu")
            }
            onClick={() => {
              setSidebarExpanded([]);
              setCollapsed(!collapsed);
            }}
          >
            {collapsed ? (
              <PanelLeftOpen size={18} />
            ) : (
              <PanelLeftClose size={18} />
            )}
          </Button>
        </div>

        <nav>{allowedNav.filter((n) => n.id !== "profile").map(navItem)}</nav>
        {profileEntry("sidebar-person")}
      </aside>
      <div className="workspace">
        <header className={"topbar" + (headerCompact ? " topbar-compact" : "")}>
          <div className="brand mobile-brand">
            <button
              type="button"
              className="brand-home"
              aria-label={t("Kost – Hjem", "Kost – Home")}
              onClick={() => navigate("home")}
            >
              <span className="brand-mark" />
              <b>Kost</b>
            </button>
          </div>
          <div className="context-controls">
            <div className="scope">
              <Select
                label={t("Økonomisk omfang", "Financial scope")}
                variant="menu"
                showTriggerLeading
                minPopoverWidth={276}
                maxPopoverWidth={420}
                popoverClassName="select-popover-context"
                value={scope}
                onChange={setScope}
                options={(() => {
                  const accessibleGroups = data.groups.filter(
                    (g) =>
                      !g.private || g.members.includes(currentParticipantId),
                  );
                  const ownSection = t("Min økonomi", "My economy");
                  const peopleSection = t("Personer", "People");
                  const groupsSection = t("Grupper", "Groups");

                  const result: SelectOption[] = [
                    {
                      value: "mine",
                      label: t("Min økonomi", "My economy"),
                      group: ownSection,
                      leading: (
                        <UserAvatar
                          user={profile}
                          src={data.preferences.profileAvatar}
                          size="xs"
                        />
                      ),
                      tooltip: profile ? composeFullName(profile) : undefined,
                    },
                  ];

                  // Other people's accessible single-member personal contexts (only shown when permitted)
                  const otherPersonalGroupIds = new Set<string>();
                  for (const g of accessibleGroups) {
                    if (
                      g.members.length === 1 &&
                      g.members[0] !== currentParticipantId
                    ) {
                      const owner = data.people.find(
                        (p) => p.id === g.members[0],
                      );
                      if (owner) {
                        otherPersonalGroupIds.add(g.id);
                        const shortLabel = person(owner.id);
                        const fullLabel = composeFullName(owner);
                        result.push({
                          value: g.id,
                          label: shortLabel,
                          group: peopleSection,
                          leading: <UserAvatar user={owner} size="xs" />,
                          tooltip: fullLabel !== shortLabel ? fullLabel : undefined,
                        });
                      }
                    }
                  }

                  // Household + accessible shared/private groups (no duplicates)
                  result.push({
                    value: "all",
                    label: t("Husholdning", "Household"),
                    group: groupsSection,
                    leading: (
                      <span className="context-icon-badge">
                        <Icons.House size={14} />
                      </span>
                    ),
                  });

                  const seenGroupLabels = new Set<string>([
                    t("Husholdning", "Household").toLocaleLowerCase(),
                  ]);

                  for (const g of accessibleGroups) {
                    if (otherPersonalGroupIds.has(g.id)) continue;
                    const isDefaultShared = g.id === defaultSharedGroupId;
                    let label = g.name.trim();
                    if (
                      isDefaultShared &&
                      seenGroupLabels.has(label.toLocaleLowerCase())
                    ) {
                      label = t("Felles økonomi", "Shared finances");
                    }
                    const meta = g.private
                      ? t("Privat gruppe", "Private group")
                      : undefined;
                    seenGroupLabels.add(label.toLocaleLowerCase());
                    result.push({
                      value: g.id,
                      label,
                      meta,
                      group: groupsSection,
                      leading: (
                        <span className="context-icon-badge">
                          {g.private ? (
                            <Icons.Lock size={13} />
                          ) : (
                            <Users size={14} />
                          )}
                        </span>
                      ),
                    });
                  }

                  return result;
                })()}
              />
            </div>
            <Select
              className="period-select"
              popoverClassName="select-popover-period"
              minPopoverWidth={224}
              label={t("Periode", "Period")}
              value={period}
              onChange={setPeriod}
              options={data.periods.map((p) => ({
                value: p.id,
                label: formatPeriodLabel(p.id, en, "long"),
                shortLabel: formatPeriodLabel(p.id, en, "short"),
                meta: p.id,
              }))}
            />
          </div>
          <div className="top-actions">
            <Button
              tone="ghost"
              className="icon-btn"
              aria-label={t("Søk", "Search")}
              onClick={() => {
                setSearchOpen(!searchOpen);
                setQuery("");
              }}
            >
              <Search size={21} />
            </Button>
            <Button
              tone="ghost"
              className="icon-btn"
              aria-label={t("Bytt tema", "Change theme")}
              onClick={() =>
                prefs({
                  theme:
                    document.documentElement.dataset.theme === "dark"
                      ? "light"
                      : "dark",
                })
              }
            >
              {document.documentElement.dataset.theme === "dark" ? (
                <Sun size={20} />
              ) : (
                <Moon size={20} />
              )}
            </Button>
            <Button
              tone="ghost"
              className="icon-btn bell-btn"
              aria-label={t("Varsler", "Notifications")}
              onClick={() => setNotice(true)}
            >
              <Bell size={20} />
              {(notifications.length > 0 ||
                (realMeta?.notifications.some((n) => !n.readAt) ?? false)) && (
                <span className="bell-dot" aria-hidden="true" />
              )}
            </Button>
          </div>
        </header>
        {searchOpen && (
          <div className="global-search">
            <div className="row">
              <Input
                autoFocus
                placeholder={t("Søk i Kost…", "Search Kost…")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Button
                className="icon-btn"
                aria-label={t("Lukk søk", "Close search")}
                onClick={() => {
                  setSearchOpen(false);
                  setQuery("");
                }}
              >
                <X size={18} />
              </Button>
            </div>
            {query &&
              visibleExpenses
                .filter((e) =>
                  e.name.toLowerCase().includes(query.toLowerCase()),
                )
                .map((e) => (
                  <button
                    className="plain-row"
                    key={e.id}
                    onClick={() => {
                      setSearchOpen(false);
                      setQuery("");
                      detail(e);
                    }}
                  >
                    {e.name}
                    <ChevronRight size={16} />
                  </button>
                ))}
          </div>
        )}
        <main>
          <div className="page-heading">
            <h1>{en ? page.en : page.nb}</h1>
          </div>
          {pageTabs.length > 1 &&
            (route.page !== "settings" || canAccessSettings) && (
              <ResponsiveTabs
                items={pageTabs.map(([id, nb, eng, Icon]) => ({
                  id,
                  label: t(nb, eng),
                  icon: <Icon size={17} aria-hidden="true" />,
                }))}
                value={tab}
                ariaLabel={t("Seksjoner", "Sections")}
                onChange={(v) => navigate(page.id, v)}
              />
            )}
          {route.page === "month" && (
            <PageActionToolbar
              className="period-toolbar"
              left={
                <div className="period-status-summary">
                  <strong className="period-status-month">
                    {formatPeriodLabel(period, en, "long")}
                  </strong>
                  <span
                    className={
                      "period-status-indicator " + (open ? "is-open" : "is-closed")
                    }
                  >
                    <span className="period-status-dot" aria-hidden="true" />
                    <span>
                      {open
                        ? t("Åpen periode", "Open period")
                        : t("Lukket periode", "Closed period")}
                    </span>
                  </span>
                </div>
              }
              right={
                open ? (
                  <Button
                    tone="secondary"
                    className="period-lifecycle-btn"
                    onClick={closePeriod}
                  >
                    <Icons.Lock size={15} aria-hidden="true" />
                    {t("Avslutt periode", "Close period")}
                  </Button>
                ) : (
                  <div className="period-closed-actions">
                    {isRealMode && isAdmin && realClient && !canReopen && !waiting && (
                      <small className="muted">
                        {reopened
                          ? t("Avslutt den gjenåpnede måneden før du gjenåpner en annen.", "Close the reopened month before reopening another.")
                          : t("Bare den siste avsluttede måneden kan gjenåpnes. Rett eldre måneder i den åpne måneden.",
                              "Only the latest closed month can be reopened. Correct older months in the open month.")}
                      </small>
                    )}
                    {waiting && (
                      <small className="muted">
                        {t("Måneden venter til den gjenåpnede måneden er avsluttet.", "This month waits until the reopened month is closed.")}
                      </small>
                    )}
                    {isRealMode && isAdmin && realClient && canReopen && (
                      <Button
                        tone="secondary"
                        className="period-lifecycle-btn"
                        onClick={reopenPeriodDialog}
                      >
                        <Icons.LockOpen size={15} aria-hidden="true" />
                        {t("Gjenåpne periode", "Reopen period")}
                      </Button>
                    )}
                    {(!isRealMode || !openMonth) && newButton(t("Neste måned", "Next month"), () => {
                      const next = nextPeriod(isRealMode ? latestMonth : period);
                      if (run({ type: "open", period: next })) setPeriod(next);
                    })}
                  </div>
                )
              }
            />
          )}
          {isRealMode && (
            <UnavailableParts
              parts={realMeta?.unavailable}
              t={t}
              onRetry={() => void onReloadWorkspace?.(period).catch((err: unknown) => setToast(errorMessage(err, t)))}
            />
          )}
          {realClient && !suspended && (route.page === "home" || route.page === "month") && (
            <RecordReview
              client={realClient}
              revision={data}
              t={t}
              locale={uiLocale}
              money={(minor) => money(minor)}
              personName={personFullName}
              groupName={groupName}
              periodLabel={(key) => formatPeriodLabel(key, en, "long")}
              onDecided={() => void onReloadWorkspace?.(period).then((loaded) => setData(loaded.data)).catch(fail)}
            />
          )}
          {realClient && !suspended && (
            <UnconfirmedSaves
              client={realClient}
              check={saveCheck}
              locale={en ? "en-GB" : "nb-NO"}
              t={t}
              onRecorded={() => void onReloadWorkspace?.(period).then((latest) => setData(latest.data)).catch(() => undefined)}
            />
          )}
          <div className="page-content">
            <FeatureBoundary key={`${route.page}/${tab}/${period}`} t={t}>
              <PageContent render={content} />
            </FeatureBoundary>
          </div>
          <footer className="app-footer" data-api-mode={isRealMode ? "real" : "mock"}>
            Kost {WEB_VERSION}
            {!isRealMode && ` · ${t("Fiktive demodata", "Fictional demo data")}`}
          </footer>
        </main>
      </div>
      {route.page !== "profile" && (
        <Button
          tone="primary"
          className="desktop-new-fab"
          aria-label={t("Ny registrering", "New record")}
          title={t("Ny registrering", "New record")}
          aria-haspopup="dialog"
          aria-expanded={newOpen}
          onClick={() => setNewOpen(!newOpen)}
        >
          <Plus size={26} />
        </Button>
      )}
      <nav className="bottom-nav">
        {[
          ["home", LayoutDashboard, t("Hjem", "Home")],
          ["month", CalendarDays, t("Måned", "Month")],
          ["new", Plus, t("Ny", "New")],
          ["expenses", ReceiptText, t("Utgifter", "Expenses")],
          ["more", Menu, t("Mer", "More")],
        ].map(([id, Icon, label]) => {
          const I = Icon as LucideIcon;
          return (
            <button
              key={String(id)}
              className={
                (id === "new" ? "new-tab " : "") +
                (route.page === id ||
                (id === "more" &&
                  !["home", "month", "expenses"].includes(route.page))
                  ? "active"
                  : "")
              }
              onClick={() =>
                id === "new"
                  ? setNewOpen(true)
                  : id === "more"
                    ? setMore(true)
                    : navigate(String(id))
              }
            >
              <span>
                <I size={23} />
              </span>
              <small>{String(label)}</small>
            </button>
          );
        })}
      </nav>
      {more && (
        <Dialog
          title={t("Mer", "More")}
          onClose={() => {
            setExpanded([]);
            setMore(false);
          }}
        >
          {allowedNav
            .filter(
              (n) => !["home", "month", "expenses", "profile"].includes(n.id),
            )
            .map((n) => (
              <div key={n.id}>
                <div className="more-nav-row">
                  <button className="more-row" onClick={() => navigate(n.id)}>
                    <n.icon size={20} />
                    <span>{t(n.nb, n.en)}</span>
                  </button>
                  {tabsFor(n).length > 1 && (
                    <button
                      type="button"
                      className="more-toggle"
                      aria-label={
                        t("Undermeny for ", "Submenu for ") + t(n.nb, n.en)
                      }
                      aria-expanded={expanded.includes(n.id)}
                      onClick={() =>
                        setExpanded((old) => (old.includes(n.id) ? [] : [n.id]))
                      }
                    >
                      <ChevronRight size={16} />
                    </button>
                  )}
                </div>
                {expanded.includes(n.id) &&
                  tabsFor(n).map(([id, nb, eng, I]) => (
                    <button
                      className="more-row more-sub"
                      key={id}
                      onClick={() => navigate(n.id, id)}
                    >
                      <I size={17} />
                      <span>{t(nb, eng)}</span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
              </div>
            ))}
          {profileEntry("more-profile")}
        </Dialog>
      )}
      {newOpen && (
        <Dialog
          title={t("Ny registrering", "New record")}
          layout="quick"
          onClose={() => setNewOpen(false)}
        >
          {quickActions}
        </Dialog>
      )}
      {notice && (
        <Dialog
          title={t("Varsler", "Notifications")}
          onClose={() => setNotice(false)}
        >
          <div className="expense-list">
            {(realMeta?.notifications ?? []).map((n) => {
              const title = notificationTitle(n, t);
              const subtitle =
                n.titleKey === "notifications.salaryChangedByAdmin" &&
                n.params.validFrom
                  ? t(
                      `Gyldig fra ${n.params.validFrom}`,
                      `Effective ${n.params.validFrom}`,
                    )
                  : displayTimestamp(n.createdAt, data.systemSettings.timeZone);
              return (
                <button
                  type="button"
                  key={n.id}
                  className={
                    "rlist-item rlist-actionable server-notice-item" +
                    (n.readAt ? " is-read" : "")
                  }
                  onClick={() => {
                    setNotice(false);
                    setMore(false);
                    if (isRealMode && realClient && !n.readAt) {
                      void realClient
                        .markNotificationRead(n.id)
                        .then(() => onReloadWorkspace?.(period))
                        .catch(() => undefined);
                    }
                    if (n.deepLink.startsWith("/income")) {
                      navigate("income", "salary");
                    } else if (n.deepLink === "/settlements") {
                      navigate("settlements", "settlement");
                    } else if (n.deepLink === "/access") {
                      openPrivateAccess();
                    }
                  }}
                >
                  <div className="tile">
                    {n.type === "PRIVATE_ACCESS" ? <Shield size={17} /> : <Wallet size={17} />}
                  </div>
                  <div className="grow">
                    <strong>{title}</strong>
                    <small className="muted">{subtitle}</small>
                  </div>
                  {!n.readAt && (
                    <Chip tone="warning">{t("Ny", "New")}</Chip>
                  )}
                </button>
              );
            })}
            {notifications.map((e) =>
              expenseRow(
                e,
                () => {
                  setNotice(false);
                  setMore(false);
                  detail(e);
                },
                "remaining",
              ),
            )}
            {!notifications.length &&
              !(realMeta?.notifications.length ?? 0) &&
              empty(t("Ingen varsler", "No notifications"))}
          </div>
        </Dialog>
      )}
      {modal && (
        <Dialog
          key={`${modal.title}:${draftRevision}`}
          title={modal.title}
          description={modal.description}
          layout={modal.layout}
          size={modal.size}
          stableSize={modal.stableSize}
          anchorQuick={modal.fromQuick}
          footer={modal.footer}
          onClose={closeEditor}
        >
          <SaveError.Provider value={{ message: saveError, clear: clearSaveError }}>
            {modal.body}
          </SaveError.Provider>
        </Dialog>
      )}
      {conflict && modal && (
        <EditConflictDialog
          rows={conflict.rows}
          available={Boolean(conflict.latest)}
          t={t}
          onReapply={(choices) => resolveConflict(choices)}
          onUseLatest={() => resolveConflict()}
          onClose={() => setConflict(undefined)}
        />
      )}
      {correcting && realClient && (
        <TransactionCorrectionDialog
          client={realClient}
          t={t}
          locale={uiLocale}
          currency={currencySymbol}
          money={(minor) => money(minor)}
          personName={personFullName}
          periodLabel={(key) => formatPeriodLabel(key, en, "long")}
          periods={data.periods.map((p) => ({ id: p.id, open: p.status === "open" }))}
          initialPeriod={correcting.period}
          transactionId={correcting.transactionId}
          onClose={() => setCorrecting(undefined)}
          onCorrected={(appliedTo) => {
            setCorrecting(undefined);
            setToast(t("Korreksjon registrert", "Correction recorded") +
              (appliedTo ? " · " + formatPeriodLabel(appliedTo, en, "long") : ""));
            void onReloadWorkspace?.(period).then((loaded) => setData(loaded.data)).catch(fail);
          }}
        />
      )}
      {reauthNeeded && realClient && (
        <ReauthDialog
          client={realClient}
          totpEnabled={Boolean(realMeta?.me.totpEnabled)}
          t={t}
          onClose={() => setReauthNeeded(false)}
          onConfirmed={() => {
            setReauthNeeded(false);
            setSaveError("");
            setToast(t("Bekreftet. Prøv handlingen på nytt.", "Confirmed. Try the action again."));
          }}
        />
      )}
      {makingCodes && !suspended && realClient && (
        <MakeRecoveryCodes t={t} onClose={() => setMakingCodes(false)} onMake={() => realClient.regenerateRecoveryCodes().then(async ({ recoveryCodes }) => {
          setMakingCodes(false);
          setRecoveryCodesModal({ codes: recoveryCodes, generatedAt: new Date().toISOString() });
          await onReloadWorkspace?.(period);
        }).catch(fail)} />
      )}
      {recoveryCodesModal && !suspended && (
        <RecoveryCodesModal
          codes={recoveryCodesModal.codes}
          generatedAt={recoveryCodesModal.generatedAt}
          en={en}
          onComplete={() => setRecoveryCodesModal(null)}
        />
      )}
      {cropSource && !suspended && (
        <ImageCropModal
          decoded={cropSource}
          en={en}
          constraints={PROFILE_AVATAR_CONSTRAINTS}
          onCancel={() =>
            setCropSource((prev) => {
              prev?.cleanup();
              return null;
            })
          }
          onSave={handleSaveCroppedAvatar}
        />
      )}
      {closePeriodOpen && (
        <ClosePeriodModal
          periodKey={period}
          periodLabel={formatPeriodLabel(period, en, "long")}
          en={en}
          isRealMode={isRealMode}
          localMetrics={{
            unpaidCount: visibleExpenses.filter(
              (e) => !["paid", "overpaid", "cancelled"].includes(statusOf(e, today)),
            ).length,
            unknownAmountCount: visibleExpenses.filter((e) => e.amount === null)
              .length,
            missingContributionsLabel: reconciled(money(
              standings.flatMap((standing) => standing.balances).reduce((sum, [, balance]) => sum + Math.max(0, -balance), 0),
            )),
          }}
          loadChecklist={
            isRealMode && realClient
              ? () => realClient.getPeriodCloseChecklist(period)
              : undefined
          }
          onConfirm={async (checklistVersion) => {
            if (isRealMode && realClient && realMeta) {
              await realClient.executeCommand(
                { type: "close", period, checklistVersion },
                data,
                realMeta,
                period,
              );
              await onReloadWorkspace?.(period);
              setClosePeriodOpen(false);
              setToast(t("Periode avsluttet", "Period closed"));
              return;
            }
            if (run({ type: "close", period })) {
              setClosePeriodOpen(false);
            }
          }}
          onClose={() => setClosePeriodOpen(false)}
        />
      )}
      {isRealMode && !toast && <BuildUpdateNotice t={t} canReload={canReloadApplication} />}
      {toast && (
        <div role="status" className="toast">
          {toast}
          <button aria-label="Close" onClick={() => setToast("")}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
type Translate = (a: string, b: string) => string;
// The demo has no dated balance snapshot or explicit next installment date.
// Project calendar months from the next due day on or after the demo's reference date.
export function groupLoanSchedule(loan: Loan, referenceDate: string) {
  const [year, month, day] = referenceDate.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  let period = referenceDate.slice(0, 7);
  if (Math.min(loan.day, lastDay) < day!) period = nextPeriod(period);
  const years = new Map<
    string,
    (ReturnType<typeof schedule>[number] & { month: string })[]
  >();
  for (const row of schedule(loan)) {
    const year = period.slice(0, 4);
    const rows = years.get(year) ?? [];
    rows.push({ ...row, month: period.slice(5) });
    years.set(year, rows);
    period = nextPeriod(period);
  }
  return Array.from(years, ([year, rows]) => ({ year, rows }));
}

export function formatPeriodLabel(
  periodId: string,
  en: boolean,
  style: "short" | "long" = "long",
) {
  const match = /^(\d{4})-(\d{2})$/.exec(periodId);
  if (!match) return periodId;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  const formatted = new Intl.DateTimeFormat(en ? "en-GB" : "nb-NO", {
    month: style,
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
  return formatted.charAt(0).toLocaleUpperCase(en ? "en-GB" : "nb-NO") + formatted.slice(1);
}
function formatMonthName(year: string, month: string, en: boolean) {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  const formatted = new Intl.DateTimeFormat(en ? "en-GB" : "nb-NO", {
    month: "long",
    timeZone: "UTC",
  }).format(date);
  return formatted.charAt(0).toLocaleUpperCase(en ? "en-GB" : "nb-NO") + formatted.slice(1);
}

function LoanSchedule({
  referenceDate,
  loan,
  client,
  money,
  t,
  en,
}: {
  referenceDate: string;
  loan: Loan;
  client?: RealBackendClient;
  money: (amount: number) => string;
  t: Translate;
  en: boolean;
}) {
  const [installments, setInstallments] = useState<Awaited<ReturnType<RealBackendClient["getLoanInstallments"]>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!client) return;
    const request = new AbortController();
    void client.getLoanInstallments(loan.id, request.signal)
      .then(rows => { if (!request.signal.aborted) setInstallments(rows); })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [client, loan.id]);

  if (client && failed) return <p role="alert">{t("Kunne ikke hente terminplan.", "Could not load the installment schedule.")}</p>;
  if (client && !installments) return <p role="status">{t("Henter terminplan…", "Loading installments…")}</p>;
  const grouped = new Map<string, Array<NonNullable<typeof installments>[number] & { month: string }>>();
  for (const row of installments ?? []) {
    const year = row.date.slice(0, 4);
    const rows = grouped.get(year) ?? [];
    rows.push({ ...row, month: row.date.slice(5, 7) });
    grouped.set(year, rows);
  }
  const years = client ? Array.from(grouped, ([year, rows]) => ({ year, rows }))
    : groupLoanSchedule(loan, referenceDate);
  const columns = [
    t("Måned", "Month"),
    t("Rente", "Interest"),
    t("Avdrag", "Principal"),
    t("Gebyr", "Fee"),
    t("Restgjeld", "Balance"),
  ];
  return (
    <div className="loan-schedule">
      <div className="loan-schedule-intro">
        <span className="muted">
          {t("Nåværende restgjeld", "Current balance")}
        </span>
        <h2>
          <FinancialAmount>{money(loan.balance)}</FinancialAmount>
        </h2>
        <p className="muted">
          {client ? t("Gjeldende terminplan fra Kost.", "Current installment schedule from Kost.") : t(
            "Illustrativ terminplan fra neste beregnede forfall.",
            "Illustrative schedule from the next estimated due date.",
          )}
        </p>
      </div>
      {years.length === 0 && (
        <p className="muted">
          {t("Ingen gjenstående terminer", "No remaining installments")}
        </p>
      )}
      {years.map(({ year, rows }, index) => {
        const balance = rows.at(-1)!.balance;
        const totals = rows.reduce(
          (sum, row) => ({
            interest: sum.interest + row.interest,
            principal: sum.principal + row.principal,
            fee: sum.fee + row.fee,
          }),
          { interest: 0, principal: 0, fee: 0 },
        );
        return (
          <details className="loan-schedule-year" key={year} open={index === 0}>
            <summary>
              <CalendarDays size={19} aria-hidden="true" />
              <span className="grow">
                <strong>{year}</strong>
                <small>
                  {rows.length}{" "}
                  {rows.length === 1
                    ? t("måned", "month")
                    : t("måneder", "months")}{" "}
                  · {rows[0]!.month}
                  {rows.length > 1 ? `–${rows.at(-1)!.month}` : ""}
                </small>
              </span>
              <span className="schedule-year-balance">
                <small>
                  {t("Restgjeld etter perioden", "Closing balance")}
                </small>
                <strong>{money(balance)}</strong>
              </span>
              <ChevronDown
                size={18}
                className="history-chevron"
                aria-hidden="true"
              />
            </summary>
            <table
              className="schedule-table"
              aria-label={t("Terminplan", "Installment schedule") + " " + year}
            >
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} scope="col">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.i}>
                    <td>
                      <strong>{formatMonthName(year, row.month, en)}</strong>
                      <small>
                        {t("Termin", "Term")} {row.i}
                      </small>
                    </td>
                    {[row.interest, row.principal, row.fee, row.balance].map(
                      (value, i) => (
                        <td key={i}>
                          <span
                            className="schedule-mobile-label"
                            aria-hidden="true"
                          >
                            {columns[i + 1]}
                          </span>
                          <span>{money(value)}</span>
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t("Årssum", "Year total")}</th>
                  {[totals.interest, totals.principal, totals.fee, balance].map(
                    (value, i) => (
                      <td key={i}>
                        <span
                          className="schedule-mobile-label"
                          aria-hidden="true"
                        >
                          {columns[i + 1]}
                        </span>
                        <strong>{money(value)}</strong>
                      </td>
                    ),
                  )}
                </tr>
              </tfoot>
            </table>
          </details>
        );
      })}
    </div>
  );
}

export function displayTimestamp(
  value: string,
  timeZone: string,
  includeTime = true,
) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value || "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(includeTime
      ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const }
      : {}),
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value;
  const localDate = [part("day"), part("month"), part("year")].join(".");
  return includeTime
    ? localDate + " " + part("hour") + ":" + part("minute")
    : localDate;
}
function ExpenseActions({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    root.current
      ?.querySelector<HTMLElement>(".expense-action-popover button")
      ?.focus();
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  return (
    <div
      ref={root}
      className="expense-action-anchor"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="btn btn-secondary icon-btn"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div
          role="group"
          aria-label={label}
          className="expense-action-popover"
          onClick={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
function displayDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? match[3] + "." + match[2] + "." + match[1] : value || "—";
}
function Line({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="line">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
// Unified automatic illustration: explicit artwork first, then category
// artwork, then a neutral known-category glyph, otherwise name initials.
const categoryFallbackIcons: Record<string, LucideIcon> = {
  home: Icons.House,
  transport: Icons.Car,
  family: Users,
  insurance: Shield,
  food: Icons.ShoppingBasket,
  services: Repeat2,
};
function initials(name: string) {
  const letters =
    name.match(/\p{L}/gu) ?? Array.from(name.trim().replace(/\s/g, ""));
  return (
    Array.from(letters.slice(0, 2).join("").toLocaleUpperCase())
      .slice(0, 2)
      .join("") || "?"
  );
}
function isHexColor(color: string) {
  return /^#[0-9a-f]{6}$/i.test(color);
}

// Choose black or white by relative luminance (WCAG contrast formula).
function artworkInk(background: string) {
  if (!isHexColor(background)) return "var(--text)";
  const channels = [1, 3, 5].map((offset) => {
    const srgb = parseInt(background.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
  return luminance > 0.1791287847 ? "#000000" : "#ffffff";
}
function artworkBackground(color: string) {
  if (color === "transparent" || isHexColor(color)) return color;
  return "var(--surface-muted)";
}
function ArtworkItem({
  item,
  category,
  fallbackName,
  showName = false,
  compact = false,
}: {
  item?: RegistryItem;
  category?: RegistryItem;
  fallbackName?: string;
  showName?: boolean;
  compact?: boolean;
}) {
  const [failedImages, setFailedImages] = useState<string[]>([]);
  function hasArtwork(candidate: RegistryItem | undefined) {
    if (!candidate) return false;
    const { kind, value } = candidate.artwork;
    if (!value.trim()) return false;
    if (kind === "icon") return Boolean(iconMap[value]);
    if (kind === "text") return true;
    return kind === "image" && !failedImages.includes(value);
  }
  const selected = hasArtwork(item)
    ? item
    : hasArtwork(category)
      ? category
      : undefined;
  const art = selected?.artwork;
  const Icon =
    art?.kind === "icon"
      ? iconMap[art.value]
      : categoryFallbackIcons[category?.id ?? ""];
  const name = item?.name ?? fallbackName ?? category?.name ?? "";
  const graphic =
    art?.kind === "image" ? (
      <img
        src={art.value}
        alt=""
        onError={() => setFailedImages((prev) => [...prev, art.value])}
      />
    ) : art?.kind === "text" ? (
      <b>{art.value}</b>
    ) : Icon ? (
      <Icon size={compact ? 14 : 19} />
    ) : (
      <b>{initials(category?.name ?? fallbackName ?? name)}</b>
    );
  if (!item && !category && !fallbackName) return null;
  return (
    <span className={"artwork-item " + (compact ? "compact" : "")}>
      <span
        className="artwork"
        aria-hidden="true"
        style={
          art
            ? {
                background: artworkBackground(art.color),
                color: artworkInk(art.color),
              }
            : undefined
        }
      >
        {graphic}
      </span>
      {showName && <span>{name}</span>}
    </span>
  );
}
export function ExpenseArtwork({
  vendor,
  category,
  name,
}: {
  vendor?: RegistryItem;
  category?: RegistryItem;
  name: string;
}) {
  return <ArtworkItem item={vendor} category={category} fallbackName={name} />;
}
const SaveError = createContext({ message: "", clear: () => {} });

function Editor({
  fields,
  initial,
  intro,
  submitLabel,
  save,
  createVendor,
  close,
  onDirty,
  currency,
  locale,
  t,
}: {
  fields: FormField[];
  initial: Record<string, string | boolean>;
  intro?: ReactNode;
  submitLabel?: string;
  save: (v: Record<string, string | boolean>) => void;
  createVendor?: (name: string) => Promise<RegistryItem>;
  close: () => void;
  onDirty?: (dirty: boolean) => void;
  currency: string;
  locale: UiLocale;
  t: Translate;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const saveError = useContext(SaveError);
  const failureRef = useRef<HTMLParagraphElement>(null);
  const failure = error || saveError.message;
  useEffect(() => {
    if (saveError.message) failureRef.current?.focus();
  }, [saveError.message]);
  const [vendorField, setVendorField] = useState<string>();
  const [vendorName, setVendorName] = useState("");
  const [vendorError, setVendorError] = useState("");
  const [newVendors, setNewVendors] = useState<RegistryItem[]>([]);
  const [creatingVendor, setCreatingVendor] = useState(false);
  const vendorBusy = useRef(false);
  const isVendor = (f: FormField) => f.key === "vendor" || f.key === "lender";
  const fieldOptions = (f: FormField) => [
    ...(f.options ?? []),
    ...(isVendor(f) ? newVendors.map(v => ({ value: v.id, label: v.name })) : []),
  ];
  const hasFirstNameField = fields.some((f) => f.key === "firstName");
  const set = (k: string, v: string | boolean) => {
    const next = { ...form, [k]: v };
    onDirty?.(Object.keys(initial).some(key => next[key] !== initial[key]));
    setForm(next);
  };
  const saveVendor = async () => {
    const name = vendorName.trim();
    if (!name || !vendorField || !createVendor || vendorBusy.current) return;
    vendorBusy.current = true;
    setCreatingVendor(true);
    setVendorError("");
    try {
      const vendor = await createVendor(name);
      setNewVendors(current => [...current, vendor]);
      // Preserve values even if a different field was edited while this request ran.
      setForm(current => ({ ...current, [vendorField]: vendor.id }));
      onDirty?.(true);
      setVendorField(undefined);
    } catch (reason) {
      setVendorError(reason instanceof Error ? reason.message : t("Kunne ikke opprette leverandør.", "Could not create the vendor."));
    } finally {
      vendorBusy.current = false;
      setCreatingVendor(false);
    }
  };
  return (
    <form
      className="registration-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (vendorBusy.current || vendorField) return;
        for (const field of fields) {
          const value = String(form[field.key] ?? "");
          const parsedNumeric =
            field.type === "number" || field.type === "percent"
              ? parseDecimalInput(value, locale)
              : NaN;
          if (
            (field.key === "firstName" && !value.trim()) ||
            (field.key === "name" && !hasFirstNameField && !value.trim()) ||
            (field.type === "date" && !parseFlexibleDateInput(value)) ||
            (field.type === "amount" &&
              !Number.isSafeInteger(parseMoneyInput(value, locale))) ||
            ((field.type === "number" || field.type === "percent") &&
              (!value.trim() ||
                !Number.isFinite(parsedNumeric) ||
                parsedNumeric < (field.min ?? 0) ||
                (field.max !== undefined && parsedNumeric > field.max) ||
                (field.integerOnly && !Number.isInteger(parsedNumeric)))) ||
            (field.type === "number" &&
              ["day", "months", "interval"].includes(field.key) &&
              (!Number.isInteger(parsedNumeric) ||
                parsedNumeric < 1 ||
                (field.key === "day" && parsedNumeric > 31) ||
                (field.key === "months" && parsedNumeric > 1200))) ||
            (field.type === "select" &&
              !fieldOptions(field).some((o) => o.value === value))
          ) {
            setError(t("Kontroller feltet: ", "Check field: ") + field.label);
            return;
          }
        }
        setError("");
        saveError.clear();
        save(form);
      }}
    >
      <div className="registration-fields">
        {intro && <div className="form-wide">{intro}</div>}
        {fields.map((f, i) =>
          f.type === "checkbox" ? (
            <label key={f.key} className="inline-check form-wide form-checkbox">
              <input
                type="checkbox"
                checked={Boolean(form[f.key])}
                onChange={(e) => set(f.key, e.target.checked)}
              />
              <span>{f.label}</span>
            </label>
          ) : (
            <div className="form-item-fragment" key={f.key} style={{ display: "contents" }}>
              <div
                className={
                  f.pair &&
                  (fields[i - 1]?.pair === f.pair ||
                    fields[i + 1]?.pair === f.pair)
                    ? "form-half" +
                      (f.type === "select" ? " form-select-pair" : "") +
                      (isVendor(f) && createVendor ? " form-vendor-field" : "")
                    : "form-wide" + (isVendor(f) && createVendor ? " form-vendor-field" : "")
                }
              >
                <Field label={f.label} group={f.type === "date"} helper={f.helper}>
                  {f.type === "select" ? (
                    <Select
                      label={f.label}
                      value={String(form[f.key] ?? "")}
                      onChange={(v) => set(f.key, v)}
                      options={fieldOptions(f)}
                    />
                  ) : f.type === "date" ? (
                    <DateField
                      value={String(form[f.key] ?? "")}
                      onChange={(v) => set(f.key, v)}
                      label={f.label}
                      locale={locale}
                      calendarLabel={t("Kalender", "Calendar")}
                      invalidMessage={t(
                        "Skriv inn en gyldig dato",
                        "Enter a valid date",
                      )}
                    />
                  ) : f.type === "amount" ? (
                    <CurrencyInput
                      placeholder={f.placeholder ?? formatMoneyInputValue(0, locale)}
                      currency={currency}
                      locale={locale}
                      width={f.width ?? "full"}
                      value={String(form[f.key] ?? "")}
                      onChange={(v) => set(f.key, v)}
                    />
                  ) : f.type === "percent" ? (
                    <PercentageInput
                      placeholder={f.placeholder}
                      locale={locale}
                      min={f.min}
                      max={f.max}
                      width={f.width ?? "full"}
                      value={String(form[f.key] ?? "")}
                      onChange={(v) => set(f.key, v)}
                    />
                  ) : f.type === "number" ? (
                    <NumberInput
                      placeholder={f.placeholder}
                      locale={locale}
                      min={f.min ?? 0}
                      max={f.max}
                      integerOnly={f.integerOnly}
                      width={f.width ?? "full"}
                      value={String(form[f.key] ?? "")}
                      onChange={(v) => set(f.key, v)}
                    />
                  ) : f.type === "textarea" ? (
                    <textarea
                      value={String(form[f.key] ?? "")}
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  ) : (
                    <Input
                      required={
                        f.key === "firstName" ||
                        (f.key === "name" && !hasFirstNameField)
                      }
                      placeholder={f.placeholder}
                      type="text"
                      value={String(form[f.key] ?? "")}
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  )}
                </Field>
                {f.type === "select" && isVendor(f) && createVendor && (
                  vendorField === f.key ? (
                    <div className="stack">
                      <Field label={t("Leverandørnavn", "Vendor name")}>
                        <Input value={vendorName} maxLength={120} disabled={creatingVendor}
                          onChange={event => setVendorName(event.target.value)}
                          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void saveVendor(); } }} />
                      </Field>
                      {vendorError && <p role="alert">{vendorError}</p>}
                      <div className="form-actions">
                        <Button type="button" disabled={creatingVendor} onClick={() => setVendorField(undefined)}>{t("Avbryt leverandør", "Cancel vendor creation")}</Button>
                        <Button type="button" tone="primary" disabled={creatingVendor || !vendorName.trim()} onClick={() => void saveVendor()}>{t("Opprett leverandør", "Create vendor")}</Button>
                      </div>
                    </div>
                  ) : (
                    <Button type="button" tone="ghost" disabled={creatingVendor} onClick={() => {
                      setVendorField(f.key); setVendorName(""); setVendorError("");
                    }}><Plus size={16} aria-hidden="true" /> {t("Ny leverandør", "New vendor")}</Button>
                  )
                )}
              </div>
              {f.pairHelper && (
                <p className="field-help form-wide form-pair-helper">
                  {f.pairHelper}
                </p>
              )}
            </div>
          ),
        )}
        {failure && (
          <p role="alert" tabIndex={-1} ref={failureRef} className="negative form-wide">
            {failure}
          </p>
        )}
      </div>
      <div className="form-actions">
        <Button onClick={close} disabled={creatingVendor}>
          <X size={17} />
          {t("Avbryt", "Cancel")}
        </Button>
        <Button tone="primary" type="submit" disabled={vendorField !== undefined}>
          <Check size={17} />
          {submitLabel ?? t("Lagre", "Save")}
        </Button>
      </div>
    </form>
  );
}
function SearchList<T extends { id: string; name: string }>({
  items,
  placeholder,
  render,
}: {
  items: T[];
  placeholder: string;
  render: (item: T) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const list = items.filter((x) =>
    x.name.toLowerCase().includes(query.toLowerCase()),
  );
  const pageSize = 5;
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(list.length / pageSize) - 1),
  );
  return (
    <div className="stack">
      <Input
        placeholder={placeholder}
        aria-label={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPage(0);
        }}
      />
      <div>
        {list
          .slice(current * pageSize, current * pageSize + pageSize)
          .map(render)}
      </div>
      {list.length > pageSize && (
        <div className="row pagination">
          <Button disabled={current === 0} onClick={() => setPage(current - 1)}>
            <Icons.ChevronLeft size={17} />
          </Button>
          <small>
            {current * pageSize + 1}–
            {Math.min(list.length, current * pageSize + pageSize)} /{" "}
            {list.length}
          </small>
          <Button
            disabled={(current + 1) * pageSize >= list.length}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={17} />
          </Button>
        </div>
      )}
    </div>
  );
}
function WidgetEditor({
  items,
  initial,
  t,
  save,
  close,
}: {
  items: { id: string; label: string }[];
  initial: string[];
  t: Translate;
  save: (v: string[]) => void;
  close: () => void;
}) {
  const [selected, setSelected] = useState(initial);
  const [order, setOrder] = useState(() => [
    ...initial,
    ...items.map((item) => item.id).filter((id) => !initial.includes(id)),
  ]);
  const move = (id: string, direction: -1 | 1) =>
    setOrder((current) => {
      const index = current.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  const reset = () => {
    const defaults = fixtures().preferences.widgets;
    setSelected(defaults);
    setOrder([
      ...defaults,
      ...items.map((item) => item.id).filter((id) => !defaults.includes(id)),
    ]);
  };
  return (
    <div className="registration-form">
      <div className="registration-fields registry-fields">
        {order.map((id) => (
          <div className="row" key={id}>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={selected.includes(id)}
                onChange={(e) =>
                  setSelected((s) =>
                    e.target.checked ? [...s, id] : s.filter((x) => x !== id),
                  )
                }
              />
              {items.find((i) => i.id === id)?.label}
            </label>
            <div className="widget-order-actions">
              <Button
                disabled={order.indexOf(id) === 0}
                className="icon-btn"
                aria-label={t("Flytt opp", "Move up")}
                onClick={() => move(id, -1)}
              >
                <Icons.ArrowUp size={16} />
              </Button>
              <Button
                disabled={order.indexOf(id) === order.length - 1}
                className="icon-btn"
                aria-label={t("Flytt ned", "Move down")}
                onClick={() => move(id, 1)}
              >
                <Icons.ArrowDown size={16} />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="form-actions widget-form-actions">
        <Button className="reset-layout" onClick={reset}>
          <Icons.RotateCcw size={17} />
          {t("Standardoppsett", "Default layout")}
        </Button>
        <Button onClick={close}>
          <X size={17} />
          {t("Avbryt", "Cancel")}
        </Button>
        <Button
          tone="primary"
          onClick={() => save(order.filter((id) => selected.includes(id)))}
        >
          <Check size={17} />
          {t("Lagre", "Save")}
        </Button>
      </div>
    </div>
  );
}
function Refinance({
  t,
  money,
  currency,
  locale,
  create,
}: {
  t: Translate;
  money: (v: number) => string;
  currency: string;
  locale: UiLocale;
  create: (a: number, b: number, c: number) => void;
}) {
  const [a, setA] = useState(() => formatMoneyInputValue(10000000, locale));
  const [b, setB] = useState(() => formatMoneyInputValue(4000000, locale));
  const [c, setC] = useState(() => formatMoneyInputValue(6000000, locale));
  const [shared, emma, jon] = [a, b, c].map((v) =>
    parseMoneyInput(v, locale),
  ) as [number, number, number];
  const total = shared + emma + jon;
  const valid =
    [shared, emma, jon, total].every(Number.isSafeInteger) && total > 0;
  return (
    <div className="two-col refinance-grid">
      <Card className="profile-card">
        <h2>{t("Refinansieringsgrunnlag", "Refinancing basis")}</h2>
        <p className="muted">
          {t(
            "Illustrativt grunnlag. Fellesdelen fordeles likt i dette eksempelet.",
            "Illustrative basis. The shared component is split equally in this example.",
          )}
        </p>
        {[
          [t("Felles gjeld", "Shared debt"), a, setA],
          ["Emma", b, setB],
          ["Jon", c, setC],
        ].map(([label, v, set]) => (
          <Field key={String(label)} label={String(label)}>
            <CurrencyInput
              currency={currency}
              locale={locale}
              value={String(v)}
              onChange={(val) => (set as (x: string) => void)(val)}
            />
          </Field>
        ))}
      </Card>
      <Card className="profile-card">
        <h2>{t("Beregnet fordeling", "Calculated allocation")}</h2>
        <div className="profile-salary">
          <span className="muted">{t("Totalt", "Total")}</span>
          <strong>{Number.isSafeInteger(total) ? money(total) : "—"}</strong>
        </div>
        <Line
          label="Emma"
          value={
            valid ? (((shared / 2 + emma) * 100) / total).toFixed(2) + "%" : "—"
          }
        />
        <Line
          label="Jon"
          value={
            valid ? (((shared / 2 + jon) * 100) / total).toFixed(2) + "%" : "—"
          }
        />
        <Button
          tone="primary"
          disabled={!valid}
          onClick={() => create(shared, emma, jon)}
        >
          {t("Opprett separat lån", "Create separate loan")}
          <ChevronRight size={16} />
        </Button>
      </Card>
    </div>
  );
}
