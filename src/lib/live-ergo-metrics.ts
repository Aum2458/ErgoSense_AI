import {
  BiomechanicalState,
  BiometricLogEntry,
  PostureStatus,
  ResolvedErgonomicMode,
} from '../types/ergosense.ts';
import {
  computeCompositeErgoScore,
  getErgonomicDistanceTargets,
  getPostureCorrectionGuidance,
} from './movement-engine.ts';

export interface LiveErgoScoreInput {
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  viewingDistanceCm: number;
  blinkRate?: number;
  fatigueIndex?: number;
  activeWorkMinutes?: number;
  fsmState?: BiomechanicalState;
  neckThresholdDeg?: number;
  shoulderThresholdDeg?: number;
  mode?: ResolvedErgonomicMode;
}

export interface LiveErgoScoreResult {
  ergoScore: number;
  status: PostureStatus;
  breakdown: {
    spine: number;
    eye: number;
    fatigue: number;
    breaks: number;
    recovery: number;
  };
}

export interface DailyWorkSession {
  userId: string;
  dateKey: string; // Local YYYY-MM-DD
  optimalSec: number;
  moderateSec: number;
  highRiskSec: number;
  optimalMins: number;
  moderateMins: number;
  highRiskMins: number;
  updatedAt: string;
}

export type WorkTrackingPauseReason = 'active' | 'guardian_off' | 'tab_hidden' | 'idle';

export const DEFAULT_IDLE_PAUSE_MS = 120_000; // 2 minutes

