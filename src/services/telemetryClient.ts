import Pusher from 'pusher-js';
import {
  BiomechanicalState,
  BiometricLogEntry,
  DeviceErgonomicMode,
  FaceSignatureDescriptor,
  PersonalBaseline,
  SupportedLanguage,
  UserActivityEntry,
  UserRole,
} from '../types/ergosense.ts';
import { DEFAULT_PERSONAL_BASELINE, PostureIssueCategory } from '../lib/movement-engine.ts';
import {
  computeLiveErgoScore,
  createEmptyDailyWorkSession,
  DailyWorkSession,
  getLocalDateKey,
  mergeDailyWorkSessions,
  normalizeDailyWorkSession,
} from '../lib/live-ergo-metrics.ts';
import {
  ADMIN_PROFILE_ID,
  mergeUserActivityLogs,
  resolveProfileRole,
} from '../lib/role-access.ts';
import type {
  AdminUserDetail,
  AdminUserSummary,
} from '../lib/admin-export.ts';

export type {
  AdminUserDetail,
  AdminUserSummary,
  BiometricLogEntry,
  DailyWorkSession,
  DeviceErgonomicMode,
  UserActivityEntry,
  UserRole,
};

export type PersonaPresetId =
  | 'students_developers'
  | 'corporate_office'
  | 'competitive_gamers'
  | 'commuters_drivers'
  | 'senior_citizens'
  | 'lab_factory_workers';

export interface PersonaPreset {
  id: PersonaPresetId;
  label: string;
  subtitle: string;
  dailyWorkTargetMins: number;
  eyeComfortIntervalMins: number;
  neckThresholdDeg: number;
  shoulderThresholdDeg: number;
  audioOnlyImu?: boolean;
  swayMonitoring?: boolean;
}

export const PERSONA_PRESETS: PersonaPreset[] = [
  {
    id: 'students_developers',
    label: 'Students & Developers',
    subtitle: '8h deep-work target · 25m eye comfort cadence · 15° cervical limit',
    dailyWorkTargetMins: 480,
    eyeComfortIntervalMins: 25,
    neckThresholdDeg: 15,
    shoulderThresholdDeg: 4,
  },
  {
    id: 'corporate_office',
    label: 'Corporate Office',
    subtitle: '8h desk shift · 30m posture check · balanced monitor ergonomics',
    dailyWorkTargetMins: 480,
    eyeComfortIntervalMins: 30,
    neckThresholdDeg: 15,
    shoulderThresholdDeg: 3.5,
  },
  {
    id: 'competitive_gamers',
    label: 'Competitive Gamers',
    subtitle: '6h high-focus block · 45m wrist & neck reset · 18° forward tolerance',
    dailyWorkTargetMins: 360,
    eyeComfortIntervalMins: 45,
    neckThresholdDeg: 18,
    shoulderThresholdDeg: 4.5,
  },
  {
    id: 'commuters_drivers',
    label: 'Commuters & Drivers [Audio-Only IMU]',
    subtitle: '4h transit focus · hands-free voice alerts · pitch/roll fusion',
    dailyWorkTargetMins: 240,
    eyeComfortIntervalMins: 60,
    neckThresholdDeg: 16,
    shoulderThresholdDeg: 4,
    audioOnlyImu: true,
  },
  {
    id: 'senior_citizens',
    label: 'Senior Citizens [Mediolateral Sway]',
    subtitle: '4h gentle mobility · 20m break rhythm · balance sway alerts',
    dailyWorkTargetMins: 240,
    eyeComfortIntervalMins: 20,
    neckThresholdDeg: 14,
    shoulderThresholdDeg: 3.5,
    swayMonitoring: true,
  },
  {
    id: 'lab_factory_workers',
    label: 'Lab / Factory Workers',
    subtitle: '8h standing/bench shift · 30m overhead arm recovery cadence',
    dailyWorkTargetMins: 480,
    eyeComfortIntervalMins: 30,
    neckThresholdDeg: 16,
    shoulderThresholdDeg: 4,
  },
];

export interface UserAccountProfile {
  userId: string;
  displayName: string;
  email: string;
  role?: UserRole;
  persona: PersonaPresetId | string;
  createdAt: string;
  baseline?: PersonalBaseline | null;
  faceSignature?: FaceSignatureDescriptor | null;
}

export interface LiveTelemetry {
  id: string;
  userId: string;
  deviceId: string;
  persona: string;
  ergoScore: number;
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  zScore: number;
  fsmState: BiomechanicalState;
  deviceTilt: { pitch: number; roll: number };
  ambientLight: number;
  proximity: number;
  blinkRate: number;
  fatigueIndex: number;
  activeWorkMinutes: number;
  status: 'optimal' | 'attention' | 'severe';
  alertMessage: string;
  timestamp: string;
  thetaCvDeg?: number;
  latencyMs?: number;
  deviationRatio?: number;
  hipsVisible?: boolean;
}

export interface PostureScreenshotRecord {
  id: string;
  userId: string;
  userName: string;
  deviceId: string;
  capturedAtIso: string;
  displayDate: string;
  displayTime: string;
  issueType: Exclude<PostureIssueCategory, 'Optimal'>;
  severity: 'attention' | 'severe';
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  viewingDistanceCm: number;
  ergoScore: number;
  correctionGuidance: string;
  imageDataUrl: string;
  source: 'auto' | 'manual';
  timestamp: string;
}

export interface FleetStation {
  deskId: string;
  occupantLabel: string;
  zoneName: string;
  occupied: boolean;
  ergoScore: number;
  neckFlexion: number;
  shoulderTilt: number;
  fsmState: BiomechanicalState;
  cameraStreamId: string;
  lastUpdated: string;
}

export interface ViolationClip {
  id: string;
  userId?: string;
  title: string;
  startTimeSec: number;
  endTimeSec: number;
  durationSec: number;
  peakNeckDeg: number;
  peakShoulderDeg: number;
  zScore: number;
  blobUrl: string;
  thumbnailDataUrl?: string;
  createdAt: string;
  source: 'live' | 'audit';
}

