import { describe, it, expect } from 'vitest';
import {
  AdminUserDetail,
  AdminUserSummary,
  buildAdminDetailedCsv,
  buildAdminExportJson,
  buildAdminSummaryCsv,
  buildSelectedUserDetailedCsv,
  buildSelectedUserDetailedJson,
  buildSelectedUserSummaryCsv,
  filterAndFormatUserDetail,
  mergeAdminUserSummaries,
} from './admin-export.ts';

function makeSummary(
  userId: string,
  overrides: Partial<AdminUserSummary> = {}
): AdminUserSummary {
  return {
    userId,
    displayName: userId === 'usr_ergo_01' ? 'Aum Patel' : 'Alex Morgan',
    email: `${userId}@ergosense.ai`,
    role: userId === 'usr_ergo_01' ? 'admin' : 'user',
    persona: 'students_developers',
    createdAt: '2026-10-01T08:00:00.000Z',
    faceSignatureEnrolled: true,
    faceSampleCount: 5,
    faceSource: 'facemesh',
    baselineCalibrated: true,
    baseline: null,
    latestTelemetry: {
      id: `tel_${userId}_1`,
      userId,
      deviceId: `edge-${userId}`,
      persona: 'students_developers',
      ergoScore: 91,
      neckFlexion: 10.2,
      shoulderTilt: 1.1,
      torsoLean: 2.8,
      zScore: 0.25,
      fsmState: 'OPTIMAL',
      deviceTilt: { pitch: 12, roll: 1 },
      ambientLight: 65,
      proximity: 56,
      blinkRate: 18,
      fatigueIndex: 16,
      activeWorkMinutes: 95,
      status: 'optimal',
      alertMessage: '',
      timestamp: '2026-11-20T09:00:00.000Z',
    },
    todayWorkSession: {
      userId,
      dateKey: '2026-11-20',
      optimalSec: 3600,
      moderateSec: 900,
      highRiskSec: 300,
      optimalMins: 60,
      moderateMins: 15,
      highRiskMins: 5,
      updatedAt: '2026-11-20T09:00:00.000Z',
    },
    telemetryCount: 24,
    biometricLogCount: 24,
    screenshotCount: 2,
    severeScreenshotCount: 1,
    lastActiveAt: '2026-11-20T09:00:00.000Z',
    ...overrides,
  };
}

