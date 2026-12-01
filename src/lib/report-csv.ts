import { BiometricLogEntry, SupportedLanguage } from '../types/ergosense.ts';
import { PostureScreenshotRecord } from '../services/telemetryClient.ts';
import {
  translatePostureIssueType,
  translateStoredGuidanceText,
} from '../i18n/translations.ts';
import {
  escapeSafeCsvCell,
  safeFiniteNumber,
  safeFixed,
  safeTimestampMs,
} from './input-sanitizers.ts';

export const POSTURE_REPORT_CSV_HEADERS = [
  'record_type',
  'record_id',
  'user_id',
  'user_name',
  'date',
  'time',
  'timestamp_iso',
  'ergo_score',
  'neck_flexion_deg',
  'shoulder_tilt_deg',
  'torso_lean_deg',
  'viewing_distance_cm',
  'device_pitch_deg',
  'device_roll_deg',
  'fsm_state',
  'status_or_severity',
  'issue_type',
  'source_or_mode',
  'correction_guidance',
] as const;

export function escapeCsvCell(value: string | number | null | undefined): string {
  return escapeSafeCsvCell(value, true);
}

export interface BuildPostureReportCsvParams {
  userId: string;
  displayName: string;
  lang: SupportedLanguage;
  biometricLogs: BiometricLogEntry[];
  screenshots: PostureScreenshotRecord[];
  sourceLabels?: {
    manual: string;
    auto: string;
  };
}

interface UnifiedCsvRow {
  sortTimeMs: number;
  cells: (string | number)[];
}

/**
 * Builds a structured UTF-8 (with BOM) CSV string combining the active user's
 * biometric log entries and posture screenshot metadata (never raw image data).
 * Strictly enforces per-user isolation on `userId`.
 */
export function buildPostureReportCsv({
  userId,
  displayName,
  lang,
  biometricLogs,
  screenshots,
  sourceLabels = { manual: 'Manual Capture', auto: 'Auto-Captured' },
}: BuildPostureReportCsvParams): string {
  const rows: UnifiedCsvRow[] = [];

  biometricLogs
    .filter((entry) => entry && entry.userId === userId)
    .forEach((entry) => {
      rows.push({
        sortTimeMs: safeTimestampMs(entry.timestamp),
        cells: [
          'biometric_log',
          entry.id,
          entry.userId,
          displayName,
          entry.displayDate,
          entry.displayTime,
          entry.timestamp,
          Math.round(safeFiniteNumber(entry.ergoScore, 0)),
          safeFixed(entry.neckFlexion, 1),
          safeFixed(Math.abs(safeFiniteNumber(entry.shoulderTilt, 0)), 1),
          safeFixed(entry.torsoLean, 1),
          Math.round(safeFiniteNumber(entry.viewingDistanceCm, 0)),
          safeFixed(entry.devicePitchDeg, 1),
          safeFixed(entry.deviceRollDeg, 1),
          entry.fsmState,
          entry.status,
          '',
          entry.mode,
          translateStoredGuidanceText(entry.guidance, lang),
        ],
      });
    });

  screenshots
    .filter((shot) => shot && shot.userId === userId)
    .forEach((shot) => {
      const iso = shot.capturedAtIso || shot.timestamp;
      rows.push({
        sortTimeMs: safeTimestampMs(iso),
        cells: [
          'posture_screenshot',
          shot.id,
          shot.userId,
          shot.userName || displayName,
          shot.displayDate,
          shot.displayTime,
          iso,
          Math.round(safeFiniteNumber(shot.ergoScore, 0)),
          safeFixed(shot.neckFlexion, 1),
          safeFixed(Math.abs(safeFiniteNumber(shot.shoulderTilt, 0)), 1),
          safeFixed(shot.torsoLean, 1),
          Math.round(safeFiniteNumber(shot.viewingDistanceCm, 0)),
          '',
          '',
          '',
          shot.severity,
          translatePostureIssueType(shot.issueType, lang),
          shot.source === 'manual' ? sourceLabels.manual : sourceLabels.auto,
          translateStoredGuidanceText(shot.correctionGuidance, lang),
        ],
      });
    });

  // Sort newest first for clean chronological review
  rows.sort((a, b) => b.sortTimeMs - a.sortTimeMs);

  const headerLine = POSTURE_REPORT_CSV_HEADERS.join(',');
  const dataLines = rows.map((row) => row.cells.map(escapeCsvCell).join(','));

  return `\uFEFF${[headerLine, ...dataLines].join('\n')}`;
}