export interface TrendBucket {
  label: string;
  ergoScore: number;
  neckFlexion: number;
  shoulderTilt: number;
  count: number;
  isToday?: boolean;
}

export interface TelemetryHistoryResponse {
  latest: LiveTelemetry;
  trend: TrendBucket[];
  records: LiveTelemetry[];
  source: 'mongodb' | 'local-cache';
}

export interface SystemHealthSnapshot {
  status: string;
  mongodbConnected: boolean;
  pusherConfigured: boolean;
  pusherLastError: string | null;
  activeStreams: number;
  registeredUsers: number;
  timestamp: string;
}

export interface UserPreferences {
  userId: string;
  displayName: string;
  email: string;
  language: SupportedLanguage;
  voiceAlertsEnabled: boolean;
  autoSwitchOnFaceMatch?: boolean;
  persona: PersonaPresetId;
  dailyMovementGoalMins: number;
  dailyWorkTargetMins: number;
  eyeComfortIntervalMins: number;
  neckThresholdDeg: number;
  shoulderThresholdDeg: number;
  quietHoursEnabled: boolean;
  backgroundGuardian: boolean;
  autoStartOnLaunch?: boolean;
  autoPopOnTabSwitch?: boolean;
  cameraWasEnabled?: boolean;
  biometricLogEnabled?: boolean;
  biometricLogUserSet?: boolean;
  ergonomicMode?: DeviceErgonomicMode;
  baseline: {
    neckFlexion: number;
    shoulderTilt: number;
    torsoLean: number;
    calibratedAt: string | null;
  };
  personalBaseline: PersonalBaseline;
  faceSignature?: FaceSignatureDescriptor | null;
}

export interface WorkDistribution {
  optimalMins: number;
  moderateMins: number;
  highRiskMins: number;
  optimalSec?: number;
  moderateSec?: number;
  highRiskSec?: number;
  dateKey?: string;
  updatedAt?: string;
}

const PUSHER_KEY =
  import.meta.env.VITE_PUSHER_APP_KEY ||
  import.meta.env.VITE_PUSHER_KEY ||
  'a7b087c2dae686cf8e5a';
const PUSHER_CLUSTER = import.meta.env.VITE_PUSHER_CLUSTER || 'ap2';

const ACTIVE_USER_KEY = 'ergosense_active_user_id_v1';
const PROFILES_STORAGE_KEY = 'ergosense_user_profiles_v1';
const LEGACY_QUEUE_KEY = 'ergosense_offline_queue_v1';
const LEGACY_PREFS_KEY = 'ergosense_user_prefs_v2';
const LAST_REGULAR_USER_KEY = 'ergosense_last_regular_user_v1';

// Admin session token lives strictly in JS memory (never written to localStorage/sessionStorage)
let inMemoryAdminSessionToken: string | null = null;

export const ADMIN_ACCOUNT_PROFILE: UserAccountProfile = {
  userId: ADMIN_PROFILE_ID,
  displayName: 'ErgoSense Admin',
  email: 'admin@ergosense.ai',
  role: 'admin',
  persona: 'corporate_office',
  createdAt: new Date(Date.now() - 45 * 86400000).toISOString(),
};

export const DEFAULT_USER_PROFILES: UserAccountProfile[] = [
  {
    userId: 'usr_ergo_01',
    displayName: 'Aum Patel',
    email: 'aum.patel@ergosense.ai',
    role: 'user',
    persona: 'students_developers',
    createdAt: new Date(Date.now() - 30 * 86400000).toISOString(),
  },
  {
    userId: 'usr_ergo_02',
    displayName: 'Alex Morgan',
    email: 'alex.morgan@ergosense.ai',
    role: 'user',
    persona: 'corporate_office',
    createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
  },
];

export function loadAdminSessionToken(): string | null {
  return inMemoryAdminSessionToken;
}

export function saveAdminSessionToken(token: string) {
  const cleaned = typeof token === 'string' ? token.trim() : '';
  inMemoryAdminSessionToken = cleaned || null;
}

export function clearAdminSessionToken() {
  inMemoryAdminSessionToken = null;
}

export function loadLastRegularUserId(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'usr_ergo_01';
    const raw = window.localStorage.getItem(LAST_REGULAR_USER_KEY);
    if (raw && raw.trim() && raw.trim() !== ADMIN_PROFILE_ID) {
      return raw.trim();
    }
  } catch {
    // ignore
  }
  return 'usr_ergo_01';
}

export function saveLastRegularUserId(userId: string) {
  if (!userId || userId === ADMIN_PROFILE_ID) return;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(LAST_REGULAR_USER_KEY, userId);
  } catch {
    // ignore
  }
}

export function getAdminAuthHeaders(tokenOverride?: string | null): Record<string, string> {
  const token = tokenOverride ?? loadAdminSessionToken();
  if (!token) return {};
  return {
    'X-Ergo-Role': 'admin',
    'X-Ergo-Admin-Token': token,
  };
}

export async function authenticateAdminPin(
  pin: string
): Promise<{ ok: boolean; token?: string; adminProfile?: UserAccountProfile; message?: string }> {
  const trimmed = pin.trim();
  if (!trimmed) {
    return { ok: false, message: 'PIN is required.' };
  }

  try {
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: trimmed }),
    });
    const json = await res.json();
    if (res.ok && json?.success && json?.data?.token) {
      saveAdminSessionToken(json.data.token);
      return {
        ok: true,
        token: json.data.token,
        adminProfile: json.data.adminProfile || ADMIN_ACCOUNT_PROFILE,
      };
    }
    return {
      ok: false,
      message: json?.message || 'Invalid administrator PIN.',
    };
  } catch {
    return {
      ok: false,
      message: 'Unable to reach server for administrator authentication.',
    };
  }
}

export async function logoutAdminSession(token?: string | null): Promise<void> {
  const resolved = token ?? loadAdminSessionToken();
  clearAdminSessionToken();
  if (!resolved) return;
  try {
    await fetch('/api/admin/logout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAdminAuthHeaders(resolved),
      },
      body: JSON.stringify({ token: resolved }),
    });
  } catch {
    // ignore offline logout
  }
}

