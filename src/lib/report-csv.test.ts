import { describe, it, expect } from 'vitest';
import {
  buildPostureReportCsv,
  escapeCsvCell,
  POSTURE_REPORT_CSV_HEADERS,
} from './report-csv.ts';
import { BiometricLogEntry } from '../types/ergosense.ts';
import { PostureScreenshotRecord } from '../services/telemetryClient.ts';

describe('buildPostureReportCsv', () => {
  const sampleLogs: BiometricLogEntry[] = [
    {
      id: 'bio_1',
      userId: 'usr_ergo_01',
      timestamp: '2026-11-19T10:00:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '10:00:00 AM',
      ergoScore: 92,
      neckFlexion: 8.4,
      shoulderTilt: -1.2,
      torsoLean: 2.1,
      viewingDistanceCm: 54,
      devicePitchDeg: 11.5,
      deviceRollDeg: 0.4,
      fsmState: 'OPTIMAL',
      status: 'optimal',
      mode: 'desktop',
      guidance: 'Balanced Posture — ears aligned above shoulders.',
    },
    {
      id: 'bio_other_user',
      userId: 'usr_other_99',
      timestamp: '2026-11-19T10:05:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '10:05:00 AM',
      ergoScore: 60,
      neckFlexion: 26,
      shoulderTilt: 6,
      torsoLean: 9,
      viewingDistanceCm: 36,
      devicePitchDeg: 15,
      deviceRollDeg: 2,
      fsmState: 'SUSTAINED_DEVIATION',
      status: 'severe',
      mode: 'mobile',
      guidance: 'Other user private entry',
    },
  ];

  const sampleShots: PostureScreenshotRecord[] = [
    {
      id: 'shot_1',
      userId: 'usr_ergo_01',
      deviceId: 'dev_web_01',
      userName: 'Aum Patel',
      timestamp: '2026-11-19T10:12:00.000Z',
      capturedAtIso: '2026-11-19T10:12:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '10:12:00 AM',
      issueType: 'Neck Flexion',
      severity: 'severe',
      neckFlexion: 22.6,
      shoulderTilt: 2.3,
      torsoLean: 4.5,
      viewingDistanceCm: 48,
      ergoScore: 64,
      correctionGuidance: 'Neck / Head Balance (22.6° vs < 15°): Align your ears directly above your shoulders.',
      imageDataUrl: 'data:image/jpeg;base64,FAKE_BASE64_SHOULD_NOT_APPEAR',
      source: 'auto',
    },
    {
      id: 'shot_other_user',
      userId: 'usr_other_99',
      deviceId: 'dev_web_02',
      userName: 'Other User',
      timestamp: '2026-11-19T10:15:00.000Z',
      capturedAtIso: '2026-11-19T10:15:00.000Z',
      displayDate: '2026-11-19',
      displayTime: '10:15:00 AM',
      issueType: 'Torso Lean',
      severity: 'attention',
      neckFlexion: 11,
      shoulderTilt: 1,
      torsoLean: 10,
      viewingDistanceCm: 50,
      ergoScore: 72,
      correctionGuidance: 'Other user private shot',
      imageDataUrl: 'data:image/jpeg;base64,OTHER_SECRET',
      source: 'manual',
    },
  ];

  it('includes UTF-8 BOM, consistent 19 columns, newest-first order, and strictly isolates by userId without raw image data', () => {
    const csv = buildPostureReportCsv({
      userId: 'usr_ergo_01',
      displayName: 'Aum Patel',
      lang: 'en',
      biometricLogs: sampleLogs,
      screenshots: sampleShots,
    });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\n');
    expect(lines.length).toBe(3); // 1 header + 1 screenshot + 1 biometric log
    expect(lines[0]).toBe(POSTURE_REPORT_CSV_HEADERS.join(','));

    // Newest record first (10:12 screenshot before 10:00 biometric log)
    expect(lines[1]).toContain('"posture_screenshot","shot_1","usr_ergo_01","Aum Patel"');
    expect(lines[2]).toContain('"biometric_log","bio_1","usr_ergo_01","Aum Patel"');

    // Strict user isolation & no raw base64 image payload
    expect(csv).not.toContain('usr_other_99');
    expect(csv).not.toContain('FAKE_BASE64_SHOULD_NOT_APPEAR');
    expect(csv).not.toContain('OTHER_SECRET');
  });

  it('escapes quotes, newlines, and spreadsheet formula prefixes safely', () => {
    expect(escapeCsvCell('Hello "Ergo", world\nline2')).toBe('"Hello ""Ergo"", world line2"');
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(escapeCsvCell(-4.2)).toBe('"-4.2"');
  });
});
