import {
  BiometricLogEntry,
  PersonalBaseline,
  UserActivityEntry,
} from '../types/ergosense.ts';
import {
  DailyWorkSession,
  mergeDailyWorkSessions,
} from './live-ergo-metrics.ts';
import type {
  LiveTelemetry,
  PostureScreenshotRecord,
} from '../services/telemetryClient.ts';
import { escapeSafeCsvCell, safeIsoTimestamp } from './input-sanitizers.ts';

export type AdminExportScope = 'summary' | 'selected_user' | 'detailed';

export interface AdminUserSummary {
  userId: string;
  displayName: string;
  email: string;
  role: 'admin' | 'user';
  persona: string;
  createdAt: string;
  faceSignatureEnrolled: boolean;
  faceSampleCount: number;
  faceSource: string | null;
  baselineCalibrated: boolean;
  baseline: PersonalBaseline | null;
  latestTelemetry: LiveTelemetry;
  todayWorkSession: DailyWorkSession;
  telemetryCount: number;
  biometricLogCount: number;
  screenshotCount: number;
  severeScreenshotCount: number;
  activityCount?: number;
  lastActiveAt: string;
}

export interface AdminUserDetail {
  summary: AdminUserSummary;
  telemetryHistory: LiveTelemetry[];
  biometricLogs: BiometricLogEntry[];
  screenshots: PostureScreenshotRecord[];
  workHistory: DailyWorkSession[];
  activityLogs?: UserActivityEntry[];
  personalBaseline: PersonalBaseline | null;
}

function escapeCsvCell(value: unknown): string {
  return escapeSafeCsvCell(value, false);
}

function toTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Non-destructively merges server-side and client-local AdminUserSummary arrays
 * keyed strictly by `userId`. Preserves fresher telemetry, higher record counts,
 * enrolled face/baseline flags, and merged daily working hours without dropping any user.
 */