// -------------------------------------------------------------
// Per-User Activity Storage & API Sync (Strict userId Isolation)
// -------------------------------------------------------------
function userActivityStorageKey(userId: string): string {
  return `ergosense_activity_v1_${userId}`;
}

export function loadUserActivityLogs(userId: string): UserActivityEntry[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(userActivityStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return mergeUserActivityLogs(userId, parsed as UserActivityEntry[], []);
  } catch {
    return [];
  }
}

export function saveUserActivityLogs(userId: string, entries: UserActivityEntry[]) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const isolated = mergeUserActivityLogs(userId, entries, []);
    window.localStorage.setItem(userActivityStorageKey(userId), JSON.stringify(isolated));
  } catch {
    // ignore storage quota issues
  }
}

export function clearUserActivityLogs(userId: string) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(userActivityStorageKey(userId));
  } catch {
    // ignore
  }
}

export async function fetchUserActivityLogs(
  userId: string,
  limit: number = 150
): Promise<UserActivityEntry[]> {
  const local = loadUserActivityLogs(userId);
  try {
    const res = await fetch(
      `/api/activities?userId=${encodeURIComponent(userId)}&limit=${limit}`
    );
    if (!res.ok) return local;
    const json = await res.json();
    if (!json?.success || !Array.isArray(json.data)) return local;
    const merged = mergeUserActivityLogs(userId, json.data as UserActivityEntry[], local);
    saveUserActivityLogs(userId, merged);
    return merged;
  } catch {
    return local;
  }
}

export async function postUserActivityLog(
  entry: UserActivityEntry
): Promise<UserActivityEntry> {
  const local = loadUserActivityLogs(entry.userId);
  const next = mergeUserActivityLogs(entry.userId, [entry], local);
  saveUserActivityLogs(entry.userId, next);

  try {
    const res = await fetch('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.success && json?.data) {
        return json.data as UserActivityEntry;
      }
    }
  } catch {
    // Offline-first: local storage already persisted cleanly
  }
  return entry;
}

export function createDefaultTelemetryForUser(userId: string = 'usr_ergo_01'): LiveTelemetry {
  const neckFlexion = 10.4;
  const shoulderTilt = 1.1;
  const torsoLean = 3.2;
  const proximity = 55;
  const blinkRate = 18;
  const fatigueIndex = 18;
  const computed = computeLiveErgoScore({
    neckFlexion,
    shoulderTilt,
    torsoLean,
    viewingDistanceCm: proximity,
    blinkRate,
    fatigueIndex,
    activeWorkMinutes: 0,
    fsmState: 'OPTIMAL',
  });

  return {
    id: `init_live_${userId}`,
    userId,
    deviceId: `edge-${userId}`,
    persona: 'students_developers',
    ergoScore: computed.ergoScore,
    neckFlexion,
    shoulderTilt,
    torsoLean,
    zScore: 0.35,
    fsmState: 'OPTIMAL',
    deviceTilt: { pitch: 14, roll: 1 },
    ambientLight: 66,
    proximity,
    blinkRate,
    fatigueIndex,
    activeWorkMinutes: 0,
    status: computed.status,
    alertMessage: '',
    timestamp: new Date().toISOString(),
    thetaCvDeg: neckFlexion,
    latencyMs: 21,
    deviationRatio: 0,
    hipsVisible: false,
  };
}

export const DEFAULT_TELEMETRY: LiveTelemetry = createDefaultTelemetryForUser('usr_ergo_01');

export function createDefaultPrefsForUser(profile?: Partial<UserAccountProfile>): UserPreferences {
  const userId = profile?.userId || 'usr_ergo_01';
  return {
    userId,
    displayName: profile?.displayName || 'Aum Patel',
    email: profile?.email || `${userId}@ergosense.ai`,
    language: 'en',
    voiceAlertsEnabled: false,
    autoSwitchOnFaceMatch: false,
    persona: (profile?.persona as PersonaPresetId) || 'students_developers',
    dailyMovementGoalMins: 45,
    dailyWorkTargetMins: 480,
    eyeComfortIntervalMins: 25,
    neckThresholdDeg: 15,
    shoulderThresholdDeg: 4,
    quietHoursEnabled: false,
    backgroundGuardian: true,
    autoStartOnLaunch: true,
    autoPopOnTabSwitch: true,
    cameraWasEnabled: false,
    biometricLogEnabled: true,
    biometricLogUserSet: false,
    ergonomicMode: 'auto',
    baseline: {
      neckFlexion: 11.5,
      shoulderTilt: 0.5,
      torsoLean: 4.0,
      calibratedAt: null,
    },
    personalBaseline: {
      ...DEFAULT_PERSONAL_BASELINE,
      cervicalFlexion: { ...DEFAULT_PERSONAL_BASELINE.cervicalFlexion },
      torsoInclination: { ...DEFAULT_PERSONAL_BASELINE.torsoInclination },
      shoulderAsymmetry: { ...DEFAULT_PERSONAL_BASELINE.shoulderAsymmetry },
    },
    faceSignature: profile?.faceSignature ?? null,
  };
}

export const DEFAULT_PREFS: UserPreferences = createDefaultPrefsForUser(DEFAULT_USER_PROFILES[0]);

export function loadActiveUserId(): string {
  try {
    const saved = localStorage.getItem(ACTIVE_USER_KEY);
    if (saved && saved.trim()) {
      const id = saved.trim();
      if (id === ADMIN_PROFILE_ID && !loadAdminSessionToken()) {
        return loadLastRegularUserId();
      }
      return id;
    }
  } catch {
    // ignore
  }
  return 'usr_ergo_01';
}

export function saveActiveUserId(userId: string) {
  if (!userId || userId === ADMIN_PROFILE_ID) return;
  try {
    localStorage.setItem(ACTIVE_USER_KEY, userId);
  } catch {
    // ignore
  }
}

export function loadCachedProfiles(): UserAccountProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return DEFAULT_USER_PROFILES;
}

export function saveCachedProfiles(profiles: UserAccountProfile[]) {
  try {
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore
  }
}

