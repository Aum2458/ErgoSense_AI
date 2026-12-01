import {
  BiometricLogEntry,
  ResolvedErgonomicMode,
  SupportedLanguage,
} from '../types/ergosense.ts';
import {
  LiveTelemetry,
  PostureScreenshotRecord,
  UserPreferences,
  WorkDistribution,
} from '../services/telemetryClient.ts';
import { getErgonomicDistanceTargets } from './movement-engine.ts';
import {
  getLocalizedPersonaLabel,
  translatePostureIssueType,
  translateStoredGuidanceText,
} from '../i18n/translations.ts';
import { isSafeRasterImageDataUrl, safeFixed } from './input-sanitizers.ts';

export interface BiometricLogTrends {
  sampleCount: number;
  avgErgoScore: number;
  minErgoScore: number;
  maxErgoScore: number;
  avgNeckDeg: number;
  peakNeckDeg: number;
  avgShoulderDeg: number;
  avgTorsoDeg: number;
  avgDistanceCm: number;
  optimalPct: number;
  scoreDelta: number;
  neckDelta: number;
  trendDirection: 'improving' | 'stable' | 'declining';
}

export interface PrintableReportLabels {
  docTitle: string;
  subtitle: string;
  generatedAt: string;
  profileLabel: string;
  calibrationLabel: string;
  calibratedText: string;
  defaultBaselineText: string;
  currentStatsTitle: string;
  ergoScoreLabel: string;
  neckLabel: string;
  shoulderLabel: string;
  torsoLabel: string;
  distanceLabel: string;
  shiftSectionTitle: string;
  totalWorkedLabel: string;
  optimalLabel: string;
  moderateLabel: string;
  highRiskLabel: string;
  trendsSectionTitle: string;
  trendImproving: string;
  trendStable: string;
  trendDeclining: string;
  samplesLabel: string;
  avgScoreLabel: string;
  avgNeckLabel: string;
  peakNeckLabel: string;
  optimalRateLabel: string;
  trendChartTitle: string;
  recentLogsTitle: string;
  noLogsText: string;
  colTime: string;
  colMode: string;
  colScore: string;
  colAngles: string;
  colState: string;
  colGuidance: string;
  capturesSectionTitle: string;
  noCapturesText: string;
  guidanceLabel: string;
  sourceManual: string;
  sourceAuto: string;
  hrsShort: string;
  minsShort: string;
  footerNote: string;
}

