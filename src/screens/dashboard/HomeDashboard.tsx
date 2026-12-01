import React, { useState, useEffect } from 'react';
import {
  Shield,
  ExternalLink,
  Smartphone,
  Sun,
  Ruler,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Clock,
  Activity,
  Zap,
  Dumbbell,
  X,
  Play,
  RotateCcw,
  FileText,
  Download,
  Camera,
  Coffee,
} from 'lucide-react';
import {
  BiometricLogEntry,
  LiveTelemetry,
  PostureScreenshotRecord,
  UserPreferences,
  WorkDistribution,
} from '../../services/telemetryClient.ts';
import { ResolvedErgonomicMode, UserActivityEntry } from '../../types/ergosense.ts';
import { getErgonomicDistanceTargets } from '../../lib/movement-engine.ts';
import {
  calculateOptimalRestMoment,
  RestMomentUrgency,
  WorkTrackingPauseReason,
} from '../../lib/live-ergo-metrics.ts';
import { AppRoutePath } from '../../components/DashboardShell.tsx';
import { BiometricLogPanel } from '../../components/BiometricLogPanel.tsx';
import { UserActivityFeed } from '../../components/UserActivityFeed.tsx';
import { triggerSafeBrowserDownload } from '../../lib/input-sanitizers.ts';
import { useLanguage } from '../../i18n/LanguageContext.tsx';
import {
  getLocalizedPersonaLabel,
  getLocalizedPostureCorrectionGuidance,
  translateFsmState,
  translatePostureIssueType,
  translateStoredGuidanceText,
} from '../../i18n/translations.ts';