export function loadUserPreferences(
  userId: string = 'usr_ergo_01',
  profile?: Partial<UserAccountProfile>
): UserPreferences {
  const scopedKey = `ergosense_user_prefs_v3_${userId}`;
  const defaults = createDefaultPrefsForUser({ userId, ...profile });
  try {
    const raw = localStorage.getItem(scopedKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      const resolvedBiometricEnabled =
        parsed.biometricLogUserSet === true ? Boolean(parsed.biometricLogEnabled) : true;
      return {
        ...defaults,
        ...parsed,
        userId,
        autoStartOnLaunch:
          typeof parsed.autoStartOnLaunch === 'boolean' ? parsed.autoStartOnLaunch : true,
        autoPopOnTabSwitch:
          typeof parsed.autoPopOnTabSwitch === 'boolean' ? parsed.autoPopOnTabSwitch : true,
        cameraWasEnabled: Boolean(parsed.cameraWasEnabled),
        biometricLogEnabled: resolvedBiometricEnabled,
        baseline: { ...defaults.baseline, ...(parsed.baseline || {}) },
        personalBaseline: {
          ...defaults.personalBaseline,
          ...(parsed.personalBaseline || (profile?.baseline ?? {})),
        },
        faceSignature: parsed.faceSignature ?? profile?.faceSignature ?? null,
      };
    }

    if (profile?.baseline || profile?.faceSignature) {
      return {
        ...defaults,
        personalBaseline: {
          ...defaults.personalBaseline,
          ...(profile.baseline || {}),
        },
        faceSignature: profile.faceSignature ?? null,
      };
    }

    // Preserve pre-existing default user preferences non-destructively
    if (userId === 'usr_ergo_01') {
      const legacy = localStorage.getItem(LEGACY_PREFS_KEY);
      if (legacy) {
        const parsed = JSON.parse(legacy);
        const migrated: UserPreferences = {
          ...defaults,
          ...parsed,
          userId: 'usr_ergo_01',
          biometricLogEnabled:
            parsed.biometricLogUserSet === true ? Boolean(parsed.biometricLogEnabled) : true,
          baseline: { ...defaults.baseline, ...(parsed.baseline || {}) },
          personalBaseline: { ...defaults.personalBaseline, ...(parsed.personalBaseline || {}) },
        };
        localStorage.setItem(scopedKey, JSON.stringify(migrated));
        return migrated;
      }
    }
  } catch {
    // ignore
  }
  return defaults;
}

export function saveUserPreferences(userId: string, prefs: UserPreferences) {
  try {
    localStorage.setItem(`ergosense_user_prefs_v3_${userId}`, JSON.stringify({ ...prefs, userId }));
  } catch {
    // ignore
  }
}

export function loadLatestTelemetryForUser(userId: string): LiveTelemetry {
  try {
    const raw = localStorage.getItem(`ergosense_latest_telemetry_v1_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.userId === userId) {
        return { ...createDefaultTelemetryForUser(userId), ...parsed, userId };
      }
    }
  } catch {
    // ignore
  }
  return createDefaultTelemetryForUser(userId);
}

export function saveLatestTelemetryForUser(userId: string, telemetry: LiveTelemetry) {
  try {
    if (telemetry.userId && telemetry.userId !== userId) return;
    localStorage.setItem(
      `ergosense_latest_telemetry_v1_${userId}`,
      JSON.stringify({ ...telemetry, userId })
    );
  } catch {
    // ignore
  }
}

function workSessionsStorageKey(userId: string): string {
  return `ergosense_work_sessions_v2_${userId}`;
}

export function loadWorkSessionHistory(userId: string): Record<string, DailyWorkSession> {
  try {
    const raw = localStorage.getItem(workSessionsStorageKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const out: Record<string, DailyWorkSession> = {};
        for (const [dateKey, val] of Object.entries(parsed)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && val && typeof val === 'object') {
            out[dateKey] = normalizeDailyWorkSession(val as Partial<DailyWorkSession>, userId, dateKey);
          }
        }
        return out;
      }
    }
  } catch {
    // ignore
  }
  return {};
}

export function loadDailyWorkSession(
  userId: string,
  dateKey: string = getLocalDateKey()
): DailyWorkSession {
  const history = loadWorkSessionHistory(userId);
  return history[dateKey] || createEmptyDailyWorkSession(userId, dateKey);
}

export function saveDailyWorkSession(userId: string, session: DailyWorkSession) {
  try {
    const history = loadWorkSessionHistory(userId);
    const existing = history[session.dateKey];
    const normalized = normalizeDailyWorkSession(session, userId, session.dateKey);
    history[session.dateKey] = existing
      ? mergeDailyWorkSessions(existing, normalized)
      : normalized;

    // Keep up to 90 most recent calendar dates per user without deleting recent history
    const sortedKeys = Object.keys(history).sort((a, b) => b.localeCompare(a)).slice(0, 90);
    const trimmed: Record<string, DailyWorkSession> = {};
    for (const k of sortedKeys) {
      trimmed[k] = history[k];
    }
    localStorage.setItem(workSessionsStorageKey(userId), JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}

export function loadWorkDistribution(userId: string): WorkDistribution {
  const today = loadDailyWorkSession(userId, getLocalDateKey());
  return {
    optimalMins: today.optimalMins,
    moderateMins: today.moderateMins,
    highRiskMins: today.highRiskMins,
    optimalSec: today.optimalSec,
    moderateSec: today.moderateSec,
    highRiskSec: today.highRiskSec,
    dateKey: today.dateKey,
    updatedAt: today.updatedAt,
  };
}

export function saveWorkDistribution(userId: string, dist: WorkDistribution) {
  const dateKey = dist.dateKey || getLocalDateKey();
  saveDailyWorkSession(userId, normalizeDailyWorkSession(dist, userId, dateKey));
}

export function getQueuedRecords(userId: string = 'usr_ergo_01'): Partial<LiveTelemetry>[] {
  const key = `ergosense_offline_queue_v2_${userId}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);

    if (userId === 'usr_ergo_01') {
      const legacy = localStorage.getItem(LEGACY_QUEUE_KEY);
      if (legacy) {
        localStorage.setItem(key, legacy);
        return JSON.parse(legacy);
      }
      const seeded: Partial<LiveTelemetry>[] = Array.from({ length: 18 }, (_, idx) => ({
        userId: 'usr_ergo_01',
        ergoScore: 80 + (idx % 12),
        neckFlexion: Number((10.5 + (idx % 5) * 0.9).toFixed(1)),
        shoulderTilt: Number((0.9 + (idx % 4) * 0.4).toFixed(1)),
        torsoLean: Number((3.4 + (idx % 4) * 0.4).toFixed(1)),
        zScore: Number((0.35 + (idx % 4) * 0.2).toFixed(2)),
        fsmState: idx % 7 === 0 ? 'TRANSIENT_SHIFT' : 'OPTIMAL',
        deviceTilt: { pitch: 14, roll: 2 },
        ambientLight: 62 + (idx % 12),
        proximity: 54,
        timestamp: new Date(Date.now() - (18 - idx) * 60000).toISOString(),
      }));
      localStorage.setItem(key, JSON.stringify(seeded));
      return seeded;
    }
  } catch {
    // ignore
  }
  return [];
}

