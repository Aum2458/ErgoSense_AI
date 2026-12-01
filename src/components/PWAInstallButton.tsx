import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Monitor,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { PWAPlatform, useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';

interface PWAInstallButtonProps {
  compact?: boolean;
  variant?: 'header' | 'card';
  showGuideWhenUnavailable?: boolean;
  className?: string;
  onActionTriggered?: () => void;
}

interface PlatformInstruction {
  id: PWAPlatform;
  heading: string;
  step1: string;
  step2: string;
  icon: React.ComponentType<{ className?: string }>;
  step1Icon: React.ComponentType<{ className?: string }>;
  step2Icon: React.ComponentType<{ className?: string }>;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  variant = 'header',
  className = '',
  onActionTriggered,
}) => {
  const { t } = useLanguage();
  const { isInstallable, isInstalled, platform, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [showOtherDevices, setShowOtherDevices] = useState(false);

  useEffect(() => {
    if (!guideOpen || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setGuideOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guideOpen]);

  const handleInstallClick = async () => {
    if (isInstalled) return;
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        onActionTriggered?.();
        return;
      }
      if (outcome === 'dismissed') {
        return;
      }
      // Native prompt failed or became unavailable — fall through to manual guide
    }
    setShowOtherDevices(false);
    setGuideOpen(true);
  };

  const detectedDeviceLabel =
    platform === 'ios'
      ? t('pwa.deviceIos')
      : platform === 'android'
      ? t('pwa.deviceAndroid')
      : t('pwa.deviceDesktop');

  const allInstructions: PlatformInstruction[] = [
    {
      id: 'ios',
      heading: t('pwa.iosHeading'),
      step1: t('pwa.iosStep1'),
      step2: t('pwa.iosStep2'),
      icon: Smartphone,
      step1Icon: Share,
      step2Icon: PlusSquare,
    },
    {
      id: 'android',
      heading: t('pwa.androidHeading'),
      step1: t('pwa.androidStep1'),
      step2: t('pwa.androidStep2'),
      icon: Smartphone,
      step1Icon: MoreVertical,
      step2Icon: Download,
    },
    {
      id: 'desktop',
      heading: t('pwa.desktopHeading'),
      step1: t('pwa.desktopStep1'),
      step2: t('pwa.desktopStep2'),
      icon: Monitor,
      step1Icon: Download,
      step2Icon: PlusSquare,
    },
  ];

  const primaryInstruction =
    allInstructions.find((item) => item.id === platform) || allInstructions[0];
  const secondaryInstructions = allInstructions.filter((item) => item.id !== primaryInstruction.id);

  const renderInstructionBlock = (item: PlatformInstruction, highlighted: boolean) => {
    const HeaderIcon = item.icon;
    const Step1Icon = item.step1Icon;
    const Step2Icon = item.step2Icon;
    return (
      <div
        key={item.id}
        className={`rounded-xl p-3.5 space-y-2.5 border ${
          highlighted
            ? 'bg-emerald-500/10 border-emerald-400/40'
            : 'bg-[#0B1120] border-[#334155]/70'
        }`}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <HeaderIcon
              className={`w-4 h-4 shrink-0 ${highlighted ? 'text-emerald-400' : 'text-slate-400'}`}
            />
            <span className="text-xs font-bold text-white break-words min-w-0">
              {item.heading}
            </span>
          </div>
          {highlighted && (
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold text-emerald-300 whitespace-nowrap shrink-0">
              {t('pwa.detectedBadge', { device: detectedDeviceLabel })}
            </span>
          )}
        </div>

        <ol className="space-y-2 text-xs text-slate-200 leading-relaxed">
          <li className="flex items-start gap-2.5 min-w-0">
            <span className="w-5 h-5 rounded-md bg-[#0F172A] border border-[#334155] text-emerald-400 font-mono font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <div className="flex items-start gap-1.5 min-w-0 flex-1">
              <Step1Icon className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{item.step1}</span>
            </div>
          </li>
          <li className="flex items-start gap-2.5 min-w-0">
            <span className="w-5 h-5 rounded-md bg-[#0F172A] border border-[#334155] text-emerald-400 font-mono font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <div className="flex items-start gap-1.5 min-w-0 flex-1">
              <Step2Icon className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{item.step2}</span>
            </div>
          </li>
        </ol>
      </div>
    );
  };

  const modalNode =
    guideOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 print:hidden"
            onClick={() => setGuideOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('pwa.modalTitle')}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-2xl bg-[#0F172A] border border-[#334155] p-5 sm:p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[#334155]/70 pb-3 min-w-0">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400 shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-base font-bold text-white break-words">
                      {t('pwa.modalTitle')}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed break-words">
                      {t('pwa.modalSubtitle')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideOpen(false)}
                  aria-label={t('common.close')}
                  className="min-h-[36px] min-w-[36px] p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B] flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Auto-detected primary platform guide */}
              <div className="space-y-3">
                {renderInstructionBlock(primaryInstruction, true)}

                <button
                  type="button"
                  onClick={() => setShowOtherDevices((v) => !v)}
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-[#0B1120] hover:bg-[#1E293B] border border-[#334155]/80 text-xs font-semibold text-slate-300 flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="break-words text-left">
                    {showOtherDevices ? t('pwa.hideOtherDevicesBtn') : t('pwa.otherDevicesBtn')}
                  </span>
                  {showOtherDevices ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {showOtherDevices && (
                  <div className="space-y-2.5">
                    {secondaryInstructions.map((item) => renderInstructionBlock(item, false))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="w-full min-h-[42px] py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-bold transition-colors"
              >
                {t('pwa.gotItBtn')}
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  // Card variant (full-width action card for Mobile More Drawer & /devices)
  if (variant === 'card') {
    return (
      <>
        <div
          className={`w-full rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0 ${
            isInstalled
              ? 'bg-emerald-500/10 border-emerald-400/35'
              : 'bg-gradient-to-r from-emerald-500/15 via-[#0B1120] to-[#0B1120] border-emerald-500/40'
          } ${className}`}
        >
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400 shrink-0">
              {isInstalled ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Smartphone className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs sm:text-sm font-bold text-white break-words">
                {t('pwa.installCardTitle')}
              </div>
              <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5 leading-relaxed break-words">
                {isInstalled ? t('pwa.installCardInstalledDesc') : t('pwa.installCardDesc')}
              </p>
            </div>
          </div>

          {isInstalled ? (
            <span className="inline-flex items-center justify-center gap-1.5 shrink-0 self-start sm:self-center rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-semibold text-xs px-3 py-1.5 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t('pwa.installedBadge')} ✓</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                handleInstallClick().catch(() => {});
              }}
              className="w-full sm:w-auto min-h-[40px] inline-flex items-center justify-center gap-1.5 shrink-0 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs sm:text-sm px-4 py-2 whitespace-nowrap shadow-sm transition"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{t('pwa.installApp')}</span>
            </button>
          )}
        </div>
        {modalNode}
      </>
    );
  }

  // Header variant — ALWAYS visible on both mobile and desktop
  if (isInstalled) {
    return (
      <span
        role="status"
        className={`inline-flex items-center gap-1.5 shrink-0 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 font-semibold whitespace-nowrap ${
          compact ? 'text-[11px] sm:text-xs px-2.5 py-1.5 min-h-[36px]' : 'text-xs sm:text-sm px-3 py-1.5 min-h-[38px]'
        } ${className}`}
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{t('pwa.installedBadge')} ✓</span>
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          handleInstallClick().catch(() => {});
        }}
        className={`inline-flex items-center gap-1.5 shrink-0 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold whitespace-nowrap shadow-sm transition ${
          compact
            ? 'text-xs px-2.5 py-1.5 sm:px-3 sm:py-1.5 min-h-[36px]'
            : 'text-xs sm:text-sm px-2.5 py-1.5 sm:px-3.5 sm:py-2 min-h-[38px]'
        } ${className}`}
      >
        <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
        <span>{t('pwa.installApp')}</span>
      </button>
      {modalNode}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const { t } = useLanguage();
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 md:bottom-4 left-3.5 right-3.5 sm:right-auto sm:left-4 z-40 flex items-center gap-2 rounded-xl bg-[#0F172A] border border-[#F59E0B]/50 px-3.5 py-2 text-xs font-semibold text-[#F59E0B] shadow-lg print:hidden"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span className="break-words min-w-0">{t('pwa.offlineNotice')}</span>
    </div>
  );
};
