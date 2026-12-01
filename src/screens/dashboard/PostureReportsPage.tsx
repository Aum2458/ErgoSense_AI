import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Trash2,
  Search,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Maximize2,
  X,
  ScanFace,
  Calendar,
} from 'lucide-react';
import {
  LiveTelemetry,
  PostureScreenshotRecord,
  UserPreferences,
  WorkDistribution,
} from '../../services/telemetryClient.ts';
import { BiometricLogEntry, ResolvedErgonomicMode } from '../../types/ergosense.ts';
import { buildPostureReportCsv } from '../../lib/report-csv.ts';
import { buildPrintablePostureReportHtml } from '../../lib/report-pdf.ts';
import {
  isSafeRasterImageDataUrl,
  triggerSafeBrowserDownload,
} from '../../lib/input-sanitizers.ts';
import { AppRoutePath } from '../../components/DashboardShell.tsx';
import { useLanguage } from '../../i18n/LanguageContext.tsx';
import {
  getLocalizedPersonaLabel,
  translatePostureIssueType,
  translateStoredGuidanceText,
} from '../../i18n/translations.ts';

interface PostureReportsPageProps {
  prefs: UserPreferences;
  telemetry: LiveTelemetry;
  resolvedMode?: ResolvedErgonomicMode;
  workDistribution: WorkDistribution;
  screenshots: PostureScreenshotRecord[];
  biometricLogs: BiometricLogEntry[];
  onDeleteScreenshot: (id: string) => void;
  onNavigate: (path: AppRoutePath) => void;
}

type IssueFilter =
  | 'All'
  | 'Neck Flexion'
  | 'Shoulder Asymmetry'
  | 'Torso Lean'
  | 'Viewing Distance'
  | 'Multiple Deviations';