export function getLocalDateKey(date: Date | number = new Date()): string {
  const dt = date instanceof Date ? date : new Date(date);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatLocalTime(date: Date | number = new Date()): string {
  const dt = date instanceof Date ? date : new Date(date);
  return dt.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

/**
 * Dynamically computes ErgoScore (0-100) and matched posture status from real
 * posture & sensor telemetry across Desktop and Mobile modes.
 */
export function computeLiveErgoScore(input: LiveErgoScoreInput): LiveErgoScoreResult {
  const mode: ResolvedErgonomicMode = input.mode ?? 'desktop';
  const distTargets = getErgonomicDistanceTargets(mode);
  const neckLimit = input.neckThresholdDeg ?? 15;
  const shoulderLimit = input.shoulderThresholdDeg ?? 4;
  const torsoLimit = 6;

  const neck = Math.max(0, Number.isFinite(input.neckFlexion) ? input.neckFlexion : 0);
  const shoulderAbs = Math.abs(Number.isFinite(input.shoulderTilt) ? input.shoulderTilt : 0);
  const torso = Math.max(0, Number.isFinite(input.torsoLean) ? input.torsoLean : 0);
  const dist = Number.isFinite(input.viewingDistanceCm)
    ? input.viewingDistanceCm
    : distTargets.referenceDistanceCm;
  const blinkRate = Number.isFinite(input.blinkRate) ? (input.blinkRate as number) : 18;
  const fatigueIndex = Math.max(0, Math.min(100, Number.isFinite(input.fatigueIndex) ? (input.fatigueIndex as number) : 18));
  const activeMins = Math.max(0, Number.isFinite(input.activeWorkMinutes) ? (input.activeWorkMinutes as number) : 0);
  const fsmState: BiomechanicalState = input.fsmState ?? 'OPTIMAL';

  // 1. Spine alignment sub-score (0-100): smooth penalty starting mildly near target and steeper above target
  const neckExcess = Math.max(0, neck - neckLimit);
  const neckMild = Math.min(neck, neckLimit) * 0.45;
  const shoulderExcess = Math.max(0, shoulderAbs - shoulderLimit);
  const shoulderMild = Math.min(shoulderAbs, shoulderLimit) * 1.4;
  const torsoExcess = Math.max(0, torso - torsoLimit);
  const torsoMild = Math.min(torso, torsoLimit) * 0.6;

  const spine = Math.max(
    12,
    Math.min(
      100,
      Math.round(
        100 -
          neckMild -
          neckExcess * 3.1 -
          shoulderMild -
          shoulderExcess * 6.5 -
          torsoMild -
          torsoExcess * 3.2
      )
    )
  );

  // 2. Eye & viewing distance comfort sub-score (0-100)
  const tooClosePenalty = dist > 0 && dist < distTargets.minSafeCm ? (distTargets.minSafeCm - dist) * 2.6 : 0;
  const tooFarPenalty = dist > distTargets.maxWarnCm ? (dist - distTargets.maxWarnCm) * 1.5 : 0;
  const dryEyePenalty = blinkRate < 15 ? (15 - blinkRate) * 3.2 : 0;
  const eye = Math.max(20, Math.min(100, Math.round(100 - tooClosePenalty - tooFarPenalty - dryEyePenalty)));

  // 3. Fatigue sub-score (0-100)
  const fatigue = Math.max(15, Math.min(100, Math.round(100 - fatigueIndex * 0.9)));

  // 4. Break cadence sub-score (0-100): healthy up to 45m continuous, decreases on prolonged static work
  const overContinuous = Math.max(0, activeMins - 45);
  const breakStaticPenalty = fsmState === 'STATIC_FATIGUE' ? 28 : 0;
  const breaks = Math.max(
    25,
    Math.min(100, Math.round(96 - Math.min(35, overContinuous * 0.25) - breakStaticPenalty))
  );

  // 5. Recovery & posture stability sub-score (0-100)
  const recovery =
    fsmState === 'SUSTAINED_DEVIATION'
      ? 42
      : fsmState === 'STATIC_FATIGUE'
      ? 62
      : fsmState === 'TRANSIENT_SHIFT'
      ? 78
      : fsmState === 'UNRELIABLE_VIEW'
      ? 80
      : 94;

  const ergoScore = computeCompositeErgoScore({
    spine,
    eye,
    fatigue,
    breaks,
    recovery,
  });

  const severeAngle =
    neck > neckLimit + 7 ||
    shoulderAbs >= shoulderLimit + 1.5 ||
    torso > torsoLimit + 5 ||
    fsmState === 'SUSTAINED_DEVIATION';

  const attentionAngle =
    neck > neckLimit ||
    shoulderAbs >= shoulderLimit ||
    torso > torsoLimit ||
    (dist > 0 && (dist < distTargets.minSafeCm || dist > distTargets.maxWarnCm)) ||
    fsmState === 'TRANSIENT_SHIFT' ||
    fsmState === 'STATIC_FATIGUE';

  let status: PostureStatus = 'optimal';
  if (severeAngle || ergoScore < 60) {
    status = 'severe';
  } else if (attentionAngle || ergoScore < 78) {
    status = 'attention';
  }

  return {
    ergoScore,
    status,
    breakdown: { spine, eye, fatigue, breaks, recovery },
  };
}

export function createEmptyDailyWorkSession(
  userId: string,
  dateKey: string = getLocalDateKey()
): DailyWorkSession {
  return {
    userId,
    dateKey,
    optimalSec: 0,
    moderateSec: 0,
    highRiskSec: 0,
    optimalMins: 0,
    moderateMins: 0,
    highRiskMins: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeDailyWorkSession(
  raw: Partial<DailyWorkSession> | null | undefined,
  userId: string,
  dateKey: string = getLocalDateKey()
): DailyWorkSession {
  if (!raw) return createEmptyDailyWorkSession(userId, dateKey);

  const optimalSec = Math.max(
    0,
    Math.round(
      typeof raw.optimalSec === 'number' && Number.isFinite(raw.optimalSec)
        ? raw.optimalSec
        : (raw.optimalMins ?? 0) * 60
    )
  );
  const moderateSec = Math.max(
    0,
    Math.round(
      typeof raw.moderateSec === 'number' && Number.isFinite(raw.moderateSec)
        ? raw.moderateSec
        : (raw.moderateMins ?? 0) * 60
    )
  );
  const highRiskSec = Math.max(
    0,
    Math.round(
      typeof raw.highRiskSec === 'number' && Number.isFinite(raw.highRiskSec)
        ? raw.highRiskSec
        : (raw.highRiskMins ?? 0) * 60
    )
  );

  return {
    userId,
    dateKey: raw.dateKey || dateKey,
    optimalSec,
    moderateSec,
    highRiskSec,
    optimalMins: Number((optimalSec / 60).toFixed(2)),
    moderateMins: Number((moderateSec / 60).toFixed(2)),
    highRiskMins: Number((highRiskSec / 60).toFixed(2)),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

export function resolvePostureWorkBucket(
  fsmState: BiomechanicalState,
  status: PostureStatus
): 'optimal' | 'moderate' | 'highRisk' {
  if (fsmState === 'SUSTAINED_DEVIATION' || status === 'severe') {
    return 'highRisk';
  }
  if (fsmState === 'TRANSIENT_SHIFT' || fsmState === 'STATIC_FATIGUE' || status === 'attention') {
    return 'moderate';
  }
  return 'optimal';
}

export function incrementDailyWorkSession(
  current: DailyWorkSession,
  bucket: 'optimal' | 'moderate' | 'highRisk',
  deltaSec: number = 1,
  nowDate: Date = new Date()
): { session: DailyWorkSession; rolledOverFrom: DailyWorkSession | null } {
  const todayKey = getLocalDateKey(nowDate);
  const safeDelta = Math.max(0, Math.round(deltaSec));

  let base = current;
  let rolledOverFrom: DailyWorkSession | null = null;
  if (current.dateKey !== todayKey) {
    rolledOverFrom = current;
    base = createEmptyDailyWorkSession(current.userId, todayKey);
  }

  const optimalSec = base.optimalSec + (bucket === 'optimal' ? safeDelta : 0);
  const moderateSec = base.moderateSec + (bucket === 'moderate' ? safeDelta : 0);
  const highRiskSec = base.highRiskSec + (bucket === 'highRisk' ? safeDelta : 0);

  return {
    rolledOverFrom,
    session: {
      userId: base.userId,
      dateKey: todayKey,
      optimalSec,
      moderateSec,
      highRiskSec,
      optimalMins: Number((optimalSec / 60).toFixed(2)),
      moderateMins: Number((moderateSec / 60).toFixed(2)),
      highRiskMins: Number((highRiskSec / 60).toFixed(2)),
      updatedAt: nowDate.toISOString(),
    },
  };
}

export function mergeDailyWorkSessions(
  local: DailyWorkSession,
  remote?: Partial<DailyWorkSession> | null
): DailyWorkSession {
  if (!remote || (remote.userId && remote.userId !== local.userId)) return local;
  if (remote.dateKey && remote.dateKey !== local.dateKey) return local;

  const normRemote = normalizeDailyWorkSession(remote, local.userId, local.dateKey);
  const optimalSec = Math.max(local.optimalSec, normRemote.optimalSec);
  const moderateSec = Math.max(local.moderateSec, normRemote.moderateSec);
  const highRiskSec = Math.max(local.highRiskSec, normRemote.highRiskSec);

  return {
    userId: local.userId,
    dateKey: local.dateKey,
    optimalSec,
    moderateSec,
    highRiskSec,
    optimalMins: Number((optimalSec / 60).toFixed(2)),
    moderateMins: Number((moderateSec / 60).toFixed(2)),
    highRiskMins: Number((highRiskSec / 60).toFixed(2)),
    updatedAt:
      Date.parse(normRemote.updatedAt) > Date.parse(local.updatedAt)
        ? normRemote.updatedAt
        : local.updatedAt,
  };
}

export function shouldPauseWorkTracking(params: {
  guardianEnabled: boolean;
  isTabVisible: boolean;
  lastActivityMs: number;
  nowMs: number;
  idleThresholdMs?: number;
  continuousBackgroundActive?: boolean;
}): { paused: boolean; reason: WorkTrackingPauseReason } {
  if (!params.guardianEnabled) {
    return { paused: true, reason: 'guardian_off' };
  }
  // When 24/7 live camera/background tracking is active, keep tracking uninterrupted across tabs & other apps
  if (params.continuousBackgroundActive) {
    return { paused: false, reason: 'active' };
  }
  if (!params.isTabVisible) {
    return { paused: true, reason: 'tab_hidden' };
  }
  const idleLimit = params.idleThresholdMs ?? DEFAULT_IDLE_PAUSE_MS;
  if (params.nowMs - params.lastActivityMs >= idleLimit) {
    return { paused: true, reason: 'idle' };
  }
  return { paused: false, reason: 'active' };
}

export type FriendlyPopSuggestionKey =
  | 'pip.suggestBalanced'
  | 'pip.suggestNeck'
  | 'pip.suggestRightShoulder'
  | 'pip.suggestLeftShoulder'
  | 'pip.suggestTooClose'
  | 'pip.suggestTorso'
  | 'pip.suggestStretch';

/**
 * Selects a short, friendly one-line working suggestion for the floating Pop Screen HUD.
 */
export function getFriendlyPopSuggestionKey(params: {
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  viewingDistanceCm: number;
  fsmState: BiomechanicalState;
  neckThresholdDeg?: number;
  shoulderThresholdDeg?: number;
  mode?: ResolvedErgonomicMode;
}): FriendlyPopSuggestionKey {
  if (params.fsmState === 'STATIC_FATIGUE') {
    return 'pip.suggestStretch';
  }
  const neckLimit = params.neckThresholdDeg ?? 15;
  const shoulderLimit = params.shoulderThresholdDeg ?? 4;
  const distTargets = getErgonomicDistanceTargets(params.mode ?? 'desktop');

  if (params.neckFlexion > neckLimit) {
    return 'pip.suggestNeck';
  }
  if (Math.abs(params.shoulderTilt) >= shoulderLimit) {
    return params.shoulderTilt > 0 ? 'pip.suggestRightShoulder' : 'pip.suggestLeftShoulder';
  }
  if (params.viewingDistanceCm > 0 && params.viewingDistanceCm < distTargets.minSafeCm) {
    return 'pip.suggestTooClose';
  }
  if (params.torsoLean > 6) {
    return 'pip.suggestTorso';
  }
  return 'pip.suggestBalanced';
}

export type RestMomentUrgency = 'calm' | 'steady' | 'soon' | 'now';

export interface RestMomentSuggestion {
  urgency: RestMomentUrgency;
  ratio: number;
  ratioPercent: number;
  ratioDisplay: string;
  suggestedInMins: number;
  suggestedAtLabel: string;
  restDurationMins: number;
  recommendedAction: 'reset' | 'workout';
  hasSessionData: boolean;
}

/**
 * Calculates an optimal rest moment from the ratio of High-Risk work time
 * to Optimal work time in the active daily workSession.
 */
export function calculateOptimalRestMoment(
  session: {
    optimalSec: number;
    moderateSec?: number;
    highRiskSec: number;
  },
  nowDate: Date = new Date()
): RestMomentSuggestion {
  const optimalSec = Math.max(0, Number.isFinite(session.optimalSec) ? session.optimalSec : 0);
  const moderateSec = Math.max(0, Number.isFinite(session.moderateSec ?? 0) ? (session.moderateSec ?? 0) : 0);
  const highRiskSec = Math.max(0, Number.isFinite(session.highRiskSec) ? session.highRiskSec : 0);
  const totalSec = optimalSec + moderateSec + highRiskSec;
  const hasSessionData = totalSec >= 60 || highRiskSec > 0;

  let ratio = 0;
  let ratioPercent = 0;
  let ratioDisplay = '0.00:1';

  if (highRiskSec > 0 && optimalSec === 0) {
    ratio = Number.POSITIVE_INFINITY;
    ratioPercent = 100;
    ratioDisplay = '>1.00:1';
  } else if (highRiskSec > 0 && optimalSec > 0) {
    ratio = highRiskSec / optimalSec;
    ratioPercent = Math.round(ratio * 100);
    ratioDisplay = ratio > 9.99 ? '>9.99:1' : `${ratio.toFixed(2)}:1`;
  }

  let urgency: RestMomentUrgency = 'calm';
  let suggestedInMins = 25;
  let restDurationMins = 2;
  let recommendedAction: 'reset' | 'workout' = 'reset';

  if (highRiskSec >= 30 && (optimalSec === 0 || ratio >= 0.35)) {
    urgency = 'now';
    suggestedInMins = 0;
    restDurationMins = 5;
    recommendedAction = 'workout';
  } else if (highRiskSec >= 15 && (optimalSec === 0 || ratio >= 0.15)) {
    urgency = 'soon';
    const clampedRatio = Math.min(0.35, Math.max(0.15, Number.isFinite(ratio) ? ratio : 0.35));
    suggestedInMins = Math.max(3, Math.round(12 - ((clampedRatio - 0.15) / 0.2) * 9));
    restDurationMins = 2;
    recommendedAction = 'reset';
  } else if (highRiskSec > 0) {
    urgency = 'steady';
    const clampedRatio = Math.min(0.15, Math.max(0, Number.isFinite(ratio) ? ratio : 0.15));
    const baseMins = Math.round(24 - (clampedRatio / 0.15) * 10); // 24m down to 14m
    const elapsedPenalty = Math.floor(totalSec / 600); // -1m per 10m continuous work
    suggestedInMins = Math.max(5, baseMins - elapsedPenalty);
    restDurationMins = 2;
    recommendedAction = 'reset';
  } else if (totalSec >= 60) {
    urgency = 'calm';
    const elapsedMins = Math.floor(totalSec / 60);
    const mod = elapsedMins % 30;
    suggestedInMins = mod === 0 ? 30 : 30 - mod;
    restDurationMins = 2;
    recommendedAction = 'reset';
  }

  const targetDate = new Date(nowDate.getTime() + suggestedInMins * 60_000);
  const suggestedAtLabel = targetDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return {
    urgency,
    ratio,
    ratioPercent,
    ratioDisplay,
    suggestedInMins,
    suggestedAtLabel,
    restDurationMins,
    recommendedAction,
    hasSessionData,
  };
}

export interface TelemetryLikeRecord {
  id?: string;
  userId?: string;
  ergoScore?: number;
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  proximity: number;
  blinkRate?: number;
  fatigueIndex?: number;
  activeWorkMinutes?: number;
  deviceTilt?: { pitch: number; roll: number };
  fsmState?: BiomechanicalState;
  status?: PostureStatus;
  alertMessage?: string;
  timestamp: string;
}

/**
 * Converts a real telemetry snapshot into a structured BiometricLogEntry
 * with dynamically verified ErgoScore and localized-ready guidance.
 */
export function telemetryRecordToBiometricEntry(
  record: TelemetryLikeRecord,
  userId: string,
  mode: ResolvedErgonomicMode = 'desktop',
  thresholds?: { neckThresholdDeg?: number; shoulderThresholdDeg?: number }
): BiometricLogEntry {
  const dt = new Date(record.timestamp || Date.now());
  const safeDt = Number.isNaN(dt.getTime()) ? new Date() : dt;

  const computed = computeLiveErgoScore({
    neckFlexion: record.neckFlexion,
    shoulderTilt: record.shoulderTilt,
    torsoLean: record.torsoLean,
    viewingDistanceCm: record.proximity,
    blinkRate: record.blinkRate,
    fatigueIndex: record.fatigueIndex,
    activeWorkMinutes: record.activeWorkMinutes,
    fsmState: record.fsmState,
    neckThresholdDeg: thresholds?.neckThresholdDeg,
    shoulderThresholdDeg: thresholds?.shoulderThresholdDeg,
    mode,
  });

  const guidanceObj = getPostureCorrectionGuidance({
    neckFlexionDeg: record.neckFlexion,
    shoulderTiltDeg: record.shoulderTilt,
    torsoInclinationDeg: record.torsoLean,
    viewingDistanceCm: record.proximity,
    neckThresholdDeg: thresholds?.neckThresholdDeg,
    shoulderThresholdDeg: thresholds?.shoulderThresholdDeg,
    mode,
  });

  return {
    id: record.id || `bio_${userId}_${safeDt.getTime()}`,
    userId,
    timestamp: safeDt.toISOString(),
    displayDate: getLocalDateKey(safeDt),
    displayTime: formatLocalTime(safeDt),
    ergoScore: computed.ergoScore,
    neckFlexion: Number(record.neckFlexion.toFixed(1)),
    shoulderTilt: Number(record.shoulderTilt.toFixed(1)),
    torsoLean: Number(record.torsoLean.toFixed(1)),
    viewingDistanceCm: Math.round(record.proximity),
    devicePitchDeg: Math.round(record.deviceTilt?.pitch ?? 0),
    deviceRollDeg: Math.round(record.deviceTilt?.roll ?? 0),
    fsmState: record.fsmState || (computed.status === 'severe' ? 'SUSTAINED_DEVIATION' : computed.status === 'attention' ? 'TRANSIENT_SHIFT' : 'OPTIMAL'),
    status: computed.status,
    mode,
    guidance: record.alertMessage || guidanceObj.guidance,
  };
}

/**
 * Merges locally recorded per-user biometric entries with real telemetry history
 * from `/api/telemetry?userId=...` non-destructively with strict `userId` isolation.
 */
export function mergeBiometricLogEntries(
  userId: string,
  localEntries: BiometricLogEntry[],
  serverRecords: TelemetryLikeRecord[],
  mode: ResolvedErgonomicMode = 'desktop',
  thresholds?: { neckThresholdDeg?: number; shoulderThresholdDeg?: number },
  maxEntries: number = 250
): BiometricLogEntry[] {
  const byKey = new Map<string, BiometricLogEntry>();

  const makeDedupeKey = (entry: BiometricLogEntry) => {
    const tsSec = Math.floor((Date.parse(entry.timestamp) || 0) / 1000);
    return `${entry.userId}|${tsSec}|${entry.neckFlexion.toFixed(1)}|${Math.abs(entry.shoulderTilt).toFixed(1)}`;
  };

  for (const item of localEntries) {
    if (!item || item.userId !== userId) continue;
    byKey.set(makeDedupeKey(item), item);
  }

  for (const rec of serverRecords) {
    if (!rec) continue;
    if (rec.userId && rec.userId !== userId) continue;
    const entry = telemetryRecordToBiometricEntry(rec, userId, mode, thresholds);
    const key = makeDedupeKey(entry);
    if (!byKey.has(key)) {
      byKey.set(key, entry);
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
    .slice(0, maxEntries);
}
