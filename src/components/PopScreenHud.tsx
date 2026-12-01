import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, GripHorizontal, Pause, Play, RotateCcw, Shield, Timer, X } from 'lucide-react';
import { LiveTelemetry, UserPreferences, WorkDistribution } from '../services/telemetryClient.ts';
import { ResolvedErgonomicMode } from '../types/ergosense.ts';
import { getFriendlyPopSuggestionKey } from '../lib/live-ergo-metrics.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';

interface PopScreenHudProps {
  telemetry: LiveTelemetry;
  prefs: UserPreferences;
  resolvedMode: ResolvedErgonomicMode;
  workDistribution: WorkDistribution;
  cameraActive?: boolean;
  onCalibrate: () => void;
  onStartTwoMinReset: () => void;
  onToggleGuardian: (next: boolean) => void;
  onClose: () => void;
}

export const PopScreenHud: React.FC<PopScreenHudProps> = ({
  telemetry,
  prefs,
  resolvedMode,
  workDistribution,
  cameraActive = false,
  onCalibrate,
  onStartTwoMinReset,
  onToggleGuardian,
  onClose,
}) => {
  const { t } = useLanguage();
  const cardRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const totalSec =
    typeof workDistribution.optimalSec === 'number'
      ? Math.max(
          0,
          (workDistribution.optimalSec || 0) +
            (workDistribution.moderateSec || 0) +
            (workDistribution.highRiskSec || 0)
        )
      : Math.max(
          0,
          Math.round(
            (workDistribution.optimalMins +
              workDistribution.moderateMins +
              workDistribution.highRiskMins) *
              60
          )
        );
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const workedLabel =
    totalSec === 0
      ? `0${t('common.hrsShort')} 00${t('common.minsShort')}`
      : hrs === 0
      ? `0${t('common.hrsShort')} ${String(mins).padStart(2, '0')}${t('common.minsShort')} ${String(secs).padStart(2, '0')}${t('common.secondsShort')}`
      : `${hrs}${t('common.hrsShort')} ${String(mins).padStart(2, '0')}${t('common.minsShort')}`;

  useEffect(() => {
    const onResize = () => {
      setOffset({ x: 0, y: 0 });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.startX;
    const dy = e.clientY - dragOriginRef.current.startY;
    const cardW = cardRef.current?.offsetWidth ?? 336;
    const cardH = cardRef.current?.offsetHeight ?? 270;
    const maxLeft = -(window.innerWidth - cardW - 24);
    const maxTop = -(window.innerHeight - cardH - 88);
    const nextX = Math.max(maxLeft, Math.min(12, dragOriginRef.current.origX + dx));
    const nextY = Math.max(maxTop, Math.min(12, dragOriginRef.current.origY + dy));
    setOffset({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    dragOriginRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const statusColor =
    telemetry.status === 'optimal'
      ? 'text-[#00C49A]'
      : telemetry.status === 'severe'
      ? 'text-[#F43F5E]'
      : 'text-[#F59E0B]';

  const statusBorder =
    telemetry.status === 'optimal'
      ? 'border-[#00C49A]/50'
      : telemetry.status === 'severe'
      ? 'border-[#F43F5E]/55'
      : 'border-[#F59E0B]/55';

  const statusLabel =
    telemetry.status === 'optimal'
      ? t('pip.statusBalanced')
      : telemetry.status === 'severe'
      ? t('pip.statusSlouchAlert')
      : t('pip.statusAdjust');

  const suggestionKey = getFriendlyPopSuggestionKey({
    neckFlexion: telemetry.neckFlexion,
    shoulderTilt: telemetry.shoulderTilt,
    torsoLean: telemetry.torsoLean,
    viewingDistanceCm: telemetry.proximity,
    fsmState: telemetry.fsmState,
    neckThresholdDeg: prefs.neckThresholdDeg,
    shoulderThresholdDeg: prefs.shoulderThresholdDeg,
    mode: resolvedMode,
  });

  return (
    <div
      ref={cardRef}
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      className={`fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 w-[340px] max-w-[calc(100vw-2rem)] bg-[#0F172A]/95 border ${statusBorder} rounded-2xl shadow-2xl backdrop-blur-xl overflow-hidden print:hidden select-none`}
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`flex items-center justify-between gap-2 px-4 py-2.5 bg-[#0B1120] border-b border-[#334155]/80 ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        } touch-none`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="text-xs font-bold text-white truncate">
            {t('pip.popScreenTitle')} · {prefs.displayName}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {(offset.x !== 0 || offset.y !== 0) && (
            <button
              type="button"
              onClick={() => setOffset({ x: 0, y: 0 })}
              aria-label={t('pip.resetDock')}
              title={t('pip.resetDock')}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('pip.closeAria')}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {/* Live ErgoScore + Status + Active Working Hours */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-baseline gap-2">
              <span className={`text-3xl font-extrabold font-mono tabular-nums leading-none ${statusColor}`}>
                {telemetry.ergoScore}
              </span>
              <span className={`text-xs font-bold ${statusColor}`}>{statusLabel}</span>
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
              <Shield
                className={`w-3 h-3 shrink-0 ${
                  prefs.backgroundGuardian ? 'text-[#00C49A]' : 'text-slate-500'
                }`}
              />
              <span>
                {cameraActive
                  ? t('shell.bgCamActive')
                  : prefs.backgroundGuardian
                  ? t('pip.guardianRunning')
                  : t('pip.guardianPaused')}
              </span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] text-slate-400">{t('pip.workedToday')}</div>
            <div className="text-xs font-mono tabular-nums font-bold text-slate-100 mt-0.5">
              {workedLabel}
            </div>
          </div>
        </div>

        {/* Compact Live Metrics Strip */}
        <div className="grid grid-cols-3 gap-2 text-center bg-[#0B1120] border border-[#334155]/80 rounded-xl p-2 font-mono tabular-nums">
          <div>
            <div className="text-[10px] text-slate-500 font-sans">{t('common.neck')}</div>
            <div className="text-xs font-bold text-slate-100">{telemetry.neckFlexion.toFixed(1)}°</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-sans">{t('common.shoulder')}</div>
            <div className="text-xs font-bold text-slate-100">
              {Math.abs(telemetry.shoulderTilt).toFixed(1)}°
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-sans">{t('common.distance')}</div>
            <div className="text-xs font-bold text-slate-100">{telemetry.proximity.toFixed(0)} cm</div>
          </div>
        </div>

        {/* Clear, Friendly Real-Time Suggestion Banner */}
        <div className="rounded-xl bg-[#0B1120] border border-[#334155]/80 px-3 py-2 text-xs font-medium text-slate-100 leading-snug">
          {t(suggestionKey)}
        </div>

        {/* Quick Action Buttons: I'm Balanced | 2-Min Reset | Pause/Resume 24/7 */}
        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={onCalibrate}
            className="py-2 px-2 rounded-xl bg-[#0B1120] hover:bg-[#1E293B] border border-[#334155] text-[11px] font-semibold text-slate-200 transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Crosshair className="w-3 h-3 text-[#00C49A] shrink-0" />
            <span className="truncate">{t('pip.btnBalanced')}</span>
          </button>

          <button
            type="button"
            onClick={onStartTwoMinReset}
            className="py-2 px-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[11px] font-bold text-[#0B1120] transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Timer className="w-3 h-3 shrink-0" />
            <span className="truncate">{t('pip.btnReset2Min')}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleGuardian(!prefs.backgroundGuardian)}
            className={`py-2 px-2 rounded-xl border text-[11px] font-semibold transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
              prefs.backgroundGuardian
                ? 'bg-[#0B1120] hover:bg-[#1E293B] border-[#334155] text-[#F59E0B]'
                : 'bg-[#00C49A]/15 hover:bg-[#00C49A]/25 border-[#00C49A]/40 text-[#00C49A]'
            }`}
          >
            {prefs.backgroundGuardian ? (
              <Pause className="w-3 h-3 shrink-0" />
            ) : (
              <Play className="w-3 h-3 shrink-0" />
            )}
            <span className="truncate">
              {prefs.backgroundGuardian ? t('pip.pause247') : t('pip.resume247')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
