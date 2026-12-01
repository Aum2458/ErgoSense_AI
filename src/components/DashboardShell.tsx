import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  ScanFace,
  Film,
  Dumbbell,
  BarChart3,
  Smartphone,
  ChevronLeft,
  ChevronRight,
  Activity,
  Volume2,
  VolumeX,
  Send,
  FileText,
  UserCheck,
  UserPlus,
  X,
  ExternalLink,
  Camera,
  CheckCircle2,
  ShieldCheck,
  Lock,
  MoreHorizontal,
} from 'lucide-react';
import { BiomechanicalState, SupportedLanguage } from '../types/ergosense.ts';
import { UserAccountProfile } from '../services/telemetryClient.ts';
import { filterVisibleProfilesForRole } from '../lib/role-access.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export type AppRoutePath =
  | '/'
  | '/monitor'
  | '/reports'
  | '/video-audit'
  | '/fitness-recovery'
  | '/analytics'
  | '/devices'
  | '/admin';

interface DashboardShellProps {
  currentPath: AppRoutePath;
  onNavigate: (path: AppRoutePath) => void;
  connectionStatus: 'connected' | 'connecting' | 'disconnected';
  language: SupportedLanguage;
  onChangeLanguage: (lang: SupportedLanguage) => void;
  voiceAlertsEnabled: boolean;
  onToggleVoiceAlerts: () => void;
  fsmState: BiomechanicalState;
  onSendTestPayload: () => void;
  activeUserId: string;
  isAdmin?: boolean;
  onLockAdmin?: () => void;
  profiles: UserAccountProfile[];
  onSwitchUser: (userId: string) => void;
  onCreateUser: (displayName: string, email?: string) => Promise<void> | void;
  screenshotCount: number;
  cameraActive?: boolean;
  needsCameraResumePrompt?: boolean;
  onResumeCamera?: () => void;
  onDismissCameraResumePrompt?: () => void;
  onOpenPopScreen?: () => void;
  globalNotice?: string | null;
  onDismissGlobalNotice?: () => void;
  children: React.ReactNode;
}