export const PostureReportsPage: React.FC<PostureReportsPageProps> = ({
  prefs,
  telemetry,
  resolvedMode = 'desktop',
  workDistribution,
  screenshots,
  biometricLogs,
  onDeleteScreenshot,
  onNavigate,
}) => {
  const { lang, t } = useLanguage();
  const [issueFilter, setIssueFilter] = useState<IssueFilter>('All');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedShot, setSelectedShot] = useState<PostureScreenshotRecord | null>(null);
  const [pdfPreviewHtml, setPdfPreviewHtml] = useState<string | null>(null);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!selectedShot && !pdfPreviewHtml) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pdfPreviewHtml) setPdfPreviewHtml(null);
        else if (selectedShot) setSelectedShot(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedShot, pdfPreviewHtml]);

  const formatHmLocalized = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = Math.round(mins % 60);
    return `${h}${t('common.hrsShort')} ${m.toString().padStart(2, '0')}${t('common.minsShort')}`;
  };

  const userScreenshots = useMemo(
    () => screenshots.filter((s) => s.userId === prefs.userId),
    [screenshots, prefs.userId]
  );

  const userBiometricLogs = useMemo(
    () => biometricLogs.filter((b) => b.userId === prefs.userId),
    [biometricLogs, prefs.userId]
  );

  const filteredShots = useMemo(() => {
    return userScreenshots.filter((shot) => {
      if (issueFilter !== 'All' && shot.issueType !== issueFilter) return false;
      if (dateFilter && shot.displayDate !== dateFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const localizedIssue = translatePostureIssueType(shot.issueType, lang);
        const localizedGuidance = translateStoredGuidanceText(shot.correctionGuidance, lang);
        const hay = `${shot.issueType} ${localizedIssue} ${shot.correctionGuidance} ${localizedGuidance} ${shot.displayDate} ${shot.displayTime}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [userScreenshots, issueFilter, dateFilter, searchQuery, lang]);

  const summary = useMemo(() => {
    if (userScreenshots.length === 0) {
      return {
        total: 0,
        topIssue: t('reports.noCapturesYet'),
        peakNeck: 0,
        worstShoulder: 0,
        avgScore: 0,
      };
    }
    const counts = new Map<string, number>();
    let peakNeck = 0;
    let worstShoulder = 0;
    let scoreSum = 0;
    userScreenshots.forEach((s) => {
      counts.set(s.issueType, (counts.get(s.issueType) || 0) + 1);
      if (s.neckFlexion > peakNeck) peakNeck = s.neckFlexion;
      if (Math.abs(s.shoulderTilt) > worstShoulder) worstShoulder = Math.abs(s.shoulderTilt);
      scoreSum += s.ergoScore;
    });
    const topIssueRaw = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Neck Flexion';
    return {
      total: userScreenshots.length,
      topIssue: translatePostureIssueType(topIssueRaw, lang),
      peakNeck,
      worstShoulder,
      avgScore: Math.round(scoreSum / userScreenshots.length),
    };
  }, [userScreenshots, lang, t]);

  const totalWorkedMins =
    workDistribution.optimalMins + workDistribution.moderateMins + workDistribution.highRiskMins;

  const handleExportReportJson = () => {
    const payload = {
      reportTitle: t('reports.printDocTitle'),
      language: lang,
      generatedAt: new Date().toISOString(),
      user: {
        userId: prefs.userId,
        displayName: prefs.displayName,
        email: prefs.email,
        persona: getLocalizedPersonaLabel(prefs.persona, prefs.persona, lang),
        calibrated: prefs.personalBaseline.isCalibrated,
        shoulderWidthRefPx: prefs.personalBaseline.shoulderPixelWidth,
        neutralNeckOffsetDeg: prefs.personalBaseline.neutralNeckOffsetDeg ?? null,
      },
      sessionBreakdown: {
        totalActiveTime: formatHmLocalized(totalWorkedMins),
        optimalTime: formatHmLocalized(workDistribution.optimalMins),
        moderateStrainTime: formatHmLocalized(workDistribution.moderateMins),
        highRiskSlouchTime: formatHmLocalized(workDistribution.highRiskMins),
        latestErgoScore: telemetry.ergoScore,
      },
      summary,
      capturedEvents: filteredShots.map((s) => ({
        id: s.id,
        date: s.displayDate,
        time: s.displayTime,
        capturedAtIso: s.capturedAtIso,
        issueType: translatePostureIssueType(s.issueType, lang),
        severity: s.severity,
        neckFlexionDeg: s.neckFlexion,
        shoulderTiltDeg: s.shoulderTilt,
        torsoLeanDeg: s.torsoLean,
        viewingDistanceCm: s.viewingDistanceCm,
        ergoScore: s.ergoScore,
        correctionGuidance: translateStoredGuidanceText(s.correctionGuidance, lang),
        source: s.source === 'manual' ? t('reports.sourceManual') : t('reports.sourceAuto'),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    triggerSafeBrowserDownload(
      blob,
      `posture-report-${prefs.userId}-${new Date().toISOString().slice(0, 10)}.json`
    );
  };

  const handleExportReportCsv = () => {
    const csvContent = buildPostureReportCsv({
      userId: prefs.userId,
      displayName: prefs.displayName,
      lang,
      biometricLogs: userBiometricLogs,
      screenshots: filteredShots,
      sourceLabels: {
        manual: t('reports.sourceManual'),
        auto: t('reports.sourceAuto'),
      },
    });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-posture-biometric-${prefs.userId}-${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  const generatePrintableHtml = () =>
    buildPrintablePostureReportHtml({
      prefs,
      telemetry,
      workDistribution,
      biometricLogs: userBiometricLogs,
      screenshots: filteredShots,
      lang,
      resolvedMode,
      labels: {
        docTitle: t('reports.printDocTitle'),
        subtitle: t('reports.pdfDocSubtitle'),
        generatedAt: t('common.timestamp'),
        profileLabel: t('devices.activeProfileTitle'),
        calibrationLabel: t('nav.liveMonitor'),
        calibratedText: t('home.calibratedLabel', {
          width: prefs.personalBaseline.shoulderPixelWidth,
        }),
        defaultBaselineText: t('home.defaultBaselineLabel'),
        currentStatsTitle: t('reports.pdfCurrentStats'),
        ergoScoreLabel: t('common.ergoScore'),
        neckLabel: t('common.neck'),
        shoulderLabel: t('common.shoulder'),
        torsoLabel: t('common.torso'),
        distanceLabel: t('common.distance'),
        shiftSectionTitle: t('reports.printShiftSection'),
        totalWorkedLabel: t('pip.workedToday'),
        optimalLabel: t('home.optimal'),
        moderateLabel: t('home.moderate'),
        highRiskLabel: t('home.highRisk'),
        trendsSectionTitle: t('reports.pdfTrendsSection'),
        trendImproving: t('reports.pdfTrendImproving'),
        trendStable: t('reports.pdfTrendStable'),
        trendDeclining: t('reports.pdfTrendDeclining'),
        samplesLabel: t('reports.pdfSamples'),
        avgScoreLabel: t('reports.avgErgoScore'),
        avgNeckLabel: t('reports.pdfAvgNeck'),
        peakNeckLabel: t('reports.peakNeckAngle'),
        optimalRateLabel: t('reports.pdfOptimalRate'),
        trendChartTitle: t('reports.pdfTrendChartTitle'),
        recentLogsTitle: t('reports.pdfRecentLogs'),
        noLogsText: t('reports.pdfNoLogs'),
        colTime: t('biometric.colTime'),
        colMode: t('biometric.colMode'),
        colScore: t('biometric.colScore'),
        colAngles: `${t('common.neck')} / ${t('common.shoulder')} / ${t('common.torso')} / ${t('common.distance')}`,
        colState: t('biometric.colState'),
        colGuidance: t('reports.guidanceGiven'),
        capturesSectionTitle: t('reports.pdfCapturesSection'),
        noCapturesText: t('reports.noCapturesYet'),
        guidanceLabel: t('reports.guidanceGiven'),
        sourceManual: t('reports.sourceManual'),
        sourceAuto: t('reports.sourceAuto'),
        hrsShort: t('common.hrsShort'),
        minsShort: t('common.minsShort'),
        footerNote: t('reports.pdfFooterNote'),
      },
    });

  const handleOpenPdfReport = () => {
    setPdfPreviewHtml(generatePrintableHtml());
  };

  const handlePrintFormattedPdf = () => {
    const win = previewIframeRef.current?.contentWindow;
    const prevTitle = document.title;
    document.title = `ErgoSense-Posture-Report-${prefs.userId}-${new Date().toISOString().slice(0, 10)}`;
    if (win) {
      win.focus();
      win.print();
    } else {
      window.print();
    }
    window.setTimeout(() => {
      document.title = prevTitle;
    }, 600);
  };

  const handleDownloadPrintableHtml = () => {
    const html = pdfPreviewHtml ?? generatePrintableHtml();
    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-posture-report-${prefs.userId}-${new Date().toISOString().slice(0, 10)}.html`
    );
  };

  const handleDownloadSnapshot = (shot: PostureScreenshotRecord) => {
    if (!isSafeRasterImageDataUrl(shot.imageDataUrl)) return;
    triggerSafeBrowserDownload(
      shot.imageDataUrl,
      `ergosense-${shot.userId}-${shot.displayDate}-${shot.displayTime.replace(/[: ]/g, '-')}.jpg`
    );
  };

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6 print:text-slate-900">
      {/* Header & Export Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg sm:text-xl font-bold text-white print:text-slate-900 break-words">
            {t('reports.title', { name: prefs.displayName })}
          </h2>
          <p className="text-xs text-slate-400 print:text-slate-600 mt-0.5 break-words">
            {t('reports.subtitle', { name: prefs.displayName })} ({prefs.userId}) ·{' '}
            {prefs.personalBaseline.isCalibrated
              ? t('home.calibratedLabel', { width: prefs.personalBaseline.shoulderPixelWidth })
              : t('home.defaultBaselineLabel')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 print:hidden">
          <button
            type="button"
            onClick={handleExportReportCsv}
            title={t('reports.exportCsvTitle', {
              logs: userBiometricLogs.length,
              shots: filteredShots.length,
            })}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#00C49A] shrink-0" />
            <span>{t('reports.exportCsv')}</span>
          </button>
          <button
            type="button"
            onClick={handleExportReportJson}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#00C49A] shrink-0" />
            <span>{t('common.exportJson')}</span>
          </button>
          <button
            type="button"
            onClick={handleOpenPdfReport}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>{t('reports.downloadPdfBtn')}</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 print:bg-slate-50 print:border-slate-300">
          <div className="text-[11px] uppercase font-bold text-slate-400 print:text-slate-600 truncate">
            {t('reports.totalCaptures')}
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white print:text-slate-900 mt-1">
            {summary.total}
          </div>
          <div className="text-[11px] text-slate-400 print:text-slate-600 mt-0.5 break-words">
            {t('reports.filteredCount', { count: filteredShots.length })}
          </div>
        </div>

        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 print:bg-slate-50 print:border-slate-300">
          <div className="text-[11px] uppercase font-bold text-slate-400 print:text-slate-600 truncate">
            {t('reports.latestCapture')}
          </div>
          <div className="text-base sm:text-lg font-extrabold text-[#F59E0B] print:text-amber-700 mt-1 truncate">
            {summary.topIssue}
          </div>
          <div className="text-[11px] text-slate-400 print:text-slate-600 mt-0.5 font-mono tabular-nums break-words">
            {userScreenshots[0] ? `${userScreenshots[0].displayDate} · ${userScreenshots[0].displayTime}` : t('reports.noCapturesYet')}
          </div>
        </div>

        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 print:bg-slate-50 print:border-slate-300">
          <div className="text-[11px] uppercase font-bold text-slate-400 print:text-slate-600 truncate">
            {t('reports.peakNeckAngle')}
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#F43F5E] print:text-rose-700 mt-1">
            {summary.peakNeck.toFixed(1)}°
          </div>
          <div className="text-[11px] text-slate-400 print:text-slate-600 mt-0.5 break-words">
            {t('home.targetLess', { val: prefs.neckThresholdDeg })}
          </div>
        </div>

        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 print:bg-slate-50 print:border-slate-300">
          <div className="text-[11px] uppercase font-bold text-slate-400 print:text-slate-600 truncate">
            {t('reports.avgErgoScore')}
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#00C49A] print:text-emerald-700 mt-1">
            {summary.avgScore || telemetry.ergoScore}
          </div>
          <div className="text-[11px] text-slate-400 print:text-slate-600 mt-0.5 break-words">
            {t('reports.acrossCaptures', { count: summary.total })}
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 space-y-3 print:hidden">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex overflow-x-auto no-scrollbar gap-2 pb-1 max-w-full min-w-0">
            {(
              [
                'All',
                'Neck Flexion',
                'Shoulder Asymmetry',
                'Torso Lean',
                'Viewing Distance',
                'Multiple Deviations',
              ] as const
            ).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setIssueFilter(f)}
                className={`min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  issueFilter === f
                    ? 'bg-[#00C49A] text-[#0B1120] font-bold'
                    : 'bg-[#0F172A] text-slate-400 hover:text-white border border-[#334155]'
                }`}
              >
                {f === 'All'
                  ? t('reports.allIssues', { count: userScreenshots.length })
                  : translatePostureIssueType(f, lang)}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 min-w-0">
            <div className="relative min-w-0">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                aria-label={t('reports.latestCapture')}
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="w-full sm:w-auto min-h-[38px] pl-8 pr-2.5 py-1.5 rounded-lg bg-[#0F172A] border border-[#334155] text-xs font-mono tabular-nums text-slate-200 focus:outline-none focus:border-[#00C49A]"
              />
            </div>

            <div className="relative min-w-0 flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('reports.searchPlaceholder')}
                className="w-full sm:w-56 min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg bg-[#0F172A] border border-[#334155] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00C49A]"
              />
            </div>

            {(issueFilter !== 'All' || dateFilter || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setIssueFilter('All');
                  setDateFilter('');
                  setSearchQuery('');
                }}
                className="min-h-[38px] text-xs font-semibold text-[#00C49A] hover:underline px-2 self-start sm:self-center"
              >
                {t('reports.resetFilters')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Captured Screenshots Evidence Grid */}
      {filteredShots.length === 0 ? (
        <div className="bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#00C49A]/15 border border-[#00C49A]/35 flex items-center justify-center text-[#00C49A] mx-auto">
            <Camera className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-bold text-white">
              {userScreenshots.length === 0
                ? t('reports.emptyAllTitle', { name: prefs.displayName })
                : t('reports.emptyFilteredTitle')}
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              {userScreenshots.length === 0
                ? t('reports.emptyAllDesc')
                : t('reports.emptyFilteredDesc')}
            </p>
          </div>
          {userScreenshots.length === 0 && (
            <button
              onClick={() => onNavigate('/monitor')}
              className="px-4 py-2.5 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold inline-flex items-center gap-2"
            >
              <ScanFace className="w-4 h-4" />
              <span>{t('reports.goToStudio')}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5 print:grid-cols-2">
          {filteredShots.map((shot) => {
            const isSevere = shot.severity === 'severe';
            const issueText = translatePostureIssueType(shot.issueType, lang);
            const guidanceText = translateStoredGuidanceText(shot.correctionGuidance, lang);
            return (
              <article
                key={shot.id}
                className="min-w-0 bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl overflow-hidden flex flex-col print:bg-white print:border-slate-300 print:break-inside-avoid"
              >
                {/* Stamped Snapshot Image */}
                <div className="relative bg-[#090F1E] aspect-[16/10] overflow-hidden group">
                  {isSafeRasterImageDataUrl(shot.imageDataUrl) && (
                    <img
                      src={shot.imageDataUrl}
                      alt={t('reports.screenshotAlt', { issue: issueText, date: shot.displayDate })}
                      className="w-full h-full object-cover"
                    />
                  )}
                  <div className="absolute top-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold backdrop-blur-md border max-w-full truncate ${
                        isSevere
                          ? 'bg-[#F43F5E]/85 border-[#F43F5E] text-white'
                          : 'bg-[#F59E0B]/85 border-[#F59E0B] text-[#0B1120]'
                      }`}
                    >
                      {issueText}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg text-[10.5px] font-mono tabular-nums font-bold bg-[#0B1120]/85 border border-[#334155] text-white">
                      {shot.displayDate} · {shot.displayTime}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedShot(shot)}
                    aria-label={t('reports.recommendedFix')}
                    className="print:hidden opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity absolute bottom-2.5 right-2.5 min-h-[36px] min-w-[36px] p-2 rounded-lg bg-[#0B1120]/90 border border-[#334155] text-white hover:text-[#00C49A] flex items-center justify-center"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Angles & Correction Advice */}
                <div className="p-4 space-y-3 flex-1 flex flex-col justify-between min-w-0">
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-slate-300 print:text-slate-700">
                      <span>{t('common.neck')}: {shot.neckFlexion.toFixed(1)}°</span>
                      <span aria-hidden="true">·</span>
                      <span>{t('common.shoulder')}: {Math.abs(shot.shoulderTilt).toFixed(1)}°</span>
                      <span aria-hidden="true">·</span>
                      <span>{t('common.torso')}: {shot.torsoLean.toFixed(1)}°</span>
                      <span aria-hidden="true">·</span>
                      <span>{t('common.distance')}: {shot.viewingDistanceCm} cm</span>
                    </div>

                    <div className="p-3 rounded-xl bg-[#0F172A] border border-[#334155]/70 print:bg-slate-100 print:border-slate-300 min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#00C49A] print:text-emerald-700 mb-1 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{t('reports.guidanceGiven')}</span>
                      </div>
                      <p className="text-xs text-slate-200 print:text-slate-800 leading-relaxed break-words">
                        {guidanceText}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#334155]/50 text-[11px] text-slate-400 print:hidden">
                    <span className="font-mono tabular-nums flex items-center gap-1.5 min-w-0">
                      <Clock className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                      <span className="truncate">
                        {shot.source === 'manual' ? t('reports.badgeManual') : t('reports.badgeAuto')} · {t('common.score')} {shot.ergoScore}
                      </span>
                    </span>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadSnapshot(shot)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-slate-200 flex items-center gap-1"
                      >
                        <Download className="w-3 h-3 shrink-0" />
                        <span>{t('reports.saveImage')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteScreenshot(shot.id)}
                        aria-label={t('reports.deleteShotTitle')}
                        className="min-h-[34px] min-w-[34px] p-1.5 rounded-lg bg-[#0F172A] hover:bg-rose-950/50 border border-[#334155] text-slate-400 hover:text-rose-400 flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Full-Resolution Inspection Lightbox */}
      {selectedShot && (
        <div
          onClick={() => setSelectedShot(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 print:hidden"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-4xl w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#334155]/70 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  {t('reports.modalShotTitle', {
                    issue: translatePostureIssueType(selectedShot.issueType, lang),
                    date: selectedShot.displayDate,
                    time: selectedShot.displayTime,
                  })}
                </h3>
                <p className="text-xs font-mono text-slate-400 mt-0.5">
                  {t('reports.modalShotMeta', {
                    name: selectedShot.userName,
                    source: selectedShot.source === 'manual' ? t('reports.sourceManual') : t('reports.sourceAuto'),
                  })}{' '}
                  ({selectedShot.userId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedShot(null)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl overflow-hidden bg-[#090F1E] border border-[#334155]">
              {isSafeRasterImageDataUrl(selectedShot.imageDataUrl) && (
                <img
                  src={selectedShot.imageDataUrl}
                  alt={translatePostureIssueType(selectedShot.issueType, lang)}
                  className="w-full max-h-[62vh] object-contain mx-auto"
                />
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-[#1E293B]/60 border border-[#334155] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-xs font-bold text-[#00C49A] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('reports.recommendedFix')}</span>
                </div>
                <p className="text-xs text-slate-200">
                  {translateStoredGuidanceText(selectedShot.correctionGuidance, lang)}
                </p>
              </div>
              <button
                onClick={() => handleDownloadSnapshot(selectedShot)}
                className="px-4 py-2 rounded-xl bg-[#00C49A] text-[#0B1120] text-xs font-bold flex items-center gap-1.5 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('reports.downloadJpg')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Print-Friendly PDF Report Preview Modal */}
      {pdfPreviewHtml && (
        <div
          onClick={() => setPdfPreviewHtml(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 print:hidden"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-5xl w-full h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-[#334155] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#00C49A]" />
                  <span>{t('reports.pdfPreviewTitle')}</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {t('reports.pdfPreviewSubtitle')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadPrintableHtml}
                  className="px-3 py-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#00C49A]" />
                  <span>{t('reports.downloadHtmlBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintFormattedPdf}
                  className="px-3.5 py-1.5 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t('reports.saveAsPdfBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPdfPreviewHtml(null)}
                  aria-label={t('common.close')}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-slate-200 p-3 sm:p-4 overflow-hidden">
              <iframe
                ref={previewIframeRef}
                title={t('reports.pdfPreviewTitle')}
                srcDoc={pdfPreviewHtml}
                sandbox="allow-same-origin allow-modals"
                className="w-full h-full rounded-xl bg-white border border-slate-300 shadow-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
