import { describe, it, expect } from 'vitest';
import {
  buildPrintablePostureReportHtml,
  computeBiometricLogTrends,
  PrintableReportLabels,
} from './report-pdf.ts';
import { BiometricLogEntry } from '../types/ergosense.ts';
import {
  DEFAULT_PREFS,
  createDefaultTelemetryForUser,
  LiveTelemetry,
  PostureScreenshotRecord,
} from '../services/telemetryClient.ts';

const MOCK_LABELS: PrintableReportLabels = {
  docTitle: 'ErgoSense AI — Posture & Biometric Report',
  subtitle: 'Print-ready clinical posture stats, biometric log trends, and captured evidence.',
  generatedAt: 'Generated',
  profileLabel: 'Profile',
  calibrationLabel: 'Baseline',
  calibratedText: 'Calibrated',
  defaultBaselineText: 'Default baseline',
  currentStatsTitle: 'Current Posture Stats',
  ergoScoreLabel: 'ErgoScore',
  neckLabel: 'Neck',
  shoulderLabel: 'Shoulder',
  torsoLabel: 'Torso',
  distanceLabel: 'Distance',
  shiftSectionTitle: 'Daily Shift Breakdown',
  totalWorkedLabel: 'Worked',
  optimalLabel: 'Optimal',
  moderateLabel: 'Moderate',
  highRiskLabel: 'High-Risk',
  trendsSectionTitle: 'Biometric Log Trends',
  trendImproving: 'Improving',
  trendStable: 'Stable',
  trendDeclining: 'Needs Attention',
  samplesLabel: 'Log Entries',
  avgScoreLabel: 'Avg ErgoScore',
  avgNeckLabel: 'Avg Neck Flexion',
  peakNeckLabel: 'Peak',
  optimalRateLabel: 'Optimal Rate',
  trendChartTitle: 'ErgoScore & Neck Flexion Trend',
  recentLogsTitle: 'Recent Biometric Log Entries',
  noLogsText: 'No biometric logs recorded.',
  colTime: 'Date & Time',
  colMode: 'Mode',
  colScore: 'Score',
  colAngles: 'Neck / Sh / Torso / Dist',
  colState: 'State',
  colGuidance: 'Guidance',
  capturesSectionTitle: 'Captured Posture Deviation Evidence',
  noCapturesText: 'No posture captures yet.',
  guidanceLabel: 'Correction Guidance',
  sourceManual: 'Manual Capture',
  sourceAuto: 'Auto-Captured',
  hrsShort: 'h',
  minsShort: 'm',
  footerNote: 'ErgoSense AI Browser-Local Ergonomics Report',
};