export const DashboardShell: React.FC<DashboardShellProps> = ({
  currentPath,
  onNavigate,
  connectionStatus,
  language,
  onChangeLanguage,
  voiceAlertsEnabled,
  onToggleVoiceAlerts,
  fsmState,
  onSendTestPayload,
  activeUserId,
  isAdmin = false,
  onLockAdmin,
  profiles,
  onSwitchUser,
  onCreateUser,
  screenshotCount,
  cameraActive = false,
  needsCameraResumePrompt = false,
  onResumeCamera,
  onDismissCameraResumePrompt,
  onOpenPopScreen,
  globalNotice = null,
  onDismissGlobalNotice,
  children,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [newUserModalOpen, setNewUserModalOpen] = useState(false);
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);

  const { t } = useLanguage();
  const visibleProfiles = filterVisibleProfilesForRole(profiles, isAdmin);
  const activeProfile =
    visibleProfiles.find((p) => p.userId === activeUserId) ||
    profiles.find((p) => p.userId === activeUserId) ||
    visibleProfiles[0];

  const baseNavItems: { path: AppRoutePath; label: string; mobileLabel: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { path: '/', label: t('nav.overview'), mobileLabel: t('nav.overview'), icon: LayoutDashboard },
    { path: '/monitor', label: t('nav.monitor'), mobileLabel: t('nav.mobileLive'), icon: ScanFace },
    { path: '/reports', label: t('nav.reports'), mobileLabel: t('nav.mobileReports'), icon: FileText, badge: screenshotCount > 0 ? screenshotCount : undefined },
    { path: '/video-audit', label: t('nav.videoAudit'), mobileLabel: t('nav.videoAudit'), icon: Film },
    { path: '/fitness-recovery', label: t('nav.fitness'), mobileLabel: t('nav.fitness'), icon: Dumbbell },
    { path: '/analytics', label: t('nav.analytics'), mobileLabel: t('nav.analytics'), icon: BarChart3 },
    { path: '/devices', label: t('nav.devices'), mobileLabel: t('nav.mobileDevices'), icon: Smartphone },
  ];

  // Strictly hide Admin Panel navigation from standard users
  const navItems = isAdmin
    ? [
        ...baseNavItems,
        {
          path: '/admin' as AppRoutePath,
          label: t('nav.admin'),
          mobileLabel: t('nav.admin'),
          icon: ShieldCheck,
          badge: profiles.length > 0 ? profiles.length : undefined,
        },
      ]
    : baseNavItems;

  const mobilePrimaryPaths: AppRoutePath[] = ['/', '/monitor', '/reports', '/devices'];
  const mobilePrimaryItems = mobilePrimaryPaths
    .map((p) => navItems.find((item) => item.path === p))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  const mobileSecondaryItems = navItems.filter((item) => !mobilePrimaryPaths.includes(item.path));
  const isSecondaryRouteActive = mobileSecondaryItems.some((item) => item.path === currentPath);

  useEffect(() => {
    if (!moreSheetOpen || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreSheetOpen]);

  const isDeviationGlow = fsmState === 'SUSTAINED_DEVIATION';

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDisplayName.trim();
    if (!trimmed || creatingUser) return;
    setCreatingUser(true);
    try {
      await onCreateUser(trimmed, newEmail.trim() || undefined);
      setNewDisplayName('');
      setNewEmail('');
      setNewUserModalOpen(false);
    } finally {
      setCreatingUser(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#0B1120] text-slate-100 flex flex-col md:flex-row relative">
      {/* Ambient Screen-Edge Glow during SUSTAINED_DEVIATION */}
      {isDeviationGlow && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-40 transition-opacity duration-500 print:hidden"
          style={{
            boxShadow: 'inset 0 0 36px rgba(244, 63, 94, 0.35), inset 0 0 6px rgba(244, 63, 94, 0.65)',
          }}
        />
      )}

      {/* Desktop Persistent Collapsible Sidebar */}
      <aside
        className={`hidden md:flex print:hidden flex-col justify-between bg-[#0F172A] border-r border-[#334155]/70 transition-all duration-200 sticky top-0 h-screen shrink-0 ${
          collapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        <div className="flex flex-col min-h-0">
          {/* Brand Header */}
          <div className="h-16 px-4 border-b border-[#334155]/70 flex items-center justify-between shrink-0">
            <button
              onClick={() => onNavigate('/')}
              className="flex items-center gap-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00C49A] rounded-lg"
            >
              <div className="w-9 h-9 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/40 flex items-center justify-center text-[#00C49A] shrink-0">
                <Activity className="w-5 h-5" />
              </div>
              {!collapsed && (
                <div>
                  <div className="text-sm font-bold tracking-tight text-white whitespace-nowrap">
                    ErgoSense <span className="text-[#00C49A]">AI</span>
                  </div>
                  <div className="text-[11px] text-slate-400 whitespace-nowrap">
                    {t('shell.brandSubtitle')}
                  </div>
                </div>
              )}
            </button>

            <button
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B] transition-colors"
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          </div>

          {/* Isolated Active User Profile Switcher */}
          {!collapsed && (
            <div className="px-3 pt-3 pb-1">
              <div className="p-2.5 rounded-xl bg-[#0B1120] border border-[#334155]/80 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <UserCheck className="w-3 h-3 text-[#00C49A]" />
                    {t('shell.activeUser')}
                  </span>
                  <button
                    onClick={() => setNewUserModalOpen(true)}
                    className="text-[10px] font-semibold text-[#00C49A] hover:underline flex items-center gap-1"
                    title={t('shell.newProfileTitle')}
                  >
                    <UserPlus className="w-3 h-3" />
                    {t('shell.newProfile')}
                  </button>
                </div>
                <select
                  aria-label={t('shell.switchUserAria')}
                  value={activeUserId}
                  onChange={(e) => onSwitchUser(e.target.value)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none focus:border-[#00C49A]"
                >
                  {visibleProfiles.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.displayName} ({p.userId})
                    </option>
                  ))}
                </select>
                {isAdmin && onLockAdmin && (
                  <button
                    type="button"
                    onClick={onLockAdmin}
                    className="w-full py-1.5 px-2.5 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-[11px] font-semibold text-[#F59E0B] transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>{t('role.lockAdmin')}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Nav Links */}
          <nav className="p-3 space-y-1 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = currentPath === item.path;
              return (
                <button
                  key={item.path}
                  onClick={() => onNavigate(item.path)}
                  title={collapsed ? item.label : undefined}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#00C49A]/15 text-[#00C49A] border border-[#00C49A]/35'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-[#1E293B]/60 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && item.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums font-bold bg-[#00C49A]/20 text-[#00C49A] shrink-0">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Bottom Stream Status & Edge Packet Trigger */}
        <div className="p-3 border-t border-[#334155]/70 space-y-2.5 shrink-0">
          <div className="px-3 py-2.5 rounded-xl bg-[#0B1120] border border-[#334155]/70 flex items-center gap-2.5">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                connectionStatus === 'connected'
                  ? 'bg-[#00C49A] animate-pulse'
                  : connectionStatus === 'connecting'
                  ? 'bg-[#F59E0B] animate-pulse'
                  : 'bg-[#F43F5E]'
              }`}
            />
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-slate-200 truncate">
                  {connectionStatus === 'connected'
                    ? t('shell.streamLive')
                    : connectionStatus === 'connecting'
                    ? t('shell.streamConnecting')
                    : t('shell.streamOffline')}
                </div>
                <div className="text-[10px] font-mono text-slate-500 truncate">
                  {activeUserId}
                </div>
              </div>
            )}
          </div>

          {!collapsed && (
            <button
              onClick={onSendTestPayload}
              className="w-full py-2 px-3 rounded-xl bg-[#1E293B] hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-[#334155] transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5 text-[#00C49A]" />
              <span>{t('shell.pushEdgePacket')}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 w-full max-w-full overflow-x-clip">
        {/* Top Context & Language/Voice Controls Bar (Two-row compact on mobile, single-row on md+) */}
        <header className="w-full bg-[#0B1120]/95 backdrop-blur-md border-b border-[#334155]/70 px-4 sm:px-6 lg:px-8 py-2 md:py-0 md:h-16 sticky top-0 z-30 print:hidden">
          <div className="w-full md:h-full flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-3 min-w-0">
            {/* Row 1 on mobile (Left side on desktop): Brand + Active Page Title + Always-Visible Install App & Voice */}
            <div className="flex items-center justify-between gap-2 min-w-0 md:flex-1">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => onNavigate('/')}
                  aria-label={t('nav.overview')}
                  className="md:hidden w-9 h-9 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/40 flex items-center justify-center text-[#00C49A] shrink-0"
                >
                  <Activity className="w-4 h-4" />
                </button>
                <div className="min-w-0 flex-1">
                  <h1 className="text-sm sm:text-base font-bold text-white tracking-tight truncate">
                    {navItems.find((i) => i.path === currentPath)?.label || t('nav.overview')}
                  </h1>
                  <div className="hidden md:flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                    <span className="truncate">
                      {t('shell.activeUser')}:{' '}
                      <span className="text-slate-200 font-semibold">{activeProfile?.displayName || activeUserId}</span>{' '}
                      · <span className="font-mono text-[#00C49A]">{activeUserId}</span>
                    </span>
                    {cameraActive && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="font-semibold text-[#00C49A] whitespace-nowrap shrink-0">
                          {t('shell.bgCamActive')}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Mobile Row 1 Right Controls: Always-Visible Install App + Voice Toggle */}
              <div className="flex md:hidden items-center gap-1.5 shrink-0">
                <PWAInstallButton compact />
                <button
                  type="button"
                  onClick={onToggleVoiceAlerts}
                  title={voiceAlertsEnabled ? t('shell.voiceOnTitle') : t('shell.voiceOffTitle')}
                  aria-label={voiceAlertsEnabled ? t('shell.voiceOnTitle') : t('shell.voiceOffTitle')}
                  className={`min-h-[36px] min-w-[36px] p-2 rounded-lg border text-xs font-semibold transition-colors flex items-center justify-center shrink-0 ${
                    voiceAlertsEnabled
                      ? 'bg-[#00C49A]/15 border-[#00C49A]/40 text-[#00C49A]'
                      : 'bg-[#0F172A] border-[#334155] text-slate-400 hover:text-white'
                  }`}
                >
                  {voiceAlertsEnabled ? <Volume2 className="w-4 h-4 shrink-0" /> : <VolumeX className="w-4 h-4 shrink-0" />}
                </button>
              </div>
            </div>

            {/* Mobile Row 2: Active User Switcher + New Profile + Pop Screen + EN | हिं | ગુજ */}
            <div className="flex md:hidden items-center justify-between gap-1.5 pt-1.5 border-t border-[#334155]/50 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <select
                  aria-label={t('shell.activeUser')}
                  value={activeUserId}
                  onChange={(e) => onSwitchUser(e.target.value)}
                  className="min-h-[36px] flex-1 min-w-0 bg-[#0F172A] border border-[#334155] rounded-xl px-2 py-1.5 text-xs font-semibold text-white truncate focus:outline-none focus:border-[#00C49A]"
                >
                  {visibleProfiles.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setNewUserModalOpen(true)}
                  aria-label={t('shell.newProfile')}
                  title={t('shell.newProfileTitle')}
                  className="min-h-[36px] min-w-[36px] p-2 rounded-xl bg-[#0F172A] border border-[#334155] text-[#00C49A] flex items-center justify-center shrink-0"
                >
                  <UserPlus className="w-4 h-4 shrink-0" />
                </button>
                {onOpenPopScreen && (
                  <button
                    type="button"
                    onClick={onOpenPopScreen}
                    title={t('shell.popScreen')}
                    aria-label={t('shell.popScreen')}
                    className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-[#00C49A]/15 hover:bg-[#00C49A]/25 border border-[#00C49A]/40 text-[#00C49A] text-[11px] font-bold transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden min-[400px]:inline">{t('shell.popScreen')}</span>
                  </button>
                )}
              </div>

              <div className="inline-flex p-0.5 rounded-xl bg-[#0F172A] border border-[#334155] shrink-0">
                {([
                  { code: 'en' as const, label: 'EN' },
                  { code: 'hi' as const, label: 'हिं' },
                  { code: 'gu' as const, label: 'ગુજ' },
                ]).map((lang) => (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => onChangeLanguage(lang.code)}
                    className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      language === lang.code
                        ? 'bg-[#1E293B] text-[#00C49A]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Desktop Right Controls (md+): Always-Visible Install App + Pop Screen + EN | हिं | ગુજ + Voice */}
            <div className="hidden md:flex items-center gap-2.5 shrink-0">
              <PWAInstallButton compact />

              {onOpenPopScreen && (
                <button
                  type="button"
                  onClick={onOpenPopScreen}
                  title={t('shell.popScreen')}
                  aria-label={t('shell.popScreen')}
                  className="px-3 py-1.5 rounded-xl bg-[#00C49A]/15 hover:bg-[#00C49A]/25 border border-[#00C49A]/40 text-[#00C49A] text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('shell.popScreen')}</span>
                </button>
              )}

              <div className="inline-flex p-0.5 rounded-xl bg-[#0F172A] border border-[#334155]">
                {([
                  { code: 'en' as const, label: 'EN' },
                  { code: 'hi' as const, label: 'हिं' },
                  { code: 'gu' as const, label: 'ગુજ' },
                ]).map((lang) => (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => onChangeLanguage(lang.code)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      language === lang.code
                        ? 'bg-[#1E293B] text-[#00C49A]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onToggleVoiceAlerts}
                title={voiceAlertsEnabled ? t('shell.voiceOnTitle') : t('shell.voiceOffTitle')}
                aria-label={voiceAlertsEnabled ? t('shell.voiceOnTitle') : t('shell.voiceOffTitle')}
                className={`p-2 rounded-xl border text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  voiceAlertsEnabled
                    ? 'bg-[#00C49A]/15 border-[#00C49A]/40 text-[#00C49A]'
                    : 'bg-[#0F172A] border-[#334155] text-slate-400 hover:text-white'
                }`}
              >
                {voiceAlertsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                <span className="hidden lg:inline">{voiceAlertsEnabled ? t('shell.voiceOn') : t('shell.voiceOff')}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Active Screen Viewport — Full Fluid Width Beside Sidebar */}
        <main className="flex-1 w-full max-w-full min-w-0 px-4 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 md:pb-8 space-y-4 sm:space-y-5">
          {/* One-Tap Auto-Resume Camera Banner (shown only if browser requires gesture after launch) */}
          {needsCameraResumePrompt && onResumeCamera && (
            <div className="rounded-2xl bg-[#1E293B]/80 border border-[#00C49A]/45 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="w-9 h-9 rounded-xl bg-[#00C49A]/15 text-[#00C49A] flex items-center justify-center shrink-0">
                  <Camera className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-white break-words">{t('shell.resumeCameraTitle')}</div>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed break-words">
                    {t('shell.resumeCameraDesc')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={onResumeCamera}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('shell.resumeCameraBtn')}</span>
                </button>
                {onDismissCameraResumePrompt && (
                  <button
                    type="button"
                    onClick={onDismissCameraResumePrompt}
                    aria-label={t('common.close')}
                    className="min-h-[40px] min-w-[40px] p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#0F172A] flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Global Notice Banner (e.g., quick calibration from Pop Screen or auto-capture) */}
          {globalNotice && (
            <div className="rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/40 px-3.5 sm:px-4 py-2.5 flex items-start sm:items-center justify-between gap-3 text-xs text-[#00C49A] print:hidden">
              <div className="flex items-start sm:items-center gap-2 font-semibold min-w-0 flex-1">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
                <span className="break-words min-w-0">{globalNotice}</span>
              </div>
              {onDismissGlobalNotice && (
                <button
                  type="button"
                  onClick={onDismissGlobalNotice}
                  aria-label={t('common.close')}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Fixed 5-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Primary Mobile Navigation"
        className="md:hidden print:hidden fixed bottom-0 left-0 right-0 z-40 w-full bg-[#0F172A]/95 backdrop-blur-lg border-t border-[#334155] px-1.5 pt-1.5 pb-safe"
      >
        <div className="grid grid-cols-5 items-stretch gap-0.5">
          {mobilePrimaryItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentPath === item.path && !moreSheetOpen;
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  setMoreSheetOpen(false);
                  onNavigate(item.path);
                }}
                className={`relative min-h-[50px] flex flex-col items-center justify-center gap-1 px-1 py-1 rounded-xl transition-colors min-w-0 ${
                  isActive
                    ? 'text-[#00C49A] bg-[#00C49A]/10'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="relative flex items-center justify-center">
                  <Icon className="w-5 h-5 shrink-0" />
                  {item.badge !== undefined && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#00C49A] text-[#0B1120] text-[9px] font-mono tabular-nums font-bold flex items-center justify-center">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </span>
                <span className="text-[10.5px] font-semibold leading-tight truncate max-w-full">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}

          {/* 5th Tab: More Sheet Trigger */}
          <button
            type="button"
            onClick={() => setMoreSheetOpen((open) => !open)}
            aria-expanded={moreSheetOpen}
            aria-controls="mobile-more-sheet"
            className={`min-h-[50px] flex flex-col items-center justify-center gap-1 px-1 py-1 rounded-xl transition-colors min-w-0 ${
              moreSheetOpen || isSecondaryRouteActive
                ? 'text-[#00C49A] bg-[#00C49A]/10'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MoreHorizontal className="w-5 h-5 shrink-0" />
            <span className="text-[10.5px] font-semibold leading-tight truncate max-w-full">
              {t('nav.more')}
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Bottom Sheet for Secondary Sections & Quick Actions */}
      {moreSheetOpen && (
        <div
          className="md:hidden print:hidden fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end"
          onClick={() => setMoreSheetOpen(false)}
        >
          <div
            id="mobile-more-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.moreSections')}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-full rounded-t-3xl bg-[#0F172A] border-t border-[#334155] px-4 pt-2.5 pb-safe shadow-2xl space-y-3"
          >
            <div className="w-10 h-1.5 rounded-full bg-slate-600/80 mx-auto" />

            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#334155]/70">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-white truncate">{t('nav.moreSections')}</h2>
                <p className="text-[11px] text-slate-400 truncate">{t('nav.moreSubtitle')}</p>
              </div>
              <button
                type="button"
                onClick={() => setMoreSheetOpen(false)}
                aria-label={t('common.close')}
                className="min-h-[40px] min-w-[40px] p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#1E293B] flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Top-Priority Full-Width Install ErgoSense AI App Action Card */}
            <PWAInstallButton
              variant="card"
              onActionTriggered={() => setMoreSheetOpen(false)}
            />

            <div className="space-y-1.5">
              {mobileSecondaryItems.map((item) => {
                const Icon = item.icon;
                const isActive = currentPath === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => {
                      setMoreSheetOpen(false);
                      onNavigate(item.path);
                    }}
                    className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left transition-colors border ${
                      isActive
                        ? 'bg-[#00C49A]/15 border-[#00C49A]/40 text-[#00C49A]'
                        : 'bg-[#0B1120] border-[#334155]/70 text-slate-200 hover:bg-[#1E293B]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0 flex-1">
                      <Icon className="w-5 h-5 shrink-0" />
                      <span className="text-sm font-semibold truncate">{item.label}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      {item.badge !== undefined && (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums font-bold bg-[#00C49A]/20 text-[#00C49A]">
                          {item.badge}
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 pb-2 border-t border-[#334155]/70 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onSendTestPayload();
                  setMoreSheetOpen(false);
                }}
                className="flex-1 min-h-[44px] py-2.5 px-3.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-[#334155] transition-colors flex items-center justify-center gap-2"
              >
                <Send className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                <span className="truncate">{t('shell.pushEdgePacket')}</span>
              </button>

              {isAdmin && onLockAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    onLockAdmin();
                    setMoreSheetOpen(false);
                  }}
                  className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#F59E0B]/40 text-xs font-semibold text-[#F59E0B] transition-colors flex items-center justify-center gap-2"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('role.lockAdmin')}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Isolated User Profile Modal */}
      {newUserModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#334155]/70 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">{t('shell.modalTitle')}</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {t('shell.modalSubtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewUserModalOpen(false)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">{t('shell.displayName')}</label>
                <input
                  type="text"
                  required
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder={t('shell.displayNamePlaceholder')}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B1120] border border-[#334155] text-white focus:outline-none focus:border-[#00C49A]"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-semibold mb-1">{t('shell.emailOptional')}</label>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder={t('shell.emailPlaceholder')}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B1120] border border-[#334155] text-white focus:outline-none focus:border-[#00C49A]"
                />
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setNewUserModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-[#1E293B] text-slate-300 text-xs font-semibold"
              >
                {t('shell.cancel')}
              </button>
              <button
                type="submit"
                disabled={creatingUser || !newDisplayName.trim()}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold disabled:opacity-60"
              >
                {creatingUser ? t('shell.creating') : t('shell.createSwitch')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
