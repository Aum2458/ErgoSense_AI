import {
  PostureStatus,
  UserActivityCategory,
  UserActivityEntry,
  UserActivityType,
  UserRole,
} from '../types/ergosense.ts';

export const ADMIN_PROFILE_ID = 'admin_ergo_00';
export const DEFAULT_USER_PROFILE_ID = 'usr_ergo_01';
export const DEFAULT_ADMIN_PIN = '2458';

export interface RoleAwareProfile {
  userId: string;
  role?: UserRole;
}

/**
 * Resolves the strict role for any user profile or userId.
 * Standard profiles (including `usr_ergo_01`) always default to `'user'`.
 * Only the dedicated `admin_ergo_00` profile (or explicit `role === 'admin'`) is `'admin'`.
 */
export function resolveProfileRole(
  profileOrUserId: RoleAwareProfile | string | null | undefined
): UserRole {
  if (!profileOrUserId) return 'user';
  if (typeof profileOrUserId === 'string') {
    return profileOrUserId.trim() === ADMIN_PROFILE_ID ? 'admin' : 'user';
  }
  if (profileOrUserId.userId === ADMIN_PROFILE_ID) {
    return 'admin';
  }
  return profileOrUserId.role === 'admin' ? 'admin' : 'user';
}

/**
 * Returns true only when the active profile has `'admin'` role AND holds
 * a non-empty verified admin session token.
 */
export function isAdminSessionActive(
  activeProfile: RoleAwareProfile | null | undefined,
  adminSessionToken: string | null | undefined
): boolean {
  if (!adminSessionToken || !adminSessionToken.trim()) return false;
  return resolveProfileRole(activeProfile) === 'admin';
}

/**
 * Checks whether a route path is accessible under the current authorization state.
 */
export function canAccessRoute(path: string, isAdmin: boolean): boolean {
  const normalized = path.replace(/\/+$/, '') || '/';
  if (normalized === '/admin') {
    return isAdmin;
  }
  return true;
}

/**
 * Silently redirects unauthorized `/admin` requests to Overview (`/`).
 */
export function resolveAuthorizedRoute<T extends string>(
  path: T,
  isAdmin: boolean
): T | '/' {
  if (!canAccessRoute(path, isAdmin)) {
    return '/';
  }
  return path;
}

/**
 * Filters out dedicated admin profiles from standard user profile switchers
 * when the current session is not in Admin Mode.
 */
export function filterVisibleProfilesForRole<T extends RoleAwareProfile>(
  profiles: T[],
  isAdmin: boolean
): T[] {
  if (isAdmin) return profiles;
  return profiles.filter((p) => resolveProfileRole(p) !== 'admin');
}

/**
 * Maps a structured UserActivityType to its UI filter category.
 */
export function resolveActivityCategory(
  activityType: UserActivityType
): UserActivityCategory {
  switch (activityType) {
    case 'session_start':
    case 'session_resume':
    case 'guardian_active':
    case 'guardian_paused':
      return 'monitoring';
    case 'navigation':
      return 'navigation';
    case 'calibration_completed':
    case 'posture_deviation':
    case 'screenshot_captured':
      return 'posture';
    case 'biometric_log_toggled':
    case 'biometric_log_exported':
      return 'logs';
    case 'profile_created':
    case 'profile_switched':
    case 'admin_access':
      return 'account';
  }
}

function formatActivityDateStamp(dt: Date): {
  displayDate: string;
  displayTime: string;
} {
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  const displayDate = `${year}-${month}-${day}`;
  const displayTime = dt.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return { displayDate, displayTime };
}

export function normalizeViewingDistance(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.round(Math.min(300, Math.max(5, value)));
}

export function normalizePostureStatus(value: unknown): PostureStatus | undefined {
  if (value === 'optimal' || value === 'attention' || value === 'severe') {
    return value;
  }
  return undefined;
}