export function setQueuedRecords(userId: string, records: Partial<LiveTelemetry>[]) {
  try {
    localStorage.setItem(`ergosense_offline_queue_v2_${userId}`, JSON.stringify(records));
  } catch {
    // ignore
  }
}

export function loadUserScreenshots(userId: string): PostureScreenshotRecord[] {
  try {
    const raw = localStorage.getItem(`ergosense_screenshots_v1_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((s) => s.userId === userId);
    }
  } catch {
    // ignore
  }
  return [];
}

export function setUserScreenshots(userId: string, records: PostureScreenshotRecord[]) {
  try {
    // Keep up to 40 local cached images cleanly inside localStorage quota while preserving backend history
    const trimmed = records.filter((r) => r.userId === userId).slice(0, 40);
    localStorage.setItem(`ergosense_screenshots_v1_${userId}`, JSON.stringify(trimmed));
  } catch {
    try {
      const trimmed = records.filter((r) => r.userId === userId).slice(0, 15);
      localStorage.setItem(`ergosense_screenshots_v1_${userId}`, JSON.stringify(trimmed));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function loadUserBiometricLogs(userId: string): BiometricLogEntry[] {
  try {
    const raw = localStorage.getItem(`ergosense_biometric_logs_v1_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((entry) => entry && entry.userId === userId);
      }
    }
  } catch {
    // ignore
  }
  return [];
}

