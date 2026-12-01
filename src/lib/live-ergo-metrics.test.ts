import { describe, expect, it } from 'vitest';
import {
  calculateOptimalRestMoment,
  computeLiveErgoScore,
  createEmptyDailyWorkSession,
  DEFAULT_IDLE_PAUSE_MS,
  getFriendlyPopSuggestionKey,
  incrementDailyWorkSession,
  mergeBiometricLogEntries,
  mergeDailyWorkSessions,
  resolvePostureWorkBucket,
  shouldPauseWorkTracking,
  telemetryRecordToBiometricEntry,
  TelemetryLikeRecord,
} from './live-ergo-metrics.ts';
import type { BiometricLogEntry } from '../types/ergosense.ts';

describe('computeLiveErgoScore', () => {
  it('returns high optimal score for balanced desktop posture', () => {
    const res = computeLiveErgoScore({
      neckFlexion: 8.5,
      shoulderTilt: 1.0,
      torsoLean: 2.5,
      viewingDistanceCm: 56,
      blinkRate: 18,
      fatigueIndex: 12,
      activeWorkMinutes: 15,
      fsmState: 'OPTIMAL',
      mode: 'desktop',
    });

    expect(res.ergoScore).toBeGreaterThanOrEqual(88);
    expect(res.status).toBe('optimal');
    expect(res.breakdown.spine).toBeGreaterThanOrEqual(90);
    expect(res.breakdown.eye).toBeGreaterThanOrEqual(90);
  });

  it('drops dynamically on severe forward neck flexion and shoulder tilt', () => {
    const optimal = computeLiveErgoScore({
      neckFlexion: 9,
      shoulderTilt: 1,
      torsoLean: 2,
      viewingDistanceCm: 55,
      blinkRate: 18,
      fatigueIndex: 15,
      activeWorkMinutes: 20,
      fsmState: 'OPTIMAL',
    });

    const slouched = computeLiveErgoScore({
      neckFlexion: 28,
      shoulderTilt: 6.5,
      torsoLean: 12,
      viewingDistanceCm: 33,
      blinkRate: 9,
      fatigueIndex: 62,
      activeWorkMinutes: 95,
      fsmState: 'SUSTAINED_DEVIATION',
    });

    expect(slouched.ergoScore).toBeLessThan(optimal.ergoScore - 30);
    expect(slouched.status).toBe('severe');
  });

  it('respects comfortable mobile viewing distances (~38 cm) without false desktop distance penalty', () => {
    const desktopAt38 = computeLiveErgoScore({
      neckFlexion: 10,
      shoulderTilt: 1,
      torsoLean: 3,
      viewingDistanceCm: 38,
      blinkRate: 17,
      fatigueIndex: 15,
      mode: 'desktop',
    });

    const mobileAt38 = computeLiveErgoScore({
      neckFlexion: 10,
      shoulderTilt: 1,
      torsoLean: 3,
      viewingDistanceCm: 38,
      blinkRate: 17,
      fatigueIndex: 15,
      mode: 'mobile',
    });

    expect(mobileAt38.breakdown.eye).toBeGreaterThan(desktopAt38.breakdown.eye);
    expect(mobileAt38.ergoScore).toBeGreaterThanOrEqual(desktopAt38.ergoScore);
  });
});

