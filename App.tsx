import { motion } from "motion/react";
import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  lazy,
  Suspense,
} from "react";
import {
  LayoutGrid,
  UsersRound,
  Footprints,
  Banknote,
  PieChart,
  Settings2,
  Recycle,
  LogOut,
  Wallet,
  User,
  Cloud,
  WifiOff,
  Menu,
  Activity,
  X,
  Lock,
  ArrowRightLeft,
  XCircle,
  Landmark,
  Bell,
  Phone,
  Briefcase,
  Crown,
  UserCog,
  Camera,
  Save,
  KeyRound,
  CreditCard,
  MonitorSmartphone, Smartphone,
  Trophy,
  Gift,
  Sun,
  Moon,
  Loader2,
  BellRing,
  ChevronRight,
  Fingerprint,
  Megaphone,
  Radar,
  ShieldAlert,
  ShieldCheck,
  MessageCircleMore,
  MessageCircle,
  Download,
  Sparkles,
  Eye,
  EyeOff,
  ShoppingBag,
  Package,
  Share2,
  MapPinOff, MapPin,
  RefreshCw,
  WalletCards,
  StickyNote,
  Headphones,
  GraduationCap,
  Battery,
  Image as ImageIcon,
} from "lucide-react";
import { StaffWhatsAppSummaryModal } from "./components/StaffWhatsAppSummaryModal";
import { initializeApp, getApps, getApp, FirebaseApp } from "firebase/app";
import {
  getDatabase,
  ref,
  get,
  onValue,
  set,
  update,
  runTransaction,
  goOnline,
  Unsubscribe,
} from "firebase/database";
import {
  UserRole,
  Staff,
  MovementLog,
  Expense,
  BillingRule,
  FundEntry,
  Notice,
  AdvanceLog,
  Complaint,
  ChatMessage,
  Attendance,
  StaffLocation,
  AppNotification,
  Product,
  PhoneBookEntry,
  AppNote,
  CustomPopup,
  DailyReminderUserState,
  ReminderActionType,
} from "./types";
import {
  INITIAL_STAFF,
  INITIAL_BILLING_RULES,
  ROLE_LABELS,
  DEFAULT_FIREBASE_CONFIG,
  INITIAL_PRODUCTS,
} from "./constants";

import DashboardView from "./views/Dashboard";
import StaffManagementView from "./views/StaffManagement";
import { registerBiometrics, authenticateBiometrics } from "./webAuthn";
import MovementLogView from "./views/MovementLog";
import ExpenseManagementView from "./views/ExpenseManagementView";
import FundLedgerView from "./views/FundLedger";
import { DashboardSkeleton, ViewLoadingFallback } from "./views/DashboardSkeleton";

// Route-based Lazy Loading for Heavy & Secondary Modules
const SettingsView = lazy(() => import("./views/Settings"));
const SupportView = lazy(() => import("./views/SupportView"));
const ReportsView = lazy(() => import("./views/Reports"));
const TrashView = lazy(() => import("./views/Trash"));
const NoticeBoardView = lazy(() => import("./views/NoticeBoardView"));
const ComplaintBoxView = lazy(() => import("./views/ComplaintBoxView"));
const GroupChatView = lazy(() => import("./views/GroupChat"));
const AttendanceView = lazy(() => import("./views/Attendance"));
const LiveLocationView = lazy(() => import("./views/LiveLocation"));
const LuckyDrawView = lazy(() => import("./views/LuckyDraw"));
const ProductCatalogView = lazy(() => import("./views/ProductCatalogView"));
const PhoneBook = lazy(() => import("./views/PhoneBook"));
const NotesView = lazy(() => import("./views/NotesView"));
const MobileBillManagement = lazy(() => import("./views/MobileBillManagement"));
const SavedPlacesView = lazy(() => import("./views/SavedPlaces"));
const LearningAcademyView = lazy(() => import("./views/LearningAcademy"));
const StaffBatteryView = lazy(() => import("./views/StaffBattery"));
const SystemHealthView = lazy(() => import("./views/SystemHealthView"));
const SafeUpdateRecoveryView = lazy(() => import("./views/SafeUpdateRecoveryView"));
const BulkAdvancePaymentView = lazy(() => import("./views/BulkAdvancePaymentView"));
import { safeUpdateRecovery } from "./services/safeUpdateRecoveryService";
import { systemHealth } from "./services/systemHealthService";
import { perf } from "./services/performanceDiagnostics";
import { PWAUpdatePrompt } from "./components/PWAUpdatePrompt";
import {
  authenticateLiveAiCredentials,
  clearLiveAiAuthSession,
} from "./services/liveAiAuthClient";

import localforage from "localforage";
import {
  CachedUserProfile,
  StaffSummary,
  getSynchronousCachedProfile,
  getIdbCachedProfile,
  persistUserProfile,
  clearActiveProfile,
  getSynchronousStaffSummaries,
  persistStaffData,
  fetchSingleStaffProfile,
  markLiveStaffListSynced,
  ACTIVE_PROFILE_KEY,
  STAFF_SUMMARIES_KEY,
} from "./services/profileCacheService";
import {
  buildStaffDiffPatch,
  sanitizeOversizedMediaInPatch,
  isSyntheticFallbackStaffId,
  DuplicateSyncGuard,
} from "./services/staffSyncOptimizer";
import {
  normalizeFirebaseConfig,
  reconcileSnapshotWithOfflineQueue,
  computeSyncPayloadSignature,
} from "./services/syncConsistencyService";

localforage.config({
  name: 'AIS_App_DB',
  storeName: 'app_data',
  description: 'Stores large app data'
});
import { getUserFCMToken } from "./notifications";
import {
  resolveAuthenticatedStaffName,
  composeHumanNotification,
  NotificationDeduplicator,
  formatNotificationTitle,
  stripNotificationEmojis,
  buildServiceWorkerNotificationOptions,
  buildFallbackNotificationOptions,
  resolveNotificationTab,
} from "./services/notificationDesignService";
import { resolvePreviousAppTab } from "./services/bulkAdvanceSafety";
import { BillReminderGlassBanner } from "./components/BillReminderGlassBanner";
import {
  getDhakaTimeParts,
  evaluateAttendanceSlot,
  evaluateBillSlot,
  composeAttendance9Reminder,
  composeAttendance10Reminder,
  composeBill8Reminder,
  composeBillSnoozeFollowUp,
  composePopMessagePush,
  applyReminderActionToState,
  normalizeDailyReminderState,
  createInitialDailyReminderState,
  sanitizeFirebaseKey,
  hasUserCheckedInOnDate,
  isStaffEligibleForDailyReminders,
  MAX_DAILY_BILL_REMINDERS,
} from "./services/reminderCore";

// Safe LocalStorage Helper
const safeGetItem = (key: string, defaultValue: string | null = null) => {
  try {
    return localStorage.getItem(key) || defaultValue;
  } catch (e) {
    console.warn(`LocalStorage access denied for key: ${key}`);
    return defaultValue;
  }
};

// Global interceptor to fix Firebase QuotaExceededError crashes
const originalSetItem = Storage.prototype.setItem;
Storage.prototype.setItem = function (key: string, value: string) {
  try {
    originalSetItem.apply(this, [key, value]);
  } catch (e: any) {
    if (e.name === "QuotaExceededError" || e.code === 22) {
      console.warn(`[QuotaExceededError] Caught globally setting ${key}. Evicting cache...`);
      const criticalKeys = [
        "auth_token",
        "user_role",
        "current_user",
        "active_session",
        ACTIVE_PROFILE_KEY,
        STAFF_SUMMARIES_KEY,
        "offline_sync_queue",
        "offline_sync_queue_simple",
        "saved_accounts",
        "app_theme",
        "app_permissions_granted",
        "hasSeenWelcome",
        "company_logo",
        "app_settings"
      ];
      const toRemove: string[] = [];
      for (let i = 0; i < this.length; i++) {
        const k = this.key(i);
        if (k && !criticalKeys.includes(k) && !k.startsWith("firebase:")) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) {
        this.removeItem(k);
      }
      try {
        originalSetItem.apply(this, [key, value]);
      } catch (ex: any) {
        console.error("Still exceeded quota after evicting non-critical keys", ex);
        // If we STILL fail and it's the offline queue, try to strip images before giving up
        if (key === 'offline_sync_queue') {
          try {
             const queue = JSON.parse(value);
             let strippedAny = false;
             for (const node of Object.keys(queue)) {
               for (const id of Object.keys(queue[node])) {
                  const item = queue[node][id];
                  if (typeof item === 'string' && (id.endsWith('/photo') || id.endsWith('/imageUrl'))) {
                    queue[node][id] = null;
                    strippedAny = true;
                  } else if (item && typeof item === 'object') {
                    if (item.imageUrl) { item.imageUrl = null; strippedAny = true; }
                    if (item.voucherImage) { item.voucherImage = null; strippedAny = true; }
                    if (item.photo) { item.photo = null; strippedAny = true; }
                  }
               }
             }
             if (strippedAny) {
               originalSetItem.apply(this, [key, JSON.stringify(queue)]);
               console.warn("Successfully saved offline_sync_queue after stripping images.");
             }
          } catch (innerEx) {
             console.error("Failed to strip images from offline queue", innerEx);
          }
        }
      }
    } else {
      throw e;
    }
  }
};

const safeSetItem = (key: string, value: string) => {
  // Try not to hit quota heavily if we don't have to (unless it's offline sync queue)
  if (!key.startsWith("offline_") && value && value.length > 1.5 * 1024 * 1024) {
    console.warn(`Skipping safeSetItem for ${key}: too large (${value.length} chars)`);
    return;
  }
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    console.warn(`LocalStorage write failed for key: ${key}`);
  }
};

const cleanArray = <T,>(data: any): T[] => {
  if (!data) return [];
  const array = typeof data === "object" ? Object.values(data) : data;
  const filtered = Array.isArray(array) ? (array.filter(Boolean) as T[]) : [];

  if (
    filtered.length > 0 &&
    typeof filtered[0] === "object" &&
    filtered[0] !== null &&
    "id" in filtered[0]
  ) {
    const map = new Map<string, T>();
    for (const item of filtered as any[]) {
      if (item && item.id) {
        map.set(item.id, item as T);
      }
    }
    return Array.from(map.values());
  }

  return filtered;
};

// Optimized Data Loader for Instant State Initialization
const getLocalData = <T,>(key: string, fallback: any): T => {
  try {
    const saved = safeGetItem(key);
    if (!saved) return fallback;
    const parsed = JSON.parse(saved);
    // If fallback is an array, ensure we return a clean array
    if (Array.isArray(fallback)) {
      return cleanArray(parsed) as T;
    }
    return parsed;
  } catch {
    return fallback;
  }
};

// --- DEVICE DETECTION HELPER ---
const getDeviceInfo = () => {
  const ua = navigator.userAgent;
  let device = "Unknown Device";
  let icon = "💻"; // Default PC

  if (/Android/i.test(ua)) {
    device = "Android Mobile";
    icon = "📱";
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    device = "iPhone/iPad (iOS)";
    icon = "📱";
  } else if (/Windows/i.test(ua)) {
    device = "Windows PC";
    icon = "💻";
  } else if (/Mac/i.test(ua)) {
    device = "Mac Computer";
    icon = "💻";
  } else if (/Linux/i.test(ua)) {
    device = "Linux System";
    icon = "🖥️";
  }

  // Check for common browsers to append
  if (/Chrome/i.test(ua)) device += " (Chrome)";
  else if (/Firefox/i.test(ua)) device += " (Firefox)";
  else if (/Safari/i.test(ua)) device += " (Safari)";

  return device;
};

const DEFAULT_CERT_LOGOS = {
  oeko: "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c3/OEKO-TEX_STANDARD_100_logo.svg/320px-OEKO-TEX_STANDARD_100_logo.svg.png",
  gscs: "https://cdn.worldvectorlogo.com/logos/global-recycled-standard-1.svg",
};

