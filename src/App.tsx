import React, { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { AppRoutePath, DashboardShell } from './components/DashboardShell.tsx';
import { PopScreenHud } from './components/PopScreenHud.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { HomeDashboard } from './screens/dashboard/HomeDashboard.tsx';
import { LiveMonitorPage } from './screens/dashboard/LiveMonitorPage.tsx';
import { PostureReportsPage } from './screens/dashboard/PostureReportsPage.tsx';
import { VideoAuditPage } from './screens/dashboard/VideoAuditPage.tsx';
import { FitnessRecoveryPage } from './screens/dashboard/FitnessRecoveryPage.tsx';
import { AnalyticsPage } from './screens/dashboard/AnalyticsPage.tsx';
import { DevicesProfilePage } from './screens/dashboard/DevicesProfilePage.tsx';
import { AdminPanelPage } from './screens/dashboard/AdminPanelPage.tsx';
import { ErgoMonitorProvider, useErgoMonitor } from './context/ErgoMonitorContext.tsx';
import { resolveAuthorizedRoute } from './lib/role-access.ts';
import { useLanguage } from './i18n/LanguageContext.tsx';

function resolveRoutePath(pathname: string): AppRoutePath {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/monitor') return '/monitor';
  if (normalized === '/reports') return '/reports';
  if (normalized === '/video-audit') return '/video-audit';
  if (normalized === '/fitness-recovery') return '/fitness-recovery';
  if (normalized === '/analytics') return '/analytics';
  if (normalized === '/devices') return '/devices';
  if (normalized === '/admin') return '/admin';
  return '/';
}

const ROUTE_ACTIVITY_LABELS: Record<AppRoutePath, string> = {
  '/': 'Overview',
  '/monitor': 'Live AI Studio',
  '/reports': 'Posture Reports',
  '/video-audit': 'Video Audit',
  '/fitness-recovery': 'Fitness',
  '/analytics': 'Analytics',
  '/devices': 'Devices & Users',
  '/admin': 'Admin Panel',
};

const GlobalTwoMinResetModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useLanguage();
  const [secondsLeft, setSecondsLeft] = useState(120);
  const cues = [t('home.resetCue1Desc'), t('home.resetCue2Desc'), t('home.resetCue3Desc')];

  useEffect(() => {
    const id = window.setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const formattedClock = `${Math.floor(secondsLeft / 60)
    .toString()
    .padStart(2, '0')}:${(secondsLeft % 60).toString().padStart(2, '0')}`;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 print:hidden"
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#334155]/70 pb-3">
          <h3 className="text-base font-bold text-white">{t('home.resetTitleModal')}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-center py-4 bg-[#0B1120] rounded-xl border border-[#334155]/70">
          <div className="text-5xl font-extrabold font-mono tabular-nums text-[#00C49A]">
            {formattedClock}
          </div>
          <div className="text-xs text-slate-400 mt-1">{t('home.quickResetSub')}</div>
        </div>

        <ul className="space-y-2.5 text-xs text-slate-200">
          {cues.map((cue, idx) => (
            <li
              key={idx}
              className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#1E293B]/60 border border-[#334155]/60"
            >
              <span className="font-mono font-bold text-[#00C49A]">{idx + 1}.</span>
              <span className="leading-relaxed">{cue}</span>
            </li>
          ))}
        </ul>

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={() => setSecondsLeft(120)}
            className="px-4 py-2.5 rounded-xl bg-[#1E293B] text-slate-200 text-xs font-semibold flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t('fitness.restart')}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 px-4 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold"
          >
            {t('home.finishRoutine')}
          </button>
        </div>
      </div>
    </div>
  );
};

const AppShell: React.FC = () => {
  const { lang } = useLanguage();
  const [currentPath, setCurrentPath] = useState<AppRoutePath>(() =>
    typeof window !== 'undefined' ? resolveRoutePath(window.location.pathname) : '/'
  );

  const {
    profiles,
    activeUserId,
    activeRole,
    isAdmin,
    adminSessionToken,
    prefs,
    resolvedMode,
    deviceOrientation,
    telemetry,
    connectionStatus,
    workDistribution,
    workTrackingStatus,
    userScreenshots,
    biometricLogs,
    activityLogs,
    violationClips,
    fleetStations,
    setFleetStations,
    cameraActive,
    wakeLockActive,
    needsCameraResumePrompt,
    dismissCameraResumePrompt,
    inAppPiPOpen,
    setInAppPiPOpen,
    openPopScreen,
    globalResetModalOpen,
    startGlobalTwoMinReset,
    closeGlobalResetModal,
    globalNotice,
    clearGlobalNotice,
    startCamera,
    toggleCamera,
    applyDynamicTelemetry,
    switchUser,
    createUser,
    updatePrefs,
    toggleGuardian,
    toggleBiometricLog,
    clearBiometricLogs,
    toggleVoiceAlerts,
    changeLanguage,
    requestMotionPermission,
    updateBaseline,
    calibrateNeutralNow,
    updateFaceSignature,
    captureScreenshot,
    deleteScreenshot,
    addViolationClip,
    sendTestPayload,
    unlockAdminMode,
    lockAdminMode,
    logUserActivity,
    clearUserActivities,
  } = useErgoMonitor();

  // Silent route guard: immediately redirect /admin -> / when active role is not admin
  useEffect(() => {
    const authorized = resolveAuthorizedRoute(currentPath, isAdmin) as AppRoutePath;
    if (authorized !== currentPath) {
      setCurrentPath(authorized);
      if (typeof window !== 'undefined' && window.location.pathname !== authorized) {
        window.history.replaceState({}, '', authorized);
      }
    }
  }, [currentPath, isAdmin]);

  useEffect(() => {
    const onPopState = () => {
      const requested = resolveRoutePath(window.location.pathname);
      const authorized = resolveAuthorizedRoute(requested, isAdmin) as AppRoutePath;
      setCurrentPath(authorized);
      if (authorized !== requested && typeof window !== 'undefined') {
        window.history.replaceState({}, '', authorized);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isAdmin]);

  const handleNavigate = (path: AppRoutePath) => {
    const authorized = resolveAuthorizedRoute(path, isAdmin) as AppRoutePath;
    // Never stop or wipe live 24/7 camera tracking on section switches!
    if (authorized !== currentPath) {
      logUserActivity(
        'navigation',
        `Opened ${ROUTE_ACTIVITY_LABELS[authorized]}`,
        `Route ${authorized}`,
        activeUserId
      );
    }
    setCurrentPath(authorized);
    if (typeof window !== 'undefined' && window.location.pathname !== authorized) {
      window.history.pushState({}, '', authorized);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      <DashboardShell
        currentPath={currentPath}
        onNavigate={handleNavigate}
        connectionStatus={connectionStatus}
        language={lang}
        onChangeLanguage={changeLanguage}
        voiceAlertsEnabled={prefs.voiceAlertsEnabled}
        onToggleVoiceAlerts={toggleVoiceAlerts}
        fsmState={telemetry.fsmState}
        onSendTestPayload={sendTestPayload}
        activeUserId={activeUserId}
        isAdmin={isAdmin}
        onLockAdmin={() => {
          lockAdminMode();
          if (currentPath === '/admin') {
            setCurrentPath('/');
            if (typeof window !== 'undefined') {
              window.history.replaceState({}, '', '/');
            }
          }
        }}
        profiles={profiles}
        onSwitchUser={switchUser}
        onCreateUser={createUser}
        screenshotCount={userScreenshots.length}
        cameraActive={cameraActive}
        needsCameraResumePrompt={needsCameraResumePrompt}
        onResumeCamera={() => {
          startCamera({ silentOnBlock: false }).catch(() => {});
        }}
        onDismissCameraResumePrompt={dismissCameraResumePrompt}
        onOpenPopScreen={() => {
          openPopScreen().catch(() => {});
        }}
        globalNotice={globalNotice}
        onDismissGlobalNotice={clearGlobalNotice}
      >
        {currentPath === '/' && (
          <HomeDashboard
            telemetry={telemetry}
            prefs={prefs}
            resolvedMode={resolvedMode}
            workDistribution={workDistribution}
            workTrackingStatus={workTrackingStatus}
            userScreenshots={userScreenshots}
            biometricLogs={biometricLogs}
            activityLogs={activityLogs}
            cameraActive={cameraActive}
            wakeLockActive={wakeLockActive}
            onToggleCamera={() => {
              toggleCamera().catch(() => {});
            }}
            onUpdatePrefs={updatePrefs}
            onToggleGuardian={toggleGuardian}
            onToggleBiometricLog={toggleBiometricLog}
            onClearBiometricLogs={clearBiometricLogs}
            onOpenPiP={() => {
              openPopScreen().catch(() => {});
            }}
            onNavigate={handleNavigate}
          />
        )}

        {currentPath === '/monitor' && (
          <LiveMonitorPage
            telemetry={telemetry}
            prefs={prefs}
            profiles={profiles}
            resolvedMode={resolvedMode}
            deviceOrientation={deviceOrientation}
            userScreenshots={userScreenshots}
            biometricLogs={biometricLogs}
            onLocalTelemetry={(next) =>
              applyDynamicTelemetry(next, { markActivity: true, userIdOverride: activeUserId })
            }
            onUpdateBaseline={updateBaseline}
            onUpdateFaceSignature={updateFaceSignature}
            onUpdatePrefs={updatePrefs}
            onToggleBiometricLog={toggleBiometricLog}
            onClearBiometricLogs={clearBiometricLogs}
            onRequestMotionPermission={requestMotionPermission}
            onSwitchUser={switchUser}
            onCreateUser={createUser}
            onAddViolationClip={addViolationClip}
            onCaptureScreenshot={captureScreenshot}
            onNavigate={handleNavigate}
          />
        )}

        {currentPath === '/reports' && (
          <PostureReportsPage
            prefs={prefs}
            telemetry={telemetry}
            resolvedMode={resolvedMode}
            workDistribution={workDistribution}
            screenshots={userScreenshots}
            biometricLogs={biometricLogs}
            onDeleteScreenshot={deleteScreenshot}
            onNavigate={handleNavigate}
          />
        )}

        {currentPath === '/video-audit' && (
          <VideoAuditPage
            violationClips={violationClips}
            onAddViolationClip={addViolationClip}
          />
        )}

        {currentPath === '/fitness-recovery' && <FitnessRecoveryPage />}

        {currentPath === '/analytics' && (
          <AnalyticsPage
            activeUserId={activeUserId}
            activeUserName={prefs.displayName}
            latestTelemetryId={telemetry.id}
          />
        )}

        {currentPath === '/devices' && (
          <DevicesProfilePage
            prefs={prefs}
            profiles={profiles}
            activeRole={activeRole}
            isAdmin={isAdmin}
            resolvedMode={resolvedMode}
            biometricLogs={biometricLogs}
            activityLogs={activityLogs}
            onToggleBiometricLog={toggleBiometricLog}
            onClearBiometricLogs={clearBiometricLogs}
            onClearUserActivities={clearUserActivities}
            onLogActivity={logUserActivity}
            onUnlockAdmin={unlockAdminMode}
            onLockAdmin={lockAdminMode}
            onSwitchUser={switchUser}
            onCreateUser={createUser}
            onUpdatePrefs={updatePrefs}
            fleetStations={fleetStations}
            onRefreshFleet={setFleetStations}
            onNavigate={handleNavigate}
          />
        )}

        {currentPath === '/admin' && isAdmin && (
          <AdminPanelPage
            profiles={profiles}
            activeUserId={activeUserId}
            adminSessionToken={adminSessionToken}
            activeTelemetry={telemetry}
            activeWorkDistribution={workDistribution}
            activeBiometricLogs={biometricLogs}
            activeScreenshots={userScreenshots}
            activeActivityLogs={activityLogs}
            onSwitchUser={switchUser}
            onNavigate={handleNavigate}
          />
        )}
      </DashboardShell>

      {/* Draggable In-App Floating Pop Screen HUD */}
      {inAppPiPOpen && (
        <PopScreenHud
          telemetry={telemetry}
          prefs={prefs}
          resolvedMode={resolvedMode}
          workDistribution={workDistribution}
          cameraActive={cameraActive}
          onCalibrate={calibrateNeutralNow}
          onStartTwoMinReset={startGlobalTwoMinReset}
          onToggleGuardian={toggleGuardian}
          onClose={() => setInAppPiPOpen(false)}
        />
      )}

      {/* Global 2-Minute Posture Reset Modal (triggerable from Pop Screen / PiP on any screen) */}
      {globalResetModalOpen && (
        <GlobalTwoMinResetModal onClose={closeGlobalResetModal} />
      )}

      {/* PWA Offline Indicator */}
      <OfflineIndicator />
    </>
  );
};

export default function App() {
  return (
    <ErgoMonitorProvider>
      <AppShell />
    </ErgoMonitorProvider>
  );
}