interface HomeDashboardProps {
  telemetry: LiveTelemetry;
  prefs: UserPreferences;
  resolvedMode: ResolvedErgonomicMode;
  workDistribution: WorkDistribution;
  workTrackingStatus?: WorkTrackingPauseReason;
  userScreenshots: PostureScreenshotRecord[];
  biometricLogs: BiometricLogEntry[];
  activityLogs?: UserActivityEntry[];
  cameraActive?: boolean;
  wakeLockActive?: boolean;
  onToggleCamera?: () => void;
  onUpdatePrefs?: (next: UserPreferences) => void;
  onToggleGuardian: (next: boolean) => void;
  onToggleBiometricLog: (next: boolean) => void;
  onClearBiometricLogs: () => void;
  onOpenPiP: () => void;
  onNavigate: (path: AppRoutePath) => void;
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  telemetry,
  prefs,
  resolvedMode,
  workDistribution,
  workTrackingStatus = 'active',
  userScreenshots,
  biometricLogs,
  activityLogs = [],
  cameraActive = false,
  wakeLockActive = false,
  onToggleCamera,
  onUpdatePrefs,
  onToggleGuardian,
  onToggleBiometricLog,
  onClearBiometricLogs,
  onOpenPiP,
  onNavigate,
}) => {
  const [quickModal, setQuickModal] = useState<{ title: string; totalSec: number; cues: string[] } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [shiftReportOpen, setShiftReportOpen] = useState(false);
  const [dismissedRestUrgency, setDismissedRestUrgency] = useState<RestMomentUrgency | null>(null);

  const { lang, t } = useLanguage();

  useEffect(() => {
    setDismissedRestUrgency(null);
  }, [prefs.userId]);

  const formatHmLocalized = (totalMins: number) => {
    const safeMins = Math.max(0, totalMins);
    const h = Math.floor(safeMins / 60);
    const m = Math.floor(safeMins % 60);
    return `${h}${t('common.hrsShort')} ${m.toString().padStart(2, '0')}${t('common.minsShort')}`;
  };

  const formatDurationLocalized = (totalSec: number, includeSecondsWhenShort = false) => {
    const safeSec = Math.max(0, Math.round(totalSec));
    if (safeSec === 0) {
      return `0${t('common.hrsShort')} 00${t('common.minsShort')}`;
    }
    const h = Math.floor(safeSec / 3600);
    const m = Math.floor((safeSec % 3600) / 60);
    const s = safeSec % 60;
    if (includeSecondsWhenShort && h === 0) {
      return `${h}${t('common.hrsShort')} ${m.toString().padStart(2, '0')}${t('common.minsShort')} ${s
        .toString()
        .padStart(2, '0')}${t('common.secondsShort')}`;
    }
    return `${h}${t('common.hrsShort')} ${m.toString().padStart(2, '0')}${t('common.minsShort')}`;
  };

  useEffect(() => {
    if (!quickModal || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [quickModal, secondsLeft]);

  const startQuickAction = (type: 'reset' | 'workout') => {
    if (type === 'reset') {
      setQuickModal({
        title: t('home.resetTitleModal'),
        totalSec: 120,
        cues: [
          t('home.resetCue1Desc'),
          t('home.resetCue2Desc'),
          t('home.resetCue3Desc'),
        ],
      });
      setSecondsLeft(120);
    } else {
      setQuickModal({
        title: t('home.workoutTitleModal'),
        totalSec: 300,
        cues: [
          t('home.workoutCue1Desc'),
          t('home.workoutCue2Desc'),
          t('home.workoutCue3Desc'),
          t('home.workoutCue4Desc'),
        ],
      });
      setSecondsLeft(300);
    }
  };

  const score = telemetry.ergoScore ?? 84;
  const distTargets = getErgonomicDistanceTargets(resolvedMode);
  const correction = getLocalizedPostureCorrectionGuidance(
    {
      neckFlexionDeg: telemetry.neckFlexion,
      shoulderTiltDeg: telemetry.shoulderTilt,
      torsoInclinationDeg: telemetry.torsoLean,
      viewingDistanceCm: telemetry.proximity,
      neckThresholdDeg: prefs.neckThresholdDeg,
      shoulderThresholdDeg: prefs.shoulderThresholdDeg,
      mode: resolvedMode,
    },
    lang
  );

  const scoreColor =
    correction.severity === 'severe' || telemetry.fsmState === 'SUSTAINED_DEVIATION'
      ? '#F43F5E'
      : correction.hasIssue || telemetry.fsmState === 'TRANSIENT_SHIFT' || score < 75
      ? '#F59E0B'
      : '#00C49A';

  const friendlyStatus =
    Math.abs(telemetry.shoulderTilt) >= prefs.shoulderThresholdDeg
      ? t('home.balanceShoulders')
      : correction.hasIssue
      ? correction.headline
      : telemetry.fsmState === 'OPTIMAL'
      ? t('guidance.balancedHeadline')
      : translateFsmState(telemetry.fsmState, lang);

  const radius = 82;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);

  // Daily Working Hours Breakdown (real-time second precision, zero-initialized on new days)
  const optimalSec =
    typeof workDistribution.optimalSec === 'number'
      ? Math.max(0, workDistribution.optimalSec)
      : Math.max(0, Math.round(workDistribution.optimalMins * 60));
  const moderateSec =
    typeof workDistribution.moderateSec === 'number'
      ? Math.max(0, workDistribution.moderateSec)
      : Math.max(0, Math.round(workDistribution.moderateMins * 60));
  const highRiskSec =
    typeof workDistribution.highRiskSec === 'number'
      ? Math.max(0, workDistribution.highRiskSec)
      : Math.max(0, Math.round(workDistribution.highRiskMins * 60));
  const totalWorkedSec = optimalSec + moderateSec + highRiskSec;
  const targetMins = prefs.dailyWorkTargetMins || 480;
  const optimalPct = totalWorkedSec > 0 ? (optimalSec / totalWorkedSec) * 100 : 0;
  const moderatePct = totalWorkedSec > 0 ? (moderateSec / totalWorkedSec) * 100 : 0;
  const highRiskPct = totalWorkedSec > 0 ? (highRiskSec / totalWorkedSec) * 100 : 0;

  const trackingStatusLabel =
    workTrackingStatus === 'active'
      ? t('home.trackingLive')
      : workTrackingStatus === 'idle'
      ? t('home.trackingPausedIdle')
      : workTrackingStatus === 'tab_hidden'
      ? t('home.trackingPausedHidden')
      : t('home.trackingPausedOff');
  const trackingStatusColor =
    workTrackingStatus === 'active' ? 'text-[#00C49A]' : 'text-amber-400';

  const restSuggestion = calculateOptimalRestMoment({
    optimalSec,
    moderateSec,
    highRiskSec,
  });

  // Re-surface automatically if urgency escalates to immediate ('now')
  const showRestNotification =
    dismissedRestUrgency === null ||
    (restSuggestion.urgency === 'now' && dismissedRestUrgency !== 'now');

  const restAccentText =
    restSuggestion.urgency === 'now'
      ? 'text-[#F43F5E]'
      : restSuggestion.urgency === 'soon'
      ? 'text-[#F59E0B]'
      : 'text-[#00C49A]';

  const restCardBorder =
    restSuggestion.urgency === 'now'
      ? 'border-[#F43F5E]/35'
      : restSuggestion.urgency === 'soon'
      ? 'border-[#F59E0B]/35'
      : 'border-[#334155]/80';

  const restIconSurface =
    restSuggestion.urgency === 'now'
      ? 'bg-[#F43F5E]/15 text-[#F43F5E]'
      : restSuggestion.urgency === 'soon'
      ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
      : 'bg-[#00C49A]/15 text-[#00C49A]';

  const restDescription =
    restSuggestion.urgency === 'now'
      ? t('home.restMomentDescNow')
      : restSuggestion.urgency === 'soon'
      ? t('home.restMomentDescSoon')
      : restSuggestion.urgency === 'steady'
      ? t('home.restMomentDescSteady')
      : t('home.restMomentDescCalm');

  const restTimingLabel =
    restSuggestion.suggestedInMins === 0
      ? t('home.restMomentNow')
      : t('home.restMomentInMins', {
          mins: restSuggestion.suggestedInMins,
          time: restSuggestion.suggestedAtLabel,
        });

  // Body muscle strain indicator logic
  const cervicalStrainLevel =
    telemetry.neckFlexion > prefs.neckThresholdDeg + 6
      ? 'severe'
      : telemetry.neckFlexion > prefs.neckThresholdDeg
      ? 'moderate'
      : 'optimal';
  const trapStrainLevel =
    Math.abs(telemetry.shoulderTilt) >= prefs.shoulderThresholdDeg
      ? 'severe'
      : Math.abs(telemetry.shoulderTilt) >= 2.5
      ? 'moderate'
      : 'optimal';
  const lumbarStrainLevel =
    telemetry.torsoLean > 10 ? 'severe' : telemetry.torsoLean > 6 ? 'moderate' : 'optimal';

  const strainColor = (lvl: 'optimal' | 'moderate' | 'severe') =>
    lvl === 'severe' ? '#F43F5E' : lvl === 'moderate' ? '#F59E0B' : '#00C49A';

  const isPostureWarn = correction.hasIssue;
  const isDistanceWarn =
    telemetry.proximity < distTargets.minSafeCm || telemetry.proximity > distTargets.maxWarnCm;

  const formattedClock = `${Math.floor(secondsLeft / 60)
    .toString()
    .padStart(2, '0')}:${(secondsLeft % 60).toString().padStart(2, '0')}`;

  const latestShot = userScreenshots[0] || null;

  const handleDownloadShiftReport = () => {
    const report = {
      reportTitle: t('home.shiftReportTitle'),
      language: lang,
      generatedAt: new Date().toISOString(),
      dateKey: workDistribution.dateKey || new Date().toISOString().slice(0, 10),
      userId: prefs.userId,
      displayName: prefs.displayName,
      persona: getLocalizedPersonaLabel(prefs.persona, prefs.persona, lang),
      totalWorked: formatDurationLocalized(totalWorkedSec, true),
      totalWorkedSeconds: totalWorkedSec,
      targetHours: formatHmLocalized(targetMins),
      breakdown: {
        optimal: formatDurationLocalized(optimalSec, true),
        moderateStrain: formatDurationLocalized(moderateSec, true),
        highRiskSlouch: formatDurationLocalized(highRiskSec, true),
      },
      latestErgoScore: score,
      capturedScreenshotsCount: userScreenshots.length,
      latestBiometrics: {
        neckFlexionDeg: telemetry.neckFlexion,
        shoulderTiltDeg: telemetry.shoulderTilt,
        torsoLeanDeg: telemetry.torsoLean,
        viewingDistanceCm: telemetry.proximity,
        zScore: telemetry.zScore,
      },
      activeCorrectionGuidance: correction.actionItems,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-shift-report-${prefs.userId}-${new Date().toISOString().slice(0, 10)}.json`
    );
  };

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Hero Row: Radial ErgoScore Gauge + Daily Working Hours Tracker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
        {/* Radial ErgoScore Gauge & Live Correction Card */}
        <div className="lg:col-span-7 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-5 sm:gap-6">
          <div className="relative flex items-center justify-center shrink-0">
            <svg viewBox="0 0 204 204" className="w-44 h-44 sm:w-[204px] sm:h-[204px] -rotate-90">
              <circle cx="102" cy="102" r={radius} stroke="#0F172A" strokeWidth="14" fill="transparent" />
              <circle
                cx="102"
                cy="102"
                r={radius}
                stroke={scoreColor}
                strokeWidth="14"
                fill="transparent"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                className="transition-all duration-500 ease-out"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
              <span className="text-[11px] font-semibold tracking-wider text-slate-400">{t('common.ergoScore')}</span>
              <span className="text-4xl sm:text-5xl font-extrabold font-mono tabular-nums text-white mt-0.5">{score}</span>
              <span className="text-[11px] sm:text-xs font-bold mt-1 leading-tight break-words max-w-[130px]" style={{ color: scoreColor }}>
                {friendlyStatus}
              </span>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-4 w-full">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-white break-words">{t('home.readinessTitle')}</h2>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed break-words">{correction.guidance}</p>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-2.5 text-xs">
              <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-[#0F172A] border border-[#334155]/60">
                <span className="text-[11px] sm:text-xs text-slate-400 block truncate">{t('common.neck')}</span>
                <span
                  className={`font-mono tabular-nums text-sm sm:text-base font-bold block mt-0.5 ${
                    telemetry.neckFlexion > prefs.neckThresholdDeg ? 'text-[#F59E0B]' : 'text-[#00C49A]'
                  }`}
                >
                  {telemetry.neckFlexion.toFixed(1)}°
                </span>
              </div>
              <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-[#0F172A] border border-[#334155]/60">
                <span className="text-[11px] sm:text-xs text-slate-400 block truncate">{t('common.shoulder')}</span>
                <span
                  className={`font-mono tabular-nums text-sm sm:text-base font-bold block mt-0.5 ${
                    Math.abs(telemetry.shoulderTilt) >= prefs.shoulderThresholdDeg
                      ? 'text-[#F43F5E]'
                      : 'text-[#00C49A]'
                  }`}
                >
                  {Math.abs(telemetry.shoulderTilt).toFixed(1)}°
                </span>
              </div>
              <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-[#0F172A] border border-[#334155]/60">
                <span className="text-[11px] sm:text-xs text-slate-400 block truncate">{t('common.distance')}</span>
                <span
                  className={`font-mono tabular-nums text-sm sm:text-base font-bold block mt-0.5 ${
                    isDistanceWarn ? 'text-[#F59E0B]' : 'text-[#00C49A]'
                  }`}
                >
                  {telemetry.proximity.toFixed(0)} cm
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('/monitor')}
                className="min-h-[42px] flex-1 py-2.5 px-4 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-white transition-colors flex items-center justify-center gap-2"
              >
                <Play className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                <span className="truncate">{t('home.openLiveStudio')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/reports')}
                className="min-h-[42px] py-2.5 px-4 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#00C49A]/40 text-xs font-semibold text-[#00C49A] transition-colors flex items-center justify-center gap-2"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('home.viewReports', { count: userScreenshots.length })}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Daily Working Hours Tracker Card */}
        <div className="lg:col-span-5 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-2.5 min-w-0">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-white break-words">{t('home.workingHoursTitle')}</h3>
                <p className="text-xs text-slate-400 mt-0.5 break-words">
                  {prefs.displayName} · {t('home.dailyTarget', { hours: (targetMins / 60).toFixed(0) })} ·{' '}
                  <span className={`font-medium ${trackingStatusColor}`}>{trackingStatusLabel}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShiftReportOpen(true)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-[#00C49A] flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>{t('home.shiftSummaryBtn')}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-baseline gap-2 min-w-0">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-white">
                {formatDurationLocalized(totalWorkedSec, true)}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                / {formatHmLocalized(targetMins)}
              </span>
            </div>

            {/* Stacked Horizontal Breakdown Bar */}
            <div className="space-y-2.5">
              <div className="w-full h-3.5 rounded-full overflow-hidden bg-[#0F172A] border border-[#334155]/70 flex">
                <div
                  className="h-full bg-[#00C49A] transition-all duration-500"
                  style={{ width: `${optimalPct}%` }}
                  title={`${t('common.optimal')}: ${formatDurationLocalized(optimalSec, true)}`}
                />
                <div
                  className="h-full bg-[#F59E0B] transition-all duration-500"
                  style={{ width: `${moderatePct}%` }}
                  title={`${t('common.moderate')}: ${formatDurationLocalized(moderateSec, true)}`}
                />
                <div
                  className="h-full bg-[#F43F5E] transition-all duration-500"
                  style={{ width: `${highRiskPct}%` }}
                  title={`${t('common.highRisk')}: ${formatDurationLocalized(highRiskSec, true)}`}
                />
              </div>

              <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                <div className="min-w-0">
                  <span className="text-[#00C49A] font-bold block break-words">
                    {formatDurationLocalized(optimalSec, true)}
                  </span>
                  <span className="text-slate-400 font-sans block truncate">{t('common.optimal')}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-[#F59E0B] font-bold block break-words">
                    {formatDurationLocalized(moderateSec, true)}
                  </span>
                  <span className="text-slate-400 font-sans block truncate">{t('common.moderate')}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-[#F43F5E] font-bold block break-words">
                    {formatDurationLocalized(highRiskSec, true)}
                  </span>
                  <span className="text-slate-400 font-sans block truncate">{t('common.highRisk')}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Background Guardian + Pop Screen + 24/7 Controls */}
          <div className="pt-3 border-t border-[#334155]/60 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-lg bg-[#00C49A]/15 border border-[#00C49A]/30 flex items-center justify-center text-[#00C49A] shrink-0">
                  <Shield className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-white break-words">{t('home.backgroundGuardian')}</div>
                  <div className="text-[11px] text-slate-400 break-words">
                    {cameraActive
                      ? t('shell.bgCamActive')
                      : prefs.backgroundGuardian
                      ? t('pip.guardianRunning')
                      : t('pip.guardianPaused')}
                    {wakeLockActive && prefs.backgroundGuardian ? ` · ${t('home.wakeLockOn')}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onOpenPiP}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold text-xs transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('pip.popScreenBtn')}</span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.backgroundGuardian}
                  aria-label={t('home.backgroundGuardian')}
                  onClick={() => onToggleGuardian(!prefs.backgroundGuardian)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 ${
                    prefs.backgroundGuardian ? 'bg-[#00C49A]' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform ${
                      prefs.backgroundGuardian ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Compact 24/7 Camera + Auto-Start & Auto-Pop Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#334155]/50 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-slate-300 min-w-0">
                {onUpdatePrefs && (
                  <>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none min-h-[28px]">
                      <input
                        type="checkbox"
                        checked={prefs.autoStartOnLaunch !== false}
                        onChange={(e) =>
                          onUpdatePrefs({ ...prefs, autoStartOnLaunch: e.target.checked })
                        }
                        className="accent-[#00C49A]"
                      />
                      <span>{t('home.autoStartLaunch')}</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none min-h-[28px]">
                      <input
                        type="checkbox"
                        checked={prefs.autoPopOnTabSwitch !== false}
                        onChange={(e) =>
                          onUpdatePrefs({ ...prefs, autoPopOnTabSwitch: e.target.checked })
                        }
                        className="accent-[#00C49A]"
                      />
                      <span>{t('home.autoPopSwitch')}</span>
                    </label>
                  </>
                )}
              </div>

              {onToggleCamera && (
                <button
                  type="button"
                  onClick={onToggleCamera}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    cameraActive
                      ? 'bg-[#F43F5E]/15 border-[#F43F5E]/40 text-[#F43F5E] hover:bg-[#F43F5E]/25'
                      : 'bg-[#0F172A] border-[#334155] text-[#00C49A] hover:bg-slate-800'
                  }`}
                >
                  {cameraActive ? t('home.pause247Cam') : t('home.start247Cam')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Subtle Optimal Rest Moment Notification Card */}
      {showRestNotification && (
        <section
          aria-live="polite"
          className={`min-w-0 overflow-hidden bg-[#1E293B]/65 border ${restCardBorder} rounded-2xl px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
        >
          <div className="flex items-start gap-3 sm:gap-3.5 min-w-0 flex-1">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${restIconSurface}`}
            >
              <Coffee className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="font-bold text-white">{t('home.restMomentTitle')}</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className={`font-semibold font-mono tabular-nums ${restAccentText}`}>
                  {restTimingLabel}
                </span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {t('home.restMomentRatio', { ratio: restSuggestion.ratioDisplay })}
                </span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className="font-mono tabular-nums text-slate-400">
                  {t('home.restMomentDuration', { mins: restSuggestion.restDurationMins })}
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed break-words">{restDescription}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={() => startQuickAction(restSuggestion.recommendedAction)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C49A] ${
                restSuggestion.urgency === 'now'
                  ? 'bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold'
                  : 'bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-slate-100'
              }`}
            >
              {restSuggestion.recommendedAction === 'workout'
                ? t('home.restMomentStartWorkout')
                : t('home.restMomentStartReset')}
            </button>
            <button
              type="button"
              onClick={() => setDismissedRestUrgency(restSuggestion.urgency)}
              aria-label={t('home.restMomentDismissAria')}
              className="min-h-[40px] min-w-[40px] p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#0F172A] transition-colors shrink-0 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C49A]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}

      {/* Latest Dated Posture Capture Banner (Links to Posture Reports) */}
      <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        {latestShot ? (
          <>
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3.5 sm:gap-4 min-w-0 flex-1 w-full">
              <img
                src={latestShot.imageDataUrl}
                alt={translatePostureIssueType(latestShot.issueType, lang)}
                className="w-full sm:w-24 h-36 sm:h-16 rounded-xl object-cover border border-[#334155] shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1 w-full">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span className="font-bold text-[#F59E0B] break-words">{translatePostureIssueType(latestShot.issueType, lang)}</span>
                  <span className="text-slate-500">·</span>
                  <span className="font-mono tabular-nums text-slate-300 break-words">
                    {latestShot.displayDate} | {latestShot.displayTime}
                  </span>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed break-words">
                  {translateStoredGuidanceText(latestShot.correctionGuidance, lang)}
                </p>
                <div className="text-[11px] font-mono tabular-nums text-slate-400 break-words">
                  {t('common.neck')} {latestShot.neckFlexion.toFixed(1)}° · {t('common.shoulder')} {Math.abs(latestShot.shoulderTilt).toFixed(1)}° · {t('common.distance')} {latestShot.viewingDistanceCm} cm
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/reports')}
              className="w-full md:w-auto min-h-[42px] px-4 py-2.5 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold whitespace-nowrap shrink-0"
            >
              {t('home.viewReports', { count: userScreenshots.length })}
            </button>
          </>
        ) : (
          <>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-white break-words">{t('home.postureReportsTitle')}</h3>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed break-words">
                {t('reports.emptyAllDesc')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/reports')}
              className="w-full md:w-auto min-h-[42px] px-4 py-2.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-[#00C49A] whitespace-nowrap shrink-0"
            >
              {t('home.viewAllReports')}
            </button>
          </>
        )}
      </div>

      {/* Hardware Sensors Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 flex items-center gap-3">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#0F172A] border border-[#334155]/60 flex items-center justify-center text-[#00C49A] shrink-0">
            <Smartphone className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] sm:text-xs text-slate-400 break-words">{t('home.deviceTilt')}</div>
            <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-white mt-0.5 whitespace-nowrap">
              {telemetry.deviceTilt.pitch}° P / {telemetry.deviceTilt.roll}° R
            </div>
          </div>
        </div>

        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 flex items-center gap-3">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#0F172A] border border-[#334155]/60 flex items-center justify-center text-[#F59E0B] shrink-0">
            <Sun className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] sm:text-xs text-slate-400 break-words">{t('home.ambientLight')}</div>
            <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-white mt-0.5 whitespace-nowrap">
              {telemetry.ambientLight} lx
            </div>
          </div>
        </div>

        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 flex items-center gap-3">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#0F172A] border border-[#334155]/60 flex items-center justify-center text-[#00C49A] shrink-0">
            <Ruler className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] sm:text-xs text-slate-400 break-words">{t('home.screenDistance')}</div>
            <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-white mt-0.5 whitespace-nowrap">
              {telemetry.proximity.toFixed(0)} cm
            </div>
          </div>
        </div>

        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4 flex items-center gap-3">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#0F172A] border border-[#334155]/60 flex items-center justify-center text-[#00C49A] shrink-0">
            <Eye className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] sm:text-xs text-slate-400 break-words">{t('home.blinkRate')}</div>
            <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-white mt-0.5 whitespace-nowrap">
              {telemetry.blinkRate} {t('home.unitPerMin')}
            </div>
          </div>
        </div>
      </div>

      {/* Live Ergonomic Metrics + Muscle-Strain Body Highlight SVG */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
        <div className="lg:col-span-8 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#334155]/60">
            <h3 className="text-sm font-bold text-white">{t('home.liveErgonomicMetrics')}</h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              Z = {telemetry.zScore.toFixed(2)}σ
            </span>
          </div>

          <div className="divide-y divide-[#334155]/50">
            <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isPostureWarn ? 'bg-[#F59E0B]/15 text-[#F59E0B]' : 'bg-[#00C49A]/15 text-[#00C49A]'
                  }`}
                >
                  {isPostureWarn ? <AlertTriangle className="w-4 h-4" /> : <Activity className="w-4 h-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white break-words">{t('home.neckFlexion')} &amp; {t('common.shoulder')}</div>
                  <div className="text-xs font-mono tabular-nums text-slate-400 break-words">
                    {t('common.neck')} {telemetry.neckFlexion.toFixed(1)}° · {t('common.shoulder')} {Math.abs(telemetry.shoulderTilt).toFixed(1)}° · {t('common.torso')}{' '}
                    {telemetry.torsoLean.toFixed(1)}°
                  </div>
                </div>
              </div>
              <div
                className={`flex items-center gap-1.5 text-xs font-semibold shrink-0 pl-12 sm:pl-0 ${
                  isPostureWarn ? 'text-[#F59E0B]' : 'text-[#00C49A]'
                }`}
              >
                {isPostureWarn ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
                <span>{isPostureWarn ? t('home.adjustBalance') : t('guidance.balancedHeadline')}</span>
              </div>
            </div>

            <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-xl bg-[#00C49A]/15 text-[#00C49A] flex items-center justify-center shrink-0">
                  <Eye className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white break-words">{t('home.blinkRate')}</div>
                  <div className="text-xs font-mono tabular-nums text-slate-400 break-words">
                    {telemetry.blinkRate}{t('home.unitPerMin')} · {prefs.eyeComfortIntervalMins}{t('common.minsShort')}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#00C49A] shrink-0 pl-12 sm:pl-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t('common.optimal')}</span>
              </div>
            </div>

            <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isDistanceWarn ? 'bg-[#F59E0B]/15 text-[#F59E0B]' : 'bg-[#00C49A]/15 text-[#00C49A]'
                  }`}
                >
                  <Ruler className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white break-words">{t('home.viewingDistance')}</div>
                  <div className="text-xs font-mono tabular-nums text-slate-400 break-words">
                    ~{telemetry.proximity.toFixed(0)} cm (
                    {t('home.safeRangeTarget', {
                      min: distTargets.minSafeCm,
                      max: distTargets.maxSafeCm,
                    })}
                    )
                  </div>
                </div>
              </div>
              <div
                className={`flex items-center gap-1.5 text-xs font-semibold shrink-0 pl-12 sm:pl-0 ${
                  isDistanceWarn ? 'text-[#F59E0B]' : 'text-[#00C49A]'
                }`}
              >
                {isDistanceWarn ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
                <span>
                  {telemetry.proximity < distTargets.minSafeCm
                    ? t('common.tooClose')
                    : telemetry.proximity > distTargets.maxWarnCm
                    ? t('common.tooFar')
                    : t('common.safeRange')}
                </span>
              </div>
            </div>

            <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-xl bg-[#00C49A]/15 text-[#00C49A] flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white break-words">{translateFsmState(telemetry.fsmState, lang)}</div>
                  <div className="text-xs font-mono tabular-nums text-slate-400 break-words">
                    {telemetry.fatigueIndex}% · {telemetry.fsmState}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#00C49A] shrink-0 pl-12 sm:pl-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t('common.aligned')}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Miniature Muscle-Strain Body Highlight SVG */}
        <div className="lg:col-span-4 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">{t('home.muscleStrainTitle')}</h3>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{t('home.muscleStrainSub')}</p>
          </div>

          <div className="flex items-center justify-center py-3">
            <svg width="160" height="190" viewBox="0 0 160 190" fill="none" className="max-w-full h-auto">
              <circle cx="80" cy="30" r="18" fill="#0F172A" stroke="#475569" strokeWidth="2" />
              <rect
                x="73"
                y="48"
                width="14"
                height="20"
                rx="5"
                fill={strainColor(cervicalStrainLevel)}
                fillOpacity="0.32"
                stroke={strainColor(cervicalStrainLevel)}
                strokeWidth="2"
              />
              <path
                d="M36 82 C44 68, 66 64, 80 64 C94 64, 116 68, 124 82 L116 98 L44 98 Z"
                fill={strainColor(trapStrainLevel)}
                fillOpacity="0.25"
                stroke={strainColor(trapStrainLevel)}
                strokeWidth="2"
              />
              <rect
                x="56"
                y="98"
                width="48"
                height="58"
                rx="10"
                fill={strainColor(lumbarStrainLevel)}
                fillOpacity="0.16"
                stroke={strainColor(lumbarStrainLevel)}
                strokeWidth="2"
              />
              <line x1="80" y1="52" x2="80" y2="150" stroke="#94A3B8" strokeWidth="1.5" strokeDasharray="3 3" />
            </svg>
          </div>

          <div className="space-y-1.5 text-xs border-t border-[#334155]/60 pt-3">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <span className="text-slate-400 min-w-0 break-words">{t('home.cervicalSpine')}</span>
              <span className="font-mono font-semibold whitespace-nowrap shrink-0" style={{ color: strainColor(cervicalStrainLevel) }}>
                {cervicalStrainLevel === 'optimal' ? t('home.nominal') : cervicalStrainLevel === 'moderate' ? t('common.moderate') : t('home.elevatedStrain')}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 min-w-0">
              <span className="text-slate-400 min-w-0 break-words">{t('home.upperTrapezius')}</span>
              <span className="font-mono font-semibold whitespace-nowrap shrink-0" style={{ color: strainColor(trapStrainLevel) }}>
                {trapStrainLevel === 'optimal' ? t('common.balanced') : trapStrainLevel === 'moderate' ? t('common.uneven') : t('home.elevatedStrain')}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 min-w-0">
              <span className="text-slate-400 min-w-0 break-words">{t('home.lumbarSupport')}</span>
              <span className="font-mono font-semibold whitespace-nowrap shrink-0" style={{ color: strainColor(lumbarStrainLevel) }}>
                {lumbarStrainLevel === 'optimal' ? t('common.neutral') : t('common.leaning')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          onClick={() => startQuickAction('reset')}
          className="w-full py-4 px-5 rounded-2xl bg-[#1E293B] hover:bg-slate-700/80 border border-[#334155] text-white font-bold text-sm transition-colors flex items-center justify-center gap-2.5"
        >
          <Zap className="w-4 h-4 text-[#00C49A]" />
          <span>{t('home.quickResetTitle')} ({t('home.duration2Min')})</span>
        </button>

        <button
          onClick={() => startQuickAction('workout')}
          className="w-full py-4 px-5 rounded-2xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold text-sm transition-colors flex items-center justify-center gap-2.5"
        >
          <Dumbbell className="w-4 h-4" />
          <span>{t('home.deskWorkoutTitle')} ({t('home.duration5Min')})</span>
        </button>
      </div>

      {/* Per-User Biometric Posture Log */}
      <BiometricLogPanel
        userId={prefs.userId}
        displayName={prefs.displayName}
        enabled={Boolean(prefs.biometricLogEnabled)}
        entries={biometricLogs}
        onToggleEnabled={onToggleBiometricLog}
        onClearLog={onClearBiometricLogs}
        compact
      />

      {/* Compact Recent User Activity Feed (strictly scoped to active userId) */}
      <UserActivityFeed
        variant="compact"
        userId={prefs.userId}
        entries={activityLogs}
        showContextBadge
        showQuickToggle
        onViewAll={() => onNavigate('/devices')}
      />

      {/* End-of-Day Shift Report Modal */}
      {shiftReportOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#334155]/70 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">{t('home.shiftReportTitle')}</h3>
                <p className="text-xs text-slate-400">
                  {t('home.shiftReportSub', { name: prefs.displayName })} ({prefs.userId})
                </p>
              </div>
              <button
                onClick={() => setShiftReportOpen(false)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[#0B1120] border border-[#334155]/70 min-w-0">
                <span className="text-slate-400 block">{t('home.totalTimeTracked')}</span>
                <span className="text-xl font-extrabold font-mono tabular-nums text-white mt-0.5 block">
                  {formatDurationLocalized(totalWorkedSec, true)}
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-[#0B1120] border border-[#334155]/70 min-w-0">
                <span className="text-slate-400 block">{t('common.ergoScore')}</span>
                <span className="text-xl font-extrabold font-mono tabular-nums text-[#00C49A] mt-0.5 block">{score} / 100</span>
              </div>
            </div>

            <div className="space-y-2 text-xs bg-[#1E293B]/60 p-4 rounded-xl border border-[#334155]/60 font-mono tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-slate-300 font-sans break-words">{t('home.timeOptimal')}</span>
                <span className="text-[#00C49A] font-bold shrink-0">{formatDurationLocalized(optimalSec, true)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-300 font-sans break-words">{t('home.timeModerate')}</span>
                <span className="text-[#F59E0B] font-bold shrink-0">{formatDurationLocalized(moderateSec, true)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-300 font-sans break-words">{t('home.timeHighRisk')}</span>
                <span className="text-[#F43F5E] font-bold shrink-0">{formatDurationLocalized(highRiskSec, true)}</span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={handleDownloadShiftReport}
                className="min-h-[42px] flex-1 py-2.5 px-4 rounded-xl bg-[#00C49A] text-[#0B1120] text-xs font-bold flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{t('home.downloadJsonSummary')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShiftReportOpen(false);
                  onNavigate('/reports');
                }}
                className="min-h-[42px] px-4 py-2.5 rounded-xl bg-[#1E293B] text-white text-xs font-semibold border border-[#334155]"
              >
                {t('home.postureReportsTitle')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Guided Quick Action Timer Modal */}
      {quickModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#334155]/70 pb-3">
              <h3 className="text-base font-bold text-white">{quickModal.title}</h3>
              <button
                onClick={() => setQuickModal(null)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-6 rounded-xl bg-[#0B1120] border border-[#334155]/70 text-center">
              <div className="text-5xl font-extrabold font-mono tabular-nums text-[#00C49A]">
                {formattedClock}
              </div>
              <div className="text-xs text-slate-400 mt-1">{t('home.quickRecovery')}</div>
            </div>

            <div className="space-y-2 text-xs text-slate-300">
              {quickModal.cues.map((cue, idx) => (
                <div key={idx} className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#1E293B]/60">
                  <span className="font-mono text-[#00C49A] font-bold">0{idx + 1}.</span>
                  <span>{cue}</span>
                </div>
              ))}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setSecondsLeft(quickModal.totalSec)}
                className="px-4 py-2.5 rounded-xl bg-[#1E293B] text-slate-200 text-xs font-semibold flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t('fitness.restart')}</span>
              </button>
              <button
                onClick={() => setQuickModal(null)}
                className="flex-1 py-2.5 rounded-xl bg-[#00C49A] text-[#0B1120] text-xs font-bold"
              >
                {t('home.finishRoutine')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