describe('DailyWorkSession tracking, rollover, and idle pause', () => {
  it('initializes new calendar days at 0h 00m and accumulates real-time seconds per bucket', () => {
    const day1 = new Date(2026, 4, 1, 10, 0, 0);
    const start = createEmptyDailyWorkSession('usr_ergo_01', '2026-05-01');
    expect(start.optimalSec).toBe(0);
    expect(start.moderateSec).toBe(0);
    expect(start.highRiskSec).toBe(0);

    const step1 = incrementDailyWorkSession(start, 'optimal', 120, day1);
    expect(step1.rolledOverFrom).toBeNull();
    expect(step1.session.optimalSec).toBe(120);
    expect(step1.session.optimalMins).toBe(2);

    const step2 = incrementDailyWorkSession(step1.session, 'highRisk', 60, day1);
    expect(step2.session.highRiskSec).toBe(60);
    expect(step2.session.highRiskMins).toBe(1);
    expect(step2.session.optimalSec).toBe(120);
  });

  it('rolls over cleanly to 0h 00m at midnight while returning prior day snapshot for history preservation', () => {
    const day1 = new Date(2026, 4, 1, 23, 59, 50);
    const day2 = new Date(2026, 4, 2, 0, 0, 15);
    const yesterday = createEmptyDailyWorkSession('usr_ergo_01', '2026-05-01');
    const worked = incrementDailyWorkSession(yesterday, 'optimal', 3600, day1).session;

    const afterMidnight = incrementDailyWorkSession(worked, 'moderate', 15, day2);
    expect(afterMidnight.rolledOverFrom).not.toBeNull();
    expect(afterMidnight.rolledOverFrom?.dateKey).toBe('2026-05-01');
    expect(afterMidnight.rolledOverFrom?.optimalSec).toBe(3600);
    expect(afterMidnight.session.dateKey).toBe('2026-05-02');
    expect(afterMidnight.session.optimalSec).toBe(0);
    expect(afterMidnight.session.moderateSec).toBe(15);
  });

  it('merges local and server sessions non-destructively using Math.max', () => {
    const local = {
      ...createEmptyDailyWorkSession('usr_ergo_01', '2026-05-01'),
      optimalSec: 420,
      moderateSec: 30,
      highRiskSec: 10,
      optimalMins: 7,
      moderateMins: 0.5,
      highRiskMins: 0.17,
    };
    const remote = {
      ...createEmptyDailyWorkSession('usr_ergo_01', '2026-05-01'),
      optimalSec: 300,
      moderateSec: 90,
      highRiskSec: 25,
      optimalMins: 5,
      moderateMins: 1.5,
      highRiskMins: 0.42,
    };

    const merged = mergeDailyWorkSessions(local, remote);
    expect(merged.optimalSec).toBe(420);
    expect(merged.moderateSec).toBe(90);
    expect(merged.highRiskSec).toBe(25);
  });

  it('pauses work tracking when guardian is off, tab is hidden, or user is idle >= 2 minutes', () => {
    const now = 1_000_000;
    expect(
      shouldPauseWorkTracking({
        guardianEnabled: false,
        isTabVisible: true,
        lastActivityMs: now,
        nowMs: now + 1000,
      })
    ).toEqual({ paused: true, reason: 'guardian_off' });

    expect(
      shouldPauseWorkTracking({
        guardianEnabled: true,
        isTabVisible: false,
        lastActivityMs: now,
        nowMs: now + 1000,
      })
    ).toEqual({ paused: true, reason: 'tab_hidden' });

    expect(
      shouldPauseWorkTracking({
        guardianEnabled: true,
        isTabVisible: true,
        lastActivityMs: now,
        nowMs: now + DEFAULT_IDLE_PAUSE_MS,
      })
    ).toEqual({ paused: true, reason: 'idle' });

    expect(
      shouldPauseWorkTracking({
        guardianEnabled: true,
        isTabVisible: true,
        lastActivityMs: now,
        nowMs: now + DEFAULT_IDLE_PAUSE_MS - 1000,
      })
    ).toEqual({ paused: false, reason: 'active' });

    // 24/7 continuous background camera monitoring stays active even when tab is hidden or user is working in another desktop app
    expect(
      shouldPauseWorkTracking({
        guardianEnabled: true,
        isTabVisible: false,
        lastActivityMs: now,
        nowMs: now + DEFAULT_IDLE_PAUSE_MS + 60_000,
        continuousBackgroundActive: true,
      })
    ).toEqual({ paused: false, reason: 'active' });
  });

  it('maps posture telemetry states and statuses to optimal, moderate, and highRisk work buckets', () => {
    expect(resolvePostureWorkBucket('OPTIMAL', 'optimal')).toBe('optimal');
    expect(resolvePostureWorkBucket('TRANSIENT_SHIFT', 'attention')).toBe('moderate');
    expect(resolvePostureWorkBucket('STATIC_FATIGUE', 'attention')).toBe('moderate');
    expect(resolvePostureWorkBucket('SUSTAINED_DEVIATION', 'severe')).toBe('highRisk');
    expect(resolvePostureWorkBucket('OPTIMAL', 'severe')).toBe('highRisk');
  });
});