export function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeBiometricLogTrends(logs: BiometricLogEntry[]): BiometricLogTrends {
  if (logs.length === 0) {
    return {
      sampleCount: 0,
      avgErgoScore: 0,
      minErgoScore: 0,
      maxErgoScore: 0,
      avgNeckDeg: 0,
      peakNeckDeg: 0,
      avgShoulderDeg: 0,
      avgTorsoDeg: 0,
      avgDistanceCm: 0,
      optimalPct: 0,
      scoreDelta: 0,
      neckDelta: 0,
      trendDirection: 'stable',
    };
  }

  // Chronological order (oldest -> newest) for accurate trend delta calculation
  const chronological = [...logs].sort((a, b) => {
    const ta = Date.parse(a.timestamp);
    const tb = Date.parse(b.timestamp);
    return (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
  });

  let scoreSum = 0;
  let minScore = Infinity;
  let maxScore = -Infinity;
  let neckSum = 0;
  let peakNeck = 0;
  let shoulderSum = 0;
  let torsoSum = 0;
  let distSum = 0;
  let optimalCount = 0;

  for (const item of chronological) {
    scoreSum += item.ergoScore;
    if (item.ergoScore < minScore) minScore = item.ergoScore;
    if (item.ergoScore > maxScore) maxScore = item.ergoScore;
    neckSum += item.neckFlexion;
    if (item.neckFlexion > peakNeck) peakNeck = item.neckFlexion;
    shoulderSum += Math.abs(item.shoulderTilt);
    torsoSum += item.torsoLean;
    distSum += item.viewingDistanceCm;
    if (item.status === 'optimal' || item.fsmState === 'OPTIMAL') {
      optimalCount += 1;
    }
  }

  const n = chronological.length;
  let scoreDelta = 0;
  let neckDelta = 0;
  if (n >= 2) {
    const mid = Math.floor(n / 2);
    const firstHalf = chronological.slice(0, mid);
    const secondHalf = chronological.slice(mid);
    const avgFirstScore = firstHalf.reduce((s, x) => s + x.ergoScore, 0) / firstHalf.length;
    const avgSecondScore = secondHalf.reduce((s, x) => s + x.ergoScore, 0) / secondHalf.length;
    const avgFirstNeck = firstHalf.reduce((s, x) => s + x.neckFlexion, 0) / firstHalf.length;
    const avgSecondNeck = secondHalf.reduce((s, x) => s + x.neckFlexion, 0) / secondHalf.length;
    scoreDelta = Number((avgSecondScore - avgFirstScore).toFixed(1));
    neckDelta = Number((avgSecondNeck - avgFirstNeck).toFixed(1));
  }

  const trendDirection: BiometricLogTrends['trendDirection'] =
    scoreDelta >= 3 ? 'improving' : scoreDelta <= -3 ? 'declining' : 'stable';

  return {
    sampleCount: n,
    avgErgoScore: Math.round(scoreSum / n),
    minErgoScore: minScore,
    maxErgoScore: maxScore,
    avgNeckDeg: Number((neckSum / n).toFixed(1)),
    peakNeckDeg: Number(peakNeck.toFixed(1)),
    avgShoulderDeg: Number((shoulderSum / n).toFixed(1)),
    avgTorsoDeg: Number((torsoSum / n).toFixed(1)),
    avgDistanceCm: Math.round(distSum / n),
    optimalPct: Math.round((optimalCount / n) * 100),
    scoreDelta,
    neckDelta,
    trendDirection,
  };
}

function buildTrendSparklineSvg(logs: BiometricLogEntry[], scoreLabel: string, neckLabel: string): string {
  const chronological = [...logs]
    .sort((a, b) => (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0))
    .slice(-30);

  if (chronological.length < 2) return '';

  const width = 680;
  const height = 150;
  const padL = 36;
  const padR = 36;
  const padT = 16;
  const padB = 24;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const xAt = (idx: number) =>
    padL + (idx / Math.max(1, chronological.length - 1)) * innerW;

  // ErgoScore: 0..100 mapped onto full chart height
  const scorePoints = chronological
    .map((item, idx) => {
      const clamped = Math.max(0, Math.min(100, item.ergoScore));
      const y = padT + innerH - (clamped / 100) * innerH;
      return `${xAt(idx).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  // Neck flexion: 0..40° mapped onto full chart height
  const neckPoints = chronological
    .map((item, idx) => {
      const clamped = Math.max(0, Math.min(40, item.neckFlexion));
      const y = padT + innerH - (clamped / 40) * innerH;
      return `${xAt(idx).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const neckTargetY = padT + innerH - (15 / 40) * innerH;
  const firstLabel = escapeHtml(chronological[0].displayTime);
  const lastLabel = escapeHtml(chronological[chronological.length - 1].displayTime);

  return `
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="${escapeHtml(scoreLabel)} / ${escapeHtml(neckLabel)}" style="display:block;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;">
      <line x1="${padL}" y1="${padT}" x2="${width - padR}" y2="${padT}" stroke="#e2e8f0" stroke-width="1" />
      <line x1="${padL}" y1="${(padT + innerH / 2).toFixed(1)}" x2="${width - padR}" y2="${(padT + innerH / 2).toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
      <line x1="${padL}" y1="${padT + innerH}" x2="${width - padR}" y2="${padT + innerH}" stroke="#cbd5e1" stroke-width="1" />
      <line x1="${padL}" y1="${neckTargetY.toFixed(1)}" x2="${width - padR}" y2="${neckTargetY.toFixed(1)}" stroke="#f59e0b" stroke-width="1" stroke-dasharray="4 4" />

      <polyline fill="none" stroke="#0d9488" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${scorePoints}" />
      <polyline fill="none" stroke="#e11d48" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${neckPoints}" />

      <text x="6" y="${padT + 4}" font-size="9" fill="#0d9488" font-family="monospace">100</text>
      <text x="12" y="${padT + innerH}" font-size="9" fill="#64748b" font-family="monospace">0</text>
      <text x="${width - padR + 4}" y="${padT + 4}" font-size="9" fill="#e11d48" font-family="monospace">40°</text>
      <text x="${width - padR + 4}" y="${neckTargetY.toFixed(1)}" font-size="8" fill="#b45309" font-family="monospace">15°</text>
      <text x="${padL}" y="${height - 6}" font-size="9" fill="#475569" font-family="monospace">${firstLabel}</text>
      <text x="${width - padR}" y="${height - 6}" text-anchor="end" font-size="9" fill="#475569" font-family="monospace">${lastLabel}</text>
    </svg>
  `;
}

export interface BuildPrintablePostureReportParams {
  prefs: UserPreferences;
  telemetry: LiveTelemetry;
  workDistribution: WorkDistribution;
  biometricLogs: BiometricLogEntry[];
  screenshots: PostureScreenshotRecord[];
  lang: SupportedLanguage;
  resolvedMode?: ResolvedErgonomicMode;
  labels: PrintableReportLabels;
  generatedAtIso?: string;
}

export function buildPrintablePostureReportHtml({
  prefs,
  telemetry,
  workDistribution,
  biometricLogs,
  screenshots,
  lang,
  resolvedMode = 'desktop',
  labels,
  generatedAtIso = new Date().toISOString(),
}: BuildPrintablePostureReportParams): string {
  // Enforce strict per-user isolation
  const userLogs = biometricLogs.filter((entry) => entry.userId === prefs.userId);
  const userShots = screenshots.filter((shot) => shot.userId === prefs.userId);
  const trends = computeBiometricLogTrends(userLogs);
  const distTargets = getErgonomicDistanceTargets(resolvedMode);

  const totalWorkedMins =
    workDistribution.optimalMins + workDistribution.moderateMins + workDistribution.highRiskMins;
  const safeTotal = Math.max(1, totalWorkedMins);
  const optPct = Math.round((workDistribution.optimalMins / safeTotal) * 100);
  const modPct = Math.round((workDistribution.moderateMins / safeTotal) * 100);
  const riskPct = Math.max(0, 100 - optPct - modPct);

  const formatHm = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = Math.round(mins % 60);
    return `${h}${labels.hrsShort} ${m.toString().padStart(2, '0')}${labels.minsShort}`;
  };

  const trendBadgeText =
    trends.trendDirection === 'improving'
      ? `${labels.trendImproving} (${trends.scoreDelta >= 0 ? '+' : ''}${trends.scoreDelta})`
      : trends.trendDirection === 'declining'
        ? `${labels.trendDeclining} (${trends.scoreDelta})`
        : labels.trendStable;

  const trendBadgeColor =
    trends.trendDirection === 'improving'
      ? 'background:#dcfce7;color:#166534;border-color:#86efac;'
      : trends.trendDirection === 'declining'
        ? 'background:#ffe4e6;color:#9f1239;border-color:#fda4af;'
        : 'background:#f1f5f9;color:#334155;border-color:#cbd5e1;';

  const generatedDisplay = new Date(generatedAtIso).toLocaleString();
  const personaDisplay = getLocalizedPersonaLabel(prefs.persona, prefs.persona, lang);

  const recentLogRows = [...userLogs]
    .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
    .slice(0, 20)
    .map((entry) => {
      const guidance = translateStoredGuidanceText(entry.guidance, lang);
      return `
        <tr>
          <td class="mono">${escapeHtml(entry.displayDate)} ${escapeHtml(entry.displayTime)}</td>
          <td class="mono">${escapeHtml(entry.mode)}</td>
          <td class="mono strong">${entry.ergoScore}</td>
          <td class="mono">${entry.neckFlexion.toFixed(1)}° / ${Math.abs(entry.shoulderTilt).toFixed(1)}° / ${entry.torsoLean.toFixed(1)}° / ${Math.round(entry.viewingDistanceCm)}cm</td>
          <td class="mono">${escapeHtml(entry.fsmState)}</td>
          <td>${escapeHtml(guidance)}</td>
        </tr>
      `;
    })
    .join('');

  const screenshotCards = userShots
    .slice(0, 12)
    .map((shot) => {
      const issueLabel = translatePostureIssueType(shot.issueType, lang);
      const guidance = translateStoredGuidanceText(shot.correctionGuidance, lang);
      const sourceLabel = shot.source === 'manual' ? labels.sourceManual : labels.sourceAuto;
      const badgeStyle =
        shot.severity === 'severe'
          ? 'background:#ffe4e6;color:#9f1239;border:1px solid #fda4af;'
          : 'background:#fef3c7;color:#92400e;border:1px solid #fcd34d;';
      return `
        <article class="shot-card">
          <div class="shot-top">
            <span class="badge" style="${badgeStyle}">${escapeHtml(issueLabel)}</span>
            <span class="mono muted">${escapeHtml(shot.displayDate)} · ${escapeHtml(shot.displayTime)}</span>
          </div>
          ${
            isSafeRasterImageDataUrl(shot.imageDataUrl)
              ? `<img src="${escapeHtml(shot.imageDataUrl)}" alt="${escapeHtml(issueLabel)}" class="shot-img" />`
              : ''
          }
          <div class="shot-metrics mono">
            ${escapeHtml(labels.neckLabel)}: ${safeFixed(shot.neckFlexion, 1)}° ·
            ${escapeHtml(labels.shoulderLabel)}: ${safeFixed(Math.abs(Number(shot.shoulderTilt) || 0), 1)}° ·
            ${escapeHtml(labels.torsoLabel)}: ${safeFixed(shot.torsoLean, 1)}° ·
            ${escapeHtml(labels.distanceLabel)}: ${Math.round(Number(shot.viewingDistanceCm) || 0)} cm ·
            ${escapeHtml(labels.ergoScoreLabel)}: ${Math.round(Number(shot.ergoScore) || 0)}
          </div>
          <div class="shot-guidance">
            <strong>${escapeHtml(labels.guidanceLabel)}:</strong> ${escapeHtml(guidance)}
          </div>
          <div class="shot-meta muted">${escapeHtml(sourceLabel)} · ${escapeHtml(shot.userId)}</div>
        </article>
      `;
    })
    .join('');

  const sparklineHtml = buildTrendSparklineSvg(userLogs, labels.ergoScoreLabel, labels.neckLabel);

  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(labels.docTitle)} - ${escapeHtml(prefs.displayName)}</title>
  <style>
    @page { size: auto; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .doc { max-width: 920px; margin: 0 auto; }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #0d9488;
      padding-bottom: 14px;
      margin-bottom: 18px;
    }
    .title { font-size: 20px; font-weight: 800; margin: 0; color: #0f172a; }
    .subtitle { font-size: 12px; color: #475569; margin: 4px 0 0; }
    .meta-box { text-align: right; font-size: 11px; color: #334155; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .strong { font-weight: 700; }
    .muted { color: #64748b; }
    section { margin-bottom: 20px; }
    h2 {
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #0f766e;
      margin: 0 0 10px;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 4px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 10px;
    }
    .kpi-grid-4 {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
    }
    .card {
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 10px 12px;
      background: #f8fafc;
      break-inside: avoid;
    }
    .card-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .card-val { font-size: 20px; font-weight: 800; color: #0f172a; margin-top: 3px; }
    .card-sub { font-size: 10px; color: #475569; margin-top: 2px; }
    .shift-bar {
      display: flex;
      height: 12px;
      border-radius: 999px;
      overflow: hidden;
      background: #e2e8f0;
      margin: 8px 0;
    }
    .shift-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-size: 11px;
      color: #334155;
    }
    .dot {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 999px;
      margin-right: 5px;
      vertical-align: middle;
    }
    .badge {
      display: inline-block;
      font-size: 10px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid transparent;
      text-transform: none;
      letter-spacing: 0;
    }
    .chart-wrap { margin-top: 10px; break-inside: avoid; }
    .chart-legend { display: flex; gap: 16px; font-size: 10px; color: #475569; margin: 6px 0 0; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10.5px;
      margin-top: 8px;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
    }
    th { background: #f1f5f9; font-weight: 700; color: #334155; }
    tr { break-inside: avoid; }
    .shots-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    .shot-card {
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 10px;
      background: #ffffff;
      break-inside: avoid;
    }
    .shot-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
      font-size: 10.5px;
    }
    .shot-img {
      width: 100%;
      height: 150px;
      object-fit: cover;
      border-radius: 6px;
      border: 1px solid #e2e8f0;
      margin-bottom: 8px;
      display: block;
    }
    .shot-metrics { font-size: 10px; color: #1e293b; margin-bottom: 6px; }
    .shot-guidance {
      font-size: 11px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 6px 8px;
      color: #0f172a;
    }
    .shot-meta { font-size: 9.5px; margin-top: 6px; }
    .empty-note {
      font-size: 11.5px;
      color: #64748b;
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      border-radius: 8px;
      padding: 12px;
    }
    .footer {
      border-top: 1px solid #cbd5e1;
      padding-top: 10px;
      margin-top: 22px;
      font-size: 10px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <main class="doc">
    <header class="header">
      <div>
        <h1 class="title">${escapeHtml(labels.docTitle)}</h1>
        <p class="subtitle">${escapeHtml(labels.subtitle)}</p>
      </div>
      <div class="meta-box">
        <div><strong>${escapeHtml(labels.profileLabel)}:</strong> ${escapeHtml(prefs.displayName)} (<span class="mono">${escapeHtml(prefs.userId)}</span>)</div>
        <div>${escapeHtml(personaDisplay)} · ${escapeHtml(prefs.email)}</div>
        <div><strong>${escapeHtml(labels.calibrationLabel)}:</strong> ${escapeHtml(prefs.personalBaseline.isCalibrated ? labels.calibratedText : labels.defaultBaselineText)}</div>
        <div><strong>${escapeHtml(labels.generatedAt)}:</strong> ${escapeHtml(generatedDisplay)}</div>
      </div>
    </header>

    <section>
      <h2>${escapeHtml(labels.currentStatsTitle)}</h2>
      <div class="kpi-grid">
        <div class="card">
          <div class="card-label">${escapeHtml(labels.ergoScoreLabel)}</div>
          <div class="card-val mono" style="color:#0d9488;">${telemetry.ergoScore}</div>
          <div class="card-sub">${escapeHtml(telemetry.status.toUpperCase())}</div>
        </div>
        <div class="card">
          <div class="card-label">${escapeHtml(labels.neckLabel)}</div>
          <div class="card-val mono">${telemetry.neckFlexion.toFixed(1)}°</div>
          <div class="card-sub">&lt; ${prefs.neckThresholdDeg}°</div>
        </div>
        <div class="card">
          <div class="card-label">${escapeHtml(labels.shoulderLabel)}</div>
          <div class="card-val mono">${Math.abs(telemetry.shoulderTilt).toFixed(1)}°</div>
          <div class="card-sub">&lt; ${prefs.shoulderThresholdDeg}°</div>
        </div>
        <div class="card">
          <div class="card-label">${escapeHtml(labels.torsoLabel)}</div>
          <div class="card-val mono">${telemetry.torsoLean.toFixed(1)}°</div>
          <div class="card-sub">&le; 6°</div>
        </div>
        <div class="card">
          <div class="card-label">${escapeHtml(labels.distanceLabel)}</div>
          <div class="card-val mono">${Math.round(telemetry.proximity)} cm</div>
          <div class="card-sub">${distTargets.minSafeCm}–${distTargets.maxSafeCm} cm</div>
        </div>
      </div>
    </section>

    <section>
      <h2>
        <span>${escapeHtml(labels.shiftSectionTitle)}</span>
        <span class="mono" style="font-size:11px;color:#334155;">${escapeHtml(labels.totalWorkedLabel)}: ${escapeHtml(formatHm(totalWorkedMins))}</span>
      </h2>
      <div class="card">
        <div class="shift-bar">
          <div style="width:${optPct}%;background:#10b981;"></div>
          <div style="width:${modPct}%;background:#f59e0b;"></div>
          <div style="width:${riskPct}%;background:#f43f5e;"></div>
        </div>
        <div class="shift-legend">
          <span><i class="dot" style="background:#10b981;"></i>${escapeHtml(labels.optimalLabel)}: <strong class="mono">${escapeHtml(formatHm(workDistribution.optimalMins))}</strong> (${optPct}%)</span>
          <span><i class="dot" style="background:#f59e0b;"></i>${escapeHtml(labels.moderateLabel)}: <strong class="mono">${escapeHtml(formatHm(workDistribution.moderateMins))}</strong> (${modPct}%)</span>
          <span><i class="dot" style="background:#f43f5e;"></i>${escapeHtml(labels.highRiskLabel)}: <strong class="mono">${escapeHtml(formatHm(workDistribution.highRiskMins))}</strong> (${riskPct}%)</span>
        </div>
      </div>
    </section>

    <section>
      <h2>
        <span>${escapeHtml(labels.trendsSectionTitle)}</span>
        <span class="badge" style="${trendBadgeColor}">${escapeHtml(trendBadgeText)}</span>
      </h2>
      <div class="kpi-grid-4">
        <div class="card">
          <div class="card-label">${escapeHtml(labels.samplesLabel)}</div>
          <div class="card-val mono">${trends.sampleCount}</div>
          <div class="card-sub">${escapeHtml(labels.optimalRateLabel)}: ${trends.optimalPct}%</div>
        </div>
        <div class="card">
          <div class="card-label">${escapeHtml(labels.avgScoreLabel)}</div>
          <div class="card-val mono" style="color:#0d9488;">${trends.avgErgoScore || telemetry.ergoScore}</div>
          <div class="card-sub mono">${trends.sampleCount > 0 ? `${trends.minErgoScore}–${trends.maxErgoScore}` : '—'}</div>
        </div>
        <div class="card">
          <div class="card-label">${escapeHtml(labels.avgNeckLabel)}</div>
          <div class="card-val mono">${trends.avgNeckDeg.toFixed(1)}°</div>
          <div class="card-sub">${escapeHtml(labels.peakNeckLabel)}: ${trends.peakNeckDeg.toFixed(1)}°</div>
        </div>
        <div class="card">
          <div class="card-label">${escapeHtml(labels.distanceLabel)}</div>
          <div class="card-val mono">${trends.avgDistanceCm || Math.round(telemetry.proximity)} cm</div>
          <div class="card-sub">${escapeHtml(labels.shoulderLabel)}: ${trends.avgShoulderDeg.toFixed(1)}°</div>
        </div>
      </div>

      ${
        sparklineHtml
          ? `<div class="chart-wrap">
              <div style="font-size:11px;font-weight:700;color:#334155;margin-bottom:4px;">${escapeHtml(labels.trendChartTitle)}</div>
              ${sparklineHtml}
              <div class="chart-legend">
                <span><i class="dot" style="background:#0d9488;"></i>${escapeHtml(labels.ergoScoreLabel)} (0–100)</span>
                <span><i class="dot" style="background:#e11d48;"></i>${escapeHtml(labels.neckLabel)} (0–40°)</span>
                <span><i class="dot" style="background:#f59e0b;"></i>15° Target</span>
              </div>
            </div>`
          : ''
      }

      <div style="margin-top:12px;">
        <div style="font-size:11px;font-weight:700;color:#334155;margin-bottom:4px;">${escapeHtml(labels.recentLogsTitle)}</div>
        ${
          userLogs.length > 0
            ? `<table>
                <thead>
                  <tr>
                    <th>${escapeHtml(labels.colTime)}</th>
                    <th>${escapeHtml(labels.colMode)}</th>
                    <th>${escapeHtml(labels.colScore)}</th>
                    <th>${escapeHtml(labels.colAngles)}</th>
                    <th>${escapeHtml(labels.colState)}</th>
                    <th>${escapeHtml(labels.colGuidance)}</th>
                  </tr>
                </thead>
                <tbody>${recentLogRows}</tbody>
              </table>`
            : `<div class="empty-note">${escapeHtml(labels.noLogsText)}</div>`
        }
      </div>
    </section>

    <section>
      <h2>${escapeHtml(labels.capturesSectionTitle)} (${userShots.length})</h2>
      ${
        userShots.length > 0
          ? `<div class="shots-grid">${screenshotCards}</div>`
          : `<div class="empty-note">${escapeHtml(labels.noCapturesText)}</div>`
      }
    </section>

    <footer class="footer">
      <span>${escapeHtml(labels.footerNote)}</span>
      <span class="mono">${escapeHtml(prefs.userId)} · ${escapeHtml(generatedDisplay)}</span>
    </footer>
  </main>
</body>
</html>`;
}