export function saveUserBiometricLogs(userId: string, entries: BiometricLogEntry[]) {
  try {
    const isolated = entries.filter((e) => e.userId === userId).slice(0, 250);
    localStorage.setItem(`ergosense_biometric_logs_v1_${userId}`, JSON.stringify(isolated));
  } catch {
    try {
      const trimmed = entries.filter((e) => e.userId === userId).slice(0, 100);
      localStorage.setItem(`ergosense_biometric_logs_v1_${userId}`, JSON.stringify(trimmed));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function clearUserBiometricLogs(userId: string) {
  try {
    localStorage.removeItem(`ergosense_biometric_logs_v1_${userId}`);
  } catch {
    // ignore
  }
}

export function clearLocalUserData(userId: string) {
  try {
    localStorage.removeItem(`ergosense_offline_queue_v2_${userId}`);
    localStorage.removeItem(`ergosense_user_prefs_v3_${userId}`);
    localStorage.removeItem(`ergosense_screenshots_v1_${userId}`);
    localStorage.removeItem(`ergosense_work_dist_v1_${userId}`);
    localStorage.removeItem(`ergosense_work_sessions_v2_${userId}`);
    localStorage.removeItem(`ergosense_latest_telemetry_v1_${userId}`);
    localStorage.removeItem(`ergosense_biometric_logs_v1_${userId}`);
  } catch {
    // ignore
  }
}

export async function fetchUserProfiles(): Promise<UserAccountProfile[]> {
  const res = await fetch('/api/users');
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to fetch profiles');
  return json.data;
}

export async function createUserProfile(payload: {
  displayName: string;
  email?: string;
  persona?: PersonaPresetId;
  faceSignature?: FaceSignatureDescriptor | null;
}): Promise<UserAccountProfile> {
  const res = await fetch('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to create profile');
  return json.data;
}

export async function updateUserBaselineOnServer(
  userId: string,
  baseline: PersonalBaseline
): Promise<UserAccountProfile> {
  const res = await fetch(`/api/users/${encodeURIComponent(userId)}/baseline`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseline }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to save user calibration');
  return json.data;
}

export async function updateUserFaceSignatureOnServer(
  userId: string,
  faceSignature: FaceSignatureDescriptor
): Promise<UserAccountProfile> {
  const res = await fetch(`/api/users/${encodeURIComponent(userId)}/face-signature`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ faceSignature }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to save face signature');
  return json.data;
}

const telemetryHistoryMemoryCache = new Map<string, TelemetryHistoryResponse>();

function buildLocalTelemetryHistoryFallback(
  days: 1 | 7 | 30,
  userId: string
): TelemetryHistoryResponse {
  const latest = loadLatestTelemetryForUser(userId);
  const biometricLogs = loadUserBiometricLogs(userId);
  const queued = getQueuedRecords(userId);

  const recordsMap = new Map<string, LiveTelemetry>();
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;

  const pushRecord = (rec: LiveTelemetry) => {
    const ts = Date.parse(rec.timestamp);
    if (Number.isFinite(ts) && ts < cutoffMs) return;
    recordsMap.set(rec.id || `${rec.timestamp}_${rec.ergoScore}`, rec);
  };

  for (const log of biometricLogs) {
    pushRecord({
      ...latest,
      id: log.id,
      userId,
      ergoScore: log.ergoScore,
      neckFlexion: log.neckFlexion,
      shoulderTilt: log.shoulderTilt,
      torsoLean: log.torsoLean,
      proximity: log.viewingDistanceCm,
      deviceTilt: { pitch: log.devicePitchDeg, roll: log.deviceRollDeg },
      fsmState: log.fsmState,
      status: log.status,
      alertMessage: log.guidance,
      timestamp: log.timestamp,
    });
  }

  for (const item of queued) {
    if (item.userId && item.userId !== userId) continue;
    pushRecord({
      ...latest,
      ...item,
      id: item.id || `queued_${item.timestamp || Date.now()}`,
      userId,
      timestamp: item.timestamp || new Date().toISOString(),
    });
  }

  pushRecord(latest);

  const records = Array.from(recordsMap.values()).sort(
    (a, b) => (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0)
  );

  const bucketMap = new Map<
    string,
    { label: string; scoreSum: number; neckSum: number; shoulderSum: number; count: number; isToday: boolean }
  >();
  const todayKey = getLocalDateKey();

  for (const rec of records) {
    const d = new Date(rec.timestamp);
    const valid = Number.isFinite(d.getTime()) ? d : new Date();
    const recDateKey = getLocalDateKey(valid);
    const bucketKey =
      days === 1
        ? `${recDateKey}_${String(valid.getHours()).padStart(2, '0')}`
        : recDateKey;
    const label =
      days === 1
        ? `${String(valid.getHours()).padStart(2, '0')}:00`
        : valid.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const existing = bucketMap.get(bucketKey);
    if (existing) {
      existing.scoreSum += rec.ergoScore;
      existing.neckSum += rec.neckFlexion;
      existing.shoulderSum += Math.abs(rec.shoulderTilt);
      existing.count += 1;
    } else {
      bucketMap.set(bucketKey, {
        label,
        scoreSum: rec.ergoScore,
        neckSum: rec.neckFlexion,
        shoulderSum: Math.abs(rec.shoulderTilt),
        count: 1,
        isToday: recDateKey === todayKey,
      });
    }
  }

  const trend: TrendBucket[] = Array.from(bucketMap.values()).map((b) => ({
    label: b.label,
    ergoScore: Math.round(b.scoreSum / b.count),
    neckFlexion: Number((b.neckSum / b.count).toFixed(1)),
    shoulderTilt: Number((b.shoulderSum / b.count).toFixed(1)),
    count: b.count,
    isToday: b.isToday,
  }));

  return {
    latest,
    trend,
    records,
    source: 'local-cache',
  };
}

export async function fetchTelemetryHistory(
  days: 1 | 7 | 30 = 7,
  userId: string = 'usr_ergo_01',
  signal?: AbortSignal
): Promise<TelemetryHistoryResponse> {
  const cacheKey = `${userId}:${days}`;
  try {
    const res = await fetch(
      `/api/telemetry?days=${days}&userId=${encodeURIComponent(userId)}`,
      signal ? { signal } : undefined
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await res.json();
    if (!json?.success || !json?.data) {
      throw new Error(json?.message || 'Failed to fetch telemetry history');
    }
    telemetryHistoryMemoryCache.set(cacheKey, json.data);
    return json.data;
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw err;
    }
    return (
      telemetryHistoryMemoryCache.get(cacheKey) ||
      buildLocalTelemetryHistoryFallback(days, userId)
    );
  }
}

export async function postTelemetryUpdate(payload: Partial<LiveTelemetry>): Promise<LiveTelemetry> {
  const res = await fetch('/api/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to post telemetry');
  return json.data;
}

export async function fetchDailyWorkSession(
  userId: string,
  dateKey: string = getLocalDateKey()
): Promise<{ today: DailyWorkSession; history: DailyWorkSession[] }> {
  const res = await fetch(
    `/api/work-sessions?userId=${encodeURIComponent(userId)}&date=${encodeURIComponent(dateKey)}`
  );
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to load work session');
  return json.data;
}

export async function postDailyWorkSession(
  session: DailyWorkSession
): Promise<DailyWorkSession> {
  const res = await fetch('/api/work-sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(session),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to persist work session');
  return json.data;
}

export async function syncQueuedRecords(
  records: Partial<LiveTelemetry>[],
  userId: string = 'usr_ergo_01'
): Promise<number> {
  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, records }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Sync failed');
  return json.data?.syncedCount ?? records.length;
}

export async function fetchUserScreenshots(userId: string): Promise<PostureScreenshotRecord[]> {
  const res = await fetch(`/api/screenshots?userId=${encodeURIComponent(userId)}`);
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to load posture screenshots');
  return json.data;
}

export async function postScreenshotCapture(
  payload: Omit<PostureScreenshotRecord, 'id' | 'timestamp'> & { id?: string }
): Promise<PostureScreenshotRecord> {
  const res = await fetch('/api/screenshots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to store screenshot capture');
  return json.data;
}

export async function deleteScreenshotCapture(id: string, userId: string): Promise<void> {
  const res = await fetch(`/api/screenshots/${encodeURIComponent(id)}?userId=${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to delete screenshot');
}

export async function fetchFleetStations(): Promise<FleetStation[]> {
  const res = await fetch('/api/fleet');
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to fetch fleet stations');
  return json.data;
}

export async function postFleetStationUpdate(payload: Partial<FleetStation>): Promise<FleetStation> {
  const res = await fetch('/api/fleet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to update fleet station');
  return json.data;
}

export async function fetchHealthStatus(): Promise<SystemHealthSnapshot> {
  const res = await fetch('/api/health');
  const json = await res.json();
  if (!json.success) throw new Error(json.message || 'Failed to check system health');
  return json.data;
}

export function subscribeToErgoSenseChannel(
  userId: string,
  onTelemetry: (data: LiveTelemetry) => void,
  onStatusChange?: (status: 'connected' | 'connecting' | 'disconnected') => void,
  onFleetUpdate?: (station: FleetStation) => void,
  onScreenshot?: (shot: PostureScreenshotRecord) => void,
  onActivity?: (activity: UserActivityEntry) => void
) {
  let disposed = false;
  onStatusChange?.('connecting');

  let pusher: Pusher | null = null;
  let channel: any = null;

  if (PUSHER_KEY) {
    try {
      pusher = new Pusher(PUSHER_KEY, {
        cluster: PUSHER_CLUSTER,
      });
      channel = pusher.subscribe('ergosense-channel');
      channel.bind('new-telemetry', (data: LiveTelemetry) => {
        if (!disposed && (!data.userId || data.userId === userId)) {
          onTelemetry(data);
        }
      });
      channel.bind('fleet-update', (station: FleetStation) => {
        if (!disposed && onFleetUpdate) onFleetUpdate(station);
      });
      channel.bind('new-screenshot', (shot: PostureScreenshotRecord) => {
        if (!disposed && onScreenshot && shot.userId === userId && shot.imageDataUrl) {
          onScreenshot(shot);
        }
      });
      channel.bind('new-activity', (act: UserActivityEntry) => {
        if (!disposed && onActivity && act?.userId === userId) {
          onActivity(act);
        }
      });
      pusher.connection.bind('connected', () => {
        if (!disposed) onStatusChange?.('connected');
      });
      pusher.connection.bind('error', () => {
        // SSE stream remains active
      });
    } catch {
      // Ignore client init errors when SSE bridge is active
    }
  }

  let eventSource: EventSource | null = null;
  try {
    eventSource = new EventSource(`/api/stream?userId=${encodeURIComponent(userId)}`);
    eventSource.addEventListener('connected', (e: MessageEvent) => {
      if (disposed) return;
      onStatusChange?.('connected');
      try {
        const parsed = JSON.parse(e.data);
        if (parsed?.latest && parsed.latest.userId === userId) {
          onTelemetry(parsed.latest);
        }
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('new-telemetry', (e: MessageEvent) => {
      if (disposed) return;
      try {
        const parsed: LiveTelemetry = JSON.parse(e.data);
        if (!parsed.userId || parsed.userId === userId) {
          onTelemetry(parsed);
        }
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('fleet-update', (e: MessageEvent) => {
      if (disposed || !onFleetUpdate) return;
      try {
        const parsed = JSON.parse(e.data);
        onFleetUpdate(parsed);
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('new-screenshot', (e: MessageEvent) => {
      if (disposed || !onScreenshot) return;
      try {
        const parsed: PostureScreenshotRecord = JSON.parse(e.data);
        if (parsed.userId === userId) {
          onScreenshot(parsed);
        }
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('new-activity', (e: MessageEvent) => {
      if (disposed || !onActivity) return;
      try {
        const parsed: UserActivityEntry = JSON.parse(e.data);
        if (parsed.userId === userId) {
          onActivity(parsed);
        }
      } catch {
        // ignore
      }
    });
    eventSource.onerror = () => {
      if (!disposed) onStatusChange?.('disconnected');
    };
  } catch {
    // ignore
  }

  return () => {
    disposed = true;
    if (channel) {
      try {
        channel.unbind_all();
        pusher?.unsubscribe('ergosense-channel');
        pusher?.disconnect();
      } catch {
        // ignore
      }
    }
    if (eventSource) {
      eventSource.close();
    }
  };
}

// -------------------------------------------------------------
// Admin Panel Non-Destructive Read-Only Helpers & Live Channel
// -------------------------------------------------------------
function readWorkHistoryFromStorageReadOnly(userId: string): DailyWorkSession[] {
  try {
    const raw = localStorage.getItem(`ergosense_work_sessions_v2_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return [];
    return Object.entries(parsed)
      .map(([dateKey, value]) =>
        normalizeDailyWorkSession(value as Partial<DailyWorkSession>, userId, dateKey)
      )
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  } catch {
    return [];
  }
}

function readPrefsFromStorageReadOnly(profile: UserAccountProfile): UserPreferences {
  const defaults = createDefaultPrefsForUser(profile);
  try {
    const raw = localStorage.getItem(`ergosense_user_prefs_v3_${profile.userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...defaults,
        ...parsed,
        userId: profile.userId,
        baseline: { ...defaults.baseline, ...(parsed.baseline || {}) },
        personalBaseline: {
          ...defaults.personalBaseline,
          ...(parsed.personalBaseline || profile.baseline || {}),
        },
        faceSignature: parsed.faceSignature ?? profile.faceSignature ?? null,
      };
    }
  } catch {
    // ignore
  }
  return defaults;
}

export function buildLocalAdminUserSummaries(
  profiles: UserAccountProfile[],
  dateKey: string = getLocalDateKey()
): AdminUserSummary[] {
  const cachedProfiles = loadCachedProfiles();
  const profileMap = new Map<string, UserAccountProfile>();
  for (const p of [...cachedProfiles, ...profiles]) {
    if (!p?.userId) continue;
    const prev = profileMap.get(p.userId);
    profileMap.set(p.userId, {
      ...prev,
      ...p,
      faceSignature: p.faceSignature ?? prev?.faceSignature ?? null,
      baseline: p.baseline ?? prev?.baseline ?? null,
    });
  }

  return Array.from(profileMap.values())
    .map((profile): AdminUserSummary => {
      const uid = profile.userId;
      const prefs = readPrefsFromStorageReadOnly(profile);
      const latestTelemetry =
        loadLatestTelemetryForUser(uid) || createDefaultTelemetryForUser(uid);
      const todayWorkSession = loadDailyWorkSession(uid, dateKey);
      const logs = loadUserBiometricLogs(uid);
      const shots = loadUserScreenshots(uid);
      const activities = loadUserActivityLogs(uid);
      const faceSig = prefs.faceSignature || profile.faceSignature || null;
      const faceEnrolled = Boolean(
        faceSig && Array.isArray(faceSig.descriptor) && faceSig.descriptor.length >= 4
      );
      const baseline = prefs.personalBaseline || profile.baseline || null;
      const latestLog = logs[0];
      const latestAct = activities[0];
      const lastActiveAt =
        latestAct?.timestamp ||
        latestLog?.timestamp ||
        latestTelemetry.timestamp ||
        todayWorkSession.updatedAt ||
        profile.createdAt;

      return {
        userId: uid,
        displayName: prefs.displayName || profile.displayName || uid,
        email: prefs.email || profile.email || `${uid}@ergosense.ai`,
        role: resolveProfileRole(profile),
        persona: prefs.persona || profile.persona || 'students_developers',
        createdAt: profile.createdAt || new Date().toISOString(),
        faceSignatureEnrolled: faceEnrolled,
        faceSampleCount: faceEnrolled ? Number(faceSig?.sampleCount ?? 1) : 0,
        faceSource: faceEnrolled ? faceSig?.source || 'facemesh' : null,
        baselineCalibrated: Boolean(baseline?.isCalibrated),
        baseline,
        latestTelemetry,
        todayWorkSession,
        telemetryCount: logs.length,
        biometricLogCount: logs.length,
        screenshotCount: shots.length,
        severeScreenshotCount: shots.filter((s) => s.severity === 'severe').length,
        activityCount: activities.length,
        lastActiveAt,
      };
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function buildLocalAdminUserDetail(
  userId: string,
  profile?: UserAccountProfile,
  dateKey: string = getLocalDateKey()
): AdminUserDetail {
  const effectiveProfile: UserAccountProfile = profile || {
    userId,
    displayName: userId,
    email: `${userId}@ergosense.ai`,
    role: resolveProfileRole(userId),
    persona: 'students_developers',
    createdAt: new Date().toISOString(),
  };
  const [summary] = buildLocalAdminUserSummaries([effectiveProfile], dateKey);
  const biometricLogs = loadUserBiometricLogs(userId);
  const screenshots = loadUserScreenshots(userId);
  const activityLogs = loadUserActivityLogs(userId);
  const workHistory = readWorkHistoryFromStorageReadOnly(userId);
  if (!workHistory.some((w) => w.dateKey === dateKey)) {
    workHistory.unshift(summary.todayWorkSession);
  }

  return {
    summary,
    telemetryHistory: summary.latestTelemetry ? [summary.latestTelemetry] : [],
    biometricLogs,
    screenshots,
    workHistory,
    activityLogs,
    personalBaseline: summary.baseline,
  };
}

export async function fetchAdminUsers(
  dateKey: string = getLocalDateKey(),
  adminToken?: string | null
): Promise<{ users: AdminUserSummary[]; generatedAt: string; source: string }> {
  const res = await fetch(`/api/admin/users?date=${encodeURIComponent(dateKey)}`, {
    headers: getAdminAuthHeaders(adminToken),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to load admin user overview');
  }
  return json.data;
}

export async function fetchAdminUserDetail(
  userId: string,
  dateKey: string = getLocalDateKey(),
  adminToken?: string | null
): Promise<Omit<AdminUserDetail, 'biometricLogs'>> {
  const res = await fetch(
    `/api/admin/users/${encodeURIComponent(userId)}?date=${encodeURIComponent(dateKey)}`,
    {
      headers: getAdminAuthHeaders(adminToken),
    }
  );
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to load user details');
  }
  return json.data;
}

export function subscribeToAdminChannel(callbacks: {
  adminToken?: string | null;
  onTelemetry?: (data: LiveTelemetry) => void;
  onScreenshot?: (shot: PostureScreenshotRecord) => void;
  onWorkSession?: (session: DailyWorkSession) => void;
  onUserUpdated?: (profile: UserAccountProfile) => void;
  onActivity?: (activity: UserActivityEntry) => void;
  onStatusChange?: (status: 'connected' | 'connecting' | 'disconnected') => void;
}) {
  let disposed = false;
  callbacks.onStatusChange?.('connecting');

  let pusher: Pusher | null = null;
  let channel: any = null;

  if (PUSHER_KEY) {
    try {
      pusher = new Pusher(PUSHER_KEY, { cluster: PUSHER_CLUSTER });
      channel = pusher.subscribe('ergosense-channel');
      channel.bind('new-telemetry', (data: LiveTelemetry) => {
        if (!disposed && data?.userId) {
          callbacks.onTelemetry?.(data);
        }
      });
      channel.bind('new-screenshot', (shot: PostureScreenshotRecord) => {
        if (!disposed && shot?.userId) {
          callbacks.onScreenshot?.(shot);
        }
      });
      channel.bind('new-activity', (act: UserActivityEntry) => {
        if (!disposed && act?.userId) {
          callbacks.onActivity?.(act);
        }
      });
      pusher.connection.bind('connected', () => {
        if (!disposed) callbacks.onStatusChange?.('connected');
      });
    } catch {
      // SSE bridge remains active
    }
  }

  let eventSource: EventSource | null = null;
  try {
    const token = callbacks.adminToken ?? loadAdminSessionToken();
    const tokenParam = token ? `&adminToken=${encodeURIComponent(token)}` : '';
    eventSource = new EventSource(`/api/stream?scope=all${tokenParam}`);
    eventSource.addEventListener('connected', () => {
      if (!disposed) callbacks.onStatusChange?.('connected');
    });
    eventSource.addEventListener('new-telemetry', (e: MessageEvent) => {
      if (disposed) return;
      try {
        const parsed: LiveTelemetry = JSON.parse(e.data);
        if (parsed?.userId) callbacks.onTelemetry?.(parsed);
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('new-screenshot', (e: MessageEvent) => {
      if (disposed) return;
      try {
        const parsed: PostureScreenshotRecord = JSON.parse(e.data);
        if (parsed?.userId) callbacks.onScreenshot?.(parsed);
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('work-session-updated', (e: MessageEvent) => {
      if (disposed) return;
      try {
        const parsed: DailyWorkSession = JSON.parse(e.data);
        if (parsed?.userId) callbacks.onWorkSession?.(parsed);
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('user-updated', (e: MessageEvent) => {
      if (disposed) return;
      try {
        const parsed: UserAccountProfile = JSON.parse(e.data);
        if (parsed?.userId) callbacks.onUserUpdated?.(parsed);
      } catch {
        // ignore
      }
    });
    eventSource.addEventListener('new-activity', (e: MessageEvent) => {
      if (disposed) return;
      try {
        const parsed: UserActivityEntry = JSON.parse(e.data);
        if (parsed?.userId) callbacks.onActivity?.(parsed);
      } catch {
        // ignore
      }
    });
    eventSource.onerror = () => {
      if (!disposed) callbacks.onStatusChange?.('disconnected');
    };
  } catch {
    // ignore
  }

  return () => {
    disposed = true;
    if (channel) {
      try {
        channel.unbind_all();
        pusher?.unsubscribe('ergosense-channel');
        pusher?.disconnect();
      } catch {
        // ignore
      }
    }
    if (eventSource) {
      eventSource.close();
    }
  };
}