describe('Per-user Biometric Posture Log hydration & isolation', () => {
  it('converts server telemetry records to BiometricLogEntry and enforces strict userId isolation', () => {
    const serverRecord1: TelemetryLikeRecord = {
      id: 'rec_1',
      userId: 'usr_ergo_01',
      neckFlexion: 12.4,
      shoulderTilt: 1.5,
      torsoLean: 3.2,
      proximity: 54,
      ergoScore: 88,
      fsmState: 'OPTIMAL',
      deviceTilt: { pitch: 8, roll: 1 },
      timestamp: '2026-05-01T10:00:00.000Z',
    };

    const otherUserServerRecord: TelemetryLikeRecord = {
      ...serverRecord1,
      id: 'rec_other_srv',
      userId: 'usr_ergo_02',
      timestamp: '2026-05-01T10:03:00.000Z',
    };

    const fromServer = telemetryRecordToBiometricEntry(serverRecord1, 'usr_ergo_01', 'desktop');

    const otherUserLocalEntry: BiometricLogEntry = {
      ...fromServer,
      id: 'rec_other',
      userId: 'usr_ergo_02',
      timestamp: '2026-05-01T10:05:00.000Z',
    };

    const localNewerEntry: BiometricLogEntry = {
      ...fromServer,
      id: 'bio_local_2',
      timestamp: '2026-05-01T10:01:00.000Z',
      ergoScore: 82,
      neckFlexion: 16.2,
    };

    // Duplicate of serverRecord1 (same userId, timestamp second, and posture angles)
    const duplicateEntry: BiometricLogEntry = {
      ...fromServer,
      id: 'bio_dup',
    };

    const merged = mergeBiometricLogEntries(
      'usr_ergo_01',
      [localNewerEntry, otherUserLocalEntry, duplicateEntry],
      [serverRecord1, otherUserServerRecord],
      'desktop'
    );

    expect(merged).toHaveLength(2);
    expect(merged.every((e) => e.userId === 'usr_ergo_01')).toBe(true);
    expect(merged[0].timestamp).toBe('2026-05-01T10:01:00.000Z');
    expect(merged[1].timestamp).toBe('2026-05-01T10:00:00.000Z');
  });
});

