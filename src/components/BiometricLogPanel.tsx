import React, { useState } from 'react';
import { ClipboardList, Download, FileSpreadsheet, Trash2 } from 'lucide-react';
import { BiometricLogEntry } from '../types/ergosense.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { translateFsmState, translateStoredGuidanceText } from '../i18n/translations.ts';
import {
  escapeSafeCsvCell,
  safeFixed,
  triggerSafeBrowserDownload,
} from '../lib/input-sanitizers.ts';

interface BiometricLogPanelProps {
  userId: string;
  displayName: string;
  enabled: boolean;
  entries: BiometricLogEntry[];
  onToggleEnabled: (next: boolean) => void;
  onClearLog: () => void;
  onExportLog?: (format: 'json' | 'csv', entryCount: number) => void;
  compact?: boolean;
}

export const BiometricLogPanel: React.FC<BiometricLogPanelProps> = ({
  userId,
  displayName,
  enabled,
  entries,
  onToggleEnabled,
  onClearLog,
  onExportLog,
  compact = false,
}) => {
  const { lang, t } = useLanguage();
  const [confirmClear, setConfirmClear] = useState(false);

  const userEntries = entries.filter((e) => e.userId === userId);
  const visibleEntries = userEntries.slice(0, compact ? 6 : 14);

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      language: lang,
      userId,
      displayName,
      entryCount: userEntries.length,
      entries: userEntries.map((entry) => ({
        ...entry,
        localizedState: translateFsmState(entry.fsmState, lang),
        localizedGuidance: translateStoredGuidanceText(entry.guidance, lang),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-biometric-log-${userId}-${new Date().toISOString().slice(0, 10)}.json`
    );
    onExportLog?.('json', userEntries.length);
  };

  const handleExportCsv = () => {
    const headers = [
      'Timestamp',
      'Date',
      'Time',
      'UserId',
      'Mode',
      'ErgoScore',
      'NeckFlexionDeg',
      'ShoulderTiltDeg',
      'TorsoLeanDeg',
      'ViewingDistanceCm',
      'DevicePitchDeg',
      'DeviceRollDeg',
      'Status',
      'State',
      'Guidance',
    ];
    const rows = userEntries.map((e) =>
      [
        e.timestamp,
        e.displayDate,
        e.displayTime,
        e.userId,
        e.mode,
        e.ergoScore,
        safeFixed(e.neckFlexion, 1),
        safeFixed(Math.abs(Number(e.shoulderTilt) || 0), 1),
        safeFixed(e.torsoLean, 1),
        e.viewingDistanceCm,
        e.devicePitchDeg,
        e.deviceRollDeg,
        e.status,
        translateFsmState(e.fsmState, lang),
        translateStoredGuidanceText(e.guidance, lang),
      ]
        .map((val) => escapeSafeCsvCell(val, true))
        .join(',')
    );
    const csv = `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-biometric-log-${userId}-${new Date().toISOString().slice(0, 10)}.csv`
    );
    onExportLog?.('csv', userEntries.length);
  };

  return (
    <section className="w-full max-w-full min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#334155]/70 pb-3.5 min-w-0">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="w-9 h-9 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/30 flex items-center justify-center text-[#00C49A] shrink-0">
            <ClipboardList className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h3 className="text-sm font-bold text-white break-words">{t('biometric.title')}</h3>
              <span className="text-xs font-mono tabular-nums text-slate-400 break-words">
                {displayName} · {userId} · {t('biometric.entryCount', { count: userEntries.length })}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{t('biometric.subtitle')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#0F172A] border border-[#334155]/80">
            <span className="text-xs font-semibold text-slate-200 whitespace-nowrap">
              {t('biometric.enableToggle')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t('biometric.enableToggle')}
              onClick={() => onToggleEnabled(!enabled)}
              className={`w-10 h-5 flex items-center rounded-full p-0.5 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C49A] ${
                enabled ? 'bg-[#00C49A]' : 'bg-slate-700'
              }`}
            >
              <span
                className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportJson}
            disabled={userEntries.length === 0}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-slate-200 flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
            <span>{t('common.exportJson')}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={userEntries.length === 0}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-slate-200 flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
            <span>{t('biometric.exportCsv')}</span>
          </button>

          {userEntries.length > 0 && !confirmClear && (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0F172A] hover:bg-rose-950/40 border border-[#334155] hover:border-rose-500/40 text-xs font-semibold text-rose-400 flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t('biometric.clearLog')}</span>
            </button>
          )}
        </div>
      </div>

      {confirmClear && (
        <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-rose-200">
            {t('biometric.confirmClearDesc', { name: displayName })}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClearLog();
                setConfirmClear(false);
              }}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold whitespace-nowrap"
            >
              {t('biometric.confirmClearBtn')}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="px-3 py-1.5 rounded-lg bg-[#0F172A] text-slate-300 font-semibold whitespace-nowrap"
            >
              {t('shell.cancel')}
            </button>
          </div>
        </div>
      )}

      {visibleEntries.length === 0 ? (
        <div className="p-4 rounded-xl bg-[#0F172A] border border-[#334155]/70 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="font-semibold text-slate-200">
              {enabled ? t('biometric.emptyListeningTitle') : t('biometric.emptyDisabledTitle')}
            </div>
            <p className="text-slate-400">
              {enabled ? t('biometric.emptyListeningDesc') : t('biometric.emptyDisabledDesc')}
            </p>
          </div>
          {!enabled && (
            <button
              type="button"
              onClick={() => onToggleEnabled(true)}
              className="px-3.5 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold whitespace-nowrap shrink-0"
            >
              {t('biometric.enableToggle')}
            </button>
          )}
        </div>
      ) : (
        <div className="w-full max-w-full overflow-x-auto rounded-xl border border-[#334155]/70 bg-[#0F172A]">
          <table className="w-full min-w-[680px] text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#334155]/80 text-[11px] text-slate-400">
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">{t('biometric.colTime')}</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">{t('common.score')}</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">{t('common.neck')}</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">{t('common.shoulder')}</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">{t('common.torso')}</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">{t('common.distance')}</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">{t('home.deviceTilt')}</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">{t('biometric.colMode')}</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">{t('biometric.colState')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#334155]/50 font-mono tabular-nums">
              {visibleEntries.map((row) => (
                <tr key={row.id} className="hover:bg-[#1E293B]/50 transition-colors">
                  <td className="py-2.5 px-3 text-slate-300 whitespace-nowrap">
                    {row.displayDate} · {row.displayTime}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-bold whitespace-nowrap ${
                      row.ergoScore >= 80
                        ? 'text-[#00C49A]'
                        : row.ergoScore >= 60
                        ? 'text-[#F59E0B]'
                        : 'text-[#F43F5E]'
                    }`}
                  >
                    {row.ergoScore}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-200 whitespace-nowrap">
                    {row.neckFlexion.toFixed(1)}°
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-200 whitespace-nowrap">
                    {Math.abs(row.shoulderTilt).toFixed(1)}°
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-200 whitespace-nowrap">
                    {row.torsoLean.toFixed(1)}°
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-200 whitespace-nowrap">
                    {row.viewingDistanceCm} cm
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-400 whitespace-nowrap">
                    {row.devicePitchDeg}° / {row.deviceRollDeg}°
                  </td>
                  <td className="py-2.5 px-3 font-sans text-slate-300 whitespace-nowrap">
                    {row.mode === 'mobile' ? t('mode.mobileShort') : t('mode.desktopShort')}
                  </td>
                  <td className="py-2.5 px-3 font-sans whitespace-nowrap">
                    <span
                      className={
                        row.status === 'severe'
                          ? 'text-[#F43F5E] font-semibold'
                          : row.status === 'attention'
                          ? 'text-[#F59E0B] font-semibold'
                          : 'text-[#00C49A] font-semibold'
                      }
                    >
                      {translateFsmState(row.fsmState, lang)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