export function mergeAdminUserSummaries(
  serverUsers: AdminUserSummary[],
  localUsers: AdminUserSummary[]
): AdminUserSummary[] {
  const byId = new Map<string, AdminUserSummary>();

  for (const srv of serverUsers) {
    byId.set(srv.userId, srv);
  }

  for (const loc of localUsers) {
    const existing = byId.get(loc.userId);
    if (!existing) {
      byId.set(loc.userId, loc);
      continue;
    }

    const srvTs = toTimestampMs(existing.latestTelemetry?.timestamp);
    const locTs = toTimestampMs(loc.latestTelemetry?.timestamp);
    const srvIsInit = existing.latestTelemetry?.id?.startsWith('init_');
    const locIsInit = loc.latestTelemetry?.id?.startsWith('init_');

    const pickLocalTelemetry =
      (srvIsInit && !locIsInit) || (!locIsInit && locTs > srvTs);
    const latestTelemetry = pickLocalTelemetry
      ? loc.latestTelemetry
      : existing.latestTelemetry;

    const mergedWork =
      existing.todayWorkSession.dateKey === loc.todayWorkSession.dateKey
        ? mergeDailyWorkSessions(existing.todayWorkSession, loc.todayWorkSession)
        : existing.todayWorkSession.dateKey > loc.todayWorkSession.dateKey
        ? existing.todayWorkSession
        : loc.todayWorkSession;

    const lastActiveMs = Math.max(
      toTimestampMs(existing.lastActiveAt),
      toTimestampMs(loc.lastActiveAt),
      toTimestampMs(latestTelemetry?.timestamp)
    );

    byId.set(loc.userId, {
      userId: loc.userId,
      displayName:
        loc.displayName && loc.displayName !== loc.userId
          ? loc.displayName
          : existing.displayName,
      email: loc.email || existing.email,
      role: existing.role === 'admin' || loc.role === 'admin' ? 'admin' : 'user',
      persona: loc.persona || existing.persona,
      createdAt:
        toTimestampMs(existing.createdAt) > 0 &&
        toTimestampMs(existing.createdAt) <= toTimestampMs(loc.createdAt)
          ? existing.createdAt
          : loc.createdAt || existing.createdAt,
      faceSignatureEnrolled:
        existing.faceSignatureEnrolled || loc.faceSignatureEnrolled,
      faceSampleCount: Math.max(existing.faceSampleCount, loc.faceSampleCount),
      faceSource: loc.faceSource || existing.faceSource,
      baselineCalibrated: existing.baselineCalibrated || loc.baselineCalibrated,
      baseline: loc.baseline?.isCalibrated
        ? loc.baseline
        : existing.baseline || loc.baseline,
      latestTelemetry,
      todayWorkSession: mergedWork,
      telemetryCount: Math.max(existing.telemetryCount, loc.telemetryCount),
      biometricLogCount: Math.max(
        existing.biometricLogCount,
        loc.biometricLogCount
      ),
      screenshotCount: Math.max(existing.screenshotCount, loc.screenshotCount),
      severeScreenshotCount: Math.max(
        existing.severeScreenshotCount,
        loc.severeScreenshotCount
      ),
      activityCount: Math.max(
        existing.activityCount ?? 0,
        loc.activityCount ?? 0
      ),
      lastActiveAt: lastActiveMs
        ? new Date(lastActiveMs).toISOString()
        : existing.lastActiveAt,
    });
  }

  return Array.from(byId.values()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
}

/**
 * Generates an RFC-4180 CSV with one summary row per registered/detected userId.
 */
export function buildAdminSummaryCsv(users: AdminUserSummary[]): string {
  const headers = [
    'user_id',
    'display_name',
    'email',
    'role',
    'persona',
    'face_signature_enrolled',
    'face_samples',
    'baseline_calibrated',
    'ergo_score',
    'posture_status',
    'fsm_state',
    'neck_flexion_deg',
    'shoulder_tilt_deg',
    'torso_lean_deg',
    'viewing_distance_cm',
    'work_date',
    'work_total_mins',
    'work_optimal_mins',
    'work_moderate_mins',
    'work_high_risk_mins',
    'biometric_log_count',
    'screenshot_count',
    'severe_screenshot_count',
    'last_active_iso',
  ];

  const rows = users.map((u) => {
    const t = u.latestTelemetry;
    const w = u.todayWorkSession;
    const totalMins = w.optimalMins + w.moderateMins + w.highRiskMins;
    return [
      u.userId,
      u.displayName,
      u.email,
      u.role,
      u.persona,
      u.faceSignatureEnrolled ? 'Yes' : 'No',
      u.faceSampleCount,
      u.baselineCalibrated ? 'Yes' : 'No',
      t.ergoScore,
      t.status,
      t.fsmState,
      t.neckFlexion,
      t.shoulderTilt,
      t.torsoLean,
      t.proximity,
      w.dateKey,
      totalMins,
      w.optimalMins,
      w.moderateMins,
      w.highRiskMins,
      u.biometricLogCount,
      u.screenshotCount,
      u.severeScreenshotCount,
      u.lastActiveAt,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\r\n');
}

/**
 * Generates an RFC-4180 multi-section CSV tagging every row with `record_type` and `user_id`
 * covering all users' summaries, biometric/telemetry log entries, and posture screenshot metadata.
 */
export function buildAdminDetailedCsv(details: AdminUserDetail[]): string {
  const headers = [
    'record_type',
    'user_id',
    'display_name',
    'timestamp_iso',
    'ergo_score',
    'status_or_severity',
    'fsm_or_issue',
    'neck_flexion_deg',
    'shoulder_tilt_deg',
    'torso_lean_deg',
    'viewing_distance_cm',
    'work_total_mins',
    'guidance_or_notes',
  ];

  const lines: string[] = [headers.join(',')];

  for (const detail of details) {
    const u = detail.summary;
    const t = u.latestTelemetry;
    const totalMins =
      u.todayWorkSession.optimalMins +
      u.todayWorkSession.moderateMins +
      u.todayWorkSession.highRiskMins;

    lines.push(
      [
        'USER_SUMMARY',
        u.userId,
        u.displayName,
        u.lastActiveAt,
        t.ergoScore,
        t.status,
        t.fsmState,
        t.neckFlexion,
        t.shoulderTilt,
        t.torsoLean,
        t.proximity,
        totalMins,
        `Persona: ${u.persona} | Face: ${u.faceSignatureEnrolled ? 'Enrolled' : 'None'} | Logs: ${u.biometricLogCount} | Shots: ${u.screenshotCount}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    for (const log of detail.biometricLogs) {
      if (log.userId !== u.userId) continue;
      lines.push(
        [
          'BIOMETRIC_LOG',
          u.userId,
          u.displayName,
          log.timestamp,
          log.ergoScore,
          log.status,
          log.fsmState,
          log.neckFlexion,
          log.shoulderTilt,
          log.torsoLean,
          log.viewingDistanceCm,
          totalMins,
          log.guidance,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    for (const shot of detail.screenshots) {
      if (shot.userId !== u.userId) continue;
      lines.push(
        [
          'POSTURE_SCREENSHOT',
          u.userId,
          u.displayName,
          shot.capturedAtIso,
          shot.ergoScore,
          shot.severity,
          shot.issueType,
          shot.neckFlexion,
          shot.shoulderTilt,
          shot.torsoLean,
          shot.viewingDistanceCm,
          totalMins,
          shot.correctionGuidance,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  return lines.join('\r\n');
}

/**
 * Generates structured JSON export for either 'summary' or 'detailed' scope,
 * stripping large raw base64 screenshot payloads while preserving full metadata and userId ownership.
 */
export function buildAdminExportJson(
  scope: AdminExportScope,
  users: AdminUserSummary[],
  details: AdminUserDetail[]
): string {
  const exportedAt = new Date().toISOString();

  if (scope === 'summary') {
    return JSON.stringify(
      {
        exportScope: 'summary',
        exportedAt,
        totalUsers: users.length,
        users: users.map((u) => ({
          userId: u.userId,
          displayName: u.displayName,
          email: u.email,
          role: u.role,
          persona: u.persona,
          faceSignatureEnrolled: u.faceSignatureEnrolled,
          faceSampleCount: u.faceSampleCount,
          baselineCalibrated: u.baselineCalibrated,
          latestTelemetry: u.latestTelemetry,
          todayWorkSession: u.todayWorkSession,
          biometricLogCount: u.biometricLogCount,
          screenshotCount: u.screenshotCount,
          severeScreenshotCount: u.severeScreenshotCount,
          lastActiveAt: u.lastActiveAt,
        })),
      },
      null,
      2
    );
  }

  return JSON.stringify(
    {
      exportScope: 'detailed',
      exportedAt,
      totalUsers: details.length,
      users: details.map((d) => ({
        userId: d.summary.userId,
        summary: d.summary,
        personalBaseline: d.personalBaseline,
        workHistory: d.workHistory,
        telemetryHistory: d.telemetryHistory.filter(
          (t) => t.userId === d.summary.userId
        ),
        biometricLogs: d.biometricLogs.filter(
          (b) => b.userId === d.summary.userId
        ),
        screenshots: d.screenshots
          .filter((s) => s.userId === d.summary.userId)
          .map(({ imageDataUrl: _omit, ...meta }) => meta),
      })),
    },
    null,
    2
  );
}

/**
 * Generates a comprehensive RFC-4180 CSV dataset for a single selected user,
 * strictly isolated to `detail.summary.userId`, including profile summary,
 * calibration baseline, daily work session history, telemetry history,
 * biometric logs, and dated uneven-posture screenshot metadata.
 */
export function buildSelectedUserDetailedCsv(
  detail: AdminUserDetail,
  options?: UserExportFilterOptions
): string {
  const formatted = options ? filterAndFormatUserDetail(detail, options) : null;
  const u = formatted ? formatted.summary : detail.summary;
  const uid = u.userId;
  const latest = u.latestTelemetry;
  const todayTotalMins =
    u.todayWorkSession.optimalMins +
    u.todayWorkSession.moderateMins +
    u.todayWorkSession.highRiskMins;
  const workHistory = formatted ? formatted.workHistory : detail.workHistory;
  const telemetryHistory = formatted ? formatted.telemetryHistory : detail.telemetryHistory;
  const biometricLogs = formatted ? formatted.biometricLogs : detail.biometricLogs;
  const screenshots = formatted ? formatted.screenshots : detail.screenshots;

  const headers = [
    'record_type',
    'user_id',
    'display_name',
    'timestamp_or_date',
    'ergo_score',
    'status_or_severity',
    'fsm_or_issue',
    'neck_flexion_deg',
    'shoulder_tilt_deg',
    'torso_lean_deg',
    'viewing_distance_cm',
    'work_optimal_mins',
    'work_moderate_mins',
    'work_high_risk_mins',
    'details_or_guidance',
  ];

  const lines: string[] = [headers.join(',')];

  // 1. User Summary
  lines.push(
    [
      'USER_SUMMARY',
      uid,
      u.displayName,
      u.lastActiveAt,
      latest.ergoScore,
      latest.status,
      latest.fsmState,
      latest.neckFlexion,
      latest.shoulderTilt,
      latest.torsoLean,
      latest.proximity,
      u.todayWorkSession.optimalMins,
      u.todayWorkSession.moderateMins,
      u.todayWorkSession.highRiskMins,
      `Email: ${u.email} | Role: ${u.role} | Persona: ${u.persona} | FaceEnrolled: ${
        u.faceSignatureEnrolled ? `Yes (${u.faceSampleCount})` : 'No'
      } | TotalTodayMins: ${todayTotalMins}`,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  // 2. Personal Calibration Baseline
  const b = detail.personalBaseline;
  lines.push(
    [
      'CALIBRATION_BASELINE',
      uid,
      u.displayName,
      b?.calibratedAt ? safeIsoTimestamp(b.calibratedAt) : '',
      '',
      b?.isCalibrated ? 'calibrated' : 'default',
      'PERSONAL_BASELINE',
      b?.neutralNeckOffsetDeg ?? b?.cervicalFlexion?.mean ?? '',
      b?.neutralShoulderTiltDeg ?? '',
      b?.neutralTorsoOffsetDeg ?? b?.torsoInclination?.mean ?? '',
      '',
      '',
      '',
      '',
      b
        ? `ShoulderWidthPx: ${Math.round(b.shoulderPixelWidth ?? 240)} | BaselineZ: ${
            b.baselineZDepth ?? 0
          } | PhaseA: ${Boolean(b.phaseACompleted)} | PhaseB: ${Boolean(b.phaseBCompleted)}`
        : 'Default ergonomic baseline (uncalibrated)',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  // 3. Daily Work Session History (strictly userId scoped)
  for (const ws of workHistory) {
    if (ws.userId !== uid) continue;
    const totalMins = ws.optimalMins + ws.moderateMins + ws.highRiskMins;
    lines.push(
      [
        'WORK_SESSION',
        uid,
        u.displayName,
        ws.dateKey,
        '',
        'daily_shift',
        'WORK_DISTRIBUTION',
        '',
        '',
        '',
        '',
        ws.optimalMins,
        ws.moderateMins,
        ws.highRiskMins,
        `TotalMins: ${totalMins} | UpdatedAt: ${ws.updatedAt}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // 4. Telemetry History (strictly userId scoped)
  for (const rec of telemetryHistory) {
    if (rec.userId !== uid) continue;
    lines.push(
      [
        'TELEMETRY_HISTORY',
        uid,
        u.displayName,
        rec.timestamp,
        rec.ergoScore,
        rec.status,
        rec.fsmState,
        rec.neckFlexion,
        rec.shoulderTilt,
        rec.torsoLean,
        rec.proximity,
        '',
        '',
        '',
        rec.alertMessage ||
          `Device: ${rec.deviceId} | BlinkRate: ${rec.blinkRate}/min | Fatigue: ${rec.fatigueIndex}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // 5. Biometric Log Entries (strictly userId scoped)
  for (const log of biometricLogs) {
    if (log.userId !== uid) continue;
    lines.push(
      [
        'BIOMETRIC_LOG',
        uid,
        u.displayName,
        log.timestamp,
        log.ergoScore,
        log.status,
        log.fsmState,
        log.neckFlexion,
        log.shoulderTilt,
        log.torsoLean,
        log.viewingDistanceCm,
        '',
        '',
        '',
        log.guidance,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // 6. Dated Posture Screenshots Metadata (strictly userId scoped)
  for (const shot of screenshots) {
    if (shot.userId !== uid) continue;
    lines.push(
      [
        'POSTURE_SCREENSHOT',
        uid,
        u.displayName,
        shot.capturedAtIso,
        shot.ergoScore,
        shot.severity,
        shot.issueType,
        shot.neckFlexion,
        shot.shoulderTilt,
        shot.torsoLean,
        shot.viewingDistanceCm,
        '',
        '',
        '',
        `${shot.displayDate} ${shot.displayTime} (${shot.source}) — ${shot.correctionGuidance}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return lines.join('\r\n');
}

export type UserExportDateRange = 'all' | 'today' | '7d' | '30d';
export type UserExportStatusFilter = 'all' | 'optimal' | 'attention' | 'severe';

export interface UserExportFilterOptions {
  dateRange?: UserExportDateRange;
  statusFilter?: UserExportStatusFilter;
  referenceDateKey?: string;
  referenceNowMs?: number;
}

export interface FormattedUserTelemetryStats {
  avgErgoScore: number;
  minErgoScore: number;
  maxErgoScore: number;
  avgNeckFlexionDeg: number;
  peakNeckFlexionDeg: number;
  avgShoulderTiltDeg: number;
  peakShoulderTiltDeg: number;
  avgTorsoLeanDeg: number;
  peakTorsoLeanDeg: number;
  avgViewingDistanceCm: number;
  optimalRecords: number;
  attentionRecords: number;
  severeRecords: number;
  totalWorkMinutesToday: number;
  totalTelemetryRecords: number;
  totalBiometricLogs: number;
  totalScreenshots: number;
  severeScreenshots: number;
  totalActivityLogs: number;
}

export interface FormattedUserExportDataset {
  userId: string;
  summary: AdminUserSummary;
  appliedFilters: {
    dateRange: UserExportDateRange;
    statusFilter: UserExportStatusFilter;
  };
  personalBaseline: PersonalBaseline | null;
  workHistory: DailyWorkSession[];
  telemetryHistory: LiveTelemetry[];
  biometricLogs: BiometricLogEntry[];
  screenshots: Omit<PostureScreenshotRecord, 'imageDataUrl'>[];
  activityLogs: UserActivityEntry[];
  telemetryStats: FormattedUserTelemetryStats;
}

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function getLocalDateKeyFromMs(ms: number): string {
  const dt = new Date(ms);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function matchesDateRange(
  isoOrDateKey: string | undefined,
  dateRange: UserExportDateRange,
  refDateKey: string,
  refNowMs: number
): boolean {
  if (dateRange === 'all') return true;
  if (!isoOrDateKey) return false;

  // Handle YYYY-MM-DD date keys directly
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDateKey)) {
    if (dateRange === 'today') return isoOrDateKey === refDateKey;
    const itemMs = Date.parse(`${isoOrDateKey}T12:00:00Z`);
    const refMs = Date.parse(`${refDateKey}T12:00:00Z`);
    if (!Number.isFinite(itemMs) || !Number.isFinite(refMs)) return false;
    const diffDays = (refMs - itemMs) / (24 * 60 * 60 * 1000);
    const maxDays = dateRange === '7d' ? 7 : 30;
    return diffDays >= -1 && diffDays <= maxDays;
  }

  const ts = toTimestampMs(isoOrDateKey);
  if (ts <= 0) return false;
  if (dateRange === 'today') {
    return (
      isoOrDateKey.slice(0, 10) === refDateKey ||
      getLocalDateKeyFromMs(ts) === refDateKey
    );
  }
  const windowMs = (dateRange === '7d' ? 7 : 30) * 24 * 60 * 60 * 1000;
  return refNowMs - ts <= windowMs;
}

function matchesScreenshotStatus(
  severity: PostureScreenshotRecord['severity'],
  statusFilter: UserExportStatusFilter
): boolean {
  if (statusFilter === 'all') return true;
  if (statusFilter === 'severe') return severity === 'severe';
  if (statusFilter === 'attention') return severity === 'attention';
  return false;
}

/**
 * Strictly filters, deduplicates, chronologically sorts (newest-first), and formats
 * a selected user's telemetry history, biometric logs, daily work sessions, and
 * posture screenshot metadata scoped exclusively to `detail.summary.userId`.
 */
export function filterAndFormatUserDetail(
  detail: AdminUserDetail,
  options: UserExportFilterOptions = {}
): FormattedUserExportDataset {
  const uid = detail.summary.userId;
  const dateRange: UserExportDateRange = options.dateRange ?? 'all';
  const statusFilter: UserExportStatusFilter = options.statusFilter ?? 'all';
  const refNowMs = options.referenceNowMs ?? Date.now();
  const refDateKey =
    options.referenceDateKey ?? getLocalDateKeyFromMs(refNowMs);

  // 1. Telemetry history: isolate userId, apply filters, deduplicate, format & sort newest-first
  const telemetryMap = new Map<string, LiveTelemetry>();
  for (const rec of detail.telemetryHistory) {
    if (!rec || rec.userId !== uid) continue;
    if (statusFilter !== 'all' && rec.status !== statusFilter) continue;
    if (!matchesDateRange(rec.timestamp, dateRange, refDateKey, refNowMs)) {
      continue;
    }
    const dedupeKey = rec.id || `${rec.userId}|${rec.timestamp}`;
    telemetryMap.set(dedupeKey, {
      ...rec,
      ergoScore: Math.round(rec.ergoScore),
      neckFlexion: roundTo(rec.neckFlexion, 1),
      shoulderTilt: roundTo(rec.shoulderTilt, 1),
      torsoLean: roundTo(rec.torsoLean, 1),
      zScore: roundTo(rec.zScore, 2),
      proximity: Math.round(rec.proximity),
      blinkRate: Math.round(rec.blinkRate),
      fatigueIndex: Math.round(rec.fatigueIndex),
    });
  }
  const isolatedTelemetry = Array.from(telemetryMap.values()).sort(
    (a, b) => toTimestampMs(b.timestamp) - toTimestampMs(a.timestamp)
  );

  // 2. Biometric logs: isolate userId, apply filters, deduplicate, format & sort newest-first
  const logMap = new Map<string, BiometricLogEntry>();
  for (const log of detail.biometricLogs) {
    if (!log || log.userId !== uid) continue;
    if (statusFilter !== 'all' && log.status !== statusFilter) continue;
    if (
      !matchesDateRange(
        log.timestamp || log.displayDate,
        dateRange,
        refDateKey,
        refNowMs
      )
    ) {
      continue;
    }
    const dedupeKey = log.id || `${log.userId}|${log.timestamp}`;
    logMap.set(dedupeKey, {
      ...log,
      ergoScore: Math.round(log.ergoScore),
      neckFlexion: roundTo(log.neckFlexion, 1),
      shoulderTilt: roundTo(log.shoulderTilt, 1),
      torsoLean: roundTo(log.torsoLean, 1),
      viewingDistanceCm: Math.round(log.viewingDistanceCm),
      devicePitchDeg: roundTo(log.devicePitchDeg, 1),
      deviceRollDeg: roundTo(log.deviceRollDeg, 1),
    });
  }
  const isolatedLogs = Array.from(logMap.values()).sort(
    (a, b) => toTimestampMs(b.timestamp) - toTimestampMs(a.timestamp)
  );

  // 3. Work history: isolate userId, apply date range, deduplicate by dateKey & sort newest-first
  const workMap = new Map<string, DailyWorkSession>();
  for (const ws of detail.workHistory) {
    if (!ws || ws.userId !== uid) continue;
    if (!matchesDateRange(ws.dateKey, dateRange, refDateKey, refNowMs)) {
      continue;
    }
    const existing = workMap.get(ws.dateKey);
    workMap.set(
      ws.dateKey,
      existing ? mergeDailyWorkSessions(existing, ws) : ws
    );
  }
  const isolatedWork = Array.from(workMap.values()).sort((a, b) =>
    b.dateKey.localeCompare(a.dateKey)
  );

  // 4. Posture screenshots: isolate userId, apply filters, strip base64 blobs, format & sort newest-first
  const shotMap = new Map<string, Omit<PostureScreenshotRecord, 'imageDataUrl'>>();
  for (const shot of detail.screenshots) {
    if (!shot || shot.userId !== uid) continue;
    if (!matchesScreenshotStatus(shot.severity, statusFilter)) continue;
    if (
      !matchesDateRange(
        shot.capturedAtIso || shot.displayDate,
        dateRange,
        refDateKey,
        refNowMs
      )
    ) {
      continue;
    }
    const { imageDataUrl: _omit, ...meta } = shot;
    const dedupeKey = meta.id || `${meta.userId}|${meta.capturedAtIso}`;
    shotMap.set(dedupeKey, {
      ...meta,
      ergoScore: Math.round(meta.ergoScore),
      neckFlexion: roundTo(meta.neckFlexion, 1),
      shoulderTilt: roundTo(meta.shoulderTilt, 1),
      torsoLean: roundTo(meta.torsoLean, 1),
      viewingDistanceCm: Math.round(meta.viewingDistanceCm),
    });
  }
  const isolatedShots = Array.from(shotMap.values()).sort(
    (a, b) => toTimestampMs(b.capturedAtIso) - toTimestampMs(a.capturedAtIso)
  );

  // 4b. User activity logs: isolate userId, apply date range, deduplicate & sort newest-first
  const actMap = new Map<string, UserActivityEntry>();
  for (const act of detail.activityLogs || []) {
    if (!act || act.userId !== uid) continue;
    if (
      !matchesDateRange(
        act.timestamp || act.displayDate,
        dateRange,
        refDateKey,
        refNowMs
      )
    ) {
      continue;
    }
    const dedupeKey = act.id || `${act.userId}|${act.timestamp}|${act.activityType}`;
    actMap.set(dedupeKey, act);
  }
  const isolatedActivities = Array.from(actMap.values()).sort(
    (a, b) => toTimestampMs(b.timestamp) - toTimestampMs(a.timestamp)
  );

  // 5. Compute aggregate telemetry/log statistics from the filtered records
  const samplePool =
    isolatedTelemetry.length > 0
      ? isolatedTelemetry.map((r) => ({
          score: r.ergoScore,
          neck: r.neckFlexion,
          shoulder: Math.abs(r.shoulderTilt),
          torso: r.torsoLean,
          dist: r.proximity,
          status: r.status,
        }))
      : isolatedLogs.length > 0
      ? isolatedLogs.map((l) => ({
          score: l.ergoScore,
          neck: l.neckFlexion,
          shoulder: Math.abs(l.shoulderTilt),
          torso: l.torsoLean,
          dist: l.viewingDistanceCm,
          status: l.status,
        }))
      : statusFilter === 'all' && dateRange === 'all'
      ? [
          {
            score: Math.round(detail.summary.latestTelemetry.ergoScore),
            neck: roundTo(detail.summary.latestTelemetry.neckFlexion, 1),
            shoulder: roundTo(Math.abs(detail.summary.latestTelemetry.shoulderTilt), 1),
            torso: roundTo(detail.summary.latestTelemetry.torsoLean, 1),
            dist: Math.round(detail.summary.latestTelemetry.proximity),
            status: detail.summary.latestTelemetry.status,
          },
        ]
      : [];

  const count = samplePool.length;
  const avgErgoScore =
    count > 0
      ? Math.round(samplePool.reduce((acc, s) => acc + s.score, 0) / count)
      : 0;
  const minErgoScore =
    count > 0 ? Math.min(...samplePool.map((s) => s.score)) : 0;
  const maxErgoScore =
    count > 0 ? Math.max(...samplePool.map((s) => s.score)) : 0;
  const avgNeckFlexionDeg =
    count > 0
      ? roundTo(samplePool.reduce((acc, s) => acc + s.neck, 0) / count, 1)
      : 0;
  const peakNeckFlexionDeg =
    count > 0 ? roundTo(Math.max(...samplePool.map((s) => s.neck)), 1) : 0;
  const avgShoulderTiltDeg =
    count > 0
      ? roundTo(samplePool.reduce((acc, s) => acc + s.shoulder, 0) / count, 1)
      : 0;
  const peakShoulderTiltDeg =
    count > 0 ? roundTo(Math.max(...samplePool.map((s) => s.shoulder)), 1) : 0;
  const avgTorsoLeanDeg =
    count > 0
      ? roundTo(samplePool.reduce((acc, s) => acc + s.torso, 0) / count, 1)
      : 0;
  const peakTorsoLeanDeg =
    count > 0 ? roundTo(Math.max(...samplePool.map((s) => s.torso)), 1) : 0;
  const avgViewingDistanceCm =
    count > 0
      ? Math.round(samplePool.reduce((acc, s) => acc + s.dist, 0) / count)
      : 0;

  const optimalRecords = samplePool.filter((s) => s.status === 'optimal').length;
  const attentionRecords = samplePool.filter((s) => s.status === 'attention').length;
  const severeRecords = samplePool.filter((s) => s.status === 'severe').length;

  const today = detail.summary.todayWorkSession;

  return {
    userId: uid,
    summary: detail.summary,
    appliedFilters: {
      dateRange,
      statusFilter,
    },
    personalBaseline: detail.personalBaseline,
    workHistory: isolatedWork,
    telemetryHistory: isolatedTelemetry,
    biometricLogs: isolatedLogs,
    screenshots: isolatedShots,
    activityLogs: isolatedActivities,
    telemetryStats: {
      avgErgoScore,
      minErgoScore,
      maxErgoScore,
      avgNeckFlexionDeg,
      peakNeckFlexionDeg,
      avgShoulderTiltDeg,
      peakShoulderTiltDeg,
      avgTorsoLeanDeg,
      peakTorsoLeanDeg,
      avgViewingDistanceCm,
      optimalRecords,
      attentionRecords,
      severeRecords,
      totalWorkMinutesToday:
        today.optimalMins + today.moderateMins + today.highRiskMins,
      totalTelemetryRecords: isolatedTelemetry.length,
      totalBiometricLogs: isolatedLogs.length,
      totalScreenshots: isolatedShots.length,
      severeScreenshots: isolatedShots.filter((s) => s.severity === 'severe')
        .length,
      totalActivityLogs: isolatedActivities.length,
    },
  };
}

/**
 * Generates an RFC-4180 User Summary CSV specifically for a single selected user,
 * combining profile metadata, daily shift split, and aggregated metrics derived
 * from the user's strictly filtered & formatted telemetry and biometric logs.
 */
export function buildSelectedUserSummaryCsv(
  detail: AdminUserDetail,
  options: UserExportFilterOptions = {}
): string {
  const formatted = filterAndFormatUserDetail(detail, options);
  const u = formatted.summary;
  const latest = u.latestTelemetry;
  const w = u.todayWorkSession;
  const stats = formatted.telemetryStats;

  const headers = [
    'user_id',
    'display_name',
    'email',
    'role',
    'persona',
    'face_signature_enrolled',
    'face_samples',
    'baseline_calibrated',
    'filter_date_range',
    'filter_status',
    'latest_ergo_score',
    'latest_status',
    'latest_fsm_state',
    'avg_ergo_score',
    'min_ergo_score',
    'max_ergo_score',
    'avg_neck_flexion_deg',
    'peak_neck_flexion_deg',
    'avg_shoulder_tilt_deg',
    'peak_shoulder_tilt_deg',
    'avg_torso_lean_deg',
    'peak_torso_lean_deg',
    'avg_viewing_distance_cm',
    'work_date',
    'work_total_mins',
    'work_optimal_mins',
    'work_moderate_mins',
    'work_high_risk_mins',
    'telemetry_records_count',
    'biometric_logs_count',
    'optimal_records',
    'attention_records',
    'severe_records',
    'screenshot_count',
    'severe_screenshot_count',
    'last_active_iso',
  ];

  const row = [
    u.userId,
    u.displayName,
    u.email,
    u.role,
    u.persona,
    u.faceSignatureEnrolled ? 'Yes' : 'No',
    u.faceSampleCount,
    u.baselineCalibrated ? 'Yes' : 'No',
    formatted.appliedFilters.dateRange,
    formatted.appliedFilters.statusFilter,
    Math.round(latest.ergoScore),
    latest.status,
    latest.fsmState,
    stats.avgErgoScore,
    stats.minErgoScore,
    stats.maxErgoScore,
    stats.avgNeckFlexionDeg,
    stats.peakNeckFlexionDeg,
    stats.avgShoulderTiltDeg,
    stats.peakShoulderTiltDeg,
    stats.avgTorsoLeanDeg,
    stats.peakTorsoLeanDeg,
    stats.avgViewingDistanceCm,
    w.dateKey,
    stats.totalWorkMinutesToday,
    w.optimalMins,
    w.moderateMins,
    w.highRiskMins,
    stats.totalTelemetryRecords,
    stats.totalBiometricLogs,
    stats.optimalRecords,
    stats.attentionRecords,
    stats.severeRecords,
    stats.totalScreenshots,
    stats.severeScreenshots,
    u.lastActiveAt,
  ]
    .map(escapeCsvCell)
    .join(',');

  return [headers.join(','), row].join('\r\n');
}

/**
 * Generates a comprehensive structured JSON dataset for a single selected user,
 * strictly isolated to `detail.summary.userId`, filtered and formatted via
 * `filterAndFormatUserDetail`, with computed telemetry summary stats and
 * stripped base64 image payloads for clean inspection/archiving.
 */
export function buildSelectedUserDetailedJson(
  detail: AdminUserDetail,
  options: UserExportFilterOptions = {}
): string {
  const formatted = filterAndFormatUserDetail(detail, options);

  return JSON.stringify(
    {
      exportScope: 'selected_user_detailed',
      exportedAt: new Date().toISOString(),
      userId: formatted.userId,
      appliedFilters: formatted.appliedFilters,
      summary: formatted.summary,
      telemetryStats: formatted.telemetryStats,
      personalBaseline: formatted.personalBaseline,
      workHistory: formatted.workHistory,
      telemetryHistory: formatted.telemetryHistory,
      biometricLogs: formatted.biometricLogs,
      screenshots: formatted.screenshots,
      activityLogs: formatted.activityLogs,
    },
    null,
    2
  );
}