export function createUserActivityEntry(params: {
  userId: string;
  activityType: UserActivityType;
  summary: string;
  details?: string;
  viewingDistance?: number;
  postureStatus?: PostureStatus;
  timestampIso?: string;
  id?: string;
}): UserActivityEntry {
  const dt = params.timestampIso ? new Date(params.timestampIso) : new Date();
  const safeDate = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const { displayDate, displayTime } = formatActivityDateStamp(safeDate);
  const safeUserId = params.userId.trim() || DEFAULT_USER_PROFILE_ID;
  const safeViewingDistance = normalizeViewingDistance(params.viewingDistance);
  const safePostureStatus = normalizePostureStatus(params.postureStatus);

  return {
    id:
      params.id ||
      `act_${safeDate.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
    userId: safeUserId,
    activityType: params.activityType,
    category: resolveActivityCategory(params.activityType),
    summary: params.summary.trim(),
    details: params.details?.trim() || undefined,
    viewingDistance: safeViewingDistance,
    postureStatus: safePostureStatus,
    timestamp: safeDate.toISOString(),
    displayDate,
    displayTime,
  };
}

/**
 * Non-destructively merges two activity arrays strictly scoped to `userId`.
 * Deduplicates by event `id` and sorts newest-first without ever mixing users.
 */
export function mergeUserActivityLogs(
  userId: string,
  primary: UserActivityEntry[],
  secondary: UserActivityEntry[],
  maxEntries: number = 200
): UserActivityEntry[] {
  const byId = new Map<string, UserActivityEntry>();
  for (const item of [...secondary, ...primary]) {
    if (!item || item.userId !== userId || !item.id) continue;
    byId.set(item.id, item);
  }
  return Array.from(byId.values())
    .sort((a, b) => {
      const aMs = Date.parse(a.timestamp) || 0;
      const bMs = Date.parse(b.timestamp) || 0;
      return bMs - aMs;
    })
    .slice(0, maxEntries);
}

export type UserActivityQuickFilter =
  | 'all'
  | 'alerts'
  | 'navigation'
  | 'calibration'
  | 'general';

/**
 * Classifies whether an activity event represents an ergonomic alert
 * (posture deviation, screenshot capture, or attention/severe posture state)
 * versus general workspace activity.
 */
export function isAlertActivityEntry(entry: UserActivityEntry): boolean {
  if (!entry) return false;
  if (
    entry.activityType === 'posture_deviation' ||
    entry.activityType === 'screenshot_captured'
  ) {
    return true;
  }
  return entry.postureStatus === 'attention' || entry.postureStatus === 'severe';
}

export interface ActivityQuickFilterCounts {
  all: number;
  alerts: number;
  navigation: number;
  calibration: number;
  general: number;
}

/**
 * Single-pass O(n) counter for Overview activity filter chips, strictly scoped to `userId`.
 */
export function countActivityQuickFilters(
  entries: UserActivityEntry[],
  userId: string
): ActivityQuickFilterCounts {
  const counts: ActivityQuickFilterCounts = {
    all: 0,
    alerts: 0,
    navigation: 0,
    calibration: 0,
    general: 0,
  };
  for (const entry of entries) {
    if (!entry || entry.userId !== userId) continue;
    counts.all += 1;
    if (isAlertActivityEntry(entry)) {
      counts.alerts += 1;
    } else {
      counts.general += 1;
    }
    if (entry.activityType === 'navigation' || entry.category === 'navigation') {
      counts.navigation += 1;
    }
    if (entry.activityType === 'calibration_completed') {
      counts.calibration += 1;
    }
  }
  return counts;
}

/**
 * Filters activity entries strictly for `userId` by optional category, search query,
 * and quick filter ('all' | 'alerts' | 'navigation' | 'calibration' | 'general').
 */
export function filterUserActivityLogs(
  entries: UserActivityEntry[],
  userId: string,
  category: UserActivityCategory | 'all' = 'all',
  searchQuery: string = '',
  quickFilter: UserActivityQuickFilter = 'all'
): UserActivityEntry[] {
  const q = searchQuery.trim().toLowerCase();
  return entries.filter((entry) => {
    if (!entry || entry.userId !== userId) return false;
    if (category !== 'all' && entry.category !== category) return false;
    if (quickFilter === 'alerts' && !isAlertActivityEntry(entry)) return false;
    if (quickFilter === 'general' && isAlertActivityEntry(entry)) return false;
    if (
      quickFilter === 'navigation' &&
      entry.activityType !== 'navigation' &&
      entry.category !== 'navigation'
    ) {
      return false;
    }
    if (
      quickFilter === 'calibration' &&
      entry.activityType !== 'calibration_completed'
    ) {
      return false;
    }
    if (q) {
      const distStr =
        typeof entry.viewingDistance === 'number' ? `${entry.viewingDistance} cm` : '';
      const hay = `${entry.summary} ${entry.details || ''} ${entry.activityType} ${entry.postureStatus || ''} ${distStr} ${entry.displayDate} ${entry.displayTime}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