describe('calculateOptimalRestMoment', () => {
  const fixedNow = new Date(2026, 4, 1, 10, 0, 0);

  it('suggests a calm baseline micro-break on a fresh 0h 00m session', () => {
    const res = calculateOptimalRestMoment({ optimalSec: 0, moderateSec: 0, highRiskSec: 0 }, fixedNow);
    expect(res.urgency).toBe('calm');
    expect(res.ratioDisplay).toBe('0.00:1');
    expect(res.suggestedInMins).toBe(25);
    expect(res.recommendedAction).toBe('reset');
  });

  it('follows 30-minute ergonomic cadence when only Optimal time is logged', () => {
    const res = calculateOptimalRestMoment({ optimalSec: 1200, moderateSec: 0, highRiskSec: 0 }, fixedNow);
    expect(res.urgency).toBe('calm');
    expect(res.ratio).toBe(0);
    expect(res.suggestedInMins).toBe(10);
    expect(res.restDurationMins).toBe(2);
  });

  it('returns steady urgency when High-Risk : Optimal ratio is below 0.15', () => {
    const res = calculateOptimalRestMoment({ optimalSec: 1000, moderateSec: 60, highRiskSec: 80 }, fixedNow);
    expect(res.urgency).toBe('steady');
    expect(res.ratioDisplay).toBe('0.08:1');
    expect(res.suggestedInMins).toBeGreaterThanOrEqual(5);
    expect(res.suggestedInMins).toBeLessThanOrEqual(24);
  });

  it('shortens wait time to 3-12m when High-Risk : Optimal ratio is elevated (0.15-0.34)', () => {
    const res = calculateOptimalRestMoment({ optimalSec: 600, moderateSec: 0, highRiskSec: 150 }, fixedNow);
    expect(res.urgency).toBe('soon');
    expect(res.ratioDisplay).toBe('0.25:1');
    expect(res.suggestedInMins).toBeGreaterThanOrEqual(3);
    expect(res.suggestedInMins).toBeLessThanOrEqual(12);
    expect(res.recommendedAction).toBe('reset');
  });

  it('triggers immediate 5-minute mobility break when High-Risk : Optimal ratio >= 0.35 or optimal is zero with sustained high-risk', () => {
    const highRatio = calculateOptimalRestMoment({ optimalSec: 200, moderateSec: 0, highRiskSec: 90 }, fixedNow);
    expect(highRatio.urgency).toBe('now');
    expect(highRatio.suggestedInMins).toBe(0);
    expect(highRatio.restDurationMins).toBe(5);
    expect(highRatio.recommendedAction).toBe('workout');
    expect(highRatio.ratioDisplay).toBe('0.45:1');

    const zeroOptimal = calculateOptimalRestMoment({ optimalSec: 0, moderateSec: 0, highRiskSec: 45 }, fixedNow);
    expect(zeroOptimal.urgency).toBe('now');
    expect(zeroOptimal.suggestedInMins).toBe(0);
    expect(zeroOptimal.ratioDisplay).toBe('>1.00:1');
  });
});

describe('getFriendlyPopSuggestionKey', () => {
  it('returns balanced suggestion when posture and viewing distance are within safe targets', () => {
    expect(
      getFriendlyPopSuggestionKey({
        neckFlexion: 10,
        shoulderTilt: 1.2,
        torsoLean: 3,
        viewingDistanceCm: 55,
        fsmState: 'OPTIMAL',
        mode: 'desktop',
      })
    ).toBe('pip.suggestBalanced');
  });

  it('returns specific actionable suggestions for static fatigue, neck, left/right shoulder, distance, and torso', () => {
    expect(
      getFriendlyPopSuggestionKey({
        neckFlexion: 10,
        shoulderTilt: 1,
        torsoLean: 2,
        viewingDistanceCm: 55,
        fsmState: 'STATIC_FATIGUE',
      })
    ).toBe('pip.suggestStretch');

    expect(
      getFriendlyPopSuggestionKey({
        neckFlexion: 22,
        shoulderTilt: 1,
        torsoLean: 3,
        viewingDistanceCm: 55,
        fsmState: 'SUSTAINED_DEVIATION',
      })
    ).toBe('pip.suggestNeck');

    expect(
      getFriendlyPopSuggestionKey({
        neckFlexion: 10,
        shoulderTilt: 5.4,
        torsoLean: 2,
        viewingDistanceCm: 55,
        fsmState: 'TRANSIENT_SHIFT',
      })
    ).toBe('pip.suggestRightShoulder');

    expect(
      getFriendlyPopSuggestionKey({
        neckFlexion: 10,
        shoulderTilt: -5.4,
        torsoLean: 2,
        viewingDistanceCm: 55,
        fsmState: 'TRANSIENT_SHIFT',
      })
    ).toBe('pip.suggestLeftShoulder');

    expect(
      getFriendlyPopSuggestionKey({
        neckFlexion: 10,
        shoulderTilt: 1,
        torsoLean: 2,
        viewingDistanceCm: 36,
        fsmState: 'TRANSIENT_SHIFT',
        mode: 'desktop',
      })
    ).toBe('pip.suggestTooClose');

    expect(
      getFriendlyPopSuggestionKey({
        neckFlexion: 10,
        shoulderTilt: 1,
        torsoLean: 9.5,
        viewingDistanceCm: 55,
        fsmState: 'TRANSIENT_SHIFT',
      })
    ).toBe('pip.suggestTorso');
  });
});