describe('Admin Panel aggregation & export utilities', () => {
  it('merges server and local user summaries non-destructively while preserving strict userId separation', () => {
    const serverUsers = [
      makeSummary('usr_ergo_01', {
        screenshotCount: 2,
        biometricLogCount: 12,
      }),
      makeSummary('usr_ergo_02', {
        displayName: 'Alex Morgan',
        createdAt: '2026-10-05T08:00:00.000Z',
        faceSignatureEnrolled: false,
        faceSampleCount: 0,
      }),
    ];

    const localUsers = [
      makeSummary('usr_ergo_01', {
        screenshotCount: 4,
        biometricLogCount: 18,
        latestTelemetry: {
          ...makeSummary('usr_ergo_01').latestTelemetry,
          id: 'tel_local_newer',
          ergoScore: 84,
          neckFlexion: 14.8,
          timestamp: '2026-11-20T09:30:00.000Z',
        },
        todayWorkSession: {
          userId: 'usr_ergo_01',
          dateKey: '2026-11-20',
          optimalSec: 4200,
          moderateSec: 1200,
          highRiskSec: 300,
          optimalMins: 70,
          moderateMins: 20,
          highRiskMins: 5,
          updatedAt: '2026-11-20T09:30:00.000Z',
        },
      }),
      makeSummary('usr_face_new', {
        displayName: 'Priya Shah',
        createdAt: '2026-11-20T09:15:00.000Z',
      }),
    ];

    const merged = mergeAdminUserSummaries(serverUsers, localUsers);
    expect(merged.map((u) => u.userId)).toEqual([
      'usr_ergo_01',
      'usr_ergo_02',
      'usr_face_new',
    ]);

    const aum = merged.find((u) => u.userId === 'usr_ergo_01')!;
    expect(aum.latestTelemetry.ergoScore).toBe(84);
    expect(aum.screenshotCount).toBe(4);
    expect(aum.biometricLogCount).toBe(18);
    expect(aum.todayWorkSession.optimalMins).toBe(70);

    const alex = merged.find((u) => u.userId === 'usr_ergo_02')!;
    expect(alex.latestTelemetry.ergoScore).toBe(91);
    expect(alex.faceSignatureEnrolled).toBe(false);
  });

  it('builds RFC-4180 summary CSV with one row per user and escaped values', () => {
    const users = [
      makeSummary('usr_ergo_01', { displayName: 'Patel, "Aum"' }),
      makeSummary('usr_ergo_02', { displayName: 'Alex Morgan' }),
    ];

    const csv = buildAdminSummaryCsv(users);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('user_id,display_name,email');
    expect(lines[1]).toContain('"Patel, ""Aum"""');
    expect(lines[2]).toContain('usr_ergo_02,Alex Morgan');
  });

  it('builds detailed CSV and JSON strictly tagging records with userId and excluding raw image blobs from JSON', () => {
    const u1 = makeSummary('usr_ergo_01');
    const detail: AdminUserDetail = {
      summary: u1,
      personalBaseline: null,
      workHistory: [u1.todayWorkSession],
      telemetryHistory: [u1.latestTelemetry],
      biometricLogs: [
        {
          id: 'log_1',
          userId: 'usr_ergo_01',
          timestamp: '2026-11-20T09:10:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:10:00 AM',
          ergoScore: 88,
          neckFlexion: 11.4,
          shoulderTilt: 1.2,
          torsoLean: 3.1,
          viewingDistanceCm: 54,
          devicePitchDeg: 14,
          deviceRollDeg: 1,
          fsmState: 'OPTIMAL',
          status: 'optimal',
          mode: 'desktop',
          guidance: 'Balanced posture maintained.',
        },
        {
          // Foreign user entry must be excluded during export
          id: 'log_foreign',
          userId: 'usr_ergo_02',
          timestamp: '2026-11-20T09:12:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:12:00 AM',
          ergoScore: 70,
          neckFlexion: 20,
          shoulderTilt: 4,
          torsoLean: 6,
          viewingDistanceCm: 40,
          devicePitchDeg: 14,
          deviceRollDeg: 2,
          fsmState: 'SUSTAINED_DEVIATION',
          status: 'severe',
          mode: 'desktop',
          guidance: 'Raise chin.',
        },
      ],
      screenshots: [
        {
          id: 'shot_1',
          userId: 'usr_ergo_01',
          userName: 'Aum Patel',
          deviceId: 'edge-usr_ergo_01',
          capturedAtIso: '2026-11-20T09:15:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:15:00 AM',
          issueType: 'Neck Flexion',
          severity: 'severe',
          neckFlexion: 22.4,
          shoulderTilt: 2.1,
          torsoLean: 4.5,
          viewingDistanceCm: 44,
          ergoScore: 63,
          correctionGuidance: 'Lift chin gently and align ears over shoulders.',
          imageDataUrl: 'data:image/jpeg;base64,HUGE_PAYLOAD',
          source: 'auto',
          timestamp: '2026-11-20T09:15:00.000Z',
        },
      ],
    };

    const detailedCsv = buildAdminDetailedCsv([detail]);
    expect(detailedCsv).toContain('USER_SUMMARY,usr_ergo_01');
    expect(detailedCsv).toContain('BIOMETRIC_LOG,usr_ergo_01');
    expect(detailedCsv).toContain('POSTURE_SCREENSHOT,usr_ergo_01');
    expect(detailedCsv).not.toContain('log_foreign');
    expect(detailedCsv).not.toContain('usr_ergo_02');

    const detailedJson = JSON.parse(
      buildAdminExportJson('detailed', [u1], [detail])
    );
    expect(detailedJson.exportScope).toBe('detailed');
    expect(detailedJson.users[0].biometricLogs).toHaveLength(1);
    expect(detailedJson.users[0].screenshots).toHaveLength(1);
    expect(detailedJson.users[0].screenshots[0].imageDataUrl).toBeUndefined();
    expect(detailedJson.users[0].screenshots[0].issueType).toBe('Neck Flexion');
  });

  it('builds comprehensive selected-user CSV and JSON datasets covering baseline, work history, telemetry, biometric logs, and screenshots with strict userId isolation', () => {
    const u1 = makeSummary('usr_ergo_01');
    const detail: AdminUserDetail = {
      summary: u1,
      personalBaseline: {
        cervicalFlexion: { mean: 10.2, stdDev: 1.5, minComfortable: 6, maxComfortable: 15 },
        torsoInclination: { mean: 3.1, stdDev: 0.9, minComfortable: 0, maxComfortable: 6 },
        shoulderAsymmetry: { mean: 0.02, stdDev: 0.01, minComfortable: 0, maxComfortable: 0.05 },
        baselineZDepth: -0.42,
        shoulderPixelWidth: 256,
        neutralNeckOffsetDeg: 9.8,
        neutralShoulderTiltDeg: 0.4,
        neutralTorsoOffsetDeg: 2.6,
        calibratedAt: Date.parse('2026-11-20T08:00:00.000Z'),
        isCalibrated: true,
        phaseACompleted: true,
        phaseBCompleted: false,
      },
      workHistory: [
        u1.todayWorkSession,
        {
          userId: 'usr_ergo_02',
          dateKey: '2026-11-20',
          optimalSec: 999,
          moderateSec: 0,
          highRiskSec: 0,
          optimalMins: 16,
          moderateMins: 0,
          highRiskMins: 0,
          updatedAt: '2026-11-20T09:00:00.000Z',
        },
      ],
      telemetryHistory: [
        u1.latestTelemetry,
        {
          ...u1.latestTelemetry,
          id: 'tel_usr_ergo_01_peak',
          ergoScore: 73,
          neckFlexion: 19.6,
          shoulderTilt: -3.8,
          torsoLean: 6.4,
          proximity: 46,
          status: 'attention',
          timestamp: '2026-11-20T09:20:00.000Z',
        },
        {
          ...u1.latestTelemetry,
          id: 'tel_foreign_leak',
          userId: 'usr_ergo_02',
          ergoScore: 40,
        },
      ],
      biometricLogs: [
        {
          id: 'bio_1',
          userId: 'usr_ergo_01',
          timestamp: '2026-11-20T09:10:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:10:00 AM',
          ergoScore: 88,
          neckFlexion: 11.4,
          shoulderTilt: 1.2,
          torsoLean: 3.1,
          viewingDistanceCm: 54,
          devicePitchDeg: 14,
          deviceRollDeg: 1,
          fsmState: 'OPTIMAL',
          status: 'optimal',
          mode: 'desktop',
          guidance: 'Balanced posture maintained.',
        },
      ],
      screenshots: [
        {
          id: 'shot_1',
          userId: 'usr_ergo_01',
          userName: 'Aum Patel',
          deviceId: 'edge-usr_ergo_01',
          capturedAtIso: '2026-11-20T09:15:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:15:00 AM',
          issueType: 'Neck Flexion',
          severity: 'severe',
          neckFlexion: 22.4,
          shoulderTilt: 2.1,
          torsoLean: 4.5,
          viewingDistanceCm: 44,
          ergoScore: 63,
          correctionGuidance: 'Lift chin gently and align ears over shoulders.',
          imageDataUrl: 'data:image/jpeg;base64,HUGE_PAYLOAD',
          source: 'auto',
          timestamp: '2026-11-20T09:15:00.000Z',
        },
      ],
    };

    const userCsv = buildSelectedUserDetailedCsv(detail);
    expect(userCsv).toContain('USER_SUMMARY,usr_ergo_01');
    expect(userCsv).toContain('CALIBRATION_BASELINE,usr_ergo_01');
    expect(userCsv).toContain('WORK_SESSION,usr_ergo_01');
    expect(userCsv).toContain('TELEMETRY_HISTORY,usr_ergo_01');
    expect(userCsv).toContain('BIOMETRIC_LOG,usr_ergo_01');
    expect(userCsv).toContain('POSTURE_SCREENSHOT,usr_ergo_01');
    expect(userCsv).not.toContain('usr_ergo_02');
    expect(userCsv).not.toContain('tel_foreign_leak');

    const userJson = JSON.parse(buildSelectedUserDetailedJson(detail));
    expect(userJson.exportScope).toBe('selected_user_detailed');
    expect(userJson.userId).toBe('usr_ergo_01');
    expect(userJson.telemetryStats.avgErgoScore).toBe(82);
    expect(userJson.telemetryStats.peakNeckFlexionDeg).toBe(19.6);
    expect(userJson.telemetryStats.peakShoulderTiltDeg).toBe(3.8);
    expect(userJson.telemetryStats.totalTelemetryRecords).toBe(2);
    expect(userJson.telemetryStats.totalBiometricLogs).toBe(1);
    expect(userJson.telemetryStats.totalScreenshots).toBe(1);
    expect(userJson.telemetryStats.severeScreenshots).toBe(1);
    expect(userJson.workHistory).toHaveLength(1);
    expect(userJson.telemetryHistory).toHaveLength(2);
    expect(userJson.screenshots[0].imageDataUrl).toBeUndefined();
  });

  it('filters, deduplicates, sorts, and formats selected-user telemetry and logs for User Summary CSV and Full History JSON', () => {
    const u1 = makeSummary('usr_ergo_01');
    const detail: AdminUserDetail = {
      summary: u1,
      personalBaseline: null,
      workHistory: [
        u1.todayWorkSession,
        {
          userId: 'usr_ergo_01',
          dateKey: '2026-10-01',
          optimalSec: 1800,
          moderateSec: 600,
          highRiskSec: 0,
          optimalMins: 30,
          moderateMins: 10,
          highRiskMins: 0,
          updatedAt: '2026-10-01T17:00:00.000Z',
        },
      ],
      telemetryHistory: [
        {
          ...u1.latestTelemetry,
          id: 'tel_old_severe',
          ergoScore: 54.6,
          neckFlexion: 25.44,
          shoulderTilt: -5.26,
          torsoLean: 8.74,
          proximity: 39.4,
          status: 'severe',
          timestamp: '2026-10-01T10:00:00.000Z',
        },
        {
          ...u1.latestTelemetry,
          id: 'tel_today_severe',
          ergoScore: 61.2,
          neckFlexion: 23.16,
          shoulderTilt: 4.18,
          torsoLean: 7.42,
          proximity: 42.8,
          status: 'severe',
          timestamp: '2026-11-20T09:45:00.000Z',
        },
        // Duplicate ID should be deduplicated
        {
          ...u1.latestTelemetry,
          id: 'tel_today_severe',
          ergoScore: 61.2,
          neckFlexion: 23.16,
          shoulderTilt: 4.18,
          torsoLean: 7.42,
          proximity: 42.8,
          status: 'severe',
          timestamp: '2026-11-20T09:45:00.000Z',
        },
        {
          ...u1.latestTelemetry,
          id: 'tel_today_optimal',
          ergoScore: 93,
          neckFlexion: 8.2,
          shoulderTilt: 0.9,
          torsoLean: 2.1,
          proximity: 58,
          status: 'optimal',
          timestamp: '2026-11-20T09:50:00.000Z',
        },
        {
          ...u1.latestTelemetry,
          id: 'tel_foreign',
          userId: 'usr_ergo_02',
          ergoScore: 30,
          status: 'severe',
          timestamp: '2026-11-20T09:55:00.000Z',
        },
      ],
      biometricLogs: [
        {
          id: 'log_today_severe',
          userId: 'usr_ergo_01',
          timestamp: '2026-11-20T09:45:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:45:00 AM',
          ergoScore: 61.2,
          neckFlexion: 23.16,
          shoulderTilt: 4.18,
          torsoLean: 7.42,
          viewingDistanceCm: 42.8,
          devicePitchDeg: 15.26,
          deviceRollDeg: 1.84,
          fsmState: 'SUSTAINED_DEVIATION',
          status: 'severe',
          mode: 'desktop',
          guidance: 'Lift chin gently.',
        },
        {
          id: 'log_today_optimal',
          userId: 'usr_ergo_01',
          timestamp: '2026-11-20T09:50:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:50:00 AM',
          ergoScore: 93,
          neckFlexion: 8.2,
          shoulderTilt: 0.9,
          torsoLean: 2.1,
          viewingDistanceCm: 58,
          devicePitchDeg: 12,
          deviceRollDeg: 0.5,
          fsmState: 'OPTIMAL',
          status: 'optimal',
          mode: 'desktop',
          guidance: 'Balanced posture.',
        },
      ],
      screenshots: [
        {
          id: 'shot_today_severe',
          userId: 'usr_ergo_01',
          userName: 'Aum Patel',
          deviceId: 'edge-usr_ergo_01',
          capturedAtIso: '2026-11-20T09:45:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:45:00 AM',
          issueType: 'Neck Flexion',
          severity: 'severe',
          neckFlexion: 23.16,
          shoulderTilt: 4.18,
          torsoLean: 7.42,
          viewingDistanceCm: 42.8,
          ergoScore: 61.2,
          correctionGuidance: 'Lift chin gently.',
          imageDataUrl: 'data:image/jpeg;base64,RAW',
          source: 'auto',
          timestamp: '2026-11-20T09:45:00.000Z',
        },
      ],
    };

    const referenceNowMs = Date.parse('2026-11-20T10:00:00.000Z');
    const filtered = filterAndFormatUserDetail(detail, {
      dateRange: 'today',
      statusFilter: 'severe',
      referenceDateKey: '2026-11-20',
      referenceNowMs,
    });

    expect(filtered.telemetryHistory).toHaveLength(1);
    expect(filtered.telemetryHistory[0].id).toBe('tel_today_severe');
    expect(filtered.telemetryHistory[0].ergoScore).toBe(61);
    expect(filtered.telemetryHistory[0].neckFlexion).toBe(23.2);
    expect(filtered.telemetryHistory[0].proximity).toBe(43);
    expect(filtered.biometricLogs).toHaveLength(1);
    expect(filtered.biometricLogs[0].devicePitchDeg).toBe(15.3);
    expect(filtered.workHistory).toHaveLength(1);
    expect(filtered.workHistory[0].dateKey).toBe('2026-11-20');
    expect(filtered.screenshots).toHaveLength(1);
    expect(filtered.telemetryStats.severeRecords).toBe(1);
    expect(filtered.telemetryStats.optimalRecords).toBe(0);

    const summaryCsv = buildSelectedUserSummaryCsv(detail, {
      dateRange: 'today',
      statusFilter: 'severe',
      referenceDateKey: '2026-11-20',
      referenceNowMs,
    });
    const csvLines = summaryCsv.split('\r\n');
    expect(csvLines).toHaveLength(2);
    expect(csvLines[0]).toContain('filter_date_range,filter_status');
    expect(csvLines[0]).toContain('avg_ergo_score,min_ergo_score,max_ergo_score');
    expect(csvLines[1]).toContain('usr_ergo_01,Aum Patel');
    expect(csvLines[1]).toContain(',today,severe,');
    expect(csvLines[1]).not.toContain('usr_ergo_02');

    const fullJson = JSON.parse(
      buildSelectedUserDetailedJson(detail, {
        dateRange: '7d',
        statusFilter: 'all',
        referenceDateKey: '2026-11-20',
        referenceNowMs,
      })
    );
    expect(fullJson.appliedFilters).toEqual({
      dateRange: '7d',
      statusFilter: 'all',
    });
    // Excludes 2026-10-01 and foreign user, deduplicates tel_today_severe, sorts newest first
    expect(fullJson.telemetryHistory.map((r: { id: string }) => r.id)).toEqual([
      'tel_today_optimal',
      'tel_today_severe',
    ]);

    // Selected-user detailed CSV respects the same dateRange and statusFilter options
    const filteredDetailedCsv = buildSelectedUserDetailedCsv(detail, {
      dateRange: 'today',
      statusFilter: 'severe',
      referenceDateKey: '2026-11-20',
      referenceNowMs,
    });
    const telemetryCsvRows = filteredDetailedCsv
      .split('\r\n')
      .filter((line) => line.startsWith('TELEMETRY_HISTORY,'));
    expect(telemetryCsvRows).toHaveLength(1);
    expect(telemetryCsvRows[0]).toContain('2026-11-20T09:45:00.000Z,61,severe');
    expect(filteredDetailedCsv).not.toContain('2026-11-20T09:50:00.000Z');
    expect(filteredDetailedCsv).not.toContain('2026-10-01T10:00:00.000Z');
    expect(filteredDetailedCsv).not.toContain('usr_ergo_02');
  });

  it('neutralizes formula-triggering display names and guidance cells while keeping negative tilt numbers numeric', () => {
    const u1 = makeSummary('usr_ergo_01', { displayName: '=SUM(A1:A9)' });
    const summaryCsv = buildAdminSummaryCsv([u1]);
    expect(summaryCsv).toContain("'=SUM(A1:A9)");

    const detail: AdminUserDetail = {
      summary: u1,
      personalBaseline: null,
      workHistory: [],
      telemetryHistory: [
        {
          ...u1.latestTelemetry,
          id: 'tel_neg',
          shoulderTilt: -4.2,
          alertMessage: '+HYPERLINK("https://example.com")',
        },
      ],
      biometricLogs: [
        {
          id: 'log_neg',
          userId: 'usr_ergo_01',
          timestamp: '2026-11-20T09:10:00.000Z',
          displayDate: '2026-11-20',
          displayTime: '09:10:00 AM',
          ergoScore: 84,
          neckFlexion: 12.1,
          shoulderTilt: -4.2,
          torsoLean: 2.3,
          viewingDistanceCm: 54,
          devicePitchDeg: -11.5,
          deviceRollDeg: -2.4,
          fsmState: 'OPTIMAL',
          status: 'optimal',
          mode: 'desktop',
          guidance: '@CMD("calc")',
        },
      ],
      screenshots: [],
    };
    const detailedCsv = buildSelectedUserDetailedCsv(detail);
    expect(detailedCsv).toContain("'=SUM(A1:A9)");
    expect(detailedCsv).toContain("'@CMD");
    expect(detailedCsv).toContain(',-4.2,');
  });
});