const App: React.FC = () => {
  // Synchronous Profile Cache for Instant Frame-0 Boot
  const [cachedUserProfile, setCachedUserProfile] = useState<CachedUserProfile | null>(() => {
    return getSynchronousCachedProfile();
  });

  const [role, setRole] = useState<UserRole | null>(() => {
    const saved = safeGetItem("active_session");
    if (saved) {
      try {
        return JSON.parse(saved).role || null;
      } catch { return null; }
    }
    const cached = getSynchronousCachedProfile();
    return cached?.role || null;
  });
  const [currentUser, setCurrentUser] = useState<string | null>(() => {
    const saved = safeGetItem("active_session");
    if (saved) {
      try {
        return JSON.parse(saved).username || null;
      } catch { return null; }
    }
    const cached = getSynchronousCachedProfile();
    return cached?.name || null;
  });
  const recipientNameRef = useRef<string | null>(
    resolveAuthenticatedStaffName({
      currentUser,
      cachedProfileName: cachedUserProfile?.name,
      preferredFirstNameOnly: true,
    }),
  );
  const currentUserRef = useRef<string | null>(currentUser);
  currentUserRef.current = currentUser;
  const cachedUserProfileRef = useRef<CachedUserProfile | null>(cachedUserProfile);
  cachedUserProfileRef.current = cachedUserProfile;
  const duplicateSyncGuardRef = useRef<DuplicateSyncGuard>(new DuplicateSyncGuard(1500));
  const idbSignaturesRef = useRef<Record<string, string>>({});
  const isFlushingOfflineQueueRef = useRef<boolean>(false);
  const lastVisitPointDispatchRef = useRef<number>(0);
  const [billEntryOpenTrigger, setBillEntryOpenTrigger] = useState<number>(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      return urlParams.get("openBillEntry") === "1" ? 1 : 0;
    } catch {
      return 0;
    }
  });
  const [pendingDeepLinkPopupId, setPendingDeepLinkPopupId] = useState<string | null>(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      return urlParams.get("popupId");
    } catch {
      return null;
    }
  });
  const [billReminderBanner, setBillReminderBanner] = useState<{
    title: string;
    message: string;
    reminderCount: number;
    maxReminders: number;
  } | null>(null);
  const [activeTab, setActiveTab] = useState(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get("tab");
      const hasBillParam = urlParams.has("openBillEntry");
      const hasPopupParam = urlParams.has("popupId");
      if (tabParam || hasBillParam || hasPopupParam) {
        const resolved = tabParam ? resolveNotificationTab(tabParam) : (safeGetItem("last_active_tab") || "dashboard");
        urlParams.delete("tab");
        urlParams.delete("openBillEntry");
        urlParams.delete("popupId");
        const remainingQuery = urlParams.toString();
        const cleanUrl = `${window.location.pathname}${remainingQuery ? `?${remainingQuery}` : ""}${window.location.hash}`;
        window.history.replaceState({}, "", cleanUrl);
        return resolved;
      }
    } catch {}
    return safeGetItem("last_active_tab") || "dashboard";
  });

  const tabHistoryRef = useRef<string[]>(
    activeTab !== "dashboard" ? ["dashboard", activeTab] : [activeTab],
  );
  const prevSyncedTabRef = useRef<string>(activeTab);
  const isPopStateNavRef = useRef(false);

  // Sync Android system back button / swipe gesture (popstate) with in-app tab history
  useEffect(() => {
    if (typeof window === "undefined" || !window.history) return;
    try {
      const currentUrl =
        window.location.pathname + window.location.search + window.location.hash;
      const initialTab = prevSyncedTabRef.current;

      if (initialTab && initialTab !== "dashboard") {
        window.history.replaceState(
          { ...(window.history.state || {}), appTab: "dashboard", isRootFallback: true },
          "",
          currentUrl,
        );
        window.history.pushState({ appTab: initialTab }, "", currentUrl);
        tabHistoryRef.current = ["dashboard", initialTab];
      } else {
        window.history.replaceState(
          { ...(window.history.state || {}), appTab: "dashboard" },
          "",
          currentUrl,
        );
        tabHistoryRef.current = ["dashboard"];
      }
    } catch {}

    const handlePopState = (event: PopStateEvent) => {
      const current = prevSyncedTabRef.current;
      const nextStateTab =
        event.state && typeof event.state.appTab === "string"
          ? resolveNotificationTab(event.state.appTab)
          : null;

      const targetTab =
        nextStateTab && nextStateTab !== current
          ? nextStateTab
          : current !== "dashboard"
          ? resolvePreviousAppTab(tabHistoryRef.current, current, "dashboard")
          : null;

      if (!targetTab || targetTab === current) return;

      isPopStateNavRef.current = true;
      const stack = tabHistoryRef.current;
      if (stack.length > 1 && stack[stack.length - 1] === current) {
        stack.pop();
      }
      if (stack[stack.length - 1] !== targetTab) {
        stack.push(targetTab);
      }
      setActiveTab(targetTab);
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  const handleNavigateBackFromBulkAdvance = useCallback(() => {
    const targetTab = resolvePreviousAppTab(
      tabHistoryRef.current,
      "bulk-advance",
      "dashboard",
    );

    try {
      if (
        typeof window !== "undefined" &&
        window.history &&
        window.history.state?.appTab === "bulk-advance" &&
        tabHistoryRef.current.length > 1
      ) {
        window.history.back();
        return;
      }
    } catch {}

    tabHistoryRef.current = tabHistoryRef.current.filter((t) => t !== "bulk-advance");
    if (tabHistoryRef.current[tabHistoryRef.current.length - 1] !== targetTab) {
      tabHistoryRef.current.push(targetTab);
    }
    setActiveTab(targetTab);
  }, []);

  // Listen for Service Worker notification clicks & foreground FCM events while app is open
  useEffect(() => {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const handleSwMessage = (event: MessageEvent) => {
        if (event.data?.type === "NOTIFICATION_NAVIGATE") {
          if (event.data?.tab) {
            setActiveTab(resolveNotificationTab(event.data.tab));
          }
          if (event.data?.openBillEntry) {
            setBillReminderBanner(null);
            setBillEntryOpenTrigger((prev) => prev + 1);
          }
          if (event.data?.popupId) {
            setPendingDeepLinkPopupId(String(event.data.popupId));
          }
        } else if (event.data?.type === "REMINDER_ACTION") {
          setBillReminderBanner(null);
          if (event.data?.action === "NOW_OPENED") {
            setActiveTab("expenses");
            setBillEntryOpenTrigger((prev) => prev + 1);
          }
        }
      };
      navigator.serviceWorker.addEventListener("message", handleSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener("message", handleSwMessage);
      };
    }
  }, []);

  // Automatic performance instrumentation for target modules
  useEffect(() => {
    const tabCategoryMap: Record<string, { name: string; category: any }> = {
      dashboard: { name: 'Dashboard View', category: 'dashboard' },
      staff: { name: 'Staff List View', category: 'staff' },
      attendance: { name: 'Attendance View', category: 'attendance' },
      funds: { name: 'Fund Ledger View', category: 'ledger' },
      expenses: { name: 'Bills & Expenses View', category: 'bills' },
      products: { name: 'Product Catalog View', category: 'catalog' },
      'bulk-advance': { name: 'Bulk Advance View', category: 'ledger' },
      'system-health': { name: 'System Health View', category: 'dashboard' },
    };

    const target = tabCategoryMap[activeTab];
    if (!target) return;

    // Never measure UI frame render timing while the tab/window is backgrounded
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }

    const startTime = performance.now();
    let rafId: number | null = null;
    let aborted = false;

    const handleVisibilityAbort = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        aborted = true;
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityAbort);
    }

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        if (aborted) return;
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
        const measuredMs = Math.max(0, performance.now() - startTime);
        perf.recordDirectMetric({
          action: target.name,
          category: target.category,
          durationMs: Number(measuredMs.toFixed(2)),
          networkDurationMs: 0,
          success: true,
        });
      });
    } else {
      perf.recordDirectMetric({
        action: target.name,
        category: target.category,
        durationMs: Number(Math.max(0, performance.now() - startTime).toFixed(2)),
        networkDurationMs: 0,
        success: true,
      });
    }

    return () => {
      aborted = true;
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityAbort);
      }
    };
  }, [activeTab]);
  const [isFirebaseLoaded, setIsFirebaseLoaded] = useState(false);
  const isFirebaseLoadedRef = useRef<boolean>(false);
  isFirebaseLoadedRef.current = isFirebaseLoaded;
  const [isFinancialLive, setIsFinancialLive] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isWhatsappSummaryModalOpen, setIsWhatsappSummaryModalOpen] = useState(false);
  const [whatsappSummaryStaff, setWhatsappSummaryStaff] = useState<Staff | null>(null);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [highlightStaffId, setHighlightStaffId] = useState<string | null>(null);
  const [isLocationBlocked, setIsLocationBlocked] = useState(false);

  const [firebaseConfig] = useState<any>(() => {
    const saved = safeGetItem("fb_config");
    const normalized = normalizeFirebaseConfig(saved);
    if (saved && saved !== "null") {
      try {
        const parsed = JSON.parse(saved);
        if (parsed?.projectId !== normalized.projectId || parsed?.databaseURL !== normalized.databaseURL) {
          safeSetItem("fb_config", JSON.stringify(normalized));
        }
      } catch {
        safeSetItem("fb_config", JSON.stringify(normalized));
      }
    }
    return normalized;
  });

  // Initialize with browser connection status for instant feedback
  const [isCloudEnabled, setIsCloudEnabled] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );

  // App Settings
  const [allowedBackdateDays, setAllowedBackdateDays] = useState(() => {
    return Number(safeGetItem("allowed_backdate_days", "1"));
  });

  const [certLogos, setCertLogos] = useState(() => {
    try {
      const saved = safeGetItem("cert_logos");
      return saved ? JSON.parse(saved) : DEFAULT_CERT_LOGOS;
    } catch {
      return DEFAULT_CERT_LOGOS;
    }
  });

  const [companyLogo, setCompanyLogo] = useState(() => {
    return safeGetItem("company_logo") || "";
  });

  // NEW: Festival Image State
  const [festivalImage, setFestivalImage] = useState(() => {
    return safeGetItem("festival_image") || "";
  });

  const updateBackdateDays = (days: number) => {
    setAllowedBackdateDays(days);
    safeSetItem("allowed_backdate_days", String(days));

    if (firebaseConfig && firebaseConfig.databaseURL) {
      try {
        const app = getApp();
        const db = getDatabase(app, firebaseConfig.databaseURL);
        set(ref(db, "app_settings/allowedBackdateDays"), days);
      } catch (e) {
        console.error("Failed to sync settings", e);
      }
    }
  };

  const updateCertLogos = (key: "oeko" | "gscs", base64: string) => {
    const newLogos = { ...certLogos, [key]: base64 };
    setCertLogos(newLogos);
    safeSetItem("cert_logos", JSON.stringify(newLogos));

    if (firebaseConfig && firebaseConfig.databaseURL) {
      try {
        const app = getApp();
        const db = getDatabase(app, firebaseConfig.databaseURL);
        set(ref(db, `app_settings/cert_logos/${key}`), base64);
      } catch (e) {
        console.error("Failed to sync cert logo", e);
      }
    }
  };

  const updateCompanyLogo = (base64: string) => {
    setCompanyLogo(base64);
    safeSetItem("company_logo", base64);

    if (firebaseConfig && firebaseConfig.databaseURL) {
      try {
        const app = getApp();
        const db = getDatabase(app, firebaseConfig.databaseURL);
        set(ref(db, `app_settings/company_logo`), base64);
      } catch (e) {
        console.error("Failed to sync company logo", e);
      }
    }
  };

  const updateFestivalImage = (base64: string) => {
    setFestivalImage(base64);
    safeSetItem("festival_image", base64);

    if (firebaseConfig && firebaseConfig.databaseURL) {
      try {
        const app = getApp();
        const db = getDatabase(app, firebaseConfig.databaseURL);
        set(ref(db, `app_settings/festival_image`), base64);
      } catch (e) {
        console.error("Failed to sync festival image", e);
      }
    }
  };

  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  // Load full data from IndexedDB on mount (has photos/images)
  useEffect(() => {
    const loadIDBData = async () => {
      try {
        const [staffData, expData, prodData, noteData, fundData, advData, idbProfile] = await Promise.all([
          localforage.getItem("staffList"),
          localforage.getItem("expenses"),
          localforage.getItem("products"),
          localforage.getItem("app_notes"),
          localforage.getItem("funds"),
          localforage.getItem("advances"),
          getIdbCachedProfile(),
        ]);

        if (idbProfile) {
          setCachedUserProfile((prev) => prev || idbProfile);
        }

        if (staffData && !isFirebaseLoadedRef.current) {
          const parsed = typeof staffData === "string" ? JSON.parse(staffData) : staffData;
          if (Array.isArray(parsed) && parsed.length > 0 && !isFirebaseLoadedRef.current) {
            setStaffList(parsed);
          }
        }
        if (expData && typeof expData === "string") {
          const parsed = JSON.parse(expData);
          if (parsed && parsed.length > 0) setExpenses(parsed);
        }
        if (prodData && typeof prodData === "string") {
          const parsed = JSON.parse(prodData);
          if (parsed && parsed.length > 0) setProducts(parsed);
        }
        if (noteData && typeof noteData === "string") {
          const parsed = JSON.parse(noteData);
          if (parsed && parsed.length > 0) setAppNotes(parsed);
        }
        if (fundData && typeof fundData === "string") {
          const parsed = JSON.parse(fundData);
          if (parsed && parsed.length > 0) setFunds(parsed);
        }
        if (advData && typeof advData === "string") {
          const parsed = JSON.parse(advData);
          if (parsed && parsed.length > 0) setAdvances(parsed);
        }
      } catch (e) {
        console.error("IDB load error:", e);
      }
    };
    loadIDBData();
  }, []);

  useEffect(() => {
    const processOfflineQueue = async () => {
      if (isFlushingOfflineQueueRef.current) return;
      if (navigator.onLine && firebaseConfig && firebaseConfig.databaseURL) {
        isFlushingOfflineQueueRef.current = true;
        const queueStr = safeGetItem("offline_sync_queue");
        const simpleQueueStr = safeGetItem("offline_sync_queue_simple");
        let processedAny = false;

        try {
          const apps = getApps();
          const app = apps.length === 0 ? initializeApp(firebaseConfig) : getApp();
          const db = getDatabase(app, firebaseConfig.databaseURL);

          // Ensure RTDB WebSocket wakes up on Android WebView background->foreground resume
          try {
            goOnline(db);
          } catch {}

          if (queueStr) {
            const queue = JSON.parse(queueStr);
            for (const node of Object.keys(queue)) {
              const dataToSave = queue[node];
              if (dataToSave && Object.keys(dataToSave).length > 0) {
                if (node === 'expenses') {
                  const nowStr = new Date().toISOString();
                  Object.keys(dataToSave).forEach(billId => {
                    if (dataToSave[billId] && typeof dataToSave[billId] === 'object') {
                      dataToSave[billId].syncStatus = 'SUBMITTED';
                      dataToSave[billId].lastSyncAttempt = nowStr;
                      delete dataToSave[billId].syncError;
                    }
                  });
                }

                await update(ref(db, node), dataToSave);
                processedAny = true;
                systemHealth.markSyncConfirmed(node);

                if (node === 'expenses') {
                  setExpenses(prev =>
                    prev.map(e =>
                      dataToSave[e.id]
                        ? { ...e, ...dataToSave[e.id], syncStatus: 'SUBMITTED' }
                        : e
                    )
                  );
                }

                const currentQueue = JSON.parse(safeGetItem("offline_sync_queue") || "{}");
                if (currentQueue[node]) {
                  Object.keys(dataToSave).forEach(k => delete currentQueue[node][k]);
                  if (Object.keys(currentQueue[node]).length === 0) {
                    delete currentQueue[node];
                  }
                  safeSetItem("offline_sync_queue", JSON.stringify(currentQueue));
                }
              }
            }
          }

          if (simpleQueueStr) {
            const simpleQueue = JSON.parse(simpleQueueStr);
            for (const node of Object.keys(simpleQueue)) {
              await set(ref(db, node), simpleQueue[node]);
              processedAny = true;
              systemHealth.markSyncConfirmed(node);

              const currentSimpleQueue = JSON.parse(safeGetItem("offline_sync_queue_simple") || "{}");
              delete currentSimpleQueue[node];
              safeSetItem("offline_sync_queue_simple", JSON.stringify(currentSimpleQueue));
            }
          }

          if (processedAny) {
            const offlineSynced = composeHumanNotification({
              kind: "OFFLINE_SYNCED",
              recipientName: recipientNameRef.current,
            });
            handleAddNotification(
              offlineSynced.title,
              offlineSynced.message,
              offlineSynced.type,
              offlineSynced.link,
              {
                dedupeKey: offlineSynced.dedupeKey,
                cooldownMs: offlineSynced.cooldownMs,
              },
            );
          }
        } catch (err: any) {
          console.error("Failed to process offline queue", err);
          systemHealth.markSyncFailed(err?.message || "Offline queue sync failed");
        } finally {
          isFlushingOfflineQueueRef.current = false;
        }
      }
    };

    const handleOfflineWarning = () => {
      const offlineSaved = composeHumanNotification({
        kind: "OFFLINE_SAVED",
        recipientName: recipientNameRef.current,
      });
      handleAddNotification(
        offlineSaved.title,
        offlineSaved.message,
        offlineSaved.type,
        offlineSaved.link,
        {
          dedupeKey: offlineSaved.dedupeKey,
          cooldownMs: offlineSaved.cooldownMs,
        },
      );
    };

    const handleForegroundResume = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        void processOfflineQueue();
      }
    };

    const handlePageShow = () => {
      if (navigator.onLine) {
        void processOfflineQueue();
      }
    };

    const handleEmailErrorEvent = (event: any) => {
      const detail = event?.detail;
      if (!detail?.message) return;
      handleAddNotification(
        "ইমেইল পাঠানো ব্যর্থ হয়েছে",
        detail.message,
        "WARNING",
        "system-health",
        {
          dedupeKey: `email-err:${detail.errorCategory || "API"}`,
          cooldownMs: 30000,
        },
      );
    };

    window.addEventListener("online", processOfflineQueue);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleForegroundResume);
    window.addEventListener("offline-sync-warning", handleOfflineWarning);
    window.addEventListener("email-delivery-error", handleEmailErrorEvent);

    if (navigator.onLine) {
      setTimeout(processOfflineQueue, 2000);
    }

    return () => {
      window.removeEventListener("online", processOfflineQueue);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleForegroundResume);
      window.removeEventListener("offline-sync-warning", handleOfflineWarning);
      window.removeEventListener("email-delivery-error", handleEmailErrorEvent);
    };
  }, [firebaseConfig]);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    // Instant Online/Offline check listener
    const handleOnlineStatus = () => setIsCloudEnabled(true);
    const handleOfflineStatus = () => setIsCloudEnabled(false);

    window.addEventListener("online", handleOnlineStatus);
    window.addEventListener("offline", handleOfflineStatus);

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("online", handleOnlineStatus);
      window.removeEventListener("offline", handleOfflineStatus);
    };
  }, []);



  useEffect(() => {
    if (!role || (role !== UserRole.STAFF && role !== UserRole.KIOSK)) {
      setIsLocationBlocked(false);
      return;
    }

    // Bypass Location Block for Moyna Islam
    if (currentUser === "Moyna Islam") {
      setIsLocationBlocked(false);
      return;
    }

    const checkLocationStatus = () => {
      if (!navigator.geolocation) {
        setIsLocationBlocked(true);
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (position) => {
          setIsLocationBlocked(false);
        },
        (error) => {
          console.error("Location Monitor: Access Lost", error);
          if (error.code === 3) {
            return;
          }
          setIsLocationBlocked(true);
        },
        {
          enableHighAccuracy: false,
          timeout: 20000,
          maximumAge: 1000 * 60 * 10,
        },
      );
    };

    checkLocationStatus();
    const intervalId = setInterval(checkLocationStatus, 30000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        checkLocationStatus();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", checkLocationStatus);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", checkLocationStatus);
    };
  }, [role]);

  useEffect(() => {
    if (!activeTab) return;
    safeSetItem("last_active_tab", activeTab);

    if (prevSyncedTabRef.current === activeTab) return;
    prevSyncedTabRef.current = activeTab;

    if (isPopStateNavRef.current) {
      isPopStateNavRef.current = false;
      return;
    }

    const stack = tabHistoryRef.current;
    if (stack[stack.length - 1] !== activeTab) {
      stack.push(activeTab);
      if (stack.length > 30) {
        stack.shift();
      }
    }

    try {
      if (typeof window !== "undefined" && window.history) {
        const currentUrl =
          window.location.pathname + window.location.search + window.location.hash;
        if (window.history.state?.appTab !== activeTab) {
          window.history.pushState({ appTab: activeTab }, "", currentUrl);
        }
      }
    } catch {}
  }, [activeTab]);

  const handleInstallClick = () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then((choiceResult: any) => {
        if (choiceResult.outcome === "accepted") {
          setDeferredPrompt(null);
        }
      });
    }
  };

  const handleShareApp = async () => {
    const shareData = {
      title: "Depend Sourcing App",
      text: "Staff Management & Billing Control Center",
      url: "https://depend-sourcing-ltd.vercel.app",
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        console.log("Share canceled");
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareData.url);
        const shareNotif = composeHumanNotification({
          kind: "SHARE_COPIED",
          recipientName: recipientNameRef.current,
        });
        handleAddNotification(
          shareNotif.title,
          shareNotif.message,
          shareNotif.type,
          shareNotif.link,
          {
            dedupeKey: shareNotif.dedupeKey,
            cooldownMs: shareNotif.cooldownMs,
          },
        );
      } catch (err) {
        console.error("Copy failed", err);
      }
    }
  };

  const [isDarkMode, setIsDarkMode] = useState(() => {
    return safeGetItem("app_theme") === "dark";
  });

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [isDarkMode]);

  const [appNotifications, setAppNotifications] = useState<AppNotification[]>(
    () => {
      try {
        const saved = safeGetItem("app_notifications");
        return saved ? JSON.parse(saved) : [];
      } catch {
        return [];
      }
    },
  );

  const [appNotes, setAppNotes] = useState<AppNote[]>(() => {
    try {
      const saved = safeGetItem("app_notes");
      return saved && saved !== "null" ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [toasts, setToasts] = useState<AppNotification[]>([]);

  const notifDeduplicatorRef = useRef<NotificationDeduplicator | null>(null);
  if (!notifDeduplicatorRef.current) {
    notifDeduplicatorRef.current = new NotificationDeduplicator();
  }

  const handleAddNotification = useCallback(
    (
      title: string,
      message: string,
      type: AppNotification["type"] = "INFO",
      link?: string,
      dedupeOpts?: {
        dedupeKey?: string;
        cooldownMs?: number;
        url?: string;
        actions?: Array<{ action: string; title: string }>;
        tag?: string;
        extraData?: Record<string, string>;
      },
    ) => {
      const cleanMessage = stripNotificationEmojis(message) || message;
      const cleanTitle = formatNotificationTitle(
        title,
        type,
        recipientNameRef.current,
      );
      const effectiveKey =
        dedupeOpts?.dedupeKey ||
        `${type}:${link || "general"}:${stripNotificationEmojis(title)}:${cleanMessage.slice(0, 48)}`;
      const effectiveCooldown =
        dedupeOpts?.cooldownMs !== undefined ? dedupeOpts.cooldownMs : 60 * 1000;

      if (
        notifDeduplicatorRef.current &&
        notifDeduplicatorRef.current.shouldSuppress(effectiveKey, effectiveCooldown)
      ) {
        return;
      }
      notifDeduplicatorRef.current?.recordSent(effectiveKey);

      const timestampIso = new Date().toISOString();
      const newNotif: AppNotification = {
        id: Math.random().toString(36).substr(2, 9),
        title: cleanTitle,
        message: cleanMessage,
        type,
        timestamp: timestampIso,
        isRead: false,
        link,
      };

      setAppNotifications((prev) => [newNotif, ...prev]);
      setToasts((prev) => [...prev, newNotif]);

      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== newNotif.id));
      }, 5000);

      if ("Notification" in window && Notification.permission === "granted") {
        try {
          const audio = new Audio(
            "https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3",
          );
          audio.volume = 0.5;
          audio.play().catch(() => {});
        } catch (e) {}

        const swOptions = buildServiceWorkerNotificationOptions({
          title: cleanTitle,
          message: cleanMessage,
          type,
          link,
          url: dedupeOpts?.url,
          actions: dedupeOpts?.actions,
          tag: dedupeOpts?.tag,
          extraData: dedupeOpts?.extraData,
        });
        const fallbackOptions = buildFallbackNotificationOptions({
          title: cleanTitle,
          message: cleanMessage,
          type,
          link,
          tag: dedupeOpts?.tag,
        });

        const showFallbackNotification = () => {
          try {
            const fallbackNotif = new Notification(cleanTitle, fallbackOptions);
            fallbackNotif.onclick = () => {
              try { window.focus(); } catch {}
              if (link) {
                setActiveTab(resolveNotificationTab(link));
              }
              fallbackNotif.close();
            };
          } catch (e) {}
        };

        try {
          if (navigator.serviceWorker) {
            navigator.serviceWorker.ready
              .then((registration) => {
                registration.showNotification(cleanTitle, swOptions).catch(() => {
                  showFallbackNotification();
                });
              })
              .catch(() => {
                showFallbackNotification();
              });
          } else {
            showFallbackNotification();
          }
        } catch (e) {
          console.error("Notification UI error", e);
        }
      }
    },
    [],
  );

  const [isNotifDropdownOpen, setIsNotifDropdownOpen] = useState(false);

  useEffect(() => {
    safeSetItem("app_notifications", JSON.stringify(appNotifications));
  }, [appNotifications]);

  const [permissionsGranted, setPermissionsGranted] = useState(() => {
    return safeGetItem("app_permissions_granted") === "true";
  });

  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState({
    designation: "",
    mobile: "",
    staffId: "",
    photo: "",
    password: "",
  });
  const profileFileRef = useRef<HTMLInputElement>(null);
  const [showProfilePassword, setShowProfilePassword] = useState(false);
  const [newProfileNote, setNewProfileNote] = useState("");
  const [newProfileNoteImage, setNewProfileNoteImage] = useState<string | null>(
    null,
  );
  const profileNoteFileRef = useRef<HTMLInputElement>(null);
  const [viewingImage, setViewingImage] = useState<string | null>(null);

  const prevOnlineUsers = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!firebaseConfig || !firebaseConfig.databaseURL) return;

    let unsubConnected: any = null;
    let unsubUsers: any = null;

    import("firebase/app").then(({ getApp }) => {
      import("firebase/database").then(({ getDatabase, ref, onValue, set, onDisconnect }) => {
         try {
           const app = getApp();
           const db = getDatabase(app, firebaseConfig.databaseURL);

           if (currentUser) {
             const connectedRef = ref(db, ".info/connected");
             const myOnlineRef = ref(db, `online_users/${currentUser}`);
             unsubConnected = onValue(connectedRef, async (snap) => {
               if (snap.val() === true) {
                 let batteryLevel: number | undefined = undefined;
                 let isCharging: boolean | undefined = undefined;

                 if (typeof navigator !== "undefined" && "getBattery" in navigator) {
                   try {
                     const b: any = await (navigator as any).getBattery();
                     batteryLevel = typeof b.level === "number" ? Math.round(b.level * 100) / 100 : undefined;
                     isCharging = !!b.charging;

                     const syncBattery = () => {
                       set(myOnlineRef, {
                         status: 'online',
                         role: role,
                         staffName: currentUser,
                         timestamp: new Date().toISOString(),
                         batteryLevel: typeof b.level === "number" ? Math.round(b.level * 100) / 100 : undefined,
                         isCharging: !!b.charging,
                         deviceName: getDeviceInfo(),
                       }).catch(console.error);
                     };

                     b.onlevelchange = syncBattery;
                     b.onchargingchange = syncBattery;
                   } catch (e) {}
                 }

                 onDisconnect(myOnlineRef).remove().then(() => {
                   set(myOnlineRef, {
                     status: 'online',
                     role: role,
                     staffName: currentUser,
                     timestamp: new Date().toISOString(),
                     batteryLevel: batteryLevel,
                     isCharging: isCharging,
                     deviceName: getDeviceInfo(),
                   }).catch(console.error);
                 }).catch(console.error);
               }
             });
           }

           const onlineUsersRef = ref(db, 'online_users');
           let initialLoad = true;
           unsubUsers = onValue(onlineUsersRef, (snap) => {
             if (snap.exists()) {
               const users = snap.val();
               setOnlineUsers(users || {});
               if (!initialLoad && (role === UserRole.ADMIN || role === UserRole.MD)) {
                  Object.keys(users).forEach(u => {
                     if (u !== currentUser && !prevOnlineUsers.current.has(u)) {
                        const onlineNotif = composeHumanNotification({
                          kind: "STAFF_ONLINE",
                          recipientName: recipientNameRef.current,
                          staffName: u,
                        });
                        handleAddNotification(
                           onlineNotif.title,
                           onlineNotif.message,
                           onlineNotif.type,
                           onlineNotif.link,
                           {
                             dedupeKey: onlineNotif.dedupeKey,
                             cooldownMs: onlineNotif.cooldownMs,
                           },
                        );
                     }
                  });
               }
               prevOnlineUsers.current = new Set(Object.keys(users));
             } else {
               setOnlineUsers({});
               prevOnlineUsers.current = new Set();
             }
             initialLoad = false;
           });

         } catch (e) {
           console.error("Presence system error", e);
         }
      });
    }).catch(console.error);

    return () => {
      if (unsubConnected) unsubConnected();
      if (unsubUsers) unsubUsers();
    };
  }, [currentUser, role, firebaseConfig, handleAddNotification]);

  const [cloudError, setCloudError] = useState<string | null>(null);
  const [showDbHelp, setShowDbHelp] = useState(false);
  const [showBiometricPrompt, setShowBiometricPrompt] = useState(false);

  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [savedAccounts, setSavedAccounts] = useState<any[]>(() =>
    getLocalData("saved_accounts", []),
  );

  // Forgot Password State
  const [forgotMode, setForgotMode] = useState<
    "none" | "email" | "otp" | "new_password"
  >("none");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotOtpSent, setForgotOtpSent] = useState("");
  const [forgotOtpInput, setForgotOtpInput] = useState("");
  const [forgotNewPwd, setForgotNewPwd] = useState("");
  const [forgotError, setForgotError] = useState("");
  const [isForgotLoading, setIsForgotLoading] = useState(false);
  const [forgotOtpVerified, setForgotOtpVerified] = useState(false);
  const forgotOtpExpiresAtRef = useRef<number>(0);
  const forgotOtpLastSentAtRef = useRef<number>(0);

  // LAZY INITIALIZATION FOR INSTANT DATA LOAD (Frame 0 Fast Boot)
  const [staffList, setStaffList] = useState<Staff[]>(() => {
    const summaries = getSynchronousStaffSummaries();
    if (summaries && summaries.length > 0) {
      return summaries.map((s) => ({
        id: s.id,
        staffId: s.staffId,
        name: s.name,
        designation: s.designation,
        role: s.role || UserRole.STAFF,
        status: s.status,
        mobile: s.mobile,
        photo: s.photo,
        workLocation: s.workLocation,
        points: s.points,
        createdAt: s.updatedAt || new Date().toISOString(),
        updatedAt: s.updatedAt,
      } as Staff));
    }
    return getLocalData("staffList", INITIAL_STAFF);
  });

  // Synchronize strictly verified authenticated recipient display name
  recipientNameRef.current = resolveAuthenticatedStaffName({
    currentUser,
    staffList,
    cachedProfileName: cachedUserProfile?.name,
    preferredFirstNameOnly: true,
  });

  useEffect(() => {
    if (currentUser && staffList.length > 0) {
      const staff = staffList.find(s => s.name === currentUser);
      if (staff && !staff.webAuthnCredential) {
         const hasPrompted = safeGetItem(`biometric_prompted_${currentUser}`);
         if (hasPrompted !== "true") {
            setShowBiometricPrompt(true);
            safeSetItem(`biometric_prompted_${currentUser}`, "true");
         }
      }
    }
  }, [currentUser, staffList]);
  const [movements, setMovements] = useState<MovementLog[]>(() =>
    getLocalData("movements", []),
  );
  const [expenses, setExpenses] = useState<Expense[]>(() =>
    getLocalData("expenses", []),
  );
  
  // Dynamic Typo Dictionary and Fuzzy Suggestions
  const [typoDictionary, setTypoDictionary] = useState<Record<string, string>>(() =>
    getLocalData("typo_dictionary", {
      'লান্স': 'লাঞ্চ', 'লান্চ': 'লাঞ্চ', 'লাঞ্চ বিল': 'লাঞ্চ',
      'রিস্কা': 'রিকশা', 'রিকসা': 'রিকশা'
    }),
  );
  const [typoSuggestions, setTypoSuggestions] = useState<any[]>(() =>
    getLocalData("typo_suggestions", []),
  );

  const [billingRules, setBillingRules] = useState<BillingRule[]>(() =>
    getLocalData("billingRules", INITIAL_BILLING_RULES),
  );
  const [funds, setFunds] = useState<FundEntry[]>(() =>
    getLocalData("funds", []),
  );
  const [notices, setNotices] = useState<Notice[]>(() =>
    getLocalData("notices", []),
  );
  const [advances, setAdvances] = useState<AdvanceLog[]>(() =>
    getLocalData("advances", []),
  );
  const [complaints, setComplaints] = useState<Complaint[]>(() =>
    getLocalData("complaints", []),
  );
  const [customPopups, setCustomPopups] = useState<CustomPopup[]>(() =>
    getLocalData("customPopups", []),
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    getLocalData("messages", []),
  );
  const [attendanceList, setAttendanceList] = useState<Attendance[]>(() =>
    getLocalData("attendanceList", []),
  );
  const [liveLocations, setLiveLocations] = useState<
    Record<string, StaffLocation>
  >({}); // Live data, no need to persist locally usually
  const [onlineUsers, setOnlineUsers] = useState<Record<string, any>>({});
  const [products, setProducts] = useState<Product[]>(() =>
    getLocalData("products", INITIAL_PRODUCTS),
  );
  const [productEditors, setProductEditors] = useState<string[]>(() =>
    getLocalData("productEditors", []),
  );
  const [phoneBook, setPhoneBook] = useState<any[]>(() =>
    getLocalData("phoneBook", []),
  );
  const [savedLocations, setSavedLocations] = useState<any[]>(() =>
    getLocalData("saved_locations", []),
  );

  const [searchCount, setSearchCount] = useState<number>(() =>
    Number(safeGetItem("searchCount", "0")),
  );
  const [visitCount, setVisitCount] = useState<number>(() =>
    Number(safeGetItem("visitCount", "0")),
  );

  // SEEN STATE TRACKING
  const [seenItems, setSeenItems] = useState<{
    expenses: string[];
    complaints: string[];
    locations: string[];
  }>(() => {
    try {
      return {
        expenses: JSON.parse(safeGetItem("seen_expenses", "[]") || "[]"),
        complaints: JSON.parse(safeGetItem("seen_complaints", "[]") || "[]"),
        locations: JSON.parse(safeGetItem("seen_locations", "[]") || "[]"),
      };
    } catch {
      return { expenses: [], complaints: [], locations: [] };
    }
  });

  const handleTrackSearch = () => {
    setSearchCount((prev) => prev + 1);

    if (firebaseConfig && firebaseConfig.databaseURL && isCloudEnabled) {
      try {
        const app = getApp();
        const db = getDatabase(app, firebaseConfig.databaseURL);
        const countRef = ref(db, "analytics/search_count");
        runTransaction(countRef, (currentCount) => {
          return (currentCount || 0) + 1;
        });
      } catch (err) {
        console.error("Failed to track search:", err);
      }
    }
  };

  // --- EFFECT 1: Public/Auth Data Loading (Runs Once) ---
  useEffect(() => {
    if (
      !firebaseConfig ||
      !firebaseConfig.apiKey ||
      !firebaseConfig.projectId
    ) {
      setCloudError("Firebase Config Missing");
      return;
    }

    let app: FirebaseApp;
    try {
      const apps = getApps();
      app = apps.length === 0 ? initializeApp(firebaseConfig) : getApp();

      const dbUrl =
        firebaseConfig.databaseURL ||
        `https://${firebaseConfig.projectId}-default-rtdb.firebaseio.com`;
      const dbInstance = getDatabase(app, dbUrl);

      if (dbInstance) {
        setCloudError(null);
        const publicUnsubs: Unsubscribe[] = [];

        // Real-time Connection Status from Firebase (This confirms server connection)
        const connectedRef = ref(dbInstance, ".info/connected");
        publicUnsubs.push(
          onValue(connectedRef, (snap) => {
            if (snap.val() === true) {
              setIsCloudEnabled(true);
              setCloudError(null);
            } else {
              setIsCloudEnabled(false);
            }
          })
        );

        // --- PUBLIC DATA ---
        // Products (reconciles empty nodes & persists changed payloads to IDB without 1.5MB LS loss)
        publicUnsubs.push(
          onValue(
            ref(dbInstance, "products"),
            (snapshot) => {
              const queue = (() => {
                try { return JSON.parse(safeGetItem("offline_sync_queue") || "{}"); } catch { return {}; }
              })();
              const data = reconcileSnapshotWithOfflineQueue<Product>(
                "products",
                snapshot.exists(),
                snapshot.val(),
                queue,
              );
              setProducts(data);
              const compact = data.map((item: any) => {
                const { image, ...rest } = item;
                return rest;
              });
              safeSetItem("products", JSON.stringify(compact));
              const serialized = JSON.stringify(data);
              const sig = computeSyncPayloadSignature(serialized);
              systemHealth.markListenerSnapshot("products", data.length, sig);
              if (idbSignaturesRef.current.products !== sig) {
                idbSignaturesRef.current.products = sig;
                localforage.setItem("products", serialized).catch((e) => console.error("IDB save error:", e));
              }
            },
            (err) => {
              console.error(err);
              systemHealth.markListenerError("products", err?.message || "Products listener error");
            },
          )
        );

        // Staff List (Single shared real-time listener)
        publicUnsubs.push(
          onValue(
            ref(dbInstance, "staffList"),
            (snapshot) => {
              if (snapshot.exists()) {
                const queue = (() => {
                  try { return JSON.parse(safeGetItem("offline_sync_queue") || "{}"); } catch { return {}; }
                })();
                const data = reconcileSnapshotWithOfflineQueue<Staff>(
                  "staffList",
                  true,
                  snapshot.val(),
                  queue,
                );
                markLiveStaffListSynced(true);
                isFirebaseLoadedRef.current = true;
                setStaffList(data);
                setIsFirebaseLoaded(true);

                // Persist full list to localforage ONLY when signature changed + lightweight summaries to localStorage
                const sig = computeSyncPayloadSignature(data);
                systemHealth.markListenerSnapshot("staffList", data.length, sig);
                if (idbSignaturesRef.current.staffList !== sig) {
                  idbSignaturesRef.current.staffList = sig;
                  persistStaffData(data).catch((err) =>
                    console.warn("Failed to persist staff cache", err)
                  );
                }

                // Use live refs so profile stays fresh even after mid-session login
                const activeUser = currentUserRef.current;
                const activeCachedProfile = cachedUserProfileRef.current;
                if (activeUser) {
                  const match = data.find(
                    (s) =>
                      s.name === activeUser ||
                      (activeCachedProfile && s.id === activeCachedProfile.id)
                  );
                  if (match) {
                    persistUserProfile(match, "UP_TO_DATE")
                      .then((updated) => setCachedUserProfile(updated))
                      .catch(console.error);
                  }
                }
              } else {
                systemHealth.markListenerSnapshot("staffList", 0);
              }
            },
            (err) => {
              console.error(err);
              systemHealth.markListenerError("staffList", err?.message || "staffList listener error");
              setCachedUserProfile((prev) =>
                prev ? { ...prev, syncStatus: "OFFLINE" } : null
              );
            },
          )
        );

        // Editors & Settings
        publicUnsubs.push(
          onValue(
            ref(dbInstance, "productEditors"),
            (snapshot) => {
              const editors = snapshot.exists() ? cleanArray(snapshot.val()) : [];
              setProductEditors(editors);
              systemHealth.markListenerSnapshot("productEditors", editors.length);
            },
            (err) => {
              systemHealth.markListenerError("productEditors", err?.message || "productEditors listener error");
            },
          )
        );

        // App Settings & Logos
        publicUnsubs.push(
          onValue(ref(dbInstance, "app_settings"), (snapshot) => {
            if (snapshot.exists()) {
              const val = snapshot.val();
              if (val.allowedBackdateDays)
                setAllowedBackdateDays(Number(val.allowedBackdateDays));
              if (val.cert_logos) setCertLogos(val.cert_logos);
              if (val.company_logo) setCompanyLogo(val.company_logo);
              if (val.festival_image) setFestivalImage(val.festival_image);
              if (val.smtp_config)
                safeSetItem("smtp_config", JSON.stringify(val.smtp_config));
            }
          })
        );

        // Search Analytics
        publicUnsubs.push(
          onValue(ref(dbInstance, "analytics/search_count"), (snapshot) => {
            const count = snapshot.val() || 0;
            setSearchCount(count);
          })
        );

        // Visit Analytics
        publicUnsubs.push(
          onValue(ref(dbInstance, "analytics/visit_count"), (snapshot) => {
            const count = snapshot.val() || 0;
            setVisitCount(count);
          })
        );

        return () => {
          publicUnsubs.forEach((unsub) => unsub());
        };
      }
    } catch (error: any) {
      console.error("Cloud Connection Error:", error);
      setCloudError(error.message);
      setIsCloudEnabled(false);
    }
  }, [firebaseConfig]);

  // --- EFFECT: Priority Background Direct Profile Fetch ---
  // Runs only if full staffList listener hasn't resolved yet, using non-blocking ETag REST
  // + in-flight deduplication so it never times out behind WebSocket startup congestion.
  useEffect(() => {
    if (!firebaseConfig || !currentUser || isFirebaseLoaded || isFirebaseLoadedRef.current) return;
    const targetId = cachedUserProfile?.id;
    if (!targetId || isSyntheticFallbackStaffId(targetId, staffList)) return;

    let isMounted = true;
    setCachedUserProfile((prev) => (prev ? { ...prev, syncStatus: "UPDATING" } : null));

    fetchSingleStaffProfile(targetId, firebaseConfig, { cachedProfile: cachedUserProfile })
      .then((directStaff) => {
        if (!isMounted) return;
        if (directStaff) {
          if (!isFirebaseLoadedRef.current) {
            setStaffList((prev) => {
              if (!Array.isArray(prev) || prev.length === 0) return [directStaff];
              const idx = prev.findIndex((s) => s && s.id === directStaff.id);
              if (idx >= 0) {
                const updated = [...prev];
                updated[idx] = { ...prev[idx], ...directStaff };
                return updated;
              }
              return [...prev, directStaff];
            });
          }
          persistUserProfile(directStaff, "UP_TO_DATE").then((updated) => {
            if (isMounted) setCachedUserProfile(updated);
          });
        } else if (isFirebaseLoadedRef.current) {
          setCachedUserProfile((prev) => (prev ? { ...prev, syncStatus: "UP_TO_DATE" } : null));
        }
      })
      .catch((err) => {
        console.warn("Direct profile refresh failed", err);
        if (isMounted) {
          setCachedUserProfile((prev) => (prev ? { ...prev, syncStatus: "OFFLINE" } : null));
        }
      });

    return () => {
      isMounted = false;
    };
  }, [currentUser, cachedUserProfile?.id, firebaseConfig, isFirebaseLoaded]);

  // --- EFFECT: Admin Background Notification Listener ---
  useEffect(() => {
    if (!firebaseConfig || !firebaseConfig.apiKey) return;
    if (role !== UserRole.ADMIN && safeGetItem("is_admin_device") !== "true") return;

    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }

    let unsub: any;
    import("firebase/database").then(({ getDatabase, ref, query, orderByChild, startAt, onChildAdded }) => {
      try {
        const apps = getApps();
        const app = apps.length === 0 ? initializeApp(firebaseConfig) : getApp();
        const dbUrl = firebaseConfig.databaseURL || `https://${firebaseConfig.projectId}-default-rtdb.firebaseio.com`;
        const db = getDatabase(app, dbUrl);
        const now = new Date().toISOString();
        const notifsRef = query(ref(db, "adminNotifications"), orderByChild("timestamp"), startAt(now));

        unsub = onChildAdded(notifsRef, (snapshot) => {
          const notif = snapshot.val();
          if (notif && notif.timestamp >= now && !notif.read) {
            const adminDedupeKey = `admin-login:${snapshot.key || notif.timestamp}`;
            if (notifDeduplicatorRef.current?.shouldSuppress(adminDedupeKey, 5 * 60 * 1000)) {
              return;
            }
            notifDeduplicatorRef.current?.recordSent(adminDedupeKey);

            if ("Notification" in window && Notification.permission === "granted") {
              const targetLink = notif.link || "staff";
              const cleanTitle = formatNotificationTitle(
                notif.title || "নতুন স্টাফ লগইন তথ্য",
                "WARNING",
                recipientNameRef.current,
              );
              const cleanMessage = stripNotificationEmojis(notif.message || "");
              const parsedTs = Date.parse(notif.timestamp);
              const timestampMs = !Number.isNaN(parsedTs) ? parsedTs : Date.now();
              const swOptions = buildServiceWorkerNotificationOptions({
                title: cleanTitle,
                message: cleanMessage,
                type: "WARNING",
                link: targetLink,
                tag: "admin-login-notify",
                timestampMs,
              });
              const fallbackOptions = buildFallbackNotificationOptions({
                title: cleanTitle,
                message: cleanMessage,
                type: "WARNING",
                link: targetLink,
                tag: "admin-login-notify",
                timestampMs,
              });

              const showAdminFallback = () => {
                try {
                  const fallbackNotif = new Notification(cleanTitle, fallbackOptions);
                  fallbackNotif.onclick = () => {
                    try { window.focus(); } catch {}
                    setActiveTab(resolveNotificationTab(targetLink));
                    fallbackNotif.close();
                  };
                } catch (e) {}
              };

              try {
                if (navigator.serviceWorker) {
                  navigator.serviceWorker.ready
                    .then((registration) => {
                      registration.showNotification(cleanTitle, swOptions).catch(() => {
                        showAdminFallback();
                      });
                    })
                    .catch(() => {
                      showAdminFallback();
                    });
                } else {
                  showAdminFallback();
                }
              } catch (e) {
                console.error("Admin Notification UI error", e);
              }
            }
          }
        });
      } catch (err) {
         console.error("Admin Notification Setup Error", err);
      }
    });
    return () => {
      if (unsub) unsub();
    };
  }, [firebaseConfig, role]);

  // --- EFFECT 2: Protected Data Loading (Runs Only When Logged In) ---
  useEffect(() => {
    if (!firebaseConfig || !firebaseConfig.apiKey) return;
    if (!role || role === UserRole.GUEST) return; // SKIP HEAVY LOADING FOR GUESTS

    let app: FirebaseApp;
    try {
      const apps = getApps();
      app = apps.length === 0 ? initializeApp(firebaseConfig) : getApp();
      const dbUrl =
        firebaseConfig.databaseURL ||
        `https://${firebaseConfig.projectId}-default-rtdb.firebaseio.com`;
      const dbInstance = getDatabase(app, dbUrl);

      if (dbInstance) {
        const unsubscribers: Unsubscribe[] = [];

        const subscribe = (node: string, setter: any) => {
          const unsub = onValue(
            ref(dbInstance, node),
            (snapshot) => {
              if (node === "staff_locations") {
                if (snapshot.exists()) {
                  setter(snapshot.val());
                } else {
                  setter({});
                }
                return;
              }

              let queue: any = {};
              try {
                queue = JSON.parse(safeGetItem("offline_sync_queue") || "{}");
              } catch {
                queue = {};
              }

              // Handles both populated snapshots AND empty snapshots (e.g. last item hard-deleted on another device)
              const arrayData = reconcileSnapshotWithOfflineQueue(
                node,
                snapshot.exists(),
                snapshot.val(),
                queue,
              );

              setter(arrayData);
              if (node === "expenses" || node === "funds" || node === "advances") {
                setIsFinancialLive(true);
              }

              let storageData: any[] = arrayData;
              if (node === "expenses") {
                storageData = (arrayData as any[]).map(item => { const { voucherImage, ...rest } = item; return rest; });
              } else if (node === "products") {
                storageData = (arrayData as any[]).map(item => { const { image, ...rest } = item; return rest; });
              } else if (node === "staffList") {
                storageData = (arrayData as any[]).map(item => { const { photo, ...rest } = item; return rest; });
              } else if (node === "app_notes") {
                storageData = (arrayData as any[]).map(item => { const { imageUrl, imageUrls, ...rest } = item; return rest; });
              }
              safeSetItem(node, JSON.stringify(storageData));

              // Deduplicate heavy multi-MB IDB writes so Android APK diagnostics never block behind unchanged snapshots
              const fullJson = JSON.stringify(arrayData);
              const sig = computeSyncPayloadSignature(fullJson);
              systemHealth.markListenerSnapshot(node, arrayData.length, sig);
              if (idbSignaturesRef.current[node] !== sig) {
                idbSignaturesRef.current[node] = sig;
                localforage.setItem(node, fullJson).catch(e => console.error("IDB save error:", e));
              }
            },
            (err) => {
              console.error(`Sync error for ${node}:`, err);
              systemHealth.markListenerError(node, err?.message || `Sync listener error for ${node}`);
            },
          );
          unsubscribers.push(unsub);
        };

        // Load Heavy Data
        subscribe("expenses", setExpenses);
        subscribe("movements", setMovements);
        subscribe("billingRules", setBillingRules);
        subscribe("funds", setFunds);
        subscribe("notices", setNotices);
        subscribe("advances", setAdvances);
        subscribe("complaints", setComplaints);
        subscribe("customPopups", setCustomPopups);
        subscribe("messages", setMessages);
        subscribe("attendanceList", setAttendanceList);
        if (role === UserRole.ADMIN) {
          subscribe("staff_locations", setLiveLocations);
        }
        subscribe("phoneBook", setPhoneBook);
        subscribe("saved_locations", setSavedLocations);
        subscribe("app_notes", setAppNotes);
        subscribe("typo_dictionary", setTypoDictionary);
        subscribe("typo_suggestions", setTypoSuggestions);

        return () => {
          // Cleanup listeners when role changes (e.g. logout)
          unsubscribers.forEach((unsub) => unsub());
        };
      }
    } catch (e) {
      console.error("Protected Data Sync Error", e);
    }
  }, [firebaseConfig, role]);

  useEffect(() => {
    let updated = false;
    const newState = { ...seenItems };

    if (activeTab === "expenses") {
      const relevant =
        role === UserRole.ADMIN
          ? expenses.filter((e) => !e.isDeleted && e.status === "PENDING")
          : role === UserRole.MD
            ? expenses.filter((e) => !e.isDeleted && e.status === "VERIFIED")
            : [];
      const ids = relevant.map((e) => e.id);
      const newIds = ids.filter((id) => !newState.expenses.includes(id));
      if (newIds.length > 0) {
        newState.expenses = [...newState.expenses, ...newIds];
        safeSetItem("seen_expenses", JSON.stringify(newState.expenses));
        updated = true;
      }
    }

    if (activeTab === "complaints") {
      const relevant =
        role === UserRole.ADMIN || role === UserRole.MD
          ? complaints.filter((c) => !c.isDeleted && c.status === "PENDING")
          : [];
      const ids = relevant.map((c) => c.id);
      const newIds = ids.filter((id) => !newState.complaints.includes(id));
      if (newIds.length > 0) {
        newState.complaints = [...newState.complaints, ...newIds];
        safeSetItem("seen_complaints", JSON.stringify(newState.complaints));
        updated = true;
      }
    }

    if (activeTab === "live-location" && role === UserRole.ADMIN) {
      const now = Date.now();
      const active = Object.values(liveLocations).filter(
        (l: any) => now - new Date(l.timestamp).getTime() < 5 * 60 * 1000,
      );
      const ids = active.map((l: any) => l.staffId);
      const newIds = ids.filter((id) => !newState.locations.includes(id));
      if (newIds.length > 0) {
        newState.locations = [...newState.locations, ...newIds];
        safeSetItem("seen_locations", JSON.stringify(newState.locations));
        updated = true;
      }
    }

    if (updated) {
      setSeenItems(newState);
    }
  }, [activeTab, expenses, complaints, liveLocations, role]);

  useEffect(() => {
    const checkPermissions = async () => {
      try {
        if (navigator.permissions && navigator.permissions.query) {
          const geoResult = await navigator.permissions.query({
            name: "geolocation",
          });
          if (geoResult.state === "granted") {
            setPermissionsGranted(true);
            safeSetItem("app_permissions_granted", "true");
          }
        }
      } catch (e) {
        console.log("Permissions query not supported", e);
      }
    };
    checkPermissions();
  }, []);

  const toggleTheme = () => {
    const newTheme = !isDarkMode;
    setIsDarkMode(newTheme);
    safeSetItem("app_theme", newTheme ? "dark" : "light");
  };

  const syncData = async (node: string, data: any, prevData?: any) => {
    const cleaned = cleanArray(data);
    
    let storageData = cleaned;
    if (node === "expenses") {
      storageData = cleaned.map((item: any) => { const { voucherImage, ...rest } = item; return rest; });
    } else if (node === "products") {
      storageData = cleaned.map((item: any) => { const { image, ...rest } = item; return rest; });
    } else if (node === "staffList") {
      storageData = cleaned.map((item: any) => { const { photo, ...rest } = item; return rest; });
      persistStaffData(cleaned as Staff[]).catch(() => {});
    } else if (node === "app_notes") {
      storageData = cleaned.map((item: any) => { const { imageUrl, imageUrls, ...rest } = item; return rest; });
    }
    safeSetItem(node, JSON.stringify(storageData));
    const jsonString = JSON.stringify(cleaned);
    const sig = computeSyncPayloadSignature(jsonString);
    if (idbSignaturesRef.current[node] !== sig) {
      idbSignaturesRef.current[node] = sig;
      localforage.setItem(node, jsonString).catch(e => console.error("IDB save error:", e));
    }

    if (firebaseConfig && firebaseConfig.databaseURL) {
      try {
        const app = getApp();
        const db = getDatabase(app, firebaseConfig.databaseURL);

        if (
          node === "productEditors" ||
          node === "app_settings" ||
          node === "typo_dictionary" ||
          node === "typo_suggestions"
        ) {
          const safeData = JSON.parse(jsonString);
          if (!navigator.onLine) {
            const queue = JSON.parse(
              safeGetItem("offline_sync_queue_simple") || "{}",
            );
            queue[node] = safeData;
            safeSetItem("offline_sync_queue_simple", JSON.stringify(queue));
            window.dispatchEvent(new CustomEvent("offline-sync-warning"));
            return;
          }
          await set(ref(db, node), safeData);
        } else {
          const safeData = JSON.parse(jsonString);
          const safePrevData = prevData
            ? JSON.parse(JSON.stringify(cleanArray(prevData)))
            : [];

          let dataToSave: any = {};

          if (node === "staffList") {
            // Minimal field-level diff patch avoids re-uploading unchanged 40KB base64 photos
            dataToSave = buildStaffDiffPatch(safeData, safePrevData).patch;
          } else {
            // Create a map for O(1) lookups
            const prevDataMap = new Map(safePrevData.map((p: any) => [p.id, p]));

            // Find items that were added or modified
            safeData.forEach((curr: any) => {
              const prevItem = prevDataMap.get(curr.id);
              if (
                !prevItem ||
                (prevItem !== curr && JSON.stringify(prevItem) !== JSON.stringify(curr))
              ) {
                const id = curr.id || Math.random().toString(36).substr(2, 9);
                curr.id = id;
                if (curr.isHardDeleted) {
                  dataToSave[id] = null;
                } else {
                  dataToSave[id] = curr;
                }
              }
            });
          }

          // Disable dangerous array-difference deletion! 
          // If a React closure accidentally drops an item, we should NOT delete it from the cloud.
          // Deletions MUST be explicit via 'isHardDeleted: true'.

          if (Object.keys(dataToSave).length > 0) {
            // Prevent duplicate identical StrictMode / rapid double-trigger writes
            if (duplicateSyncGuardRef.current.shouldSkip(node, dataToSave)) {
              return;
            }

            // Safety check: Prevent sync of massive base64 strings
            sanitizeOversizedMediaInPatch(dataToSave);

            // ALWAYS add to offline queue FIRST
            const queue = JSON.parse(safeGetItem("offline_sync_queue") || "{}");
            if (!queue[node]) queue[node] = {};
            Object.assign(queue[node], dataToSave);
            safeSetItem("offline_sync_queue", JSON.stringify(queue));

            if (!navigator.onLine) {
              window.dispatchEvent(new CustomEvent("offline-sync-warning"));
              return;
            }

            try {
              await perf.measure(`Firebase RTDB Sync: ${node}`, 'firebase_io', async () => {
                await update(ref(db, node), dataToSave);
              });
              systemHealth.markSyncConfirmed(node);

              // Clean up queue after successful sync
              const currentQueue = JSON.parse(
                safeGetItem("offline_sync_queue") || "{}",
              );
              if (currentQueue[node]) {
                Object.keys(dataToSave).forEach(
                  (k) => delete currentQueue[node][k],
                );
                if (Object.keys(currentQueue[node]).length === 0)
                  delete currentQueue[node];
                safeSetItem("offline_sync_queue", JSON.stringify(currentQueue));
              }
            } catch (err: any) {
              duplicateSyncGuardRef.current.clear(node, dataToSave);
              console.error(`Sync failed for ${node}:`, err);
              systemHealth.markSyncFailed(err?.message || `Sync failed for ${node}`);
              setCloudError("Sync Failed");
              // Notice we do NOT clear offline_sync_queue here. It will be retried later.
              throw err;
            }
          }
        }
        // setIsCloudEnabled(true); // Handled by .info/connected
        setCloudError(null);
      } catch (err: any) {
        console.error(`Sync wrapper failed:`, err);
      }
    }
  };

  const createUpdater =
    (key: string, setter: React.Dispatch<React.SetStateAction<any[]>>) =>
    (val: any) => {
      let capturedNext: any[] | null = null;
      let capturedPrev: any[] | null = null;
      setter((prev) => {
        const next = typeof val === "function" ? val(prev) : val;
        capturedPrev = prev;
        capturedNext = next;
        return next;
      });
      queueMicrotask(() => {
        if (capturedNext !== null) {
          void syncData(key, capturedNext, capturedPrev);
        }
      });
    };

  const updateStaffList = createUpdater("staffList", setStaffList);
  const updateExpenses = createUpdater("expenses", setExpenses);
  const updateMovements = createUpdater("movements", setMovements);
  const updateBillingRules = createUpdater("billingRules", setBillingRules);
  const updateFunds = createUpdater("funds", setFunds);
  const updateNotices = createUpdater("notices", setNotices);
  const updateAdvances = createUpdater("advances", setAdvances);
  const updateComplaints = createUpdater("complaints", setComplaints);
  const updateCustomPopups = createUpdater("customPopups", setCustomPopups as React.Dispatch<React.SetStateAction<any>>);
  const updateMessages = createUpdater("messages", setMessages);
  const updateAttendance = createUpdater("attendanceList", setAttendanceList);
  const updateProducts = createUpdater("products", setProducts);
  const updateProductEditors = createUpdater(
    "productEditors",
    setProductEditors as React.Dispatch<React.SetStateAction<any>>,
  );
  const updatePhoneBook = createUpdater("phoneBook", setPhoneBook as React.Dispatch<React.SetStateAction<any>>);
  const updateSavedLocations = createUpdater("saved_locations", setSavedLocations as React.Dispatch<React.SetStateAction<any>>);
  const updateAppNotes = createUpdater("app_notes", setAppNotes as React.Dispatch<React.SetStateAction<any>>);
  const updateTypoDictionary = createUpdater("typo_dictionary", setTypoDictionary as React.Dispatch<React.SetStateAction<any>>);
  const updateTypoSuggestions = createUpdater("typo_suggestions", setTypoSuggestions as React.Dispatch<React.SetStateAction<any>>);

  useEffect(() => {
    if (currentUser && staffList.length > 0) {
      const myData = staffList.find((s) => s.name === currentUser);
      if (myData) {
        const saved = safeGetItem("saved_accounts");
        if (saved) {
          const accounts = JSON.parse(saved);
          const updatedAccounts = accounts.map((acc: any) => {
            if (acc.username === currentUser) {
              return { ...acc, photo: myData.photo };
            }
            return acc;
          });
          safeSetItem("saved_accounts", JSON.stringify(updatedAccounts));
          setSavedAccounts(updatedAccounts);
        }
      }
    }
  }, [staffList, currentUser]);

  const handlePointUpdate = (
    staffId: string,
    pointsToAdd: number,
    reason: string,
  ) => {
    const now = new Date();
    const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

    updateStaffList((prevList) =>
      prevList.map((s) => {
        if (s.id === staffId) {
          if (s.role === UserRole.MD || s.name.toLowerCase().includes("office"))
            return s;

          const staffMonth = s.pointsMonth || "";
          let newPoints = s.points || 0;

          if (staffMonth !== currentMonthStr) {
            return {
              ...s,
              prevMonthPoints: s.points || 0,
              prevMonthName: staffMonth,
              points: pointsToAdd,
              pointsMonth: currentMonthStr,
              updatedAt: new Date().toISOString(),
            };
          } else {
            newPoints += pointsToAdd;
            return {
              ...s,
              points: newPoints,
              pointsMonth: currentMonthStr,
              updatedAt: new Date().toISOString(),
            };
          }
        }
        return s;
      }),
    );
  };

  const handleDrawTimeUpdate = (staffId: string) => {
    const now = new Date().toISOString();
    updateStaffList((prevList) =>
      prevList.map((s) => {
        if (s.id === staffId) {
          return {
            ...s,
            lastLuckyDrawTime: now,
            luckyDrawCount: (s.luckyDrawCount || 0) + 1,
            updatedAt: now,
          };
        }
        return s;
      }),
    );
  };

  const openProfile = (targetStaffId?: string) => {
    let targetStaff: Staff | undefined;

    if (targetStaffId) {
      targetStaff = staffList.find((s) => s.id === targetStaffId);
    } else {
      targetStaff = staffList.find((s) => s.name === currentUser) || (myProfile as Staff);
    }

    if (!targetStaff && cachedUserProfile) {
      targetStaff = {
        id: cachedUserProfile.id,
        staffId: cachedUserProfile.staffId,
        name: cachedUserProfile.name,
        designation: cachedUserProfile.designation,
        role: cachedUserProfile.role,
        mobile: cachedUserProfile.mobile,
        email: cachedUserProfile.email,
        photo: cachedUserProfile.photo,
        workLocation: cachedUserProfile.workLocation,
        status: cachedUserProfile.status,
        createdAt: cachedUserProfile.updatedAt || new Date().toISOString(),
        updatedAt: cachedUserProfile.updatedAt,
      } as Staff;
    }

    if (!targetStaff) {
      alert("প্রোফাইল ডাটা পাওয়া যাচ্ছে না।");
      return;
    }

    if (role === UserRole.STAFF) {
      const myself = staffList.find((s) => s.name === currentUser) || (myProfile as Staff);
      if (myself && myself.id !== targetStaff.id) {
        alert("দুঃখিত! স্টাফরা অন্য কারো প্রোফাইল দেখতে পারবে না।");
        return;
      }
    }

    setEditingProfileId(targetStaff.id);
    setProfileForm({
      designation: targetStaff.designation || "",
      mobile: targetStaff.mobile || "",
      staffId: targetStaff.staffId || "",
      photo: targetStaff.photo || "",
      password: targetStaff.password || "",
    });
    setShowProfilePassword(false);
    setIsProfileModalOpen(true);
  };

  useEffect(() => {
    if (
      !currentUser ||
      !role ||
      role === UserRole.KIOSK ||
      role === UserRole.MD
    )
      return;
    if (currentUser.toLowerCase().includes("office")) return;

    const checkAndAwardVisitPoint = () => {
      if (!isFirebaseLoaded) return;
      if (document.visibilityState !== "visible") return;

      const staff = (staffList || []).find(
        (s) => s.name === currentUser && s.status === "ACTIVE" && !s.deletedAt,
      );
      if (!staff) return;
      if (
        staff.role === UserRole.MD ||
        staff.name.toLowerCase().includes("office")
      )
        return;

      const now = new Date();
      const nowTs = now.getTime();
      const lastVisit = staff.lastVisitTime
        ? new Date(staff.lastVisitTime).getTime()
        : 0;

      if (
        nowTs - lastVisit > 600000 &&
        nowTs - lastVisitPointDispatchRef.current > 600000
      ) {
        lastVisitPointDispatchRef.current = nowTs;
        const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

        updateStaffList((prevList) =>
          prevList.map((s) => {
            if (s.id === staff.id) {
              const staffMonth = s.pointsMonth || "";

              if (staffMonth !== currentMonthStr) {
                return {
                  ...s,
                  prevMonthPoints: s.points || 0,
                  prevMonthName: staffMonth,
                  points: 1,
                  pointsMonth: currentMonthStr,
                  lastVisitTime: now.toISOString(),
                  updatedAt: now.toISOString(),
                };
              } else {
                return {
                  ...s,
                  points: (s.points || 0) + 1,
                  lastVisitTime: now.toISOString(),
                  updatedAt: now.toISOString(),
                };
              }
            }
            return s;
          }),
        );
      }
    };

    checkAndAwardVisitPoint();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        checkAndAwardVisitPoint();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", checkAndAwardVisitPoint);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", checkAndAwardVisitPoint);
    };
  }, [currentUser, role, staffList.length, isFirebaseLoaded]);

  const wakeLockRef = useRef<any>(null);

  const requestWakeLock = async () => {
    if ("wakeLock" in navigator && document.visibilityState === "visible") {
      try {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      } catch (err: any) {
        if (err.name !== "NotAllowedError") {
          console.error(`Wake Lock failed: ${err.name}, ${err.message}`);
        }
      }
    }
  };

  const myStaffId = useMemo(() => {
    if (!currentUser || !staffList) return null;
    const profile = staffList.find((s) => s.name === currentUser);
    return profile ? profile.id : null;
  }, [currentUser, staffList]);

  useEffect(() => {
    if (!currentUser || !role || !firebaseConfig || !isCloudEnabled) return;
    if (
      role === UserRole.ADMIN ||
      role === UserRole.MD ||
      role === UserRole.GUEST
    )
      return;
    if (!myStaffId) return;

    let watchId: number;
    let intervalId: any;
    let lastLocationUpdate = 0;

    const pushLocation = async (position: any) => {
      const now = Date.now();
      if (now - lastLocationUpdate < 15000) return;
      lastLocationUpdate = now;

      if (!permissionsGranted) {
        setPermissionsGranted(true);
        safeSetItem("app_permissions_granted", "true");
      }

      try {
        const app = getApp();
        const db = getDatabase(app, firebaseConfig.databaseURL);
        const locationData: StaffLocation = {
          staffId: myStaffId,
          staffName: currentUser,
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          timestamp: new Date().toISOString(),
          speed: position.coords.speed || 0,
          // @ts-ignore
          batteryLevel: (await navigator.getBattery?.())?.level || undefined,
          deviceName: getDeviceInfo(),
        };
        await set(ref(db, `staff_locations/${myStaffId}`), locationData);
      } catch (err) {
        console.error("Location update failed", err);
      }
    };

    const startTracking = () => {
      if (role === UserRole.STAFF || role === UserRole.KIOSK) {
        requestWakeLock();
      }

      if ("geolocation" in navigator) {
        watchId = navigator.geolocation.watchPosition(
          pushLocation,
          (err) => console.error("GPS Error", err),
          { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
        );
        
        intervalId = setInterval(() => {
          navigator.geolocation.getCurrentPosition(
            pushLocation,
            () => {},
            { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
          );
        }, 5 * 60 * 1000);
      }
    };

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        (role === UserRole.STAFF || role === UserRole.KIOSK)
      ) {
        requestWakeLock();
      }
    };

    startTracking();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      if (watchId) navigator.geolocation.clearWatch(watchId);
      if (intervalId) clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [currentUser, role, isCloudEnabled, myStaffId]);

  const attendanceListRef = useRef<Attendance[]>(attendanceList);
  attendanceListRef.current = attendanceList;
  const expensesListRef = useRef<Expense[]>(expenses);
  expensesListRef.current = expenses;

  const myStaffProfile = useMemo(() => {
    if (!currentUser || !Array.isArray(staffList)) return null;
    return staffList.find((s) => s.name === currentUser && !s.isHardDeleted && !s.deletedAt) || null;
  }, [currentUser, staffList]);

  // Sync FCM token ONLY after live Firebase staffList is loaded so stripped boot summaries
  // (where fcmToken is undefined) never trigger spurious staffList sync writes.
  const fcmSyncAttemptedRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !currentUser ||
      !role ||
      role === UserRole.GUEST ||
      role === UserRole.KIOSK ||
      !isCloudEnabled ||
      !isFirebaseLoaded ||
      !firebaseConfig?.apiKey ||
      !myStaffProfile
    ) {
      return;
    }
    if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") {
      return;
    }
    const syncKey = `${myStaffProfile.id}`;
    if (fcmSyncAttemptedRef.current === syncKey) return;
    fcmSyncAttemptedRef.current = syncKey;

    getUserFCMToken(firebaseConfig)
      .then((token) => {
        if (!token) return;
        if (myStaffProfile.fcmToken !== token) {
          updateStaffList((prev: Staff[]) =>
            prev.map((s) =>
              s.id === myStaffProfile.id
                ? { ...s, fcmToken: token, updatedAt: new Date().toISOString() }
                : s,
            ),
          );
        }
      })
      .catch(() => {});
  }, [currentUser, role, isCloudEnabled, isFirebaseLoaded, firebaseConfig, myStaffProfile]);

  const sendReminderActionToServer = useCallback(
    async (action: ReminderActionType) => {
      if (!myStaffProfile) return;
      const { dateBn, nowMs } = getDhakaTimeParts();
      const staffKey = sanitizeFirebaseKey(myStaffProfile.id);

      // Update local fallback state & RTDB even if backend endpoint or service account is unavailable
      const localStateKey = `depend_reminder_state_${dateBn}_${staffKey}`;
      try {
        const rawLocal = safeGetItem(localStateKey);
        const parsedLocal = rawLocal ? JSON.parse(rawLocal) : null;
        const base = normalizeDailyReminderState(parsedLocal, dateBn, myStaffProfile);
        const { nextState, accepted } = applyReminderActionToState(base, action, nowMs);
        if (accepted) {
          safeSetItem(localStateKey, JSON.stringify(nextState));
          if (isCloudEnabled && firebaseConfig?.databaseURL) {
            try {
              const app = getApp();
              const db = getDatabase(app, firebaseConfig.databaseURL);
              await set(ref(db, `reminderStates/${dateBn}/${staffKey}`), nextState);
            } catch {}
          }
        }
      } catch {}

      try {
        await fetch("/api/reminders/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            staffId: myStaffProfile.id,
            staffName: myStaffProfile.name,
            dateBn,
          }),
        });
      } catch {}
    },
    [myStaffProfile, isCloudEnabled, firebaseConfig],
  );

  const handleBillSubmittedForReminder = useCallback(
    (_expense: Expense) => {
      setBillReminderBanner(null);
      sendReminderActionToServer("BILL_SUBMITTED_CONFIRMED");
    },
    [sendReminderActionToServer],
  );

  // Listen for foreground FCM messages dispatched by notifications.ts
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleForegroundPush = (event: Event) => {
      const payload = (event as CustomEvent)?.detail;
      if (!payload) return;
      const data = payload.data || {};
      const title = String(payload.notification?.title || data.title || "Depend Sourcing Ltd.");
      const body = String(payload.notification?.body || data.body || "");
      const link = data.tab ? resolveNotificationTab(data.tab) : undefined;
      const slot = data.slot ? String(data.slot) : undefined;

      handleAddNotification(title, body, slot?.startsWith("BILL_") ? "WARNING" : "INFO", link, {
        dedupeKey: data.tag ? `fcm:${data.tag}:${data.slot || ""}` : undefined,
        cooldownMs: 60 * 1000,
        url: data.url,
        tag: data.tag,
        extraData: data,
      });

      if (slot === "BILL_8PM" || slot === "BILL_FOLLOWUP_1" || slot === "BILL_FOLLOWUP_2") {
        const count = Number(data.reminderCount) || (slot === "BILL_8PM" ? 1 : slot === "BILL_FOLLOWUP_1" ? 2 : 3);
        setBillReminderBanner({
          title,
          message: body,
          reminderCount: Math.min(MAX_DAILY_BILL_REMINDERS, count),
          maxReminders: MAX_DAILY_BILL_REMINDERS,
        });
      }

      if (data.popupId) {
        setPendingDeepLinkPopupId(String(data.popupId));
      }
    };

    window.addEventListener("depend-fcm-foreground", handleForegroundPush);
    return () => {
      window.removeEventListener("depend-fcm-foreground", handleForegroundPush);
    };
  }, [handleAddNotification]);

  // Immediately clear/suppress today's remaining attendance reminders upon check-in
  useEffect(() => {
    if (!myStaffProfile || !isStaffEligibleForDailyReminders(myStaffProfile)) return;
    const { dateBn, nowMs } = getDhakaTimeParts();
    if (!hasUserCheckedInOnDate(attendanceList, myStaffProfile, dateBn)) return;

    const staffKey = sanitizeFirebaseKey(myStaffProfile.id);
    const localStateKey = `depend_reminder_state_${dateBn}_${staffKey}`;
    try {
      const rawLocal = safeGetItem(localStateKey);
      const parsedLocal = rawLocal ? JSON.parse(rawLocal) : null;
      const base = normalizeDailyReminderState(parsedLocal, dateBn, myStaffProfile);
      if (base.attendanceSuppressedReason !== "CHECKED_IN_TODAY") {
        const updatedState: DailyReminderUserState = {
          ...base,
          attendanceSuppressedReason: "CHECKED_IN_TODAY",
          updatedAt: new Date(nowMs).toISOString(),
        };
        safeSetItem(localStateKey, JSON.stringify(updatedState));
        if (isCloudEnabled && firebaseConfig?.databaseURL) {
          try {
            const app = getApp();
            const db = getDatabase(app, firebaseConfig.databaseURL);
            update(ref(db, `reminderStates/${dateBn}/${staffKey}`), {
              attendanceSuppressedReason: "CHECKED_IN_TODAY",
              updatedAt: updatedState.updatedAt,
            }).catch(() => {});
          } catch {}
        }
      }
    } catch {}
  }, [attendanceList, myStaffProfile, isCloudEnabled, firebaseConfig]);

  // Coordinated Asia/Dhaka Daily Attendance (09:00 AM & 10:00 AM BDT ONLY)
  // and Bill Submission (08:00 PM / 20:00 BDT + 10m Snooze Follow-ups, max 3/day) Engine.
  // Replaces the legacy immediate/midnight attendance timer so reminders NEVER fire at 00:00 or app open outside schedule.
  useEffect(() => {
    if (!currentUser || !role || !myStaffProfile || !isStaffEligibleForDailyReminders(myStaffProfile)) {
      return;
    }

    let isCancelled = false;

    const claimIdempotencySlot = async (
      dateBn: string,
      lockKey: string,
      meta: Record<string, string>,
    ): Promise<boolean> => {
      const localLockKey = `depend_reminder_lock_${lockKey}`;
      if (safeGetItem(localLockKey) === "1") return false;

      if (isCloudEnabled && firebaseConfig?.databaseURL) {
        try {
          const app = getApp();
          const db = getDatabase(app, firebaseConfig.databaseURL);
          const lockRef = ref(db, `reminderIdempotency/${dateBn}/${lockKey}`);
          const txResult = await runTransaction(lockRef, (current) => {
            if (current !== null) return; // Abort — already sent by server cron or another tab
            return { ...meta, source: "CLIENT", createdAt: new Date().toISOString() };
          });
          if (!txResult.committed) {
            safeSetItem(localLockKey, "1");
            return false;
          }
        } catch {
          // Offline / RTDB transaction unavailable — fall back to localStorage lock
        }
      }

      safeSetItem(localLockKey, "1");
      return true;
    };

    const runCoordinatorCheck = async () => {
      if (isCancelled) return;
      const dhakaTime = getDhakaTimeParts();
      const { dateBn, nowMs } = dhakaTime;
      const staffKey = sanitizeFirebaseKey(myStaffProfile.id);
      const localStateKey = `depend_reminder_state_${dateBn}_${staffKey}`;

      let state = normalizeDailyReminderState(null, dateBn, myStaffProfile);
      try {
        const rawLocal = safeGetItem(localStateKey);
        if (rawLocal) {
          state = normalizeDailyReminderState(JSON.parse(rawLocal), dateBn, myStaffProfile);
        }
      } catch {}

      if (isCloudEnabled && firebaseConfig?.databaseURL) {
        try {
          const app = getApp();
          const db = getDatabase(app, firebaseConfig.databaseURL);
          const snap = await get(ref(db, `reminderStates/${dateBn}/${staffKey}`));
          if (snap.exists()) {
            state = normalizeDailyReminderState(snap.val(), dateBn, myStaffProfile);
            safeSetItem(localStateKey, JSON.stringify(state));
          }
        } catch {}
      }

      if (isCancelled) return;

      // 1. Evaluate Attendance Slot (strictly 09:00 AM or 10:00 AM Asia/Dhaka ONLY)
      const attEval = evaluateAttendanceSlot({
        dhakaTime,
        state,
        staff: myStaffProfile,
        attendanceList: attendanceListRef.current,
      });

      if (attEval.shouldSend && attEval.slot) {
        const lockKey = `${dateBn}_${staffKey}_${attEval.slot}`;
        const claimed = await claimIdempotencySlot(dateBn, lockKey, {
          staffId: myStaffProfile.id,
          slot: attEval.slot,
        });
        if (claimed && !isCancelled) {
          const composed =
            attEval.slot === "ATTENDANCE_9AM"
              ? composeAttendance9Reminder(myStaffProfile.name)
              : composeAttendance10Reminder(myStaffProfile.name);

          handleAddNotification(composed.title, composed.body, "WARNING", "attendance", {
            dedupeKey: `sched:${lockKey}`,
            cooldownMs: 6 * 60 * 60 * 1000,
            url: composed.url,
            tag: composed.tag,
            actions: composed.actions,
            extraData: { slot: composed.slot, dateBn, staffId: myStaffProfile.id },
          });

          const nowIso = new Date(nowMs).toISOString();
          const updatedState: DailyReminderUserState = {
            ...state,
            ...(attEval.slot === "ATTENDANCE_9AM"
              ? { attendance9SentAt: nowIso }
              : { attendance10SentAt: nowIso }),
            updatedAt: nowIso,
          };
          state = updatedState;
          safeSetItem(localStateKey, JSON.stringify(updatedState));
          if (isCloudEnabled && firebaseConfig?.databaseURL) {
            try {
              const app = getApp();
              const db = getDatabase(app, firebaseConfig.databaseURL);
              set(ref(db, `reminderStates/${dateBn}/${staffKey}`), updatedState).catch(() => {});
            } catch {}
          }
        }
      }

      if (isCancelled) return;

      // 2. Evaluate Daily Bill Submission Reminder (20:00 BDT + due 10-min snooze follow-ups, max 3/day)
      const billEval = evaluateBillSlot({
        dhakaTime,
        state,
        staff: myStaffProfile,
        expenses: expensesListRef.current,
      });

      if (billEval.shouldSend && billEval.slot) {
        const lockKey = `${dateBn}_${staffKey}_${billEval.slot}`;
        const claimed = await claimIdempotencySlot(dateBn, lockKey, {
          staffId: myStaffProfile.id,
          slot: billEval.slot,
        });
        if (claimed && !isCancelled) {
          const composed =
            billEval.slot === "BILL_8PM"
              ? composeBill8Reminder(myStaffProfile.name)
              : composeBillSnoozeFollowUp(
                  myStaffProfile.name,
                  billEval.slot === "BILL_FOLLOWUP_1" ? 1 : 2,
                );

          const nextCount = Math.min(MAX_DAILY_BILL_REMINDERS, state.billReminderCount + 1);
          const nowIso = new Date(nowMs).toISOString();
          const updatedState: DailyReminderUserState = {
            ...state,
            billReminderCount: nextCount,
            billLastSentAt: nowIso,
            billSnoozeUntil: undefined,
            ...(billEval.slot === "BILL_8PM" ? { billInitialSentAt: nowIso } : {}),
            ...(billEval.slot === "BILL_FOLLOWUP_1" ? { billFollowUp1SentAt: nowIso } : {}),
            ...(billEval.slot === "BILL_FOLLOWUP_2" ? { billFollowUp2SentAt: nowIso } : {}),
            updatedAt: nowIso,
          };

          safeSetItem(localStateKey, JSON.stringify(updatedState));
          if (isCloudEnabled && firebaseConfig?.databaseURL) {
            try {
              const app = getApp();
              const db = getDatabase(app, firebaseConfig.databaseURL);
              set(ref(db, `reminderStates/${dateBn}/${staffKey}`), updatedState).catch(() => {});
            } catch {}
          }

          setBillReminderBanner({
            title: composed.title,
            message: composed.body,
            reminderCount: nextCount,
            maxReminders: MAX_DAILY_BILL_REMINDERS,
          });

          handleAddNotification(composed.title, composed.body, "WARNING", "expenses", {
            dedupeKey: `sched:${lockKey}`,
            cooldownMs: 8 * 60 * 1000,
            url: composed.url,
            tag: composed.tag,
            actions: composed.actions,
            extraData: {
              slot: composed.slot,
              dateBn,
              staffId: myStaffProfile.id,
              reminderCount: String(nextCount),
            },
          });
        }
      }
    };

    const initialTimer = setTimeout(runCoordinatorCheck, 1500);
    const intervalId = setInterval(runCoordinatorCheck, 30 * 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        runCoordinatorCheck();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      isCancelled = true;
      clearTimeout(initialTimer);
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [currentUser, role, myStaffProfile, isCloudEnabled, firebaseConfig, handleAddNotification]);

  const requestNotificationPermission = () => {
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission();
    }
  };

  const markAllAsRead = () => {
    setAppNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const clearNotifications = () => {
    setAppNotifications([]);
  };

  const removeNotification = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setAppNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const unreadCount = appNotifications.filter((n) => !n.isRead).length;

  const badgeCounts = useMemo(() => {
    const counts: Record<string, number> = {};

    if (role === UserRole.ADMIN) {
      counts["expenses"] = expenses.filter(
        (e) =>
          !e.isDeleted &&
          e.status === "PENDING" &&
          !seenItems.expenses.includes(e.id),
      ).length;
    } else if (role === UserRole.MD) {
      counts["expenses"] = expenses.filter(
        (e) =>
          !e.isDeleted &&
          e.status === "VERIFIED" &&
          !seenItems.expenses.includes(e.id),
      ).length;
    }

    if (role === UserRole.ADMIN || role === UserRole.MD) {
      counts["complaints"] = complaints.filter(
        (c) =>
          !c.isDeleted &&
          c.status === "PENDING" &&
          !seenItems.complaints.includes(c.id),
      ).length;
    }

    if (role === UserRole.ADMIN) {
      const now = Date.now();
      counts["live-location"] = Object.values(liveLocations).filter(
        (l: any) =>
          now - new Date(l.timestamp).getTime() < 5 * 60 * 1000 &&
          !seenItems.locations.includes(l.staffId),
      ).length;
    }

    if (currentUser) {
      counts["notices"] = notices.filter(
        (n) =>
          !n.isDeleted &&
          !(n.reactions || []).some((r) => r.userId === currentUser),
      ).length;
    }

    return counts;
  }, [
    expenses,
    complaints,
    liveLocations,
    notices,
    role,
    currentUser,
    seenItems,
  ]);

  const prevMessagesLength = useRef(0);
  useEffect(() => {
    if (role === UserRole.GUEST) return;

    if (
      messages.length > 0 &&
      prevMessagesLength.current > 0 &&
      messages.length > prevMessagesLength.current
    ) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg.sender !== currentUser) {
        const msgTime = new Date(lastMsg.timestamp).getTime();
        if (Date.now() - msgTime < 30000) {
          if (lastMsg.type === "SYSTEM_MOVEMENT") {
            const movNotif = composeHumanNotification({
              kind: "MOVEMENT_UPDATE",
              recipientName: recipientNameRef.current,
              text: lastMsg.text,
            });
            handleAddNotification(
              movNotif.title,
              movNotif.message,
              movNotif.type,
              movNotif.link,
              {
                dedupeKey: movNotif.dedupeKey,
                cooldownMs: movNotif.cooldownMs,
              },
            );
          } else {
            const chatNotif = composeHumanNotification({
              kind: "CHAT_MESSAGE",
              recipientName: recipientNameRef.current,
              senderName: lastMsg.sender,
              text: lastMsg.text,
            });
            handleAddNotification(
              chatNotif.title,
              chatNotif.message,
              chatNotif.type,
              chatNotif.link,
              {
                dedupeKey: chatNotif.dedupeKey,
                cooldownMs: chatNotif.cooldownMs,
              },
            );
          }
        }
      }
    }
    prevMessagesLength.current = messages.length;
  }, [messages, currentUser, role, handleAddNotification]);

  const [latestAdvanceNotif, setLatestAdvanceNotif] =
    useState<AdvanceLog | null>(null);

  const [activeCustomPopup, setActiveCustomPopup] = useState<CustomPopup | null>(null);

  useEffect(() => {
    if (currentUser && customPopups.length > 0) {
      const myProfile = staffList.find((s) => s.name === currentUser);
      if (myProfile) {
        if (pendingDeepLinkPopupId) {
          const deepLinkedPopup = customPopups.find(
            (p) =>
              p.id === pendingDeepLinkPopupId &&
              (p.targetUserId === myProfile.id || p.targetUserId === "ALL"),
          );
          if (deepLinkedPopup) {
            setActiveCustomPopup(deepLinkedPopup);
            safeSetItem(`last_seen_popup_${myProfile.id}`, deepLinkedPopup.id);
            setPendingDeepLinkPopupId(null);
            return;
          }
        }

        // Find popups that target ONLY this user or ALL
        const myPopups = customPopups.filter(
          (p) => p.targetUserId === myProfile.id || p.targetUserId === "ALL"
        );
        if (myPopups.length > 0) {
          // Sort newest first
          myPopups.sort(
            (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          );
          const latest = myPopups[0];
          const lastSeenPopupId = safeGetItem(`last_seen_popup_${myProfile.id}`);
          if (lastSeenPopupId !== latest.id) {
            // Preserve in-app modal popup experience
            setActiveCustomPopup(latest);
            safeSetItem(`last_seen_popup_${myProfile.id}`, latest.id);

            // Also dispatch local/SW push notification (strictly deduplicated per recipient & popup ID)
            const pushKey = `last_pushed_popup_${myProfile.id}`;
            if (safeGetItem(pushKey) !== latest.id) {
              safeSetItem(pushKey, latest.id);
              const popComposed = composePopMessagePush({
                popup: latest,
                recipientFullName: currentUser,
              });
              handleAddNotification(
                popComposed.title,
                popComposed.body,
                "INFO",
                popComposed.link,
                {
                  dedupeKey: `popup:${latest.id}`,
                  cooldownMs: 24 * 60 * 60 * 1000,
                  url: popComposed.url,
                  tag: popComposed.tag,
                  actions: popComposed.actions,
                  extraData: { popupId: latest.id },
                },
              );
            }
          }
        }
      }
    }
  }, [currentUser, customPopups, staffList, pendingDeepLinkPopupId, handleAddNotification]);

  useEffect(() => {
    if (role === UserRole.STAFF && currentUser && advances.length > 0) {
      const myProfile = staffList.find((s) => s.name === currentUser);
      if (myProfile) {
        const myAdvances = advances.filter(
          (a) => a.staffId === myProfile.id && !a.isDeleted,
        );
        if (myAdvances.length > 0) {
          myAdvances.sort(
            (a, b) =>
              new Date((b as any).createdAt || b.date).getTime() -
              new Date((a as any).createdAt || a.date).getTime(),
          );
          const latest = myAdvances[0];

          const lastSeenAdvanceId = safeGetItem(
            `last_seen_advance_${myProfile.id}`,
          );
          if (lastSeenAdvanceId !== latest.id) {
            setLatestAdvanceNotif(latest);
            safeSetItem(`last_seen_advance_${myProfile.id}`, latest.id);

            const timer = setTimeout(() => {
              setLatestAdvanceNotif(null);
            }, 5000);
            return () => clearTimeout(timer);
          }
        }
      }
    }
  }, [currentUser, role, advances, staffList]);

  const prevExpensesRef = useRef<Expense[]>([]);
  useEffect(() => {
    if (role === UserRole.GUEST) return;

    const prev = prevExpensesRef.current;
    if (prev.length === 0 && expenses.length > 0) {
      prevExpensesRef.current = expenses;
      return;
    }

    const prevMap = new Map(prev.map((p) => [p.id, p]));

    const newExpenses = expenses.filter((e) => !prevMap.has(e.id));
    newExpenses.forEach((e) => {
      if (role === UserRole.ADMIN || role === UserRole.MD) {
        const submittedNotif = composeHumanNotification({
          kind: "EXPENSE_NEW_SUBMITTED",
          recipientName: recipientNameRef.current,
          staffName: e.staffName,
          amount: Number(e.amount || 0),
        });
        handleAddNotification(
          submittedNotif.title,
          submittedNotif.message,
          submittedNotif.type,
          submittedNotif.link,
          {
            dedupeKey: `expense-new:${e.id}`,
            cooldownMs: submittedNotif.cooldownMs,
          },
        );
      }
    });

    const updatedExpenses = expenses.filter((e) => {
      const old = prevMap.get(e.id);
      return old && old.status !== e.status;
    });

    updatedExpenses.forEach((e) => {
      if (currentUser && e.staffName === currentUser) {
        const amt = Number(e.amount || 0);
        if (e.status === "APPROVED") {
          const notif = composeHumanNotification({
            kind: "EXPENSE_APPROVED",
            recipientName: recipientNameRef.current,
            amount: amt,
          });
          handleAddNotification(notif.title, notif.message, notif.type, notif.link, {
            dedupeKey: `expense-status:${e.id}:APPROVED`,
            cooldownMs: notif.cooldownMs,
          });
        } else if (e.status === "REJECTED") {
          const notif = composeHumanNotification({
            kind: "EXPENSE_REJECTED",
            recipientName: recipientNameRef.current,
            amount: amt,
          });
          handleAddNotification(notif.title, notif.message, notif.type, notif.link, {
            dedupeKey: `expense-status:${e.id}:REJECTED`,
            cooldownMs: notif.cooldownMs,
          });
        } else if (e.status === "VERIFIED") {
          const notif = composeHumanNotification({
            kind: "EXPENSE_VERIFIED",
            recipientName: recipientNameRef.current,
            amount: amt,
          });
          handleAddNotification(notif.title, notif.message, notif.type, notif.link, {
            dedupeKey: `expense-status:${e.id}:VERIFIED`,
            cooldownMs: notif.cooldownMs,
          });
        }
      }
    });

    prevExpensesRef.current = expenses;
  }, [expenses, role, currentUser, handleAddNotification]);

  useEffect(() => {
    if (role) {
      requestNotificationPermission();
    }
  }, [role]);

  const handleForgotRequestOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError("");
    setIsForgotLoading(true);

    const emailInput = forgotEmail.trim().toLowerCase();
    if (!emailInput) {
      setForgotError("অনুগ্রহ করে আপনার ইমেইল দিন।");
      setIsForgotLoading(false);
      return;
    }

    const nowMs = Date.now();
    if (nowMs - forgotOtpLastSentAtRef.current < 30000 && forgotOtpSent) {
      const waitSec = Math.ceil((30000 - (nowMs - forgotOtpLastSentAtRef.current)) / 1000);
      setForgotError(`অনুগ্রহ করে পুনরায় OTP পাঠানোর আগে ${waitSec} সেকেন্ড অপেক্ষা করুন।`);
      setIsForgotLoading(false);
      return;
    }

    const staffMember = staffList.find(
      (s) => s && s.email && s.email.toLowerCase() === emailInput,
    );
    if (!staffMember) {
      setForgotError("এই ইমেইলের সাথে কোন একাউন্ট পাওয়া যায়নি।");
      setIsForgotLoading(false);
      return;
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    try {
      const { sendOTPEmail } = await import("./services/emailService");
      await sendOTPEmail(emailInput, otp, staffMember.name);
      forgotOtpLastSentAtRef.current = Date.now();
      forgotOtpExpiresAtRef.current = Date.now() + 5 * 60 * 1000;
      setForgotOtpVerified(false);
      setForgotOtpSent(otp);
      setForgotMode("otp");
    } catch (err) {
      console.error(err);
      setForgotError(
        "ইমেইল পাঠাতে সমস্যা হয়েছে। সেটিংসে ইমেইল কনফিগারেশন চেক করুন।",
      );
    } finally {
      setIsForgotLoading(false);
    }
  };

  const handleForgotVerifyOTP = (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError("");
    if (!forgotOtpSent || Date.now() > forgotOtpExpiresAtRef.current) {
      setForgotError("OTP কোডের মেয়াদ উত্তীর্ণ হয়েছে। অনুগ্রহ করে নতুন কোড নিন।");
      return;
    }
    if (forgotOtpInput.trim() === forgotOtpSent) {
      setForgotOtpVerified(true);
      setForgotMode("new_password");
    } else {
      setForgotError("ভুল কনফার্মেশন কোড।");
    }
  };

  const handleForgotResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError("");
    if (!forgotOtpVerified || !forgotOtpSent || Date.now() > forgotOtpExpiresAtRef.current + 5 * 60 * 1000) {
      setForgotError("OTP যাচাইকরণ মেয়াদোত্তীর্ণ বা অসম্পূর্ণ। পুনরায় চেষ্টা করুন।");
      setForgotMode("email");
      return;
    }
    setIsForgotLoading(true);

    const pwd = forgotNewPwd.trim();
    if (pwd.length < 4) {
      setForgotError("পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের হতে হবে।");
      setIsForgotLoading(false);
      return;
    }

    const staffMember = staffList.find(
      (s) =>
        s &&
        s.email &&
        s.email.toLowerCase() === forgotEmail.trim().toLowerCase(),
    );
    if (staffMember) {
      const nowIso = new Date().toISOString();
      const updatedStaffList = staffList.map((s) =>
        s.id === staffMember.id ? { ...s, password: pwd, updatedAt: nowIso } : s,
      );
      updateStaffList(updatedStaffList);

      alert(
        "পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে। এখন নতুন পাসওয়ার্ড দিয়ে লগইন করুন।",
      );
      setForgotOtpSent("");
      setForgotOtpInput("");
      setForgotOtpVerified(false);
      forgotOtpExpiresAtRef.current = 0;
      setForgotMode("none");
      setLoginUsername(staffMember.name);
      setLoginPassword("");
    } else {
      setForgotError("কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।");
    }
    setIsForgotLoading(false);
  };

  const handleGuestLogin = () => {
    setRole(UserRole.GUEST);
    setCurrentUser("Guest User");
    setLoginError("");
    setIsLoggingIn(false);
  };

  const handleBiometricLogin = async () => {
    if (!loginUsername.trim()) {
      setLoginError("Biometric login requires username.");
      return;
    }
    
    const staffMember = (staffList || []).find(
      (s) =>
        s && !s.deletedAt && s.name.toLowerCase() === loginUsername.trim().toLowerCase(),
    );

    if (staffMember && staffMember.webAuthnCredential) {
      setIsLoggingIn(true);
      setLoginError("");
      try {
        const success = await authenticateBiometrics(staffMember.webAuthnCredential.id);
        if (success) {
           const validPassword = staffMember.password || `${staffMember.name}@`;
           handleLogin(null, { username: staffMember.name, password: validPassword });
        } else {
           setLoginError("Biometric verification failed.");
           setIsLoggingIn(false);
        }
      } catch (e: any) {
        console.warn("Biometric auth error:", e);
        let errorMsg = e.message || "Biometric verification failed.";
        if (e.message && e.message.includes("publickey-credentials-get")) {
          errorMsg = "Biometrics cannot be used inside this preview window.\n\nPlease click the 'Open in new tab' button at the top right of this preview, or copy the app URL and paste it in a new tab.";
        } else if (e.name === "NotAllowedError") {
          errorMsg = "Biometric verification was cancelled or not allowed.";
        }
        alert(errorMsg);
        setLoginError(errorMsg);
        setIsLoggingIn(false);
      }
    } else {
       setLoginError("Biometric not setup for this user.");
    }
  };

  const notifyAdminOfLogin = async (username: string) => {
    try {
      if (!firebaseConfig || !firebaseConfig.databaseURL) return;
      
      let batteryLevel = "Unknown";
      if ('getBattery' in navigator) {
        try {
          const battery: any = await (navigator as any).getBattery();
          batteryLevel = `${Math.round(battery.level * 100)}%`;
        } catch (e) {}
      }

      const deviceInfo = getDeviceInfo();
      let locationStr = "Location not available";

      const sendToFirebase = async (loc: string) => {
        try {
          const { getDatabase, ref, push, set } = await import("firebase/database");
          const apps = getApps();
          const app = apps.length === 0 ? initializeApp(firebaseConfig) : getApp();
          const dbUrl = firebaseConfig.databaseURL || `https://${firebaseConfig.projectId}-default-rtdb.firebaseio.com`;
          const db = getDatabase(app, dbUrl);
          const notifRef = push(ref(db, 'adminNotifications'));
          await set(notifRef, {
            title: `${username} সিস্টেমে লগইন করেছেন`,
            message: `${username} এইমাত্র অ্যাপে প্রবেশ করেছেন।\nডিভাইস: ${deviceInfo} • ব্যাটারি: ${batteryLevel}\nলোকেশন: ${loc}`,
            link: 'staff',
            timestamp: new Date().toISOString(),
            read: false
          });
        } catch (err) {
          console.error("Failed to push login notification", err);
        }
      };

      if ("geolocation" in navigator) {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            const loc = `${position.coords.latitude.toFixed(5)}, ${position.coords.longitude.toFixed(5)}`;
            sendToFirebase(loc);
          },
          (error) => {
            sendToFirebase("Permission denied or unavailable");
          },
          { timeout: 5000, maximumAge: 0 }
        );
      } else {
        sendToFirebase(locationStr);
      }
    } catch (e) {
      console.error("Error notifying admin", e);
    }
  };

  const handleLogin = (e: React.FormEvent | null, quickAuthData?: any) => {
    if (e) e.preventDefault();
    setLoginError("");
    setIsLoggingIn(true);

    const username = quickAuthData
      ? quickAuthData.username
      : loginUsername.trim();
    const password = quickAuthData ? quickAuthData.password : loginPassword;

    let authenticatedUser: { role: UserRole; name: string } | null = null;

    const staffMember = (staffList || []).find(
      (s) =>
        s && !s.deletedAt && s.name.toLowerCase() === username.toLowerCase(),
    );
    if (staffMember) {
      if (staffMember.status === "DEACTIVATED") {
        setLoginError(
          "আপনার একাউন্টটি স্থগিত করা হয়েছে। কর্তৃপক্ষের সাথে যোগাযোগ করুন।",
        );
        setIsLoggingIn(false);
        return;
      }
      const validPassword = staffMember.password || `${staffMember.name}@`;
      if (password === validPassword) {
        authenticatedUser = {
          role: staffMember.role || UserRole.STAFF,
          name: staffMember.name,
        };
      }
    } else if (username.toLowerCase() === "ispa" && password === "ayaan") {
      authenticatedUser = { role: UserRole.MD, name: "ISPA" };
    } else if (
      username.toLowerCase() === "mehedi@" &&
      password === "mehedi@60"
    ) {
      authenticatedUser = { role: UserRole.ADMIN, name: "Mehedi" };
    }

    if (authenticatedUser) {
      const proceedLogin = () => {
        const verifiedLoginName = resolveAuthenticatedStaffName({
          currentUser: authenticatedUser!.name,
          staffList,
          preferredFirstNameOnly: true,
        });
        recipientNameRef.current = verifiedLoginName;
        setRole(authenticatedUser!.role);
        setCurrentUser(authenticatedUser!.name);
        setIsLoggingIn(false);

        const myUser = staffList.find(
          (s) => s.name === authenticatedUser!.name,
        );
        const sessionData = {
          role: authenticatedUser!.role,
          username: authenticatedUser!.name,
          userId: myUser?.id,
          staffId: myUser?.staffId,
        };
        safeSetItem("active_session", JSON.stringify(sessionData));
        void authenticateLiveAiCredentials(username.trim(), password).catch(() => {});

        if (myUser) {
          persistUserProfile(myUser, "UP_TO_DATE")
            .then((p) => setCachedUserProfile(p))
            .catch(console.error);
        } else {
          persistUserProfile(
            {
              id: authenticatedUser!.name.toLowerCase().replace(/[^a-z0-9]/g, "_"),
              name: authenticatedUser!.name,
              role: authenticatedUser!.role,
              designation:
                authenticatedUser!.role === UserRole.ADMIN
                  ? "Manager"
                  : authenticatedUser!.role === UserRole.MD
                    ? "Managing Director"
                    : "User",
              status: "ACTIVE",
            },
            "UP_TO_DATE"
          )
            .then((p) => setCachedUserProfile(p))
            .catch(console.error);
        }

        if (authenticatedUser!.role === UserRole.ADMIN) {
          safeSetItem("is_admin_device", "true");
        } else {
          notifyAdminOfLogin(authenticatedUser!.name);
        }

        if (authenticatedUser!.role === UserRole.STAFF) {
          const deviceInfo = getDeviceInfo();
          if (myUser) {
            setStaffList((prev) =>
              prev.map((s) =>
                s.id === myUser.id
                  ? {
                      ...s,
                      lastDevice: deviceInfo,
                      updatedAt: new Date().toISOString(),
                    }
                  : s,
              ),
            );
          }
        }

        // Request FCM Token for push notifications once live staffList is loaded
        if (
          isFirebaseLoadedRef.current &&
          firebaseConfig &&
          firebaseConfig.apiKey &&
          authenticatedUser!.role !== UserRole.KIOSK &&
          authenticatedUser!.role !== UserRole.GUEST
        ) {
          getUserFCMToken(firebaseConfig).then((token) => {
            if (token) {
              const targetUser = staffList.find(
                (s) => s.name === authenticatedUser!.name,
              );
              if (targetUser && targetUser.fcmToken !== token) {
                updateStaffList((prev: Staff[]) =>
                  prev.map((s) =>
                    s.id === targetUser.id
                      ? {
                          ...s,
                          fcmToken: token,
                          updatedAt: new Date().toISOString(),
                        }
                      : s,
                  ),
                );
              }
            }
          });
        }

        if (authenticatedUser!.role === UserRole.KIOSK) {
          setActiveTab("attendance");
        }

        if (authenticatedUser!.role === UserRole.ADMIN) {
          const pending = (expenses || []).filter(
            (e) => !e.isDeleted && e.status === "PENDING",
          ).length;
          if (pending > 0) {
            const pendingNotif = composeHumanNotification({
              kind: "EXPENSE_PENDING_SUMMARY",
              recipientName: recipientNameRef.current,
              pendingCount: pending,
            });
            handleAddNotification(
              pendingNotif.title,
              pendingNotif.message,
              pendingNotif.type,
              pendingNotif.link,
              {
                dedupeKey: pendingNotif.dedupeKey,
                cooldownMs: pendingNotif.cooldownMs,
              },
            );
          }
        }

        if (rememberMe && !quickAuthData) {
          const photo =
            (staffList || []).find((s) => s.name === authenticatedUser!.name)
              ?.photo || "";
          const newAccount = {
            username: authenticatedUser!.name,
            password: password,
            role: authenticatedUser!.role,
            photo,
          };

          const updatedAccounts = [
            newAccount,
            ...savedAccounts.filter(
              (a) => a.username !== authenticatedUser!.name,
            ),
          ];
          setSavedAccounts(updatedAccounts);
          safeSetItem("saved_accounts", JSON.stringify(updatedAccounts));
        }
      };

      // Moyna Islam is bypassed from location checks
      if (
        (authenticatedUser.role === UserRole.STAFF ||
          authenticatedUser.role === UserRole.KIOSK) &&
        authenticatedUser.name !== "Moyna Islam"
      ) {
        if (!navigator.geolocation) {
          setLoginError("এই ডিভাইসে লোকেশন সাপোর্ট করছে না।");
          setIsLoggingIn(false);
          return;
        }

        navigator.geolocation.getCurrentPosition(
          (pos) => {
            proceedLogin();
          },
          (err) => {
            console.error("Login Location Check Failed:", err);
            setIsLoggingIn(false);

            if (err.code === 1) {
              setLoginError(
                "⚠️ লগইন ব্যর্থ! আপনি লোকেশন পারমিশন ব্লক করেছেন। ব্রাউজার সেটিংসে গিয়ে লোকেশন Allow করুন এবং আবার চেষ্টা করুন।",
              );
            } else if (err.code === 2) {
              setLoginError(
                "❌ মোবাইলের লোকেশন (GPS) বন্ধ আছে। দয়া করে লোকেশন অন করে আবার চেষ্টা করুন।",
              );
            } else if (err.code === 3) {
              setLoginError(
                "⚠️ লোকেশন রেসপন্স টাইমআউট। দয়া করে আবার চেষ্টা করুন।",
              );
            } else {
              setLoginError("⚠️ লোকেশন সমস্যা। ইন্টারনেট ও জিপিএস চেক করুন।");
            }
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
        );
      } else {
        proceedLogin();
      }
      return;
    }

    setLoginError("ভুল ইউজারনেম অথবা পাসওয়ার্ড!");
    setIsLoggingIn(false);
  };

  const removeSavedAccount = (username: string) => {
    const updated = savedAccounts.filter((a) => a.username !== username);
    setSavedAccounts(updated);
    safeSetItem("saved_accounts", JSON.stringify(updated));
  };

  // Auto-logout suspended users
  useEffect(() => {
    if (role === UserRole.STAFF && currentUser) {
      const myProfile = staffList.find((s) => s.name === currentUser);
      if (myProfile && myProfile.status === "DEACTIVATED") {
        handleLogout();
        alert("আপনার একাউন্টটি স্থগিত করা হয়েছে।");
      }
    }
  }, [staffList, currentUser, role]);

  const handleLogout = () => {
    recipientNameRef.current = null;
    setRole(null);
    setCurrentUser(null);
    setCachedUserProfile(null);
    setLoginUsername("");
    setLoginPassword("");
    setLoginError("");
    setActiveTab("dashboard");
    localStorage.removeItem("active_session");
    clearLiveAiAuthSession(true);
    clearActiveProfile().catch(console.error);
  };

  const handleExport = () => {
    try {
      const { blob, filename } = safeUpdateRecovery.generateSecureBackup(
        currentUser || "Admin",
        role || UserRole.ADMIN,
        {
          staffList,
          expenses,
          funds,
          advances,
          movements,
          billingRules,
          appNotes,
          products,
        }
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e?.message || "এক্সপোর্ট করতে সমস্যা হয়েছে।");
    }
  };

  const handleImport = async (jsonString: string) => {
    try {
      const summary = safeUpdateRecovery.validateImportFile(jsonString);
      if (!summary.isValid) {
        alert(`ভুল ফাইল ফরম্যাট! ${summary.error || "ইমপোর্ট ব্যর্থ হয়েছে।"}`);
        return;
      }
      const res = await safeUpdateRecovery.applyVerifiedImport(
        jsonString,
        role || UserRole.ADMIN,
        currentUser || "Admin",
        {
          updateStaffList,
          updateExpenses,
          updateFunds,
          updateAdvances,
          updateMovements,
          updateBillingRules,
          updateAppNotes,
          updateProducts,
          currentExpenses: expenses,
          currentStaff: staffList,
        }
      );
      alert(res.message);
    } catch (e) {
      console.error(e);
      alert("ভুল ফাইল ফরম্যাট! ইমপোর্ট ব্যর্থ হয়েছে।");
    }
  };

  const totalExpense = useMemo(
    () =>
      (expenses || [])
        .filter((e) => e && !e.isDeleted && e.status === "APPROVED")
        .reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [expenses],
  );
  const totalFund = useMemo(
    () =>
      (funds || [])
        .filter((f) => f && !f.isDeleted)
        .reduce((sum, f) => sum + Number(f.amount || 0), 0),
    [funds],
  );
  const totalAdvances = useMemo(
    () =>
      (advances || [])
        .filter((a) => !a.isDeleted)
        .reduce((sum, a) => sum + Number(a.amount || 0), 0),
    [advances],
  );
  const cashOnHand = totalFund - totalAdvances;
  const pendingApprovals = (expenses || []).filter(
    (e) =>
      e && !e.isDeleted && (e.status === "PENDING" || e.status === "VERIFIED"),
  ).length;

  const handleEnableBiometrics = async () => {
    try {
      if (!currentUser) return;
      const credIdBase64 = await registerBiometrics(currentUser, currentUser);
      
      updateStaffList((prev: Staff[]) => prev.map((s: Staff) => {
         if (s.name === currentUser) {
            return {
               ...s,
               webAuthnCredential: {
                  id: credIdBase64,
                  rawId: credIdBase64
               }
            };
         }
         return s;
      }));
      const bioOk = composeHumanNotification({
        kind: "BIOMETRICS_ENABLED",
        recipientName: recipientNameRef.current,
      });
      handleAddNotification(bioOk.title, bioOk.message, bioOk.type, bioOk.link, {
        dedupeKey: bioOk.dedupeKey,
        cooldownMs: bioOk.cooldownMs,
      });
      setShowBiometricPrompt(false);
    } catch (e: any) {
      console.warn("Biometric setup error:", e);
      let errorMsg = e.message || "এই মুহূর্তে বায়োমেট্রিক লগইন চালু করা যায়নি।";
      if (e.message && e.message.includes("publickey-credentials-create")) {
        errorMsg = "Biometrics cannot be configured inside this preview window.\n\nPlease click the 'Open in new tab' button (icon with an arrow pointing out of a square) at the top right of this preview, or copy the app URL and paste it in a new tab to setup Biometrics.";
      } else if (e.name === "NotAllowedError") {
        errorMsg = "বায়োমেট্রিক সেটআপ বাতিল করা হয়েছে।";
      }
      alert(errorMsg);
      const bioErr = composeHumanNotification({
        kind: "BIOMETRICS_ERROR",
        recipientName: recipientNameRef.current,
        errorDetail: e.name === "NotAllowedError" ? errorMsg : undefined,
      });
      handleAddNotification(bioErr.title, bioErr.message, bioErr.type, bioErr.link, {
        dedupeKey: bioErr.dedupeKey,
        cooldownMs: bioErr.cooldownMs,
      });
    }
  };

  const handleNoteImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        alert("File max size is 2MB.");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        setNewProfileNoteImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleAddProfileNote = (targetProfileId: string) => {
    if (!newProfileNote.trim() && !newProfileNoteImage) return;

    updateStaffList((prev: Staff[]) => {
      const existingProfileIndex = prev.findIndex(
        (s: Staff) => s.id === targetProfileId,
      );
      if (existingProfileIndex >= 0) {
        const updatedList = [...prev];
        const currentStaff = updatedList[existingProfileIndex];
        updatedList[existingProfileIndex] = {
          ...currentStaff,
          notes: [
            {
              id: Date.now().toString(),
              text: newProfileNote.trim(),
              imageUrl: newProfileNoteImage || undefined,
              createdAt: new Date().toISOString(),
              createdBy: currentUser || "Admin",
            },
            ...(currentStaff.notes || []),
          ],
        };
        return updatedList;
      }
      return prev;
    });

    setNewProfileNote("");
    setNewProfileNoteImage(null);
  };

  const handleProfilePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          const MAX_SIZE = 300;
          let width = img.width;
          let height = img.height;

          if (width > MAX_SIZE) {
            height *= MAX_SIZE / width;
            width = MAX_SIZE;
          } else {
            if (height > MAX_SIZE) {
              width *= MAX_SIZE / height;
              height = MAX_SIZE;
            }
          }

          canvas.width = width;
          canvas.height = height;
          ctx?.drawImage(img, 0, 0, width, height);
          setProfileForm((prev) => ({
            ...prev,
            photo: canvas.toDataURL("image/jpeg", 0.8),
          }));
        };
        if (reader.result) {
          img.src = reader.result as string;
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const saveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;

    const targetId =
      editingProfileId || staffList.find((s) => s.name === currentUser)?.id;
    if (!targetId) return;

    updateStaffList((prev: Staff[]) => {
      const existingProfileIndex = prev.findIndex((s: Staff) => s.id === targetId);
      if (existingProfileIndex >= 0) {
        const updatedList = [...prev];
        const updatedStaff = {
          ...updatedList[existingProfileIndex],
          ...profileForm,
          updatedAt: new Date().toISOString(),
        };
        updatedList[existingProfileIndex] = updatedStaff;

        if (targetId === myProfile?.id || targetId === cachedUserProfile?.id) {
          persistUserProfile(updatedStaff, "UP_TO_DATE").then((p) => {
            setCachedUserProfile(p);
          }).catch(console.error);
        }
        return updatedList;
      }
      return prev;
    });

    setIsProfileModalOpen(false);
    setEditingProfileId(null);
  };

  const myProfile = useMemo(() => {
    // 1. Check live or IDB loaded staffList first
    if (staffList && staffList.length > 0 && currentUser) {
      const match = staffList.find(
        (s) =>
          s &&
          !s.deletedAt &&
          (s.name === currentUser ||
            (cachedUserProfile && s.id === cachedUserProfile.id))
      );
      if (match) {
        if (!match.photo && cachedUserProfile?.photo) {
          return { ...match, photo: cachedUserProfile.photo };
        }
        return match;
      }
    }
    // 2. Immediate zero-delay fallback: cached user profile
    if (cachedUserProfile) {
      return {
        id: cachedUserProfile.id,
        staffId: cachedUserProfile.staffId,
        name: cachedUserProfile.name,
        designation: cachedUserProfile.designation,
        role: cachedUserProfile.role,
        mobile: cachedUserProfile.mobile,
        email: cachedUserProfile.email,
        photo: cachedUserProfile.photo,
        workLocation: cachedUserProfile.workLocation,
        status: cachedUserProfile.status,
        createdAt: cachedUserProfile.updatedAt || new Date().toISOString(),
        updatedAt: cachedUserProfile.updatedAt,
      } as Staff;
    }
    return undefined;
  }, [staffList, currentUser, cachedUserProfile]);

  const modalProfileData = useMemo(() => {
    if (editingProfileId) {
      const match = staffList.find((s) => s.id === editingProfileId);
      if (match) return match;
      if (cachedUserProfile && cachedUserProfile.id === editingProfileId) {
        return myProfile;
      }
    }
    return myProfile;
  }, [editingProfileId, staffList, myProfile, cachedUserProfile]);

  const profileFinancials = useMemo(() => {
    if (!modalProfileData)
      return {
        totalBalance: 0,
        salaryAdv: 0,
        totalExpense: 0,
        regularAdv: 0,
        cashInHand: 0,
      };

    const userAdvances = advances.filter(
      (a) => a.staffId === modalProfileData.id && !a.isDeleted,
    );
    const userExpenses = expenses.filter(
      (e) =>
        e.staffId === modalProfileData.id &&
        !e.isDeleted &&
        e.status === "APPROVED",
    );

    // Fix: Handle undefined type as REGULAR and ensure amounts are numbers
    const regularAdv = userAdvances
      .filter((a) => a.type !== "SALARY")
      .reduce((sum, a) => sum + Number(a.amount || 0), 0);
    const salaryAdv = userAdvances
      .filter((a) => a.type === "SALARY")
      .reduce((sum, a) => sum + Number(a.amount || 0), 0);
    const totalExpense = userExpenses.reduce(
      (sum, e) => sum + Number(e.amount || 0),
      0,
    );

    const cashInHand = regularAdv - totalExpense;

    return {
      totalBalance: cashInHand,
      salaryAdv,
      totalExpense,
      regularAdv,
      cashInHand,
    };
  }, [modalProfileData, advances, expenses]);

  const allNavItems = useMemo(
    () => [
      {
        id: "dashboard",
        label: "ড্যাশবোর্ড",
        icon: LayoutGrid,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF, UserRole.KIOSK],
        color: "text-sky-600",
        bgColor: "bg-sky-50",
      },
      {
        id: "attendance",
        label: "হাজিরা",
        icon: Fingerprint,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF, UserRole.KIOSK],
        color: "text-green-600",
        bgColor: "bg-green-50",
      },
      {
        id: "funds",
        label: "ফান্ড লেজার",
        icon: Landmark,
        roles: [UserRole.ADMIN, UserRole.MD],
        color: "text-emerald-600",
        bgColor: "bg-emerald-50",
      },
      {
        id: "expenses",
        label: "বিল ও খরচ",
        icon: Banknote,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-rose-600",
        bgColor: "bg-rose-50",
      },
      {
        id: "products",
        label: "পণ্য তালিকা",
        icon: Package,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-pink-600",
        bgColor: "bg-pink-50",
      },
      {
        id: "notices",
        label: "নোটিশ বোর্ড",
        icon: Megaphone,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF, UserRole.KIOSK],
        color: "text-orange-600",
        bgColor: "bg-orange-50",
      },
      {
        id: "notes",
        label: "নোটস / হিসাব",
        icon: StickyNote,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-amber-500",
        bgColor: "bg-amber-50",
      },
      {
        id: "chat",
        label: "টিম চ্যাট",
        icon: MessageCircleMore,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-violet-600",
        bgColor: "bg-violet-50",
      },
      {
        id: "phone-book",
        label: "ফোন বুক",
        icon: Phone,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-blue-600",
        bgColor: "bg-blue-50",
      },
      {
        id: "saved-places",
        label: "কোম্পানি লোকেশন",
        icon: MapPin,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-emerald-600",
        bgColor: "bg-emerald-50",
      },
      {
        id: "mobile-bill",
        label: "মোবাইল বিল",
        icon: Smartphone,
        roles: [UserRole.ADMIN, UserRole.MD],
        color: "text-indigo-600",
        bgColor: "bg-indigo-50",
      },
      {
        id: "learning-academy",
        label: "লার্নিং একাডেমি",
        icon: GraduationCap,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF, UserRole.KIOSK],
        color: "text-violet-600",
        bgColor: "bg-violet-50",
      },
      {
        id: "live-location",
        label: "লাইভ ট্র্যাকিং",
        icon: Radar,
        roles: [UserRole.ADMIN],
        color: "text-cyan-600",
        bgColor: "bg-cyan-50",
      },
      {
        id: "device-battery",
        label: "ডিভাইস ব্যাটারি",
        icon: Battery,
        roles: [UserRole.ADMIN, UserRole.MD],
        color: "text-emerald-600",
        bgColor: "bg-emerald-50",
      },
      {
        id: "lucky-draw",
        label: "লাকি ড্র & গেম",
        icon: Gift,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-purple-600",
        bgColor: "bg-purple-50",
      },
      {
        id: "complaints",
        label: "অভিযোগ বক্স",
        icon: ShieldAlert,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-red-600",
        bgColor: "bg-red-50",
      },
      {
        id: "staff",
        label: "স্টাফ ম্যানেজমেন্ট",
        icon: UsersRound,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-indigo-600",
        bgColor: "bg-indigo-50",
      },
      {
        id: "bulk-advance",
        label: "বাল্ক অগ্রিম পেমেন্ট",
        icon: WalletCards,
        roles: [UserRole.ADMIN, UserRole.MD],
        color: "text-emerald-700",
        bgColor: "bg-emerald-50",
      },
      {
        id: "movements",
        label: "মুভমেন্ট লগ",
        icon: Footprints,
        roles: [UserRole.ADMIN, UserRole.STAFF],
        color: "text-amber-600",
        bgColor: "bg-amber-50",
      },
      {
        id: "reports",
        label: "রিপোর্ট ও ফাইল",
        icon: PieChart,
        roles: [UserRole.ADMIN, UserRole.MD],
        color: "text-slate-600",
        bgColor: "bg-slate-50",
      },
      {
        id: "settings",
        label: "সেটিংস",
        icon: Settings2,
        roles: [UserRole.ADMIN],
        color: "text-gray-600",
        bgColor: "bg-gray-50",
      },
      {
        id: "system-health",
        label: "System Health",
        icon: Activity,
        roles: [UserRole.ADMIN, UserRole.MD],
        color: "text-emerald-600",
        bgColor: "bg-emerald-50",
      },
      {
        id: "update-recovery",
        label: "আপডেট ও রিকভারি",
        icon: ShieldCheck,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF],
        color: "text-blue-600",
        bgColor: "bg-blue-50",
      },
      {
        id: "support",
        label: "সাপোর্ট সেন্টার",
        icon: Headphones,
        roles: [UserRole.ADMIN, UserRole.MD, UserRole.STAFF, UserRole.KIOSK],
        color: "text-blue-500",
        bgColor: "bg-blue-50",
      },
      {
        id: "trash",
        label: "রিসাইকেল বিন",
        icon: Recycle,
        roles: [UserRole.ADMIN],
        color: "text-red-500",
        bgColor: "bg-red-50",
      },
    ],
    [],
  );

  const allowedNavItems = useMemo(
    () => allNavItems.filter((item) => role && item.roles.includes(role)),
    [allNavItems, role],
  );

  const bottomNavItems = useMemo(() => {
    let items: typeof allowedNavItems = [];

    // For ADMIN and MD: replace attendance with staff management in bottom navigation bar
    if (role === UserRole.ADMIN || role === UserRole.MD) {
      const filteredForBottom = allowedNavItems.filter((i) => i.id !== "attendance");
      const staffItem = allowedNavItems.find((i) => i.id === "staff");

      if (staffItem) {
        const rest = filteredForBottom.filter((i) => i.id !== "staff");
        items = [rest[0] || staffItem, staffItem, ...rest.slice(1, 3)].filter(Boolean);
      } else {
        items = [...filteredForBottom.slice(0, 4)];
      }
    } else {
      // For all other users (STAFF, KIOSK, etc.): keep default items including attendance
      items = [...allowedNavItems.slice(0, 4)];
    }

    if (currentUser === "Moyna Islam") {
      const notesItem = allowedNavItems.find((i) => i.id === "notes");
      if (notesItem && !items.find((i) => i.id === "notes")) {
        items.pop();
        items.push(notesItem);
      }
    }
    return items;
  }, [allowedNavItems, currentUser, role]);

  const mobileSidebarItems = allowedNavItems;

  const formatPoints = (num: number) => {
    if (num >= 100000)
      return (num / 100000).toFixed(1).replace(/\.0$/, "") + "L";
    if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    return num;
  };

  const renderContent = () => {
    switch (activeTab) {
      case "dashboard":
        return (
          <DashboardView
            totalExpense={totalExpense}
            pendingApprovals={pendingApprovals}
            expenses={expenses}
            cloudError={cloudError}
            totalFund={totalFund}
            cashOnHand={cashOnHand}
            role={role!}
            staffList={staffList}
            advances={advances}
            currentUser={currentUser}
            onOpenProfile={openProfile}
            searchCount={searchCount}
            festivalImage={festivalImage}
            onlineUsers={onlineUsers}
            liveLocations={liveLocations}
            isFinancialLive={isFinancialLive}
          />
        );
      case "chat":
        return (
          <GroupChatView
            messages={messages}
            setMessages={updateMessages}
            currentUser={currentUser}
            role={role}
            onNavigate={(view) => setActiveTab(view)}
            onUpdatePoints={handlePointUpdate}
            staffList={staffList}
            onOpenProfile={openProfile}
          />
        );
      case "saved-places":
        return (
          <SavedPlacesView
            currentUser={currentUser}
            role={role!}
            firebaseConfig={firebaseConfig}
            isCloudEnabled={isCloudEnabled}
            savedLocations={savedLocations}
            setSavedLocations={updateSavedLocations}
          />
        );
      case "mobile-bill":
        return (
          <MobileBillManagement
            staffList={staffList}
            setStaffList={updateStaffList}
          />
        );
      case "learning-academy":
      case "english-academy":
        return (
          <LearningAcademyView
            currentUser={currentUser}
            role={role}
            staffList={staffList}
            setStaffList={updateStaffList}
            firebaseConfig={firebaseConfig}
            isCloudEnabled={isCloudEnabled}
          />
        );
      case "phone-book":
        return (
          <PhoneBook
            phoneBook={phoneBook}
            setPhoneBook={updatePhoneBook}
            role={role!}
          />
        );
      case "attendance":
        return (
          <AttendanceView
            staffList={staffList}
            attendanceList={attendanceList}
            setAttendanceList={updateAttendance}
            currentUser={currentUser}
            role={role!}
          />
        );
      case "live-location":
        return (
          <LiveLocationView
            staffList={staffList}
            liveLocations={liveLocations}
          />
        );
      case "device-battery":
        return (
          <StaffBatteryView
            staffList={staffList}
            onlineUsers={onlineUsers}
            liveLocations={liveLocations}
            currentUser={currentUser || undefined}
            role={role!}
          />
        );
      case "lucky-draw":
        return (
          <LuckyDrawView
            staffList={staffList}
            currentUser={currentUser}
            onUpdatePoints={handlePointUpdate}
            onUpdateDrawTime={handleDrawTimeUpdate}
            role={role}
          />
        );
      case "notices":
        return (
          <NoticeBoardView
            notices={notices}
            setNotices={updateNotices}
            role={role!}
            currentUser={currentUser || ""}
            staffList={staffList}
            onOpenProfile={openProfile}
          />
        );
      case "notes":
        return (
          <NotesView
            notes={appNotes}
            setNotes={updateAppNotes}
            currentUser={currentUser}
            role={role!}
            staffList={staffList}
          />
        );
      case "complaints":
        return (
          <ComplaintBoxView
            complaints={complaints}
            setComplaints={updateComplaints}
            staffList={staffList}
            role={role!}
            currentUser={currentUser}
            onOpenProfile={openProfile}
          />
        );
      case "funds":
        return (
          <FundLedgerView
            funds={funds}
            setFunds={updateFunds}
            expenses={expenses}
            setExpenses={updateExpenses}
            advances={advances}
            setAdvances={updateAdvances}
            totalFund={totalFund}
            cashOnHand={cashOnHand}
            role={role!}
            staffList={staffList}
          />
        );
      case "staff":
        return (
          <StaffManagementView
            staffList={staffList}
            setStaffList={updateStaffList}
            role={role!}
            billingRules={billingRules}
            expenses={expenses}
            setExpenses={updateExpenses}
            advances={advances}
            setAdvances={updateAdvances}
            movements={movements}
            setMovements={updateMovements}
            customPopups={customPopups}
            setCustomPopups={updateCustomPopups}
            currentUser={currentUser}
            onUpdatePoints={handlePointUpdate}
            highlightStaffId={highlightStaffId}
            setHighlightStaffId={setHighlightStaffId}
          />
        );
      case "bulk-advance":
        return (
          <BulkAdvancePaymentView
            staffList={staffList}
            advances={advances}
            setAdvances={updateAdvances}
            role={role!}
            currentUser={currentUser}
            cashOnHand={cashOnHand}
            onNavigateToLedger={() => setActiveTab("funds")}
            onBack={handleNavigateBackFromBulkAdvance}
          />
        );
      case "movements":
        return (
          <MovementLogView
            movements={movements}
            setMovements={updateMovements}
            staffList={staffList}
            billingRules={billingRules}
            role={role!}
            setMessages={updateMessages}
            currentUser={currentUser}
            onUpdatePoints={handlePointUpdate}
          />
        );
      case "expenses":
        return (
          <ExpenseManagementView
            expenses={expenses}
            setExpenses={updateExpenses}
            staffList={staffList}
            role={role!}
            currentUser={currentUser}
            advances={advances}
            onOpenProfile={openProfile}
            allowedBackdateDays={allowedBackdateDays}
            typoDictionary={typoDictionary}
            setTypoDictionary={updateTypoDictionary}
            typoSuggestions={typoSuggestions}
            setTypoSuggestions={updateTypoSuggestions}
            firebaseConfig={firebaseConfig}
            isCloudEnabled={isCloudEnabled}
            billingRules={billingRules}
            openEntryTrigger={billEntryOpenTrigger}
            onBillSubmittedSuccess={handleBillSubmittedForReminder}
          />
        );
      case "reports":
        return (
          <ReportsView
            expenses={expenses}
            staffList={staffList}
            advances={advances}
            attendanceList={attendanceList}
            funds={funds}
            movements={movements}
            role={role!}
            companyLogo={companyLogo}
          />
        );
      case "settings":
        return (
          <SettingsView
            billingRules={billingRules}
            setBillingRules={updateBillingRules}
            role={role!}
            currentUser={currentUser}
            exportData={handleExport}
            importData={handleImport}
            cloudConfig={firebaseConfig}
            saveCloudConfig={(config) => {
              const { config: normalized } = normalizeFirebaseConfig(config);
              safeSetItem("fb_config", JSON.stringify(normalized));
              alert("Settings saved! Reloading...");
              window.location.reload();
            }}
            staffList={staffList}
            setStaffList={updateStaffList}
            expenses={expenses}
            movements={movements}
            advances={advances}
            attendanceList={attendanceList}
            productEditors={productEditors}
            setProductEditors={updateProductEditors}
            allowedBackdateDays={allowedBackdateDays}
            setAllowedBackdateDays={updateBackdateDays}
            festivalImage={festivalImage}
            setFestivalImage={updateFestivalImage}
            companyLogo={companyLogo}
            setCompanyLogo={updateCompanyLogo}
          />
        );
      case "system-health":
      case "system-health-monitor":
        return (
          <Suspense fallback={<ViewLoadingFallback label="System Health Monitor..." />}>
            <SystemHealthView
              role={role!}
              currentUser={currentUser}
              firebaseConfig={firebaseConfig}
              isCloudEnabled={isCloudEnabled}
              expenses={expenses}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          </Suspense>
        );
      case "update-recovery":
      case "safe-update-recovery":
        return (
          <Suspense fallback={<ViewLoadingFallback label="Safe Update & Recovery Center..." />}>
            <SafeUpdateRecoveryView
              role={role!}
              currentUser={currentUser}
              firebaseConfig={firebaseConfig}
              isCloudEnabled={isCloudEnabled}
              expenses={expenses}
              setExpenses={updateExpenses}
              staffList={staffList}
              setStaffList={updateStaffList}
              funds={funds}
              setFunds={updateFunds}
              advances={advances}
              setAdvances={updateAdvances}
              movements={movements}
              setMovements={updateMovements}
              billingRules={billingRules}
              setBillingRules={updateBillingRules}
              appNotes={appNotes}
              setAppNotes={updateAppNotes}
              products={products}
              setProducts={updateProducts}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          </Suspense>
        );
      case "support":
        return <SupportView />;
      case "trash":
        return (
          <TrashView
            staffList={staffList}
            setStaffList={updateStaffList}
            movements={movements}
            setMovements={updateMovements}
            expenses={expenses}
            setExpenses={updateExpenses}
            funds={funds}
            setFunds={updateFunds}
            notices={notices}
            setNotices={updateNotices}
            role={role!}
            currentUser={currentUser}
          />
        );
      case "products":
        return (
          <ProductCatalogView
            onLogout={() => {}}
            products={products}
            setProducts={updateProducts}
            role={role!}
            productEditors={productEditors}
            currentStaffId={myStaffId}
            onTrackSearch={handleTrackSearch}
            setComplaints={updateComplaints}
            certLogos={certLogos}
            onUpdateCertLogo={updateCertLogos}
            companyLogo={companyLogo}
            onUpdateCompanyLogo={updateCompanyLogo}
          />
        );
      default:
        return (
          <DashboardView
            totalExpense={totalExpense}
            pendingApprovals={pendingApprovals}
            expenses={expenses}
            cloudError={cloudError}
            totalFund={totalFund}
            cashOnHand={cashOnHand}
            role={role!}
            staffList={staffList}
            advances={advances}
            currentUser={currentUser}
            onOpenProfile={openProfile}
            searchCount={searchCount}
            festivalImage={festivalImage}
            onlineUsers={onlineUsers}
            liveLocations={liveLocations}
            isFinancialLive={isFinancialLive}
          />
        );
    }
  };

  useEffect(() => {
    // Initial fetch from localStorage or other setups
  }, []);

  const isStaffUser = role === UserRole.STAFF;

  if (role === UserRole.GUEST) {
    return (
      <Suspense fallback={<ViewLoadingFallback title="প্রোডাক্ট ক্যাটালগ লোড হচ্ছে..." />}>
        <ProductCatalogView
          onLogout={handleLogout}
          products={products}
          setProducts={updateProducts}
          role={role}
          productEditors={productEditors}
          currentStaffId={null}
          onTrackSearch={handleTrackSearch}
          setComplaints={updateComplaints}
          certLogos={certLogos}
          onUpdateCertLogo={updateCertLogos}
          companyLogo={companyLogo}
          onUpdateCompanyLogo={updateCompanyLogo}
        />
      </Suspense>
    );
  }

  if (!role) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center p-4 relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-900 via-black to-blue-900 opacity-80 z-0"></div>

        <div className="bg-gray-900/40 backdrop-blur-xl rounded-3xl shadow-2xl p-8 w-full max-w-md border border-white/10 relative z-10 max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in duration-500">
          <div className="text-center mb-8 relative">
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-32 h-32 bg-indigo-500/20 blur-[50px] rounded-full"></div>

            <div className="relative z-10">
              <div className="flex items-center justify-center md:justify-start gap-2 mb-2">
                <span className="h-[1px] w-6 bg-indigo-500/50"></span>
                <p className="text-[9px] font-bold text-indigo-300 uppercase tracking-[0.3em]">
                  Est. 2015
                </p>
                <span className="h-[1px] w-6 bg-indigo-500/50"></span>
              </div>
              <h2 className="text-3xl font-black tracking-tight text-white leading-tight drop-shadow-lg mb-1">
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-indigo-400">
                  DEPEND
                </span>{" "}
                <span className="text-gray-200">SOURCING</span>
              </h2>
              <p className="text-[10px] text-gray-400 font-medium tracking-[0.3em] uppercase flex items-center justify-center gap-2 mb-4">
                <Sparkles className="w-3 h-3 text-yellow-500" /> Promise Beyond
                Business
              </p>
              <div className="inline-block px-4 py-1 rounded-full bg-white/5 border border-white/10 text-xs font-bold text-indigo-200 backdrop-blur-sm">
                অ্যাকাউন্ট লগইন
              </div>
            </div>
          </div>

          {savedAccounts.length > 0 && (
            <div className="mb-2">
              <p className="text-[10px] font-bold text-indigo-300 uppercase tracking-widest mb-1.5 ml-1">
                Saved Accounts
              </p>
              <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-hide">
                {savedAccounts.map((account, idx) => (
                  <div key={idx} className="relative group shrink-0">
                    <div
                      onClick={() => !isLoggingIn && handleLogin(null, account)}
                      className={`flex flex-col items-center bg-white/5 border border-white/10 p-2 rounded-xl shadow-sm hover:shadow-lg cursor-pointer transition-all hover:bg-white/10 hover:border-indigo-500/50 w-20 hover:scale-105 active:scale-95 ${isLoggingIn ? "opacity-50 pointer-events-none" : ""}`}
                    >
                      <div className="w-8 h-8 rounded-full bg-indigo-500/20 flex items-center justify-center overflow-hidden mb-1.5 border border-white/20">
                        {account.photo ? (
                          <img
                            src={account.photo}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User className="w-4 h-4 text-indigo-300" />
                        )}
                      </div>
                      <p className="text-[9px] font-bold text-gray-200 truncate w-full text-center">
                        {account.username}
                      </p>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeSavedAccount(account.username);
                      }}
                      className="absolute -top-1.5 -right-1.5 bg-red-500 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity hover:scale-110"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {forgotMode === "none" ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                  ইউজারনেম / নাম
                </label>
                <div className="relative group">
                  <User className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-indigo-400 transition-colors duration-300" />
                  <input
                    required
                    type="text"
                    disabled={isLoggingIn}
                    className="w-full pl-10 pr-4 py-2.5 bg-white/10 border border-white/10 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all font-bold text-gray-100 text-sm placeholder:text-gray-500 hover:bg-white/20 focus:bg-white/20 backdrop-blur-md disabled:opacity-50"
                    placeholder="Username..."
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                  পাসওয়ার্ড
                </label>
                <div className="relative group">
                  <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-indigo-400 transition-colors duration-300" />
                  <input
                    required
                    type={showLoginPassword ? "text" : "password"}
                    disabled={isLoggingIn}
                    className="w-full pl-10 pr-12 py-2.5 bg-white/10 border border-white/10 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all font-bold text-gray-100 text-sm placeholder:text-gray-500 hover:bg-white/20 focus:bg-white/20 backdrop-blur-md disabled:opacity-50"
                    placeholder="Password..."
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={isLoggingIn}
                    onClick={() => setShowLoginPassword(!showLoginPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-all"
                  >
                    {showLoginPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between py-1">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="rememberMe"
                    disabled={isLoggingIn}
                    className="w-4 h-4 rounded border-gray-600 bg-white/10 text-indigo-500 focus:ring-indigo-500"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <label
                    htmlFor="rememberMe"
                    className="text-xs font-bold text-gray-400 cursor-pointer select-none hover:text-gray-200 transition-colors"
                  >
                    একাউন্ট সেভ করুন
                  </label>
                </div>
                <button
                  type="button"
                  className="text-xs font-bold text-indigo-400 hover:text-indigo-300 transition-colors"
                  onClick={() => {
                    setForgotMode("email");
                    setForgotError("");
                    setForgotEmail("");
                    setForgotOtpVerified(false);
                    import("./services/emailService")
                      .then((m) => m.prewarmEmailTransport())
                      .catch(() => {});
                  }}
                >
                  পাসওয়ার্ড ভুলে গেছেন?
                </button>
              </div>

              {loginError && (
                <div className="bg-red-500/10 text-red-400 p-3 rounded-xl text-xs font-bold flex items-center gap-2 border border-red-500/20 animate-pulse">
                  <XCircle className="w-4 h-4 shrink-0" />{" "}
                  <span className="flex-1">{loginError}</span>
                </div>
              )}

              <div className="flex gap-3">
                {loginUsername.trim() && (staffList || []).some(s => s.name.toLowerCase() === loginUsername.trim().toLowerCase() && !s.deletedAt && s.webAuthnCredential) && (
                   <button
                     type="button"
                     onClick={handleBiometricLogin}
                     disabled={isLoggingIn}
                     className="bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30 px-4 py-3 rounded-xl transition-all disabled:opacity-50 border border-emerald-500/20 hover:border-emerald-500/50 flex items-center justify-center shrink-0"
                     title="Fingerprint Login"
                   >
                     <Fingerprint className="w-5 h-5" />
                   </button>
                )}
                <button
                  type="submit"
                  disabled={isLoggingIn}
                  className={`flex-1 bg-indigo-600 text-white py-3 rounded-xl font-black shadow-lg shadow-indigo-500/40 hover:bg-indigo-500 transition-all active:scale-95 flex items-center justify-center gap-2 text-sm relative overflow-hidden group border border-indigo-400/20 hover:border-indigo-400/50 ${isLoggingIn ? "opacity-70 cursor-wait" : ""}`}
                >
                  <span className="relative z-10 flex items-center gap-2">
                    {isLoggingIn ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        যাচাই করা হচ্ছে...
                      </>
                    ) : (
                      <>
                        প্রবেশ করুন{" "}
                        <ArrowRightLeft className="w-4 h-4 rotate-90 group-hover:translate-x-1 transition-transform" />
                      </>
                    )}
                  </span>
                  {!isLoggingIn && (
                    <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300"></div>
                  )}
                </button>
              </div>
            </form>
          ) : forgotMode === "email" ? (
            <form onSubmit={handleForgotRequestOTP} className="space-y-4">
              <h3 className="text-lg font-bold text-white mb-2 text-center">
                আপনার ইমেইল দিন
              </h3>
              <p className="text-xs text-gray-400 text-center mb-4">
                একটি ভেরিফিকেশন কোড পাঠানো হবে
              </p>

              <div>
                <label className="block text-xs font-black text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                  ইমেইল
                </label>
                <input
                  required
                  type="email"
                  disabled={isForgotLoading}
                  className="w-full px-4 py-2.5 bg-white/10 border border-white/10 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-gray-100 text-sm placeholder:text-gray-500"
                  placeholder="your@email.com"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                />
              </div>

              {forgotError && (
                <div className="bg-red-500/10 text-red-400 p-3 rounded-xl text-xs font-bold flex items-center gap-2 border border-red-500/20 animate-pulse">
                  <XCircle className="w-4 h-4 shrink-0" />{" "}
                  <span className="flex-1">{forgotError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isForgotLoading}
                className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold flex items-center justify-center gap-2"
              >
                {isForgotLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  "কোড পাঠান"
                )}
              </button>

              <button
                type="button"
                onClick={() => setForgotMode("none")}
                className="w-full mt-2 bg-transparent text-gray-400 py-2 font-bold text-sm hover:text-white"
              >
                লগইন পেজে ফিরে যান
              </button>
            </form>
          ) : forgotMode === "otp" ? (
            <form onSubmit={handleForgotVerifyOTP} className="space-y-4">
              <h3 className="text-lg font-bold text-white mb-2 text-center">
                কোড ভেরিফাই করুন
              </h3>
              <p className="text-xs text-gray-400 text-center mb-4">
                {forgotEmail} তে একটি কোড পাঠানো হয়েছে
              </p>

              <div>
                <label className="block text-xs font-black text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                  ভেরিফিকেশন কোড
                </label>
                <input
                  required
                  type="text"
                  className="w-full px-4 py-2.5 bg-white/10 border border-white/10 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-gray-100 text-sm text-center tracking-widest"
                  placeholder="000000"
                  value={forgotOtpInput}
                  onChange={(e) => setForgotOtpInput(e.target.value)}
                />
              </div>

              {forgotError && (
                <div className="bg-red-500/10 text-red-400 p-3 rounded-xl text-xs font-bold flex items-center gap-2 border border-red-500/20 animate-pulse">
                  <XCircle className="w-4 h-4 shrink-0" />{" "}
                  <span className="flex-1">{forgotError}</span>
                </div>
              )}

              <button
                type="submit"
                className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold flex items-center justify-center gap-2"
              >
                ভেরিফাই করুন
              </button>

              <button
                type="button"
                onClick={() => setForgotMode("email")}
                className="w-full mt-2 bg-transparent text-gray-400 py-2 font-bold text-sm hover:text-white"
              >
                ইমেইল পরিবর্তন করুন
              </button>
            </form>
          ) : (
            <form onSubmit={handleForgotResetPassword} className="space-y-4">
              <h3 className="text-lg font-bold text-white mb-2 text-center">
                নতুন পাসওয়ার্ড দিন
              </h3>

              <div>
                <label className="block text-xs font-black text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                  নতুন পাসওয়ার্ড
                </label>
                <div className="relative group">
                  <input
                    required
                    type={showLoginPassword ? "text" : "password"}
                    disabled={isForgotLoading}
                    className="w-full pl-4 pr-12 py-2.5 bg-white/10 border border-white/10 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-gray-100 text-sm"
                    placeholder="New Password..."
                    value={forgotNewPwd}
                    onChange={(e) => setForgotNewPwd(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={isForgotLoading}
                    onClick={() => setShowLoginPassword(!showLoginPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-white"
                  >
                    {showLoginPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {forgotError && (
                <div className="bg-red-500/10 text-red-400 p-3 rounded-xl text-xs font-bold flex items-center gap-2 border border-red-500/20 animate-pulse">
                  <XCircle className="w-4 h-4 shrink-0" />{" "}
                  <span className="flex-1">{forgotError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isForgotLoading}
                className="w-full bg-green-600 text-white py-3 rounded-xl font-bold flex items-center justify-center gap-2"
              >
                {isForgotLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  "পাসওয়ার্ড সেভ করুন"
                )}
              </button>
            </form>
          )}

          <div className="mt-4 border-t border-white/10 pt-4">
            <button
              onClick={handleGuestLogin}
              className="w-full bg-white/5 border border-white/10 text-indigo-300 hover:text-white hover:bg-white/10 py-3 rounded-xl font-bold flex items-center justify-center gap-2 transition-all active:scale-95 text-xs uppercase tracking-wider group"
            >
              <ShoppingBag className="w-4 h-4 group-hover:text-yellow-400 transition-colors" />
              View Products
            </button>
          </div>

          <div className="mt-6 flex flex-col items-center gap-3">
            {isCloudEnabled ? (
              <span className="flex items-center gap-1.5 text-[10px] text-green-400 bg-green-900/30 px-3 py-1 rounded-full font-bold border border-green-500/30 shadow-lg shadow-green-900/20">
                <Cloud className="w-3 h-3" /> Online Connected
              </span>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <span
                  className="flex items-center gap-1.5 text-[10px] text-red-400 bg-red-900/30 px-3 py-1 rounded-full font-bold cursor-pointer hover:bg-red-900/50 transition-colors border border-red-500/30"
                  onClick={() => setShowDbHelp(!showDbHelp)}
                >
                  <WifiOff className="w-3 h-3" /> {cloudError || "Offline"}{" "}
                  (Click for Help)
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex h-screen overflow-hidden font-['Hind_Siliguri'] relative ${isDarkMode ? "dark" : ""} ${isDarkMode ? "text-gray-100" : "bg-gray-50 text-gray-900"}`}
    >
      <aside
        className={`hidden md:flex flex-col w-72 h-full relative overflow-hidden bg-[#0f172a] text-white border-r border-white/5`}
      >
        <div className="absolute top-[-100px] left-[-100px] w-64 h-64 bg-indigo-600/20 rounded-full blur-[80px] pointer-events-none"></div>
        <div className="absolute bottom-[-50px] right-[-50px] w-48 h-48 bg-purple-600/10 rounded-full blur-[60px] pointer-events-none"></div>

        <div className="p-6 text-center shrink-0 relative z-10 border-b border-white/5">
          <div className="flex items-center gap-3 mb-2 px-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/30">
              <Wallet className="w-6 h-6 text-white" />
            </div>
            <div className="text-left">
              <h2 className="text-xl font-black tracking-tight leading-none text-white">
                বিলিং<span className="text-cyan-400">সেন্টার</span>
              </h2>
              <p className="text-[9px] text-indigo-300 font-bold tracking-[0.2em] uppercase mt-1">
                Control Panel
              </p>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-4 py-6 space-y-1.5 overflow-y-auto custom-scrollbar relative z-10">
          {allowedNavItems.map((item) => {
            const isActive = activeTab === item.id;
            const badge = badgeCounts[item.id] || 0;

            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all duration-200 group border-b-[4px] active:border-b-0 active:translate-y-1 ${
                  isActive
                    ? "bg-gradient-to-r from-indigo-600 to-violet-600 border-indigo-900 text-white shadow-lg shadow-indigo-900/50"
                    : "bg-slate-800/40 border-slate-900 text-slate-400 hover:bg-slate-800 hover:text-gray-200 hover:-translate-y-0.5 hover:shadow-md"
                }`}
              >
                <item.icon
                  className={`w-5 h-5 relative z-10 transition-all duration-300 ${
                    isActive
                      ? "text-white drop-shadow-md"
                      : "group-hover:scale-110"
                  }`}
                />
                <span className="relative z-10 flex-1 text-left tracking-wide">
                  {item.label}
                </span>

                {badge > 0 && (
                  <span className="ml-auto relative z-10 bg-red-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-full min-w-[1.2rem] text-center shadow-sm animate-pulse">
                    {badge > 99 ? "99+" : badge}
                  </span>
                )}

                {isActive && (
                  <div className="w-2 h-2 rounded-full bg-white shadow-[0_0_10px_white] animate-pulse" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/5 shrink-0 relative z-10">
          {currentUser && staffList.find(s => s.name === currentUser) && !staffList.find(s => s.name === currentUser)?.webAuthnCredential && (
            <button
              onClick={() => setShowBiometricPrompt(true)}
              className="w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-sm font-bold text-amber-400 hover:text-white hover:bg-amber-500/10 hover:ring-1 hover:ring-amber-500/20 transition-all group mb-2"
            >
              <Fingerprint className="w-5 h-5 transition-transform group-hover:scale-110" />
              <span>Biometric অ্যাড করুন</span>
            </button>
          )}
          <button
            onClick={handleShareApp}
            className="w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-sm font-bold text-sky-400 hover:text-white hover:bg-sky-500/10 hover:ring-1 hover:ring-sky-500/20 transition-all group mb-2"
          >
            <Share2 className="w-5 h-5 transition-transform group-hover:scale-110" />
            <span>অ্যাপ শেয়ার করুন</span>
          </button>
          {deferredPrompt && (
            <div className="px-4 mb-2 relative z-10">
              <button
                onClick={handleInstallClick}
                className="w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-sm font-bold text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 ring-1 ring-emerald-500/20 transition-all group"
              >
                <Download className="w-5 h-5 transition-transform group-hover:scale-110" />
                <span>অ্যাপ ইন্সটল করুন</span>
              </button>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-sm font-bold text-red-400 hover:text-white hover:bg-red-500/10 hover:ring-1 hover:ring-red-500/20 transition-all group"
          >
            <LogOut className="w-5 h-5 transition-transform group-hover:-translate-x-1" />
            <span>লগআউট</span>
          </button>
        </div>
      </aside>

      <main className={`flex-1 flex flex-col h-full overflow-hidden relative ${activeTab === "bulk-advance" ? "pb-0" : "pb-[70px] md:pb-0"}`}>
        <header
          className={`h-16 flex items-center justify-between px-6 shrink-0 relative z-20 ${isDarkMode ? "bg-gray-900/80 backdrop-blur-md border-b border-white/10" : "bg-white border-b border-gray-200"}`}
        >
          <div className="flex items-center gap-4">
            <div
              className={`flex items-center gap-2 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest cursor-pointer ${isCloudEnabled ? "bg-green-100 text-green-700" : "bg-red-50 text-red-500"}`}
              title={cloudError || "System Normal"}
              onClick={() => !isCloudEnabled && setShowDbHelp(true)}
            >
              {isCloudEnabled ? (
                <Cloud className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              <span>{isCloudEnabled ? "Online" : "Offline"}</span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button
              onClick={toggleTheme}
              className={`p-2 rounded-full transition-all active:scale-95 ${isDarkMode ? "bg-white/10 text-yellow-400 hover:bg-white/20" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
              title={
                isDarkMode ? "Switch to Light Mode" : "Switch to Dark Mode"
              }
            >
              {isDarkMode ? (
                <Sun className="w-5 h-5" />
              ) : (
                <Moon className="w-5 h-5" />
              )}
            </button>

            <div className="relative">
              <button
                onClick={() => setIsNotifDropdownOpen(!isNotifDropdownOpen)}
                className={`p-2 rounded-full transition-colors relative ${isNotifDropdownOpen ? "bg-indigo-50 text-indigo-600" : isDarkMode ? "text-gray-300 hover:bg-white/10" : "hover:bg-gray-100 text-gray-500"}`}
              >
                {unreadCount > 0 ? (
                  <BellRing className="w-5 h-5 animate-pulse" />
                ) : (
                  <Bell className="w-5 h-5" />
                )}
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-2.5 h-2.5 bg-red-500 rounded-full border-2 border-white"></span>
                )}
              </button>

              {isNotifDropdownOpen && (
                <div className="absolute right-0 top-full mt-2 w-80 bg-white dark:bg-gray-800 rounded-2xl shadow-xl border border-gray-100 dark:border-gray-700 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-200 text-gray-900 dark:text-gray-100">
                  <div className="p-3 border-b border-gray-50 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-800">
                    <h4 className="text-xs font-black uppercase tracking-widest text-gray-600 dark:text-gray-400">
                      Notifications ({unreadCount})
                    </h4>
                    <button
                      onClick={markAllAsRead}
                      className="text-[10px] font-bold text-indigo-600 hover:underline"
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto">
                    {appNotifications.length > 0 ? (
                      appNotifications.map((notif) => (
                        <div
                          key={notif.id}
                          className={`relative p-3 border-b border-gray-50 dark:border-gray-700 last:border-0 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer group ${notif.isRead ? "opacity-60" : "bg-indigo-50/30 dark:bg-indigo-900/20"}`}
                          onClick={() => {
                            if (notif.link) {
                              setActiveTab(notif.link);
                              setIsNotifDropdownOpen(false);
                            }
                          }}
                        >
                          <div className="flex justify-between items-start mb-1 pr-4">
                            <p
                              className={`text-xs font-bold ${notif.isRead ? "text-gray-600 dark:text-gray-400" : "text-gray-800 dark:text-gray-200"}`}
                            >
                              {notif.title}
                            </p>
                            <span className="text-[9px] text-gray-400 whitespace-nowrap">
                              {new Date(notif.timestamp).toLocaleTimeString(
                                "bn-BD",
                                { hour: "2-digit", minute: "2-digit" },
                              )}
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug pr-4">
                            {notif.message}
                          </p>
                          <button
                            onClick={(e) => removeNotification(notif.id, e)}
                            className="absolute top-2 right-2 text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity p-1"
                            title="Delete"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))
                    ) : (
                      <div className="py-8 text-center text-gray-400">
                        <Bell className="w-8 h-8 mx-auto mb-2 opacity-20" />
                        <p className="text-xs">No new notifications</p>
                      </div>
                    )}
                  </div>
                  {appNotifications.length > 0 && (
                    <div className="p-2 border-t border-gray-100 dark:border-gray-700 text-center bg-white dark:bg-gray-800">
                      <button
                        onClick={clearNotifications}
                        className="text-[10px] text-red-400 hover:text-red-600 font-bold"
                      >
                        Clear All
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="text-right hidden md:block">
              <div className="flex items-center justify-end gap-1.5">
                <p
                  className={`text-sm font-bold ${isDarkMode ? "text-gray-200" : "text-gray-800"}`}
                >
                  {currentUser || "Guest"}
                </p>
                {cachedUserProfile?.syncStatus && (
                  <span
                    className="text-[9px] font-bold px-1.5 py-0.5 rounded-full border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 inline-flex items-center gap-1"
                    title={
                      cachedUserProfile.syncStatus === "UPDATING"
                        ? "প্রোফাইল রিফ্রেশ হচ্ছে..."
                        : cachedUserProfile.syncStatus === "OFFLINE"
                          ? "ক্যাশড প্রোফাইল (অফলাইন)"
                          : "প্রোফাইল লাইভ সিঙ্কড"
                    }
                  >
                    {cachedUserProfile.syncStatus === "UPDATING" ? (
                      <Loader2 className="w-2.5 h-2.5 animate-spin text-indigo-500" />
                    ) : cachedUserProfile.syncStatus === "OFFLINE" ? (
                      <span className="text-amber-500 text-[8px] font-bold">💾 ক্যাশ</span>
                    ) : (
                      <span className="text-emerald-500 text-[8px] font-bold">☁️ লাইভ</span>
                    )}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 font-medium">
                {myProfile?.designation || (role ? ROLE_LABELS[role] : "")}
              </p>
            </div>
            <div
              onClick={() => openProfile()}
              className="w-10 h-10 rounded-full bg-indigo-100 dark:bg-indigo-950 flex items-center justify-center text-indigo-600 dark:text-indigo-400 font-bold border-2 border-indigo-50 dark:border-indigo-900 cursor-pointer hover:ring-2 hover:ring-indigo-300 transition-all overflow-hidden shrink-0 shadow-sm"
              title="প্রোফাইল ভিউ করুন"
            >
              {myProfile && myProfile.photo ? (
                <img
                  src={myProfile.photo}
                  alt="Profile"
                  className="w-full h-full object-cover"
                  loading="eager"
                />
              ) : currentUser ? (
                currentUser[0].toUpperCase()
              ) : (
                <User className="w-5 h-5" />
              )}
            </div>
          </div>
        </header>

        <div
          className={`flex-1 overflow-y-auto ${activeTab === "bulk-advance" ? "p-2 sm:p-6 md:p-8" : "p-6 md:p-8"} ${isDarkMode ? "bg-transparent" : "bg-gray-50"}`}
        >
          <div className="max-w-7xl mx-auto">
            <Suspense fallback={<DashboardSkeleton role={role} isDarkMode={isDarkMode} />}>
              {renderContent()}
            </Suspense>
          </div>
        </div>
      </main>

      {activeTab !== "bulk-advance" && (
        <div className="md:hidden fixed bottom-4 left-4 right-4 bg-gray-900/90 backdrop-blur-lg border border-white/10 rounded-2xl flex justify-around items-center px-2 h-16 z-50 shadow-2xl">
          {bottomNavItems.map((item) => {
            const isActive = activeTab === item.id;
            const badge = badgeCounts[item.id] || 0;

            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setIsMoreMenuOpen(false);
                }}
                className="relative w-full flex flex-col items-center justify-center"
              >
                <div
                  className={`transition-all duration-300 flex items-center justify-center ${
                    isActive
                      ? "w-12 h-12 bg-gradient-to-tr from-indigo-500 to-purple-500 rounded-full shadow-[0_8px_16px_rgba(99,102,241,0.5)] -translate-y-5 border-4 border-gray-900"
                      : "w-10 h-10 text-gray-400 hover:text-gray-200"
                  }`}
                >
                  <item.icon
                    className={`transition-all ${isActive ? "w-5 h-5 text-white" : "w-5 h-5"}`}
                  />

                  {badge > 0 && (
                    <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[9px] font-black px-1 rounded-full min-w-[1rem] h-4 flex items-center justify-center border border-gray-900">
                      {badge > 9 ? "9+" : badge}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] font-bold transition-all duration-300 absolute -bottom-1 ${isActive ? "opacity-100 text-indigo-300 translate-y-0" : "opacity-0 translate-y-2"}`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
          <button
            onClick={() => setIsMoreMenuOpen(true)}
            className="relative w-full flex flex-col items-center justify-center"
          >
            <div
              className={`transition-all duration-300 flex items-center justify-center w-10 h-10 text-gray-400 hover:text-gray-200 ${isMoreMenuOpen ? "text-white" : ""}`}
            >
              <Menu className="w-6 h-6" />
            </div>
          </button>
        </div>
      )}

      {isMoreMenuOpen && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300"
            onClick={() => setIsMoreMenuOpen(false)}
          ></div>

          <div className="absolute top-0 left-0 bottom-0 w-72 bg-white dark:bg-gray-900 shadow-2xl flex flex-col animate-in slide-in-from-left duration-300 border-r border-gray-100 dark:border-gray-800">
            <div className="p-5 border-b border-gray-100 dark:border-gray-800 bg-indigo-600 dark:bg-gray-900 text-white flex flex-col gap-4 relative overflow-hidden">
              <div className="absolute top-0 right-0 p-4 opacity-10">
                <Wallet className="w-24 h-24 text-white" />
              </div>

              <div className="flex justify-between items-start relative z-10">
                <div className="w-12 h-12 rounded-full border-2 border-white/30 bg-white/10 flex items-center justify-center overflow-hidden backdrop-blur-sm">
                  {myProfile && myProfile.photo ? (
                    <img
                      src={myProfile.photo}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-xl font-bold">
                      {currentUser ? currentUser[0].toUpperCase() : "U"}
                    </span>
                  )}
                </div>
                <button
                  onClick={() => setIsMoreMenuOpen(false)}
                  className="p-1.5 bg-white/10 rounded-full hover:bg-white/20 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="relative z-10">
                <h3 className="font-bold text-lg leading-tight">
                  {currentUser || "Guest"}
                </h3>
                <p className="text-xs text-indigo-200">
                  {role ? ROLE_LABELS[role] : "No Role"}
                </p>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto py-4 px-3 space-y-1 custom-scrollbar">
              <p className="px-3 text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">
                Navigation
              </p>
              {mobileSidebarItems.map((item) => {
                const badge = badgeCounts[item.id] || 0;

                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setIsMoreMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold transition-all mb-1 ${
                      activeTab === item.id
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                        : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/50"
                    }`}
                  >
                    <div
                      className={`p-2 rounded-lg transition-colors ${
                        activeTab === item.id
                          ? "bg-white text-indigo-600 shadow-sm dark:bg-indigo-950 dark:text-indigo-300"
                          : `${item.bgColor} dark:bg-gray-800`
                      }`}
                    >
                      <item.icon className={`w-4 h-4 ${item.color}`} />
                    </div>
                    <span className="flex-1 text-left">{item.label}</span>

                    {badge > 0 && (
                      <span className="bg-red-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-full min-w-[1.2rem] text-center">
                        {badge > 99 ? "99+" : badge}
                      </span>
                    )}

                    {activeTab === item.id && badge === 0 && (
                      <ChevronRight className="w-4 h-4 opacity-50" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="p-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50">
              <button
                onClick={() => {
                  openProfile();
                  setIsMoreMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-bold text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-800 transition-colors mb-2"
              >
                <UserCog className="w-4 h-4" /> প্রোফাইল সেটিংস
              </button>
              {currentUser && staffList.find(s => s.name === currentUser) && !staffList.find(s => s.name === currentUser)?.webAuthnCredential && (
                <button
                  onClick={() => {
                    setIsMoreMenuOpen(false);
                    setShowBiometricPrompt(true);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-bold bg-amber-50 text-amber-600 dark:bg-amber-900/20 dark:text-amber-400 hover:bg-amber-100 transition-colors mb-2"
                >
                  <Fingerprint className="w-4 h-4" /> Biometric অ্যাড করুন
                </button>
              )}
              <button
                onClick={handleShareApp}
                className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-bold bg-sky-50 text-sky-600 dark:bg-sky-900/20 dark:text-sky-400 hover:bg-sky-100 transition-colors mb-2"
              >
                <Share2 className="w-4 h-4" /> অ্যাপ শেয়ার করুন
              </button>
              {deferredPrompt && (
                <button
                  onClick={handleInstallClick}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-bold bg-emerald-50 text-emerald-600 dark:bg-emerald-900/20 dark:text-emerald-400 hover:bg-emerald-100 transition-colors mb-2"
                >
                  <Download className="w-4 h-4" /> অ্যাপ ইন্সটল করুন
                </button>
              )}
              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-bold bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400 hover:bg-red-100 transition-colors"
              >
                <LogOut className="w-4 h-4" /> লগআউট
              </button>
            </div>
          </div>
        </div>
      )}

      {isLocationBlocked &&
        (role === UserRole.STAFF || role === UserRole.KIOSK) && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-gray-900/95 backdrop-blur-md text-white text-center animate-in fade-in duration-300">
            <div className="max-w-md w-full">
              <div className="w-24 h-24 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-6 animate-pulse">
                <MapPinOff className="w-12 h-12 text-red-500" />
              </div>
              <h2 className="text-3xl font-black mb-4">
                লোকেশন অ্যাক্সেস নেই!
              </h2>
              <p className="text-gray-300 mb-8 leading-relaxed">
                অ্যাপটি ব্যবহার করার জন্য <strong>লোকেশন (GPS)</strong> চালু
                থাকা বাধ্যতামূলক। আপনি হয়তো লোকেশন বন্ধ করেছেন বা পারমিশন দেননি।
                <br />
                <br />
                দয়া করে মোবাইলের লোকেশন অন করুন এবং ব্রাউজারকে পারমিশন দিন।
              </p>
              <button
                onClick={() => window.location.reload()}
                className="bg-red-600 hover:bg-red-700 text-white px-8 py-4 rounded-xl font-bold text-lg shadow-lg shadow-red-900/50 transition-all active:scale-95 w-full flex items-center justify-center gap-3"
              >
                <RefreshCw className="w-6 h-6" /> রিফ্রেশ করুন
              </button>
            </div>
          </div>
        )}

      {isProfileModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xl animate-in fade-in zoom-in duration-300">
          <div className="bg-[#0F172A] w-full max-w-md rounded-[2.5rem] overflow-hidden shadow-2xl border border-white/10 relative max-h-[90vh] flex flex-col">
            {/* Header Background - Ultra Premium Gradient */}
            <div className="absolute top-0 left-0 w-full h-48 bg-[url('https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?q=80&w=2564&auto=format&fit=crop')] bg-cover bg-center z-0">
              <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/60 to-[#0F172A]"></div>
            </div>

            {/* Scrollable Content */}
            <div className="overflow-y-auto flex-1 relative z-10 custom-scrollbar">
              <div className="px-6 pt-6 pb-8 flex flex-col items-center">
                {/* Close Button */}
                <button
                  onClick={() => {
                    setIsProfileModalOpen(false);
                    setEditingProfileId(null);
                  }}
                  className="absolute top-4 right-4 text-white/70 hover:text-white z-50 p-2 bg-black/40 backdrop-blur-md rounded-full transition-all hover:rotate-90 border border-white/10"
                >
                  <X className="w-5 h-5" />
                </button>

                {/* Go to Staff Card Button */}
                <button
                  onClick={() => {
                    if (modalProfileData?.id) {
                      setHighlightStaffId(modalProfileData.id);
                      setActiveTab("staff");
                      setIsProfileModalOpen(false);
                      setEditingProfileId(null);
                    }
                  }}
                  className="absolute top-4 left-4 text-white/70 hover:text-white z-50 p-2 bg-black/40 backdrop-blur-md rounded-full transition-all hover:scale-110 border border-white/10 flex items-center gap-2 pr-4 group"
                  title="Go to Staff Card"
                >
                  <User className="w-4 h-4" />
                  <span className="text-[10px] font-bold uppercase tracking-widest opacity-0 group-hover:opacity-100 transition-opacity -ml-2 group-hover:ml-0">
                    View
                  </span>
                </button>

                {/* Profile Image - Premium Glow */}
                <div
                  className="relative group cursor-pointer mt-16 mb-4"
                  onClick={() => profileFileRef.current?.click()}
                >
                  <div className="w-32 h-32 rounded-full p-1 bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 shadow-[0_0_40px_rgba(99,102,241,0.4)]">
                    <div className="w-full h-full rounded-full border-4 border-[#0F172A] overflow-hidden bg-[#0F172A] relative">
                      {profileForm.photo ? (
                        <img
                          src={profileForm.photo}
                          alt="Profile"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-slate-800 text-slate-500 text-4xl font-black">
                          {modalProfileData?.name
                            ? modalProfileData.name[0].toUpperCase()
                            : "U"}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="absolute bottom-1 right-1 z-20 bg-white text-indigo-600 p-2.5 rounded-full shadow-lg hover:scale-110 transition-transform">
                    <Camera className="w-4 h-4" />
                  </div>
                  <input
                    type="file"
                    ref={profileFileRef}
                    hidden
                    accept="image/*"
                    onChange={handleProfilePhotoUpload}
                  />
                </div>

                {/* Name & Role */}
                <h2 className="text-3xl font-black text-white text-center tracking-tight mb-2 drop-shadow-lg">
                  {modalProfileData?.name || "User"}
                </h2>

                <div className="flex items-center gap-2 mb-8">
                  {modalProfileData?.role === UserRole.MD && (
                    <span className="px-3 py-1 rounded-full text-[10px] font-black bg-gradient-to-r from-purple-500 to-pink-600 text-white uppercase tracking-widest shadow-lg shadow-purple-900/50 flex items-center gap-1.5">
                      <Crown className="w-3 h-3" /> Managing Director
                    </span>
                  )}
                  {modalProfileData?.role === UserRole.ADMIN && (
                    <span className="px-3 py-1 rounded-full text-[10px] font-black bg-gradient-to-r from-blue-500 to-cyan-500 text-white uppercase tracking-widest shadow-lg shadow-blue-900/50 flex items-center gap-1.5">
                      <UserCog className="w-3 h-3" /> Manager
                    </span>
                  )}
                  {modalProfileData?.role === UserRole.STAFF && (
                    <span className="px-3 py-1 rounded-full text-[10px] font-black bg-gradient-to-r from-indigo-500 to-violet-500 text-white uppercase tracking-widest shadow-lg shadow-indigo-900/50 flex items-center gap-1.5">
                      <User className="w-3 h-3" /> Staff Member
                    </span>
                  )}
                  {modalProfileData?.role === UserRole.KIOSK && (
                    <span className="px-3 py-1 rounded-full text-[10px] font-black bg-gradient-to-r from-orange-500 to-red-500 text-white uppercase tracking-widest shadow-lg shadow-orange-900/50 flex items-center gap-1.5">
                      <MonitorSmartphone className="w-3 h-3" /> Kiosk Mode
                    </span>
                  )}
                </div>

                {/* Profile Sync Status */}
                <div className="flex items-center gap-2 mb-6 px-3.5 py-1 rounded-full bg-white/5 border border-white/10 text-[10px] font-bold text-gray-300">
                  {cachedUserProfile?.syncStatus === "UPDATING" ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />
                      <span>সার্ভার থেকে লাইভ তথ্য রিফ্রেশ হচ্ছে...</span>
                    </>
                  ) : cachedUserProfile?.syncStatus === "OFFLINE" ? (
                    <>
                      <WifiOff className="w-3 h-3 text-amber-400" />
                      <span>ডিভাইসে সংরক্ষিত ক্যাশড ডাটা (অফলাইন)</span>
                    </>
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                      <span>
                        লাইভ সিঙ্ক সম্পন্ন •{" "}
                        {new Date(
                          cachedUserProfile?.lastSyncTimestamp || Date.now(),
                        ).toLocaleTimeString("bn-BD", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </>
                  )}
                </div>

                {/* Financial Card - Ultra Premium Glass */}
                <div className="w-full mb-8 transform hover:scale-[1.02] transition-transform duration-300">
                  <div className="bg-white/5 backdrop-blur-md rounded-3xl p-6 text-white shadow-2xl border border-white/10 relative overflow-hidden group">
                    {/* Animated Gradient Background */}
                    <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 via-purple-500/5 to-pink-500/10 opacity-50 group-hover:opacity-100 transition-opacity duration-500"></div>
                    <div className="absolute -top-24 -right-24 w-48 h-48 bg-indigo-500/20 rounded-full blur-[60px]"></div>
                    <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-purple-500/20 rounded-full blur-[60px]"></div>

                    {/* Header */}
                    <div className="flex justify-between items-start mb-8 relative z-10">
                      <div className="flex gap-4">
                        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/30">
                          <WalletCards className="w-6 h-6 text-white" />
                        </div>
                        <div>
                          <p className="text-[10px] font-black text-indigo-200 uppercase tracking-[0.2em]">
                            Current Balance
                          </p>
                          <p className="text-[10px] text-slate-400 font-medium mt-1">
                            Real-time Financial Overview
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="inline-flex items-center gap-1.5 bg-emerald-500/20 text-emerald-300 text-[9px] font-black px-3 py-1.5 rounded-full border border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.2)] uppercase tracking-wider">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                          Cash In Hand
                        </span>
                      </div>
                    </div>

                    {/* Grid */}
                    <div className="grid grid-cols-2 gap-y-6 gap-x-6 relative z-10">
                      {/* Total Balance */}
                      <div>
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                          Total Balance
                        </p>
                        <p
                          className={`text-xl md:text-2xl font-black flex items-baseline gap-1 font-mono tracking-tighter ${profileFinancials.totalBalance < 0 ? "text-red-400" : "text-emerald-400"}`}
                        >
                          {profileFinancials.totalBalance < 0 && (
                            <span className="mr-0.5">-</span>
                          )}
                          <span className="text-xs font-bold opacity-60">
                            ৳
                          </span>{" "}
                          {Math.abs(
                            profileFinancials.totalBalance,
                          ).toLocaleString()}
                        </p>
                      </div>

                      {/* Regular Adv */}
                      <div>
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                          Regular Advance
                        </p>
                        <p className="text-xl md:text-2xl font-black text-blue-300 flex items-baseline gap-1 font-mono tracking-tighter">
                          <span className="text-xs font-bold opacity-50">
                            ৳
                          </span>{" "}
                          {profileFinancials.regularAdv.toLocaleString()}
                        </p>
                      </div>

                      {/* Total Expense */}
                      <div>
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                          Total Expense
                        </p>
                        <p className="text-xl md:text-2xl font-black text-red-300 flex items-baseline gap-1 font-mono tracking-tighter">
                          <span className="text-xs font-bold opacity-50">
                            ৳
                          </span>{" "}
                          {profileFinancials.totalExpense.toLocaleString()}
                        </p>
                      </div>

                      {/* Salary Adv */}
                      <div>
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                          Salary Advance
                        </p>
                        <p className="text-xl md:text-2xl font-black text-purple-300 flex items-baseline gap-1 font-mono tracking-tighter">
                          <span className="text-xs font-bold opacity-50">
                            ৳
                          </span>{" "}
                          {profileFinancials.salaryAdv.toLocaleString()}
                        </p>
                      </div>
                    </div>

                    {/* Send WhatsApp Summary Button (Part A) */}
                    <div className="mt-6 pt-4 border-t border-white/10 relative z-10 flex flex-col sm:flex-row items-center justify-between gap-3">
                      <div className="text-left w-full sm:w-auto">
                        <span className="text-[11px] text-emerald-300 font-bold flex items-center gap-1.5">
                          <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
                          WhatsApp Financial Summary
                        </span>
                        <p className="text-[9.5px] text-slate-400">
                          তারিখ ভিত্তিক অগ্রিম, বিল রিমাইন্ডার ও ব্যালেন্স
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (modalProfileData) {
                            setWhatsappSummaryStaff(modalProfileData);
                            setIsWhatsappSummaryModalOpen(true);
                          }
                        }}
                        className="w-full sm:w-auto px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/40 border border-emerald-400/30 transition-all active:scale-95 cursor-pointer"
                      >
                        <MessageCircle className="w-4 h-4 fill-white/20" />
                        <span>Send WhatsApp Summary</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Form Fields - Minimalist Dark */}
                <form
                  onSubmit={saveProfile}
                  className="w-full space-y-4 relative z-10"
                >
                  <div className="group bg-white/5 hover:bg-white/10 p-4 rounded-2xl border border-white/5 hover:border-white/20 transition-all duration-300">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400 group-hover:text-indigo-400 group-hover:scale-110 transition-all duration-300">
                        <Briefcase className="w-5 h-5" />
                      </div>
                      <div className="flex-1">
                        <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">
                          Designation
                        </p>
                        <input
                          type="text"
                          disabled={isStaffUser}
                          className="w-full bg-transparent border-none p-0 text-sm font-bold text-slate-200 outline-none placeholder:text-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                          placeholder="Set Designation"
                          value={profileForm.designation}
                          onChange={(e) =>
                            setProfileForm({
                              ...profileForm,
                              designation: e.target.value,
                            })
                          }
                        />
                      </div>
                      {isStaffUser && (
                        <Lock className="w-4 h-4 text-slate-600" />
                      )}
                    </div>
                  </div>

                  <div className="group bg-white/5 hover:bg-white/10 p-4 rounded-2xl border border-white/5 hover:border-white/20 transition-all duration-300">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400 group-hover:text-indigo-400 group-hover:scale-110 transition-all duration-300">
                        <Phone className="w-5 h-5" />
                      </div>
                      <div className="flex-1">
                        <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">
                          Mobile Number
                        </p>
                        <input
                          type="text"
                          className="w-full bg-transparent border-none p-0 text-sm font-bold text-slate-200 outline-none placeholder:text-slate-600"
                          placeholder="Set Mobile No"
                          value={profileForm.mobile}
                          onChange={(e) =>
                            setProfileForm({
                              ...profileForm,
                              mobile: e.target.value,
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div className="group bg-white/5 hover:bg-white/10 p-4 rounded-2xl border border-white/5 hover:border-white/20 transition-all duration-300">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400 group-hover:text-indigo-400 group-hover:scale-110 transition-all duration-300">
                        <CreditCard className="w-5 h-5" />
                      </div>
                      <div className="flex-1">
                        <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">
                          Staff ID
                        </p>
                        <input
                          type="text"
                          disabled={isStaffUser}
                          className="w-full bg-transparent border-none p-0 text-sm font-bold text-slate-200 outline-none placeholder:text-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                          placeholder="Set ID (e.g. ST-01)"
                          value={profileForm.staffId}
                          onChange={(e) =>
                            setProfileForm({
                              ...profileForm,
                              staffId: e.target.value,
                            })
                          }
                        />
                      </div>
                      {isStaffUser && (
                        <Lock className="w-4 h-4 text-slate-600" />
                      )}
                    </div>
                  </div>

                  <div className="group bg-white/5 hover:bg-white/10 p-4 rounded-2xl border border-white/5 hover:border-white/20 transition-all duration-300 relative">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400 group-hover:text-indigo-400 group-hover:scale-110 transition-all duration-300">
                        <KeyRound className="w-5 h-5" />
                      </div>
                      <div className="flex-1 pr-8">
                        <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">
                          Password
                        </p>
                        <input
                          type={showProfilePassword ? "text" : "password"}
                          className="w-full bg-transparent border-none p-0 text-sm font-bold text-slate-200 outline-none placeholder:text-slate-600"
                          placeholder="Set Password (Optional)"
                          value={profileForm.password}
                          onChange={(e) =>
                            setProfileForm({
                              ...profileForm,
                              password: e.target.value,
                            })
                          }
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setShowProfilePassword(!showProfilePassword)
                      }
                      className="absolute right-4 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-white transition-colors"
                    >
                      {showProfilePassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  <button
                    type="submit"
                    className="mt-8 w-full bg-gradient-to-r from-indigo-600 to-purple-600 text-white py-4 rounded-2xl font-black hover:from-indigo-500 hover:to-purple-500 shadow-xl shadow-indigo-900/40 flex items-center justify-center gap-3 transition-all active:scale-95 border border-white/10 group"
                  >
                    <Save className="w-5 h-5 group-hover:rotate-12 transition-transform" />
                    SAVE CHANGES
                  </button>

                  <div className="mt-6 text-center pb-4">
                    <p className="text-[10px] font-bold text-slate-600 uppercase tracking-widest">
                      Member Since:{" "}
                      {modalProfileData?.createdAt
                        ? new Date(
                            modalProfileData.createdAt,
                          ).toLocaleDateString()
                        : "Just Now"}
                    </p>
                  </div>
                </form>

                {/* User Notes Section */}
                {modalProfileData?.id && (
                  <div className="mt-8 pt-8 border-t border-white/10 relative z-10 w-full pb-8">
                    <h3 className="text-sm font-bold text-slate-300 mb-4 uppercase tracking-widest flex items-center gap-2">
                      <StickyNote className="w-4 h-4 text-indigo-400" />
                      Profile Notes
                    </h3>

                    {/* Note input */}
                    <div className="bg-white/5 rounded-2xl p-4 border border-white/5 mb-6">
                      <textarea
                        className="w-full bg-transparent text-sm text-slate-200 outline-none resize-none placeholder:text-slate-600 mb-3"
                        placeholder="Write a note about this user..."
                        rows={3}
                        value={newProfileNote}
                        onChange={(e) => setNewProfileNote(e.target.value)}
                      ></textarea>
                      {newProfileNoteImage && (
                        <div className="relative inline-block mb-3">
                          <img
                            src={newProfileNoteImage}
                            alt="Note Attachment"
                            className="h-20 rounded-lg object-cover border border-white/10"
                          />
                          <button
                            onClick={() => setNewProfileNoteImage(null)}
                            className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 shadow-lg hover:scale-110 transition-transform"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                      <div className="flex items-center justify-between border-t border-white/5 pt-3">
                        <button
                          type="button"
                          onClick={() => profileNoteFileRef.current?.click()}
                          className="text-slate-400 hover:text-indigo-400 transition-colors p-2 rounded-lg hover:bg-white/5 flex items-center gap-2 text-xs font-bold"
                        >
                          <ImageIcon className="w-4 h-4" /> Add Image
                        </button>
                        <input
                          type="file"
                          hidden
                          accept="image/*"
                          ref={profileNoteFileRef}
                          onChange={handleNoteImageUpload}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleAddProfileNote(modalProfileData.id)
                          }
                          disabled={
                            !newProfileNote.trim() && !newProfileNoteImage
                          }
                          className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-lg"
                        >
                          Save Note
                        </button>
                      </div>
                    </div>

                    {/* Notes List */}
                    <div className="space-y-4">
                      {modalProfileData?.notes?.map((note) => (
                        <div
                          key={note.id}
                          className="bg-white/5 rounded-2xl p-4 border border-white/5"
                        >
                          <div className="flex justify-between items-start mb-2">
                            <span className="text-[10px] font-bold text-indigo-400 uppercase">
                              {note.createdBy}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {new Date(note.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-sm text-slate-300 whitespace-pre-wrap">
                            {note.text}
                          </p>
                          {note.imageUrl && (
                            <img
                              src={note.imageUrl}
                              alt="Note Attachment"
                              className="mt-3 max-w-[200px] h-auto rounded-xl border border-white/10 cursor-pointer hover:opacity-90 transition-opacity"
                              onClick={() =>
                                setViewingImage(note.imageUrl as string)
                              }
                            />
                          )}
                        </div>
                      ))}
                      {(!modalProfileData?.notes ||
                        modalProfileData.notes.length === 0) && (
                        <div className="text-center py-6 text-slate-500 text-sm font-medium">
                          No notes available.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Full Size Image Modal */}
      {viewingImage && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setViewingImage(null)}
        >
          <div className="relative max-w-4xl w-full h-full flex justify-center items-center">
            <button
              className="absolute top-4 right-4 bg-white/10 hover:bg-white/20 text-white rounded-full p-2 transition-colors z-[301]"
              onClick={(e) => {
                e.stopPropagation();
                setViewingImage(null);
              }}
            >
              <X className="w-6 h-6" />
            </button>
            <img
              src={viewingImage}
              alt="Full View"
              className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      )}
      {/* CUSTOM POPUP NOTIFICATION */}
      {activeCustomPopup && (
        <motion.div
           initial={{ opacity: 0 }}
           animate={{ opacity: 1 }}
           exit={{ opacity: 0 }}
           className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md"
        >
          <motion.div
             initial={{ scale: 0.9, y: 30, opacity: 0 }}
             animate={{ scale: 1, y: 0, opacity: 1 }}
             transition={{ type: "spring", damping: 20, stiffness: 200 }}
             className="bg-white dark:bg-gray-900 w-full max-w-sm rounded-[2rem] shadow-2xl overflow-hidden relative border border-white/20 dark:border-gray-700/50"
          >
            {/* Background Glow */}
            <div className="absolute top-0 inset-x-0 h-32 bg-gradient-to-b from-purple-500/20 to-transparent pointer-events-none" />
            
            <button
              onClick={() => setActiveCustomPopup(null)}
              className="absolute top-4 right-4 p-2 bg-gray-100/50 dark:bg-gray-800/50 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors z-10 backdrop-blur-sm"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="p-8 text-center relative z-10">
              <motion.div 
                 initial={{ scale: 0, rotate: -30 }}
                 animate={{ scale: 1, rotate: 0 }}
                 transition={{ type: "spring", delay: 0.1, bounce: 0.6 }}
                 className="w-20 h-20 bg-gradient-to-br from-purple-500 to-fuchsia-600 rounded-[1.5rem] flex items-center justify-center mx-auto mb-6 shadow-lg shadow-purple-500/30 -rotate-3"
              >
                <BellRing className="w-10 h-10 text-white" />
              </motion.div>
              
              <h2 className="text-2xl font-black text-gray-900 dark:text-white mb-2 leading-tight">
                {activeCustomPopup.title}
              </h2>
              
              <div className="bg-gray-50 dark:bg-gray-800/50 rounded-3xl p-5 border border-gray-100 dark:border-gray-700/50 mt-4 mb-6">
                <p className="text-gray-600 dark:text-gray-300 text-sm font-medium leading-relaxed whitespace-pre-wrap text-left">
                  {activeCustomPopup.message}
                </p>
              </div>
              
              <motion.button 
                 onClick={() => setActiveCustomPopup(null)}
                 whileHover={{ scale: 1.02 }}
                 whileTap={{ scale: 0.98 }}
                 className="w-full py-4 rounded-2xl bg-purple-600 hover:bg-purple-700 text-white font-bold shadow-lg shadow-purple-200 dark:shadow-none transition-colors"
              >
                 বুঝতে পেরেছি 
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}

      {/* ADVANCE NOTIFICATION MODAL */}
      {latestAdvanceNotif && (
        <motion.div
           initial={{ opacity: 0 }}
           animate={{ opacity: 1 }}
           exit={{ opacity: 0 }}
           className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md"
        >
          <motion.div
             initial={{ scale: 0.9, y: 20, opacity: 0 }}
             animate={{ scale: 1, y: 0, opacity: 1 }}
             transition={{ type: "spring", damping: 25, stiffness: 300 }}
             className="bg-white dark:bg-gray-900 w-full max-w-sm rounded-[2.5rem] shadow-2xl overflow-hidden relative border border-white/20 dark:border-gray-700/50"
          >
            {/* Background Glow */}
            <div className="absolute top-0 inset-x-0 h-40 bg-gradient-to-b from-indigo-500/20 to-transparent pointer-events-none" />
            
            <button
              onClick={() => setLatestAdvanceNotif(null)}
              className="absolute top-5 right-5 p-2 bg-gray-100/50 dark:bg-gray-800/50 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors z-10 backdrop-blur-sm"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="p-8 text-center relative z-10">
              <motion.div 
                 initial={{ scale: 0, rotate: -45 }}
                 animate={{ scale: 1, rotate: 0 }}
                 transition={{ type: "spring", delay: 0.2, bounce: 0.5 }}
                 className="w-20 h-20 bg-gradient-to-br from-indigo-500 to-blue-600 rounded-[1.5rem] flex items-center justify-center mx-auto mb-6 shadow-lg shadow-indigo-500/30 rotate-3"
              >
                <Banknote className="w-10 h-10 text-white" />
              </motion.div>
              
              <h2 className="text-2xl font-black text-gray-900 dark:text-white mb-2">
                নতুন এডভান্স!
              </h2>
              <p className="text-gray-500 dark:text-gray-400 text-sm font-medium mb-8">
                আপনার একাউন্টে নতুন এডভান্স যুক্ত করা হয়েছে
              </p>

              <div className="bg-gray-50 dark:bg-gray-800/50 rounded-3xl p-6 border border-gray-100 dark:border-gray-700/50 relative overflow-hidden group">
                <div className="absolute inset-0 bg-gradient-to-r from-indigo-500/0 via-indigo-500/5 to-indigo-500/0 translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-1000" />
                
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-[0.2em] mb-2">
                  পরিমাণ (Amount)
                </p>
                <div className="flex justify-center items-baseline gap-1">
                  <span className="text-xl font-bold text-indigo-600 dark:text-indigo-400">৳</span>
                  <p className="text-[2.5rem] leading-none font-black text-indigo-600 dark:text-indigo-400 mb-4 tracking-tight">
                    {latestAdvanceNotif.amount.toLocaleString("en-US")}
                  </p>
                </div>

                <div className="flex justify-between items-center text-[10px] uppercase font-bold tracking-wider text-gray-500 dark:text-gray-400 border-t border-gray-200 dark:border-gray-700 pt-4 mt-2">
                  <span>
                    {new Date(latestAdvanceNotif.date).toLocaleDateString(
                      "bn-BD",
                      { day: "numeric", month: "long" },
                    )}
                  </span>
                  <span className="px-2.5 py-1 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 rounded-lg">
                    {latestAdvanceNotif.type}
                  </span>
                </div>
              </div>
              
              <motion.button 
                 onClick={() => setLatestAdvanceNotif(null)}
                 whileHover={{ scale: 1.02 }}
                 whileTap={{ scale: 0.98 }}
                 className="w-full mt-6 py-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg shadow-indigo-200 dark:shadow-none transition-colors"
              >
                 ঠিক আছে
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}

      {/* BIOMETRIC PROMPT MODAL */}
      {showBiometricPrompt && (
        <motion.div 
           initial={{ opacity: 0 }} 
           animate={{ opacity: 1 }} 
           exit={{ opacity: 0 }} 
           className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md"
        >
          <motion.div 
             initial={{ scale: 0.9, y: 20, opacity: 0 }} 
             animate={{ scale: 1, y: 0, opacity: 1 }} 
             transition={{ type: "spring", damping: 25, stiffness: 300 }} 
             className="bg-white dark:bg-gray-900 w-full max-w-sm rounded-[2.5rem] shadow-2xl overflow-hidden relative border border-white/20 dark:border-gray-700/50"
          >
            <div className="absolute top-0 inset-x-0 h-40 bg-gradient-to-b from-emerald-500/20 to-transparent pointer-events-none" />
            
            <button
              onClick={() => setShowBiometricPrompt(false)}
              className="absolute top-5 right-5 p-2 bg-gray-100/50 dark:bg-gray-800/50 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors z-10 backdrop-blur-sm"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="p-8 text-center relative z-10">
              <motion.div
                 initial={{ scale: 0, rotate: -45 }} 
                 animate={{ scale: 1, rotate: 0 }} 
                 transition={{ type: "spring", delay: 0.2, bounce: 0.5 }} 
                 className="w-20 h-20 bg-gradient-to-br from-emerald-500 to-teal-600 rounded-[1.5rem] flex items-center justify-center mx-auto mb-6 shadow-lg shadow-emerald-500/30 rotate-3"
              >
                <Fingerprint className="w-10 h-10 text-white" />
              </motion.div>
              
              <h2 className="text-2xl font-black text-gray-900 dark:text-white mb-2">
                Biometric Login
              </h2>
              <p className="text-gray-500 dark:text-gray-400 text-sm font-medium mb-8">
                Biometric Unlock System Active করুন। ফিঙ্গারপ্রিন্ট বা ফেস আইডি দিয়ে সহজে লগইন করতে পারবেন।
              </p>
              
              <div className="flex flex-col gap-3">
                 <motion.button 
                    onClick={handleEnableBiometrics}
                    whileHover={{ scale: 1.02 }} 
                    whileTap={{ scale: 0.98 }} 
                    className="w-full py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-lg shadow-emerald-200 dark:shadow-none transition-colors flex items-center justify-center gap-2"
                 >
                    <Fingerprint className="w-5 h-5" />
                    Active করুন
                 </motion.button>
                 <button 
                    onClick={() => setShowBiometricPrompt(false)}
                    className="w-full py-4 rounded-2xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-bold transition-colors"
                 >
                    পরে (Skip)
                 </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}

      {/* Staff WhatsApp Financial Summary Modal */}
      {isWhatsappSummaryModalOpen && whatsappSummaryStaff && (
        <StaffWhatsAppSummaryModal
          isOpen={isWhatsappSummaryModalOpen}
          onClose={() => {
            setIsWhatsappSummaryModalOpen(false);
            setWhatsappSummaryStaff(null);
          }}
          staff={whatsappSummaryStaff}
          expenses={expenses}
          advances={advances}
          currentUser={currentUser}
          onUpdateStaffPhone={(staffId, newPhone) => {
            updateStaffList((prev: Staff[]) => {
              return prev.map((s) => (s.id === staffId ? { ...s, mobile: newPhone, updatedAt: new Date().toISOString() } : s));
            });
            setProfileForm((prev) => ({ ...prev, mobile: newPhone }));
            if (whatsappSummaryStaff && whatsappSummaryStaff.id === staffId) {
              setWhatsappSummaryStaff((prev) => (prev ? { ...prev, mobile: newPhone } : null));
            }
          }}
        />
      )}

      {/* Daily 8:00 PM Bill Submission Reminder Glassmorphism Dialog (3 Compact Action Buttons) */}
      {billReminderBanner && (
        <BillReminderGlassBanner
          title={billReminderBanner.title}
          message={billReminderBanner.message}
          canSnooze={billReminderBanner.reminderCount < billReminderBanner.maxReminders}
          reminderCount={billReminderBanner.reminderCount}
          maxReminders={billReminderBanner.maxReminders}
          onBillNow={() => {
            setBillReminderBanner(null);
            sendReminderActionToServer("NOW_OPENED");
            setActiveTab("expenses");
            setBillEntryOpenTrigger((prev) => prev + 1);
          }}
          onSnooze10m={() => {
            setBillReminderBanner(null);
            sendReminderActionToServer("SNOOZE_10M");
          }}
          onNoBillToday={() => {
            setBillReminderBanner(null);
            sendReminderActionToServer("NO_BILL_TODAY");
          }}
          onDismiss={() => setBillReminderBanner(null)}
        />
      )}

      {/* PWA Automatic Update Notification Prompt */}
      <PWAUpdatePrompt />

    </div>
  );
};

export default App;
