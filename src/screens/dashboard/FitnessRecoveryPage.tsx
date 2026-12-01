import React, { useState, useEffect, useMemo } from 'react';
import {
  Flame,
  Play,
  Clock,
  Dumbbell,
  Eye,
  Wind,
  CheckCircle2,
  X,
  RotateCcw,
  Sparkles,
  Activity,
} from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext.tsx';

interface DeskRoutine {
  id: string;
  title: string;
  targetMuscles: string;
  durationMins: number;
  durationSec: number;
  kcal: number;
  steps: string[];
}

interface MicroRecovery {
  id: string;
  title: string;
  durationSec: number;
  description: string;
  type: 'eye' | 'breath' | 'posture';
  steps: string[];
}

export const FitnessRecoveryPage: React.FC = () => {
  const { t } = useLanguage();
  const [completedSessions, setCompletedSessions] = useState(4);
  const goalSessions = 5;
  const pct = Math.min(100, Math.round((completedSessions / goalSessions) * 100));

  const deskRoutines: DeskRoutine[] = useMemo(
    () => [
      {
        id: 'desk-reset',
        title: t('fitness.deskResetTitle'),
        targetMuscles: t('fitness.deskResetMuscles'),
        durationMins: 5,
        durationSec: 300,
        kcal: 18,
        steps: [
          t('fitness.deskResetS1'),
          t('fitness.deskResetS2'),
          t('fitness.deskResetS3'),
          t('fitness.deskResetS4'),
        ],
      },
      {
        id: 'wrist-release',
        title: t('fitness.wristReleaseTitle'),
        targetMuscles: t('fitness.wristReleaseMuscles'),
        durationMins: 4,
        durationSec: 240,
        kcal: 12,
        steps: [
          t('fitness.wristReleaseS1'),
          t('fitness.wristReleaseS2'),
          t('fitness.wristReleaseS3'),
          t('fitness.wristReleaseS4'),
        ],
      },
      {
        id: 'neck-trap-release',
        title: t('fitness.neckTrapTitle'),
        targetMuscles: t('fitness.neckTrapMuscles'),
        durationMins: 6,
        durationSec: 360,
        kcal: 22,
        steps: [t('fitness.neckTrapS1'), t('fitness.neckTrapS2'), t('fitness.neckTrapS3')],
      },
      {
        id: 'lumbar-hip-mobility',
        title: t('fitness.lumbarHipTitle'),
        targetMuscles: t('fitness.lumbarHipMuscles'),
        durationMins: 7,
        durationSec: 420,
        kcal: 31,
        steps: [t('fitness.lumbarHipS1'), t('fitness.lumbarHipS2'), t('fitness.lumbarHipS3')],
      },
    ],
    [t]
  );

  const microRecoveries: MicroRecovery[] = useMemo(
    () => [
      {
        id: 'cervical-neck-reset',
        title: t('fitness.microNeckTitle'),
        durationSec: 90,
        description: t('fitness.microNeckDesc'),
        type: 'posture',
        steps: [t('fitness.microNeckS1'), t('fitness.microNeckS2'), t('fitness.microNeckS3')],
      },
      {
        id: 'eye-20-20-20',
        title: t('fitness.microEyeTitle'),
        durationSec: 60,
        description: t('fitness.microEyeDesc'),
        type: 'eye',
        steps: [t('fitness.microEyeS1'), t('fitness.microEyeS2'), t('fitness.microEyeS3')],
      },
      {
        id: 'box-breathing',
        title: t('fitness.microBreathTitle'),
        durationSec: 120,
        description: t('fitness.microBreathDesc'),
        type: 'breath',
        steps: [
          t('fitness.microBreathS1'),
          t('fitness.microBreathS2'),
          t('fitness.microBreathS3'),
          t('fitness.microBreathS4'),
        ],
      },
    ],
    [t]
  );

  const [activePlayer, setActivePlayer] = useState<{
    id: string;
    totalSec: number;
    countsTowardWeekly: boolean;
    mode: 'breath' | 'eye' | 'stretch';
  } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [stepIdx, setStepIdx] = useState(0);

  const activeDetails = useMemo(() => {
    if (!activePlayer) return null;
    const routine = deskRoutines.find((r) => r.id === activePlayer.id);
    if (routine) return { title: routine.title, steps: routine.steps };
    const micro = microRecoveries.find((m) => m.id === activePlayer.id);
    if (micro) return { title: micro.title, steps: micro.steps };
    return null;
  }, [activePlayer, deskRoutines, microRecoveries]);

  useEffect(() => {
    if (!activePlayer || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [activePlayer, secondsLeft]);

  const startPlayer = (
    id: string,
    totalSec: number,
    countsTowardWeekly: boolean,
    mode: 'breath' | 'eye' | 'stretch' = 'stretch'
  ) => {
    setActivePlayer({ id, totalSec, countsTowardWeekly, mode });
    setSecondsLeft(totalSec);
    setStepIdx(0);
  };

  const handleComplete = () => {
    if (activePlayer?.countsTowardWeekly) {
      setCompletedSessions((c) => Math.min(goalSessions, c + 1));
    }
    setActivePlayer(null);
  };

  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - pct / 100);

  const formattedClock = `${Math.floor(secondsLeft / 60)
    .toString()
    .padStart(2, '0')}:${(secondsLeft % 60).toString().padStart(2, '0')}`;

  const elapsedSec = activePlayer ? Math.max(0, activePlayer.totalSec - secondsLeft) : 0;
  const cycleSec = elapsedSec % 16;
  let pacerLabel = t('fitness.breathInhale');
  let pacerScale = 1.0;

  if (activePlayer?.mode === 'breath') {
    if (cycleSec < 4) {
      pacerLabel = t('fitness.breathInhale');
      pacerScale = 0.78 + ((cycleSec + 1) / 4) * 0.34;
    } else if (cycleSec < 8) {
      pacerLabel = t('fitness.breathHold');
      pacerScale = 1.12;
    } else if (cycleSec < 12) {
      pacerLabel = t('fitness.breathExhale');
      pacerScale = 1.12 - ((cycleSec - 7) / 4) * 0.34;
    } else {
      pacerLabel = t('fitness.breathRestEmpty');
      pacerScale = 0.78;
    }
  } else if (activePlayer?.mode === 'eye') {
    const eyeCycle = elapsedSec % 8;
    pacerLabel = eyeCycle < 5 ? t('fitness.eyeFocus') : t('fitness.eyeBlink');
    pacerScale = eyeCycle < 5 ? 1.08 : 0.84;
  } else {
    const stretchCycle = elapsedSec % 10;
    pacerLabel =
      stretchCycle < 4
        ? t('fitness.postureLengthen')
        : stretchCycle < 8
        ? t('fitness.postureHold')
        : t('fitness.postureRelax');
    pacerScale = stretchCycle < 4 ? 1.1 : stretchCycle < 8 ? 1.1 : 0.86;
  }

  return (
    <div className="w-full min-w-0 space-y-6 sm:space-y-8">
      {/* Weekly Progress Card */}
      <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-5 sm:gap-6">
        <div className="space-y-3 min-w-0 w-full sm:w-auto">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
              {t('fitness.weeklyProgressHeading')}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F59E0B] bg-[#F59E0B]/15 border border-[#F59E0B]/30 px-2.5 py-0.5 rounded-lg">
              <Flame className="w-3.5 h-3.5 shrink-0" />
              {t('fitness.streak3Day')}
            </span>
          </div>

          <h2 className="text-xl sm:text-2xl font-extrabold text-white tabular-nums break-words">
            {t('fitness.sessionsGoalCompleted', { done: completedSessions, goal: goalSessions })}
          </h2>

          <p className="text-xs text-slate-400 max-w-lg leading-relaxed break-words">{t('fitness.weeklyDesc')}</p>
        </div>

        {/* Circular Progress Ring */}
        <div className="relative flex items-center justify-center shrink-0">
          <svg width="120" height="120" className="-rotate-90">
            <circle cx="60" cy="60" r={radius} stroke="#0F172A" strokeWidth="10" fill="transparent" />
            <circle
              cx="60"
              cy="60"
              r={radius}
              stroke="#00C49A"
              strokeWidth="10"
              fill="transparent"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              className="transition-all duration-500"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-2xl font-extrabold font-mono tabular-nums text-white">{pct}%</span>
            <span className="text-[10px] font-semibold uppercase text-slate-400">{t('fitness.weekly')}</span>
          </div>
        </div>
      </div>

      {/* AI-Verified Desk Routines */}
      <section className="space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Dumbbell className="w-4 h-4 text-[#00C49A] shrink-0" />
              <span className="break-words">{t('fitness.deskRoutinesTitle')}</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{t('fitness.deskRoutinesSub')}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {deskRoutines.map((routine) => (
            <div
              key={routine.id}
              className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 hover:border-[#00C49A]/50 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4 transition-colors"
            >
              <div className="space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2.5">
                  <h4 className="text-sm sm:text-base font-bold text-white break-words min-w-0">{routine.title}</h4>
                  <span className="text-xs font-mono tabular-nums text-[#F59E0B] shrink-0 flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 shrink-0" />
                    {routine.kcal} kcal
                  </span>
                </div>
                <p className="text-xs text-slate-400 break-words leading-relaxed">{routine.targetMuscles}</p>
              </div>

              <div className="pt-3 border-t border-[#334155]/60 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-300">
                  <Clock className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                  <span>{t('fitness.minsUnit', { mins: routine.durationMins })}</span>
                </div>

                <button
                  onClick={() => startPlayer(routine.id, routine.durationSec, true, 'stretch')}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold text-xs transition-all flex items-center gap-1.5 active:scale-95"
                >
                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>{t('fitness.startRoutine')}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Micro-Recovery Resets (60-120s Tension Decompressions) */}
      <section className="space-y-4 min-w-0">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#00C49A] shrink-0" />
            <span className="break-words">{t('fitness.microRecoveryTitle')}</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5 break-words">{t('fitness.microRecoverySub')}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {microRecoveries.map((item) => {
            const Icon = item.type === 'eye' ? Eye : item.type === 'breath' ? Wind : CheckCircle2;
            const pacerMode = item.type === 'breath' ? 'breath' : item.type === 'eye' ? 'eye' : 'stretch';
            return (
              <div
                key={item.id}
                className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex items-center justify-between">
                    <div className="w-9 h-9 rounded-xl bg-[#0F172A] border border-[#334155] flex items-center justify-center text-[#00C49A] shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {item.durationSec}{t('common.secondsShort')}
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-white pt-1 break-words">{item.title}</h4>
                  <p className="text-xs text-slate-400 leading-relaxed break-words">{item.description}</p>
                </div>

                <button
                  onClick={() => startPlayer(item.id, item.durationSec, false, pacerMode)}
                  className="min-h-[40px] w-full py-2.5 px-3 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-white transition-colors flex items-center justify-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                  <span>{t('fitness.startReset')}</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Guided Routine & Animated Breathing/Stretch Pacer Modal */}
      {activePlayer && activeDetails && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3.5 sm:p-4">
          <div className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-[#334155]/70 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <Activity className="w-4 h-4 text-[#00C49A] shrink-0" />
                <h3 className="text-sm sm:text-base font-bold text-white break-words">{activeDetails.title}</h3>
              </div>
              <button
                onClick={() => setActivePlayer(null)}
                aria-label={t('fitness.closeTimerAria')}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Animated Pacer Circle + Countdown Clock */}
            <div className="py-5 sm:py-6 rounded-xl bg-[#0B1120] border border-[#334155]/70 flex flex-col items-center justify-center gap-4">
              <div className="relative w-32 h-32 sm:w-36 sm:h-36 flex items-center justify-center">
                <div
                  className="absolute inset-2 rounded-full bg-[#00C49A]/15 border-2 border-[#00C49A]/60 transition-transform duration-700 ease-in-out"
                  style={{ transform: `scale(${pacerScale})` }}
                />
                <div
                  className="absolute inset-6 rounded-full bg-[#00C49A]/25 border border-[#00C49A]/80 transition-transform duration-700 ease-in-out"
                  style={{ transform: `scale(${pacerScale * 0.96})` }}
                />
                <div className="relative z-10 text-center">
                  <div className="text-2xl font-extrabold font-mono tabular-nums text-white">
                    {formattedClock}
                  </div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#00C49A] mt-0.5">
                    {pacerLabel}
                  </div>
                </div>
              </div>

              <div className="text-xs text-slate-400 tabular-nums">
                {t('fitness.cueOf', { step: stepIdx + 1, total: activeDetails.steps.length })}
              </div>
            </div>

            <div className="p-3.5 sm:p-4 rounded-xl bg-[#1E293B]/65 border border-[#334155]/70 text-sm text-slate-100 leading-relaxed break-words">
              {activeDetails.steps[stepIdx]}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
              <button
                onClick={() => setSecondsLeft(activePlayer.totalSec)}
                className="min-h-[40px] px-3.5 py-2.5 rounded-xl bg-[#1E293B] text-xs font-semibold text-slate-300 flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>{t('fitness.restart')}</span>
              </button>

              <div className="flex flex-wrap gap-2">
                {stepIdx < activeDetails.steps.length - 1 && (
                  <button
                    onClick={() => setStepIdx((i) => Math.min(activeDetails.steps.length - 1, i + 1))}
                    className="min-h-[40px] px-4 py-2.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 text-xs font-semibold text-white"
                  >
                    {t('fitness.nextCue')}
                  </button>
                )}
                <button
                  onClick={handleComplete}
                  className="min-h-[40px] px-5 py-2.5 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold"
                >
                  {t('fitness.complete')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

