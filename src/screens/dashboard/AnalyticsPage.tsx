import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
  CartesianGrid,
} from 'recharts';
import {
  Sparkles,
  Award,
  Lock,
  TrendingUp,
  RefreshCcw,
  Download,
  FlaskConical,
  CheckCircle2,
  ShieldCheck,
  Dumbbell,
  Wind,
  Clock,
} from 'lucide-react';
import {
  fetchTelemetryHistory,
  LiveTelemetry,
  TrendBucket,
} from '../../services/telemetryClient.ts';
import { LocalStorageManager } from '../../lib/storage.ts';
import { BiomechanicalState, VolunteerTrial } from '../../types/ergosense.ts';
import { useLanguage } from '../../i18n/LanguageContext.tsx';
import { getLocaleCode, translateFsmState } from '../../i18n/translations.ts';
import {
  escapeSafeCsvCell,
  safeFixed,
  triggerSafeBrowserDownload,
} from '../../lib/input-sanitizers.ts';

type AnalyticsTab = 'posture' | 'fitness' | 'recovery' | 'validation';

const RECOVERY_TREND_DATA = [
  { label: '09:00', fatigueDrop: 14, eyeResets: 2 },
  { label: '11:00', fatigueDrop: 21, eyeResets: 3 },
  { label: '13:00', fatigueDrop: 18, eyeResets: 2 },
  { label: '15:00', fatigueDrop: 28, eyeResets: 4 },
  { label: '17:00', fatigueDrop: 24, eyeResets: 3 },
  { label: '19:00', fatigueDrop: 19, eyeResets: 2 },
];