describe('report-pdf — Biometric Log Trends & Print-Friendly HTML Document', () => {
  const logs: BiometricLogEntry[] = [
    {
      id: 'b1',
      userId: 'usr_ergo_01',
      timestamp: '2026-11-19T09:00:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '09:00:00 AM',
      ergoScore: 72,
      neckFlexion: 19.5,
      shoulderTilt: 3.1,
      torsoLean: 4.0,
      viewingDistanceCm: 44,
      devicePitchDeg: 10,
      deviceRollDeg: 0,
      fsmState: 'TRANSIENT_SHIFT',
      status: 'attention',
      mode: 'desktop',
      guidance: 'Align your ears directly above your shoulders.',
    },
    {
      id: 'b2',
      userId: 'usr_ergo_01',
      timestamp: '2026-11-19T09:30:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '09:30:00 AM',
      ergoScore: 91,
      neckFlexion: 8.5,
      shoulderTilt: 1.1,
      torsoLean: 2.0,
      viewingDistanceCm: 54,
      devicePitchDeg: 10,
      deviceRollDeg: 0,
      fsmState: 'OPTIMAL',
      status: 'optimal',
      mode: 'desktop',
      guidance: 'Balanced Posture.',
    },
    {
      id: 'b_other',
      userId: 'usr_other_99',
      timestamp: '2026-11-19T09:40:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '09:40:00 AM',
      ergoScore: 40,
      neckFlexion: 32,
      shoulderTilt: 8,
      torsoLean: 12,
      viewingDistanceCm: 30,
      devicePitchDeg: 14,
      deviceRollDeg: 3,
      fsmState: 'SUSTAINED_DEVIATION',
      status: 'severe',
      mode: 'mobile',
      guidance: 'SECRET_OTHER_USER_LOG',
    },
  ];

  const telemetry: LiveTelemetry = {
    ...createDefaultTelemetryForUser('usr_ergo_01'),
    id: 'tel_1',
    ergoScore: 90,
    neckFlexion: 9.2,
    shoulderTilt: 1.4,
    torsoLean: 2.3,
    proximity: 54,
    status: 'optimal',
    fsmState: 'OPTIMAL',
    timestamp: '2026-11-19T09:35:00.000Z',
  };

  const shots: PostureScreenshotRecord[] = [
    {
      id: 's1',
      userId: 'usr_ergo_01',
      deviceId: 'dev_1',
      userName: 'Aum Patel',
      timestamp: '2026-11-19T09:10:00.000Z',
      capturedAtIso: '2026-11-19T09:10:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '09:10:00 AM',
      issueType: 'Neck Flexion',
      severity: 'severe',
      neckFlexion: 23.4,
      shoulderTilt: 1.8,
      torsoLean: 3.1,
      viewingDistanceCm: 48,
      ergoScore: 66,
      correctionGuidance: 'Align your ears directly above your shoulders.',
      imageDataUrl: '',
      source: 'auto',
    },
    {
      id: 's_other',
      userId: 'usr_other_99',
      deviceId: 'dev_2',
      userName: 'Other User',
      timestamp: '2026-11-19T09:15:00.000Z',
      capturedAtIso: '2026-11-19T09:15:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '09:15:00 AM',
      issueType: 'Torso Lean',
      severity: 'attention',
      neckFlexion: 10,
      shoulderTilt: 1,
      torsoLean: 11,
      viewingDistanceCm: 50,
      ergoScore: 70,
      correctionGuidance: 'SECRET_OTHER_USER_SHOT',
      imageDataUrl: '',
      source: 'manual',
    },
  ];

  it('computes accurate improving trend deltas from chronological biometric logs', () => {
    const activeLogs = logs.filter((l) => l.userId === 'usr_ergo_01');
    const trends = computeBiometricLogTrends(activeLogs);

    expect(trends.sampleCount).toBe(2);
    expect(trends.avgErgoScore).toBe(82);
    expect(trends.peakNeckDeg).toBe(19.5);
    expect(trends.optimalPct).toBe(50);
    expect(trends.scoreDelta).toBe(19);
    expect(trends.trendDirection).toBe('improving');
  });

  it('builds a print-friendly HTML document with SVG trend chart, stats, and strict per-user isolation', () => {
    const html = buildPrintablePostureReportHtml({
      prefs: DEFAULT_PREFS,
      telemetry,
      workDistribution: { optimalMins: 120, moderateMins: 30, highRiskMins: 10 },
      biometricLogs: logs,
      screenshots: shots,
      lang: 'en',
      resolvedMode: 'desktop',
      labels: MOCK_LABELS,
      generatedAtIso: '2026-11-19T09:45:00.000Z',
    });

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('@page');
    expect(html).toContain('<svg viewBox=');
    expect(html).toContain('Improving (+19)');
    expect(html).toContain('Aum Patel');
    expect(html).toContain('23.4°');
    expect(html).not.toContain('SECRET_OTHER_USER_LOG');
    expect(html).not.toContain('SECRET_OTHER_USER_SHOT');
    expect(html).not.toContain('usr_other_99');
  });

  it('renders valid raster capture thumbnails and omits unsafe SVG data URLs', () => {
    const safeJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const unsafeSvg = 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+';
    const mixedShots: PostureScreenshotRecord[] = [
      { ...shots[0], id: 's_safe', imageDataUrl: safeJpeg },
      { ...shots[0], id: 's_svg', imageDataUrl: unsafeSvg },
    ];

    const html = buildPrintablePostureReportHtml({
      prefs: DEFAULT_PREFS,
      telemetry,
      workDistribution: { optimalMins: 60, moderateMins: 10, highRiskMins: 5 },
      biometricLogs: logs,
      screenshots: mixedShots,
      lang: 'en',
      resolvedMode: 'desktop',
      labels: MOCK_LABELS,
      generatedAtIso: '2026-11-19T09:45:00.000Z',
    });

    expect(html).toContain(safeJpeg);
    expect(html).not.toContain('data:image/svg+xml');
    expect(html).not.toContain(unsafeSvg);
  });
});