interface AnalyticsPageProps {
  activeUserId: string;
  activeUserName: string;
  latestTelemetryId?: string;
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  activeUserId,
  activeUserName,
  latestTelemetryId,
}) => {
  const { lang, t } = useLanguage();
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('posture');
  const [timeframe, setTimeframe] = useState<1 | 7 | 30>(7);
  const [trendData, setTrendData] = useState<TrendBucket[]>([]);
  const [records, setRecords] = useState<LiveTelemetry[]>([]);
  const [dataSource, setDataSource] = useState<'mongodb' | 'local-cache'>('local-cache');
  const [loading, setLoading] = useState(true);

  const [scenarioFilter, setScenarioFilter] = useState<
    'All' | 'Bright Daylight' | 'Indoor Normal' | 'Dim Light' | 'Calibrated' | 'Uncalibrated'
  >('All');

  const trials: VolunteerTrial[] = useMemo(() => LocalStorageManager.getVolunteerTrials(), []);
  const benchmark = useMemo(() => LocalStorageManager.calculateBenchmarkMetrics(trials), [trials]);

  const filteredTrials = useMemo(() => {
    return trials.filter((tr) => {
      if (scenarioFilter === 'All') return true;
      if (scenarioFilter === 'Calibrated') return tr.baselineCalibrated;
      if (scenarioFilter === 'Uncalibrated') return !tr.baselineCalibrated;
      return tr.lightingTag === scenarioFilter;
    });
  }, [trials, scenarioFilter]);

  const fitnessWeeklyData = useMemo(
    () => [
      { day: t('analytics.dayMon'), mins: 14, sessions: 2 },
      { day: t('analytics.dayTue'), mins: 19, sessions: 3 },
      { day: t('analytics.dayWed'), mins: 10, sessions: 2 },
      { day: t('analytics.dayThu'), mins: 22, sessions: 4 },
      { day: t('analytics.dayFri'), mins: 16, sessions: 3 },
      { day: t('analytics.daySat'), mins: 12, sessions: 2 },
      { day: t('analytics.daySun'), mins: 20, sessions: 3 },
    ],
    [t]
  );

  const loadHistory = async (days: 1 | 7 | 30, uid: string, signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await fetchTelemetryHistory(days, uid, signal);
      if (signal?.aborted) return;
      setTrendData(res.trend || []);
      setRecords(res.records || []);
      setDataSource(res.source || 'local-cache');
    } catch (err: any) {
      if (signal?.aborted || err?.name === 'AbortError') return;
      setDataSource('local-cache');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    loadHistory(timeframe, activeUserId, controller.signal);
    return () => {
      controller.abort();
    };
  }, [timeframe, activeUserId, latestTelemetryId]);

  const avgScore =
    trendData.length > 0
      ? Math.round(trendData.reduce((acc, item) => acc + item.ergoScore, 0) / trendData.length)
      : 0;

  const formulaWeights = useMemo(() => {
    if (records.length === 0) {
      return [
        { label: t('analytics.weightSpineShort'), weight: 35, value: 0 },
        { label: t('analytics.weightEyeShort'), weight: 20, value: 0 },
        { label: t('analytics.weightFatigueShort'), weight: 20, value: 0 },
        { label: t('analytics.weightBreaksShort'), weight: 15, value: 0 },
        { label: t('analytics.weightRecoveryShort'), weight: 10, value: 0 },
      ];
    }
    const n = records.length;
    const spineAvg = Math.round(
      records.reduce(
        (s, r) => s + Math.max(20, 100 - Math.max(0, r.neckFlexion - 12) * 3 - Math.abs(r.shoulderTilt) * 4),
        0
      ) / n
    );
    const eyeAvg = Math.round(
      records.reduce((s, r) => s + Math.max(30, 100 - (r.proximity < 45 ? (45 - r.proximity) * 2.5 : 0)), 0) / n
    );
    const fatigueAvg = Math.round(
      records.reduce((s, r) => s + Math.max(20, 100 - (r.fatigueIndex ?? 20)), 0) / n
    );
    const optimalRate = Math.round((records.filter((r) => r.fsmState === 'OPTIMAL').length / n) * 100);
    return [
      { label: t('analytics.weightSpineShort'), weight: 35, value: Math.min(100, spineAvg) },
      { label: t('analytics.weightEyeShort'), weight: 20, value: Math.min(100, eyeAvg) },
      { label: t('analytics.weightFatigueShort'), weight: 20, value: Math.min(100, fatigueAvg) },
      { label: t('analytics.weightBreaksShort'), weight: 15, value: Math.max(50, optimalRate) },
      { label: t('analytics.weightRecoveryShort'), weight: 10, value: Math.min(100, Math.round((optimalRate + fatigueAvg) / 2)) },
    ];
  }, [records, t]);

  const insights = useMemo(
    () => [
      { title: t('analytics.ins1Title'), detail: t('analytics.ins1Detail') },
      { title: t('analytics.ins2Title'), detail: t('analytics.ins2Detail') },
      { title: t('analytics.ins3Title'), detail: t('analytics.ins3Detail') },
    ],
    [t]
  );

  const achievements = useMemo(
    () => [
      { title: t('analytics.b1Title'), description: t('analytics.b1Desc'), unlocked: true, progress: 100 },
      { title: t('analytics.b2Title'), description: t('analytics.b2Desc'), unlocked: true, progress: 100 },
      { title: t('analytics.b3Title'), description: t('analytics.b3Desc'), unlocked: false, progress: 73 },
      { title: t('analytics.b4Title'), description: t('analytics.b4Desc'), unlocked: false, progress: 48 },
    ],
    [t]
  );

  const translateLightingTag = (tag: string) => {
    if (tag === 'Bright Daylight') return t('analytics.filterBright');
    if (tag === 'Indoor Normal') return t('analytics.filterIndoor');
    if (tag === 'Dim Light') return t('analytics.filterDim');
    return tag;
  };

  const handleExportBenchmarkCsv = () => {
    const header = [
      t('analytics.thId'),
      t('analytics.thParticipant'),
      'BodyType',
      t('analytics.thLightingCamera'),
      t('analytics.thCalib'),
      t('analytics.thTruth'),
      t('analytics.thAiPred'),
      t('analytics.thResult'),
      `${t('analytics.thCervical')} (°)`,
      `${t('common.shoulder')} (°)`,
      `${t('analytics.thLatency')} (ms)`,
      'FPS',
      'Confidence',
    ];
    const rows = trials.map((tr) =>
      [
        tr.id,
        tr.name,
        tr.bodyType,
        `${translateLightingTag(tr.lightingTag)} / ${tr.cameraPlacement}`,
        tr.baselineCalibrated ? t('analytics.yes') : t('analytics.no'),
        tr.groundTruthState,
        tr.aiDetectedState,
        tr.isCorrect ? t('analytics.statusMatch') : tr.groundTruthState === 'Good' ? 'FP' : 'FN',
        safeFixed(tr.cervicalAngle, 1, 0),
        safeFixed(tr.shoulderTilt, 1, 0),
        tr.latencyMs,
        tr.fps,
        safeFixed(tr.confidence, 2, 0),
      ]
        .map((cell) => escapeSafeCsvCell(cell))
        .join(',')
    );
    const csv =
      '\uFEFF' +
      [header.map((cell) => escapeSafeCsvCell(cell)).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-validation-benchmark-${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  const filterButtons: Array<{
    key: 'All' | 'Bright Daylight' | 'Indoor Normal' | 'Dim Light' | 'Calibrated' | 'Uncalibrated';
    label: string;
  }> = [
    { key: 'All', label: t('analytics.filterAllSimple') },
    { key: 'Bright Daylight', label: t('analytics.filterBright') },
    { key: 'Indoor Normal', label: t('analytics.filterIndoor') },
    { key: 'Dim Light', label: t('analytics.filterDim') },
    { key: 'Calibrated', label: t('analytics.filterCalibrated') },
    { key: 'Uncalibrated', label: t('analytics.filterUncalibrated') },
  ];

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Header, Category Tabs & Timeframe Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-bold text-white break-words">{t('analytics.headerTitle')}</h2>
          <p className="text-xs text-slate-400 mt-0.5 break-words">
            {dataSource === 'mongodb' ? t('analytics.storeMongo') : t('analytics.storeLocal')} ·{' '}
            {t('analytics.isolatedFor')}{' '}
            <span className="text-slate-200 font-semibold">{activeUserName}</span> ({activeUserId})
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0">
          {/* Category Tabs */}
          <div className="flex overflow-x-auto no-scrollbar max-w-full p-1 rounded-xl bg-[#0F172A] border border-[#334155] gap-1">
            {(
              [
                { id: 'posture', label: t('analytics.tabPosture') },
                { id: 'fitness', label: t('analytics.tabFitness') },
                { id: 'recovery', label: t('analytics.tabRecovery') },
                { id: 'validation', label: t('analytics.tabValidation') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-[#00C49A] text-[#0B1120] font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Timeframe Picker */}
          {activeTab !== 'validation' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-1 rounded-xl bg-[#0F172A] border border-[#334155]">
                {(
                  [
                    { days: 1 as const, label: t('analytics.today') },
                    { days: 7 as const, label: t('analytics.days7') },
                    { days: 30 as const, label: t('analytics.days30') },
                  ]
                ).map((item) => (
                  <button
                    key={item.days}
                    onClick={() => setTimeframe(item.days)}
                    className={`min-h-[34px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      timeframe === item.days
                        ? 'bg-[#1E293B] text-[#00C49A] font-bold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => loadHistory(timeframe, activeUserId)}
                aria-label={t('analytics.refreshAria')}
                className="min-h-[38px] min-w-[38px] p-2 rounded-xl bg-[#0F172A] border border-[#334155] text-slate-300 hover:text-white flex items-center justify-center"
              >
                <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* TAB 1: POSTURE ANALYTICS */}
      {activeTab === 'posture' && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
            <div className="lg:col-span-7 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[#00C49A] shrink-0" />
                    <span className="break-words">{t('analytics.ergoScoreTrend')}</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5 break-words">
                    {timeframe === 1
                      ? t('analytics.hourlyProgression')
                      : t('analytics.dailyAverage', { days: timeframe })}
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-[11px] text-slate-400 uppercase font-semibold">
                    {t('analytics.periodAvg')}
                  </div>
                  <div className="text-2xl font-extrabold font-mono tabular-nums text-[#00C49A]">
                    {avgScore}
                  </div>
                </div>
              </div>

              <div className="h-64 sm:h-72 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trendData} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" strokeOpacity={0.4} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      axisLine={{ stroke: '#334155' }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        borderColor: '#334155',
                        borderRadius: '12px',
                        fontSize: '12px',
                        color: '#F8FAFC',
                      }}
                    />
                    <Bar dataKey="ergoScore" name={t('common.ergoScore')} radius={[6, 6, 0, 0]} maxBarSize={42}>
                      {trendData.map((entry, idx) => {
                        const isHighlighted = entry.isToday || idx === trendData.length - 1;
                        return (
                          <Cell
                            key={`cell-${idx}`}
                            fill={isHighlighted ? '#2DD4BF' : '#00C49A'}
                            fillOpacity={isHighlighted ? 1 : 0.72}
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white break-words">{t('analytics.formulaWeightsTitle')}</h3>
                <p className="text-xs text-slate-400 mt-0.5 break-words">{t('analytics.formulaSub')}</p>
              </div>

              <div className="space-y-4">
                {formulaWeights.map((item) => (
                  <div key={item.label} className="space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-3 text-xs min-w-0">
                      <span className="font-semibold text-slate-200 min-w-0 break-words">{item.label}</span>
                      <span className="font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                        {t('analytics.weightPct', { weight: item.weight })} ·{' '}
                        <strong className="text-[#00C49A]">{item.value}%</strong>
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-[#0F172A] rounded-full overflow-hidden border border-[#334155]/80">
                      <div
                        className="h-full bg-[#00C49A] rounded-full transition-all duration-500"
                        style={{ width: `${item.value}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Timestamped Snapshot History Log */}
          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Clock className="w-4 h-4 text-[#00C49A] shrink-0" />
                <h3 className="text-sm font-bold text-white break-words">{t('analytics.recentLogHeading')}</h3>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                {t('analytics.checkpointsLoaded', { count: records.length })}
              </span>
            </div>

            <div className="w-full max-w-full overflow-x-auto">
              <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#334155] text-slate-400 uppercase text-[11px]">
                    <th className="py-2.5 pr-4 whitespace-nowrap">{t('analytics.thTimestamp')}</th>
                    <th className="py-2.5 pr-4 whitespace-nowrap">{t('analytics.thScore')}</th>
                    <th className="py-2.5 pr-4 whitespace-nowrap">{t('analytics.thNeck')}</th>
                    <th className="py-2.5 pr-4 whitespace-nowrap">{t('analytics.thShoulder')}</th>
                    <th className="py-2.5 pr-4 whitespace-nowrap">{t('analytics.thZScore')}</th>
                    <th className="py-2.5 pr-4 whitespace-nowrap">{t('analytics.thFsm')}</th>
                    <th className="py-2.5 whitespace-nowrap">{t('analytics.thDevice')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#334155]/50 font-mono tabular-nums">
                  {records.slice(0, 8).map((rec, i) => (
                    <tr key={rec.id || i} className="hover:bg-[#0F172A]/50">
                      <td className="py-2.5 pr-4 text-slate-300 whitespace-nowrap">
                        {new Date(rec.timestamp).toLocaleString(getLocaleCode(lang))}
                      </td>
                      <td className="py-2.5 pr-4 font-bold text-[#00C49A] whitespace-nowrap">{rec.ergoScore}</td>
                      <td className="py-2.5 pr-4 text-slate-200 whitespace-nowrap">{rec.neckFlexion.toFixed(1)}°</td>
                      <td className="py-2.5 pr-4 text-slate-200 whitespace-nowrap">{Math.abs(rec.shoulderTilt).toFixed(1)}°</td>
                      <td className="py-2.5 pr-4 text-slate-300 whitespace-nowrap">{(rec.zScore ?? 0.6).toFixed(2)}σ</td>
                      <td className="py-2.5 pr-4 font-sans whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            rec.fsmState === 'SUSTAINED_DEVIATION'
                              ? 'bg-[#F43F5E]/15 text-[#F43F5E]'
                              : rec.fsmState === 'TRANSIENT_SHIFT'
                              ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                              : 'bg-[#00C49A]/15 text-[#00C49A]'
                          }`}
                        >
                          {translateFsmState((rec.fsmState || 'OPTIMAL') as BiomechanicalState, lang)}
                        </span>
                      </td>
                      <td className="py-2.5 text-slate-400 whitespace-nowrap">{rec.deviceId || 'edge-client'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Actionable Insights */}
          <section className="space-y-3 min-w-0">
            <h3 className="text-sm font-bold text-white">{t('analytics.insightsTitle')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {insights.map((ins) => (
                <div
                  key={ins.title}
                  className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 flex items-start gap-3.5"
                >
                  <div className="w-9 h-9 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/30 flex items-center justify-center text-[#00C49A] shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-white break-words">{ins.title}</h4>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed break-words">{ins.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Achievements */}
          <section className="space-y-3 min-w-0">
            <h3 className="text-sm font-bold text-white">{t('analytics.achievementsTitle')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {achievements.map((badge) => (
                <div
                  key={badge.title}
                  className={`min-w-0 overflow-hidden rounded-2xl p-4 sm:p-5 border flex flex-col justify-between gap-4 ${
                    badge.unlocked
                      ? 'bg-[#00C49A] text-[#0B1120] border-[#00C49A]'
                      : 'bg-[#1E293B]/65 text-slate-200 border-[#334155]/80'
                  }`}
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      {badge.unlocked ? (
                        <Award className="w-5 h-5 text-[#0B1120] shrink-0" />
                      ) : (
                        <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span
                        className={`text-[11px] font-mono tabular-nums font-bold ${
                          badge.unlocked ? 'text-[#0B1120]' : 'text-slate-400'
                        }`}
                      >
                        {badge.unlocked ? t('analytics.unlocked') : `${badge.progress}%`}
                      </span>
                    </div>
                    <h4 className="text-sm font-extrabold break-words">{badge.title}</h4>
                    <p
                      className={`text-xs leading-relaxed break-words ${
                        badge.unlocked ? 'text-[#0B1120]/80' : 'text-slate-400'
                      }`}
                    >
                      {badge.description}
                    </p>
                  </div>

                  {!badge.unlocked && (
                    <div className="w-full h-1.5 bg-[#0F172A] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#00C49A] rounded-full"
                        style={{ width: `${badge.progress}%` }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* TAB 2: FITNESS COMPLIANCE */}
      {activeTab === 'fitness' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
          <div className="lg:col-span-8 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2 min-w-0">
                <Dumbbell className="w-4 h-4 text-[#00C49A] shrink-0" />
                <span className="break-words">{t('analytics.weeklyMobilityTitle')}</span>
              </h3>
              <span className="text-xs font-mono tabular-nums text-[#00C49A] shrink-0">
                {t('analytics.totalMins', { mins: 113 })}
              </span>
            </div>
            <div className="h-64 sm:h-72 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={fitnessWeeklyData} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" strokeOpacity={0.4} vertical={false} />
                  <XAxis dataKey="day" tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="mins"
                    name={t('analytics.activeResetMins')}
                    fill="#00C49A"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={42}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-4 min-w-0 space-y-4">
            <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-2">
              <span className="text-xs uppercase font-bold text-slate-400">
                {t('analytics.routineCompliance')}
              </span>
              <div className="text-3xl font-extrabold font-mono tabular-nums text-[#00C49A]">80%</div>
              <p className="text-xs text-slate-400 break-words">{t('analytics.complianceDesc')}</p>
            </div>
            <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-2">
              <span className="text-xs uppercase font-bold text-slate-400">{t('analytics.mostEffective')}</span>
              <div className="text-base font-bold text-white break-words">{t('analytics.mostEffectiveDeskReset')}</div>
              <p className="text-xs text-slate-400 break-words">{t('analytics.mostEffectiveDeskResetSub')}</p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: RECOVERY RESETS */}
      {activeTab === 'recovery' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
          <div className="lg:col-span-8 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2 min-w-0">
                <Wind className="w-4 h-4 text-[#00C49A] shrink-0" />
                <span className="break-words">{t('analytics.recoveryTrendTitle')}</span>
              </h3>
              <span className="text-xs font-mono text-slate-400 shrink-0">{t('analytics.eyeBreathSessions')}</span>
            </div>
            <div className="h-64 sm:h-72 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={RECOVERY_TREND_DATA} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" strokeOpacity={0.4} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="fatigueDrop"
                    name={t('analytics.fatigueReductionName')}
                    stroke="#00C49A"
                    fill="#00C49A"
                    fillOpacity={0.2}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-4 min-w-0 space-y-4">
            <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-2">
              <span className="text-xs uppercase font-bold text-slate-400">
                {t('analytics.eyeResets20Label')}
              </span>
              <div className="text-3xl font-extrabold font-mono tabular-nums text-white">16</div>
              <p className="text-xs text-slate-400 break-words">{t('analytics.eyeResets20Sub')}</p>
            </div>
            <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-2">
              <span className="text-xs uppercase font-bold text-slate-400">{t('analytics.fatigueWarnTitle')}</span>
              <div className="text-3xl font-extrabold font-mono tabular-nums text-[#F59E0B]">2</div>
              <p className="text-xs text-slate-400 break-words">{t('analytics.fatigueWarnSubToday')}</p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: VALIDATION & CONFUSION MATRIX */}
      {activeTab === 'validation' && (
        <div className="space-y-5 sm:space-y-6 min-w-0">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
            <div className="min-w-0 bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] uppercase font-bold text-slate-400 break-words">
                {t('analytics.valAccuracy')}
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#00C49A] mt-1">
                {benchmark.accuracy.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 break-words">
                {t('analytics.valTrialsSub', { n: benchmark.totalTrials })}
              </div>
            </div>
            <div className="min-w-0 bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] uppercase font-bold text-slate-400 break-words">{t('analytics.valF1Score')}</div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                {benchmark.f1Score.toFixed(2)}%
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 break-words">
                {t('analytics.precisionRecallSummary', {
                  p: benchmark.precision.toFixed(2),
                  r: benchmark.recall.toFixed(2),
                })}
              </div>
            </div>
            <div className="min-w-0 bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] uppercase font-bold text-slate-400 break-words">{t('analytics.valLatency')}</div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                {benchmark.meanLatencyMs}ms
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 break-words">
                {t('analytics.p95Latency', { ms: benchmark.p95LatencyMs })}
              </div>
            </div>
            <div className="min-w-0 bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] uppercase font-bold text-slate-400 break-words">
                {t('analytics.valFpsSub', { fps: benchmark.meanFps })}
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#00C49A] mt-1">
                {benchmark.meanFps} fps
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 break-words">{t('analytics.wasmEdge')}</div>
            </div>
            <div className="col-span-2 sm:col-span-1 min-w-0 bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] uppercase font-bold text-slate-400 break-words">
                {t('analytics.valVideoBytes')}
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#00C49A] mt-1">
                {benchmark.privacyBytesUploaded} B
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-[#00C49A] shrink-0" />
                <span className="break-words">{t('analytics.valZeroCloud')}</span>
              </div>
            </div>
          </div>

          {/* 2x2 Confusion Matrix + Export Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
            <div className="lg:col-span-6 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <FlaskConical className="w-4 h-4 text-[#00C49A] shrink-0" />
                    <span className="break-words">{t('analytics.matrixTitleN', { n: benchmark.totalTrials })}</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5 break-words">{t('analytics.matrixDesc60s')}</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:gap-2.5 text-center text-[11px] sm:text-xs">
                <div className="p-1.5 sm:p-2" />
                <div className="p-2 font-bold text-slate-300 bg-[#0F172A] rounded-xl border border-[#334155]/70 break-words flex items-center justify-center">
                  {t('analytics.matrixPredDev')}
                </div>
                <div className="p-2 font-bold text-slate-300 bg-[#0F172A] rounded-xl border border-[#334155]/70 break-words flex items-center justify-center">
                  {t('analytics.matrixPredGood')}
                </div>

                <div className="p-2 sm:p-3 font-bold text-slate-300 bg-[#0F172A] rounded-xl border border-[#334155]/70 flex items-center justify-center break-words">
                  {t('analytics.matrixActualDev')}
                </div>
                <div className="p-3 sm:p-4 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/45 min-w-0">
                  <div className="text-[10px] font-bold uppercase text-[#00C49A] break-words">
                    {t('analytics.tpLabel')}
                  </div>
                  <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                    {benchmark.truePositives}
                  </div>
                </div>
                <div className="p-3 sm:p-4 rounded-xl bg-[#F43F5E]/15 border border-[#F43F5E]/40 min-w-0">
                  <div className="text-[10px] font-bold uppercase text-[#F43F5E] break-words">
                    {t('analytics.fnLabel')}
                  </div>
                  <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                    {benchmark.falseNegatives}
                  </div>
                </div>

                <div className="p-2 sm:p-3 font-bold text-slate-300 bg-[#0F172A] rounded-xl border border-[#334155]/70 flex items-center justify-center break-words">
                  {t('analytics.matrixActualGood')}
                </div>
                <div className="p-3 sm:p-4 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/40 min-w-0">
                  <div className="text-[10px] font-bold uppercase text-[#F59E0B] break-words">
                    {t('analytics.fpLabel')}
                  </div>
                  <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                    {benchmark.falsePositives}
                  </div>
                </div>
                <div className="p-3 sm:p-4 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/45 min-w-0">
                  <div className="text-[10px] font-bold uppercase text-[#00C49A] break-words">
                    {t('analytics.tnLabel')}
                  </div>
                  <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                    {benchmark.trueNegatives}
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4">
              <div className="space-y-3 min-w-0">
                <h3 className="text-sm font-bold text-white break-words">{t('analytics.calibImpactTitle')}</h3>
                <p className="text-xs text-slate-300 leading-relaxed break-words">{t('analytics.calibImpactLongDesc')}</p>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="min-w-0 p-3.5 rounded-xl bg-[#0F172A] border border-[#334155]/80">
                    <div className="text-[11px] text-slate-400 break-words">{t('analytics.falseAlertDrop')}</div>
                    <div className="text-xl font-extrabold font-mono tabular-nums text-[#00C49A] mt-0.5">
                      -{benchmark.calibratedFalseAlertDropPct}%
                    </div>
                  </div>
                  <div className="min-w-0 p-3.5 rounded-xl bg-[#0F172A] border border-[#334155]/80">
                    <div className="text-[11px] text-slate-400 break-words">{t('analytics.correctClassifications')}</div>
                    <div className="text-xl font-extrabold font-mono tabular-nums text-white mt-0.5">
                      {benchmark.truePositives + benchmark.trueNegatives} / {benchmark.totalTrials}
                    </div>
                  </div>
                </div>
              </div>

              <button
                onClick={handleExportBenchmarkCsv}
                className="min-h-[42px] w-full py-3 px-4 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{t('analytics.exportCsvBtn')}</span>
              </button>
            </div>
          </div>

          {/* 25-Volunteer Trial Matrix Table */}
          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-white break-words">{t('analytics.volunteerLogTitle')}</h3>

              <div className="flex overflow-x-auto no-scrollbar gap-2 pb-1 max-w-full">
                {filterButtons.map((btn) => (
                  <button
                    key={btn.key}
                    onClick={() => setScenarioFilter(btn.key)}
                    className={`min-h-[32px] px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      scenarioFilter === btn.key
                        ? 'bg-[#00C49A] text-[#0B1120] font-bold'
                        : 'bg-[#0F172A] text-slate-400 hover:text-white border border-[#334155]'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-full max-w-full overflow-x-auto">
              <table className="w-full min-w-[760px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#334155] text-slate-400 uppercase text-[11px]">
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thId')}</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thParticipant')}</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thLightingCamera')}</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thCalib')}</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thTruth')}</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thAiPred')}</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thCervical')}</th>
                    <th className="py-2.5 pr-3 whitespace-nowrap">{t('analytics.thLatency')}</th>
                    <th className="py-2.5 whitespace-nowrap">{t('analytics.thResult')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#334155]/50">
                  {filteredTrials.map((trial) => (
                    <tr key={trial.id} className="hover:bg-[#0F172A]/50">
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-200 whitespace-nowrap">{trial.id}</td>
                      <td className="py-2.5 pr-3 text-white font-medium whitespace-nowrap">{trial.name}</td>
                      <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">
                        {translateLightingTag(trial.lightingTag)} · {trial.cameraPlacement}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                            trial.baselineCalibrated
                              ? 'bg-[#00C49A]/15 text-[#00C49A]'
                              : 'bg-[#F59E0B]/15 text-[#F59E0B]'
                          }`}
                        >
                          {trial.baselineCalibrated ? t('analytics.yes') : t('analytics.no')}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-200 whitespace-nowrap">{trial.groundTruthState}</td>
                      <td className="py-2.5 pr-3 font-mono text-slate-200 whitespace-nowrap">{trial.aiDetectedState}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {trial.cervicalAngle.toFixed(1)}°
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {trial.latencyMs}ms
                      </td>
                      <td className="py-2.5 whitespace-nowrap">
                        {trial.isCorrect ? (
                          <span className="inline-flex items-center gap-1 text-[#00C49A] font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {t('analytics.statusMatch')}
                          </span>
                        ) : (
                          <span className="text-[#F43F5E] font-semibold">
                            {trial.groundTruthState === 'Good' ? 'FP' : 'FN'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

