import React, { useEffect, useRef, useState } from 'react';
import {
  Wifi,
  WifiOff,
  Database,
  RefreshCcw,
  User,
  ShieldCheck,
  Download,
  Trash2,
  CheckCircle2,
  ChevronRight,
  Sliders,
  Video,
  Users,
  BellOff,
  RotateCcw,
  AlertTriangle,
  ScanFace,
  Lock,
  Unlock,
  KeyRound,
} from 'lucide-react';
import {
  BiometricLogEntry,
  DeviceErgonomicMode,
  UserPreferences,
  UserAccountProfile,
  PERSONA_PRESETS,
  PersonaPresetId,
  FleetStation,
  getQueuedRecords,
  setQueuedRecords,
  syncQueuedRecords,
  clearLocalUserData,
  fetchFleetStations,
  postFleetStationUpdate,
  createDefaultPrefsForUser,
} from '../../services/telemetryClient.ts';
import {
  ResolvedErgonomicMode,
  UserActivityEntry,
  UserActivityType,
  UserRole,
} from '../../types/ergosense.ts';
import { ADMIN_PROFILE_ID, filterVisibleProfilesForRole } from '../../lib/role-access.ts';
import { BiometricLogPanel } from '../../components/BiometricLogPanel.tsx';
import { UserActivityFeed } from '../../components/UserActivityFeed.tsx';
import { PWAInstallButton } from '../../components/PWAInstallButton.tsx';
import { useLanguage } from '../../i18n/LanguageContext.tsx';
import {
  getLocalizedPersonaFocus,
  getLocalizedPersonaLabel,
  translateFsmState,
} from '../../i18n/translations.ts';
import { triggerSafeBrowserDownload } from '../../lib/input-sanitizers.ts';
import type { AppRoutePath } from '../../components/DashboardShell.tsx';

interface DevicesProfilePageProps {
  prefs: UserPreferences;
  profiles: UserAccountProfile[];
  activeRole?: UserRole;
  isAdmin?: boolean;
  resolvedMode: ResolvedErgonomicMode;
  biometricLogs: BiometricLogEntry[];
  activityLogs?: UserActivityEntry[];
  onToggleBiometricLog: (next: boolean) => void;
  onClearBiometricLogs: () => void;
  onClearUserActivities?: () => void;
  onLogActivity?: (
    activityType: UserActivityType,
    summary: string,
    details?: string,
    userIdOverride?: string
  ) => void;
  onUnlockAdmin?: (pin: string) => Promise<{ ok: boolean; message?: string }>;
  onLockAdmin?: () => void;
  onSwitchUser: (userId: string) => void;
  onCreateUser: (displayName: string, email?: string) => Promise<void> | void;
  onUpdatePrefs: (next: UserPreferences) => void;
  fleetStations?: FleetStation[];
  onRefreshFleet?: (stations: FleetStation[]) => void;
  onNavigate?: (path: AppRoutePath) => void;
}

interface PolygonPoint {
  x: number;
  y: number;
}

const DEFAULT_POLYGON: PolygonPoint[] = [
  { x: 0.14, y: 0.18 },
  { x: 0.44, y: 0.18 },
  { x: 0.44, y: 0.52 },
  { x: 0.14, y: 0.52 },
];

export const DevicesProfilePage: React.FC<DevicesProfilePageProps> = ({
  prefs,
  profiles,
  activeRole = 'user',
  isAdmin = false,
  resolvedMode,
  biometricLogs,
  activityLogs = [],
  onToggleBiometricLog,
  onClearBiometricLogs,
  onClearUserActivities,
  onLogActivity,
  onUnlockAdmin,
  onLockAdmin,
  onSwitchUser,
  onCreateUser,
  onUpdatePrefs,
  fleetStations: externalFleet,
  onRefreshFleet,
  onNavigate,
}) => {
  const { lang, t } = useLanguage();
  const [socketConnected, setSocketConnected] = useState(false);
  const [queuedRecords, setLocalQueue] = useState(() => getQueuedRecords(prefs.userId));
  const [syncing, setSyncing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileEmail, setNewProfileEmail] = useState('');
  const [creatingProfile, setCreatingProfile] = useState(false);

  // Admin Mode (admin_ergo_00 + PIN) unlock state
  const [showPinForm, setShowPinForm] = useState(false);
  const [adminPinInput, setAdminPinInput] = useState('');
  const [adminPinError, setAdminPinError] = useState<string | null>(null);
  const [unlockingAdmin, setUnlockingAdmin] = useState(false);

  const [fleet, setFleet] = useState<FleetStation[]>(externalFleet || []);
  const [selectedDeskId, setSelectedDeskId] = useState('Desk_03');
  const [zonePolygon, setZonePolygon] = useState<PolygonPoint[]>(DEFAULT_POLYGON);
  const [simulatingFleet, setSimulatingFleet] = useState(false);

  const zoneCanvasRef = useRef<HTMLCanvasElement>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showStatusNotice = (msg: string, durationMs: number = 3500) => {
    setStatusNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setStatusNotice(null);
      noticeTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  const localSocketIp = 'ws://192.168.1.42:8080';

  useEffect(() => {
    setLocalQueue(getQueuedRecords(prefs.userId));
  }, [prefs.userId]);

  useEffect(() => {
    if (externalFleet && externalFleet.length > 0) {
      setFleet(externalFleet);
      return;
    }
    fetchFleetStations()
      .then((rows) => {
        setFleet(rows);
        onRefreshFleet?.(rows);
      })
      .catch(() => {});
  }, [externalFleet]);

  // Draw interactive CCTV Polygon Zone Mask Canvas
  useEffect(() => {
    const canvas = zoneCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#070C17';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const deskCoords = [
      { id: 'Desk_01', rx: 0.08, ry: 0.14 },
      { id: 'Desk_02', rx: 0.38, ry: 0.14 },
      { id: 'Desk_03', rx: 0.68, ry: 0.14 },
      { id: 'Desk_04', rx: 0.08, ry: 0.56 },
      { id: 'Desk_05', rx: 0.38, ry: 0.56 },
      { id: 'Desk_06', rx: 0.68, ry: 0.56 },
    ];

    deskCoords.forEach((d) => {
      const st = fleet.find((f) => f.deskId === d.id);
      const isAlert = st?.fsmState === 'SUSTAINED_DEVIATION';
      const isSelected = d.id === selectedDeskId;

      ctx.fillStyle = isAlert ? 'rgba(244, 63, 94, 0.18)' : 'rgba(30, 41, 59, 0.75)';
      ctx.strokeStyle = isSelected ? '#00C49A' : isAlert ? '#F43F5E' : '#475569';
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(d.rx * w, d.ry * h, w * 0.24, h * 0.28, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isAlert ? '#FDA4AF' : '#E2E8F0';
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.fillText(d.id, d.rx * w + 8, d.ry * h + 16);
      if (st) {
        ctx.fillStyle = isAlert ? '#F43F5E' : '#00C49A';
        ctx.fillText(`${st.ergoScore}`, d.rx * w + 8, d.ry * h + 32);
      }
    });

    if (zonePolygon.length >= 3) {
      ctx.beginPath();
      zonePolygon.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x * w, pt.y * h);
        else ctx.lineTo(pt.x * w, pt.y * h);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 196, 154, 0.18)';
      ctx.fill();
      ctx.strokeStyle = '#00C49A';
      ctx.lineWidth = 2;
      ctx.stroke();

      zonePolygon.forEach((pt, idx) => {
        ctx.beginPath();
        ctx.arc(pt.x * w, pt.y * h, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#00C49A';
        ctx.fill();
        ctx.fillStyle = '#0B1120';
        ctx.font = 'bold 9px monospace';
        ctx.fillText(String(idx + 1), pt.x * w - 2.5, pt.y * h + 3);
      });
    }
  }, [fleet, selectedDeskId, zonePolygon]);

  const handleZoneCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0.03, Math.min(0.97, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0.03, Math.min(0.97, (e.clientY - rect.top) / rect.height));
    setZonePolygon((prev) => (prev.length >= 6 ? [...prev.slice(1), { x, y }] : [...prev, { x, y }]));
  };

  const handleSelectPersona = (personaId: PersonaPresetId) => {
    const preset = PERSONA_PRESETS.find((p) => p.id === personaId);
    if (!preset) return;
    const localizedLabel = getLocalizedPersonaLabel(preset.id, preset.label, lang);
    onUpdatePrefs({
      ...prefs,
      persona: preset.id,
      dailyWorkTargetMins: preset.dailyWorkTargetMins,
      eyeComfortIntervalMins: preset.eyeComfortIntervalMins,
      neckThresholdDeg: preset.neckThresholdDeg,
      shoulderThresholdDeg: preset.shoulderThresholdDeg,
    });
    showStatusNotice(
      t('devices.noticePersonaTarget', {
        label: localizedLabel,
        hours: Math.round(preset.dailyWorkTargetMins / 60),
        mins: preset.eyeComfortIntervalMins,
      }),
      3500
    );
  };

  const handleToggleDeskAlert = async (deskId: string) => {
    const current = fleet.find((f) => f.deskId === deskId);
    const makeSlouch = current?.fsmState !== 'SUSTAINED_DEVIATION';
    setSimulatingFleet(true);
    try {
      const updated = await postFleetStationUpdate({
        deskId,
        ergoScore: makeSlouch ? 56 : 87,
        neckFlexion: makeSlouch ? 27.4 : 11.9,
        shoulderTilt: makeSlouch ? 4.2 : 0.9,
        fsmState: makeSlouch ? 'SUSTAINED_DEVIATION' : 'OPTIMAL',
        occupied: true,
      });
      setFleet((prev) => {
        const next = prev.map((st) => (st.deskId === updated.deskId ? updated : st));
        onRefreshFleet?.(next);
        return next;
      });
      showStatusNotice(
        makeSlouch
          ? t('devices.noticeDeskSlouch', { deskId })
          : t('devices.noticeDeskOptimal', { deskId }),
        3000
      );
    } finally {
      setSimulatingFleet(false);
    }
  };

  const handleDownloadPythonBridge = () => {
    const script = `#!/usr/bin/env python3
"""
ErgoSense AI — Multi-Desk RTSP / CCTV Edge Bridge (Zero-Cloud Video Processing)
Captures local RTSP/USB frames, extracts upper-body skeletal landmarks in RAM,
and posts anonymized numeric telemetry to the ErgoSense Fleet API.
"""
import time
import json
import requests
import cv2
import mediapipe as mp

API_URL = "http://localhost:3000/api/fleet"
DESK_ZONES = {
    "Desk_01": (0.08, 0.14, 0.32, 0.42),
    "Desk_02": (0.38, 0.14, 0.62, 0.42),
    "Desk_03": (0.68, 0.14, 0.92, 0.42),
}

mp_pose = mp.solutions.pose.Pose(min_detection_confidence=0.6)
cap = cv2.VideoCapture(0)  # Replace 0 with RTSP URL e.g. "rtsp://admin:pass@192.168.1.50/stream1"

try:
    while cap.isOpened():
        ok, frame = cap.read()
        if not ok:
            break
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        res = mp_pose.process(rgb)
        if res.pose_landmarks:
            lm = res.pose_landmarks.landmark
            ear_x = (lm[7].x + lm[8].x) / 2.0
            sh_x = (lm[11].x + lm[12].x) / 2.0
            neck_deg = round(abs(ear_x - sh_x) * 180.0, 1)
            fsm = "SUSTAINED_DEVIATION" if neck_deg > 18 else "OPTIMAL"
            payload = {
                "deskId": "Desk_01",
                "neckFlexion": neck_deg,
                "ergoScore": max(45, int(98 - neck_deg * 1.4)),
                "fsmState": fsm,
                "occupied": True,
            }
            requests.post(API_URL, json=payload, timeout=2)
        time.sleep(1.0)
finally:
    cap.release()
`;
    const blob = new Blob([script], { type: 'text/x-python' });
    triggerSafeBrowserDownload(blob, 'cctv_edge_bridge.py');
    showStatusNotice(t('devices.noticePythonDownloaded'), 3000);
  };

  const handleSyncNow = async () => {
    if (queuedRecords.length === 0) {
      showStatusNotice(t('devices.noticeAllSynced'), 3000);
      return;
    }

    setSyncing(true);
    try {
      const count = await syncQueuedRecords(queuedRecords, prefs.userId);
      setQueuedRecords(prefs.userId, []);
      setLocalQueue([]);
      showStatusNotice(t('devices.noticeSyncCount', { count, name: prefs.displayName }), 4000);
    } catch {
      showStatusNotice(t('devices.noticeSyncUnavailable'), 4000);
    } finally {
      setSyncing(false);
    }
  };

  const handleExportJson = () => {
    const activePreset = PERSONA_PRESETS.find((p) => p.id === prefs.persona);
    const exportPayload = {
      language: lang,
      exportedAt: new Date().toISOString(),
      userId: prefs.userId,
      personaLabel: activePreset
        ? getLocalizedPersonaLabel(activePreset.id, activePreset.label, lang)
        : prefs.persona,
      profile: prefs,
      zonePolygon,
      queuedRecordsCount: queuedRecords.length,
      queuedRecords,
    };

    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-${prefs.userId}-data-${new Date().toISOString().slice(0, 10)}.json`
    );

    showStatusNotice(t('devices.noticeExported', { name: prefs.displayName }), 3000);
    onLogActivity?.(
      'biometric_log_exported',
      'Exported personal profile data (JSON)',
      `${queuedRecords.length} queued records`,
      prefs.userId
    );
  };

  const handleClearLocalData = () => {
    clearLocalUserData(prefs.userId);
    setLocalQueue([]);
    onUpdatePrefs(createDefaultPrefsForUser({ userId: prefs.userId, displayName: prefs.displayName, email: prefs.email }));
    setConfirmClear(false);
    showStatusNotice(t('devices.noticeClearedUser', { name: prefs.displayName }), 3500);
  };

  const handleCreateUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProfileName.trim();
    if (!name || creatingProfile) return;
    setCreatingProfile(true);
    try {
      await onCreateUser(name, newProfileEmail.trim() || undefined);
      setNewProfileName('');
      setNewProfileEmail('');
      showStatusNotice(t('devices.noticeCreatedIsolated', { name }), 4000);
    } finally {
      setCreatingProfile(false);
    }
  };

  const handleAdminUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUnlockAdmin || unlockingAdmin) return;
    const trimmed = adminPinInput.trim();
    if (!trimmed) {
      setAdminPinError(t('role.invalidPin'));
      return;
    }
    setUnlockingAdmin(true);
    setAdminPinError(null);
    try {
      const result = await onUnlockAdmin(trimmed);
      if (result.ok) {
        setAdminPinInput('');
        setShowPinForm(false);
        showStatusNotice(t('role.unlockedSuccess'), 3500);
        onNavigate?.('/admin');
      } else {
        setAdminPinError(result.message || t('role.invalidPin'));
      }
    } catch {
      setAdminPinError(t('role.invalidPin'));
    } finally {
      setUnlockingAdmin(false);
    }
  };

  const handleLockAdminClick = () => {
    onLockAdmin?.();
    setShowPinForm(false);
    setAdminPinInput('');
    setAdminPinError(null);
    showStatusNotice(t('role.lockedSuccess'), 3500);
  };

  const visibleProfiles = filterVisibleProfilesForRole(profiles, Boolean(isAdmin));

  const activePersonaPreset = PERSONA_PRESETS.find((p) => p.id === prefs.persona);
  const activePersonaLocalized = activePersonaPreset
    ? getLocalizedPersonaLabel(activePersonaPreset.id, activePersonaPreset.label, lang)
    : prefs.persona;

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6">
      {statusNotice && (
        <div className="p-3.5 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/40 text-[#00C49A] text-xs font-semibold flex items-start sm:items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
          <span className="break-words min-w-0">{statusNotice}</span>
        </div>
      )}

      {/* 0. Isolated User Profiles Manager */}
      <section className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#334155]/70 pb-4 min-w-0">
          <div className="min-w-0 flex-1">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <User className="w-4 h-4 text-[#00C49A] shrink-0" />
              <span className="break-words">{t('devices.isolatedProfilesHeader')}</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{t('devices.isolatedProfilesDesc')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 min-w-0">
            <span className="text-xs font-mono text-[#00C49A] break-words">
              {t('devices.activeUserPrefix', { name: prefs.displayName, id: prefs.userId })}
            </span>
            <span className="text-xs text-slate-400">
              · {activeRole === 'admin' ? t('role.adminRoleBadge') : t('role.userRoleBadge')}
            </span>
            {isAdmin && onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('/admin')}
                className="px-3 py-1.5 rounded-xl bg-[#00C49A]/15 hover:bg-[#00C49A]/25 border border-[#00C49A]/40 text-[#00C49A] text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{t('devices.openAdminPanel')}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {visibleProfiles.map((prof) => {
              const isSelected = prof.userId === prefs.userId;
              return (
                <button
                  key={prof.userId}
                  onClick={() => onSwitchUser(prof.userId)}
                  className={`p-3.5 rounded-xl border text-left transition-all ${
                    isSelected
                      ? 'bg-[#00C49A]/15 border-[#00C49A] text-white'
                      : 'bg-[#0F172A] border-[#334155]/80 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white truncate">{prof.displayName}</span>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-[#00C49A] shrink-0" />}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-1 truncate">
                    {prof.userId} ·{' '}
                    <span className={prof.faceSignature ? 'text-[#00C49A]' : 'text-slate-500'}>
                      {prof.faceSignature ? t('face.enrolledBadge') : t('face.notEnrolledBadge')}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{prof.email}</div>
                </button>
              );
            })}
          </div>

          <form
            onSubmit={handleCreateUserSubmit}
            className="lg:col-span-5 bg-[#0F172A] border border-[#334155]/80 rounded-xl p-4 space-y-3"
          >
            <div className="text-xs font-bold text-white">{t('devices.createNewHeader')}</div>
            <input
              type="text"
              required
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              placeholder={t('devices.displayNameExample')}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#334155] text-xs text-white focus:outline-none focus:border-[#00C49A]"
            />
            <input
              type="email"
              value={newProfileEmail}
              onChange={(e) => setNewProfileEmail(e.target.value)}
              placeholder={t('devices.emailPlaceholder')}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#334155] text-xs text-white focus:outline-none focus:border-[#00C49A]"
            />
            <button
              type="submit"
              disabled={creatingProfile || !newProfileName.trim()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold disabled:opacity-60"
            >
              {creatingProfile ? t('devices.creatingProfile') : t('devices.addSwitchBtn')}
            </button>
          </form>
        </div>

        {/* Dedicated Administrator Access (admin_ergo_00 + PIN Unlock) */}
        <div className="pt-4 border-t border-[#334155]/70 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-white flex items-center gap-1.5">
                {isAdmin ? (
                  <Unlock className="w-3.5 h-3.5 text-[#00C49A]" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                )}
                <span>{t('role.adminAccessTitle')}</span>
              </span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="font-mono text-slate-400">{ADMIN_PROFILE_ID}</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className={isAdmin ? 'text-[#00C49A] font-semibold' : 'text-slate-400'}>
                {t('role.activeRoleLabel')}:{' '}
                {isAdmin ? t('role.adminRoleBadge') : t('role.userRoleBadge')}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {t('role.adminAccessDesc')}
            </p>
          </div>

          <div className="shrink-0">
            {isAdmin ? (
              <div className="flex flex-wrap items-center gap-2">
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('/admin')}
                    className="px-3.5 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{t('role.openAdminPanel')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLockAdminClick}
                  className="px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-slate-200 text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Lock className="w-3.5 h-3.5 text-[#F59E0B]" />
                  <span>{t('role.lockAdmin')}</span>
                </button>
              </div>
            ) : !showPinForm ? (
              <button
                type="button"
                onClick={() => {
                  setShowPinForm(true);
                  setAdminPinError(null);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-slate-200 text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#00C49A]" />
                <span>{t('role.unlockAdminBtn')}</span>
              </button>
            ) : (
              <form
                onSubmit={handleAdminUnlockSubmit}
                className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto"
              >
                <div className="flex flex-col gap-1 min-w-0">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    autoFocus
                    value={adminPinInput}
                    onChange={(e) => {
                      setAdminPinInput(e.target.value);
                      if (adminPinError) setAdminPinError(null);
                    }}
                    placeholder={t('role.enterPinPlaceholder')}
                    aria-label={t('role.enterPinLabel')}
                    className="w-full sm:w-40 min-h-[40px] px-3 py-2 rounded-xl bg-[#0B1120] border border-[#334155] text-xs font-mono tracking-widest text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00C49A]"
                  />
                  {adminPinError && (
                    <span className="text-[11px] text-[#F43F5E] break-words">{adminPinError}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={unlockingAdmin || !adminPinInput.trim()}
                    className="min-h-[40px] flex-1 sm:flex-initial px-3.5 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    {unlockingAdmin ? t('role.unlocking') : t('role.unlockSubmit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPinForm(false);
                      setAdminPinInput('');
                      setAdminPinError(null);
                    }}
                    className="min-h-[40px] px-3 py-2 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-slate-300 text-xs font-semibold"
                  >
                    {t('shell.cancel')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* 0b. 24/7 Continuous Tracking, PWA Install & Auto-Start Setup */}
      <section className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="border-b border-[#334155]/70 pb-4 min-w-0">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#00C49A] shrink-0" />
            <span className="break-words">{t('devices.startupCardTitle')}</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5 leading-relaxed break-words">
            {t('devices.startupCardSub')}
          </p>
        </div>

        {/* Full-Width One-Tap Install ErgoSense AI App Action Card */}
        <PWAInstallButton variant="card" />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="p-4 rounded-xl bg-[#0F172A] border border-[#334155]/80 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-bold text-white">{t('devices.autoStartTitle')}</div>
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                {t('devices.autoStartDesc')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.autoStartOnLaunch !== false}
              aria-label={t('devices.autoStartTitle')}
              onClick={() =>
                onUpdatePrefs({
                  ...prefs,
                  autoStartOnLaunch: prefs.autoStartOnLaunch === false,
                })
              }
              className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 ${
                prefs.autoStartOnLaunch !== false ? 'bg-[#00C49A]' : 'bg-slate-700'
              }`}
            >
              <span
                className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform ${
                  prefs.autoStartOnLaunch !== false ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="p-4 rounded-xl bg-[#0F172A] border border-[#334155]/80 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-bold text-white">{t('devices.autoPopTitle')}</div>
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                {t('devices.autoPopDesc')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.autoPopOnTabSwitch !== false}
              aria-label={t('devices.autoPopTitle')}
              onClick={() =>
                onUpdatePrefs({
                  ...prefs,
                  autoPopOnTabSwitch: prefs.autoPopOnTabSwitch === false,
                })
              }
              className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 ${
                prefs.autoPopOnTabSwitch !== false ? 'bg-[#00C49A]' : 'bg-slate-700'
              }`}
            >
              <span
                className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform ${
                  prefs.autoPopOnTabSwitch !== false ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* 1. Target-Person Persona Presets */}
      <section className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#00C49A] shrink-0" />
              <span className="break-words">{t('devices.personasTitle')}</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{t('devices.personasDesc')}</p>
          </div>
          <span className="text-xs font-mono text-[#00C49A] break-words">
            {t('devices.activePersonaPrefix', { label: activePersonaLocalized })}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {PERSONA_PRESETS.map((preset) => {
            const active = prefs.persona === preset.id;
            const labelText = getLocalizedPersonaLabel(preset.id, preset.label, lang);
            const focusText = getLocalizedPersonaFocus(preset.id, preset.subtitle, lang);
            return (
              <button
                key={preset.id}
                onClick={() => handleSelectPersona(preset.id)}
                className={`min-w-0 p-4 rounded-xl border text-left transition-all flex flex-col justify-between gap-2 ${
                  active
                    ? 'bg-[#00C49A]/15 border-[#00C49A] text-white'
                    : 'bg-[#0F172A] border-[#334155]/80 text-slate-300 hover:border-slate-500'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white break-words">{labelText}</span>
                  {active && <CheckCircle2 className="w-4 h-4 text-[#00C49A] shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed break-words">{focusText}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Multi-Desk CCTV Edge Monitor (Fleet Admin) */}
      <section className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#334155]/70 pb-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Video className="w-4 h-4 text-[#00C49A] shrink-0" />
              <span className="break-words">{t('devices.fleetAdminTitle')}</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{t('devices.fleetAdminDesc')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleToggleDeskAlert(selectedDeskId)}
              disabled={simulatingFleet}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/40 text-xs font-bold text-[#F59E0B] transition-colors flex items-center gap-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{t('devices.toggleDeskAlert', { deskId: selectedDeskId })}</span>
            </button>
            <button
              onClick={handleDownloadPythonBridge}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold transition-colors flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{t('devices.downloadPythonBtn')}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Interactive Polygon Zone Mask Canvas */}
          <div className="lg:col-span-6 space-y-3">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-semibold text-slate-300">
                {t('devices.roiEditorHint', { deskId: selectedDeskId })}
              </span>
              <button
                onClick={() => setZonePolygon(DEFAULT_POLYGON)}
                className="text-slate-400 hover:text-white flex items-center gap-1 text-[11px] shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                {t('devices.resetMask')}
              </button>
            </div>
            <div className="rounded-xl overflow-hidden border border-[#334155] bg-[#070C17]">
              <canvas
                ref={zoneCanvasRef}
                width={520}
                height={260}
                onClick={handleZoneCanvasClick}
                className="w-full h-auto cursor-crosshair block"
              />
            </div>
          </div>

          {/* 6-Workstation Status Grid */}
          <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {fleet.map((station) => {
              const isAlert = station.fsmState === 'SUSTAINED_DEVIATION';
              const isSelected = station.deskId === selectedDeskId;
              return (
                <button
                  key={station.deskId}
                  onClick={() => setSelectedDeskId(station.deskId)}
                  className={`p-3.5 rounded-xl border text-left transition-all ${
                    isSelected
                      ? 'border-[#00C49A] bg-[#00C49A]/10'
                      : isAlert
                      ? 'border-[#F43F5E]/50 bg-[#F43F5E]/10'
                      : 'border-[#334155]/80 bg-[#0F172A]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold text-white">{station.deskId}</span>
                    <span
                      className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                        isAlert
                          ? 'bg-[#F43F5E]/20 text-[#F43F5E]'
                          : station.fsmState === 'TRANSIENT_SHIFT'
                          ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                          : 'bg-[#00C49A]/20 text-[#00C49A]'
                      }`}
                    >
                      {station.ergoScore}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">{station.zoneName}</div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-300 mt-1.5">
                    {t('devices.neckFsmSummary', {
                      neck: station.neckFlexion.toFixed(1),
                      state: translateFsmState(station.fsmState, lang),
                    })}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Zero-Cloud Device Linking & Offline-First Local Persistence */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        <div className="lg:col-span-7 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#334155]/70 pb-4">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white break-words">{t('devices.socketTitle')}</h3>
              <p className="text-xs text-slate-400 mt-0.5 break-words">{t('devices.socketDesc')}</p>
            </div>
            <span
              className={`px-3 py-1 rounded-lg text-[11px] font-mono font-bold border shrink-0 ${
                socketConnected
                  ? 'bg-[#00C49A]/15 text-[#00C49A] border-[#00C49A]/40'
                  : 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40'
              }`}
            >
              {socketConnected ? t('devices.connected') : t('devices.disconnected')}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="p-3 bg-white rounded-2xl shrink-0 shadow-lg">
              <svg width="124" height="124" viewBox="0 0 100 100" fill="none">
                <rect x="6" y="6" width="26" height="26" rx="3" fill="#0B1120" />
                <rect x="10" y="10" width="18" height="18" rx="2" fill="#FFFFFF" />
                <rect x="14" y="14" width="10" height="10" rx="1" fill="#00C49A" />

                <rect x="68" y="6" width="26" height="26" rx="3" fill="#0B1120" />
                <rect x="72" y="10" width="18" height="18" rx="2" fill="#FFFFFF" />
                <rect x="76" y="14" width="10" height="10" rx="1" fill="#00C49A" />

                <rect x="6" y="68" width="26" height="26" rx="3" fill="#0B1120" />
                <rect x="10" y="72" width="18" height="18" rx="2" fill="#FFFFFF" />
                <rect x="14" y="76" width="10" height="10" rx="1" fill="#00C49A" />

                <rect x="40" y="8" width="7" height="7" fill="#0B1120" />
                <rect x="52" y="8" width="7" height="7" fill="#0B1120" />
                <rect x="40" y="20" width="7" height="7" fill="#00C49A" />
                <rect x="52" y="20" width="7" height="7" fill="#0B1120" />

                <rect x="8" y="42" width="7" height="7" fill="#0B1120" />
                <rect x="20" y="42" width="7" height="7" fill="#00C49A" />
                <rect x="38" y="38" width="24" height="24" rx="4" fill="#0B1120" />
                <circle cx="50" cy="50" r="6" fill="#00C49A" />
                <rect x="72" y="42" width="7" height="7" fill="#0B1120" />
                <rect x="84" y="42" width="7" height="7" fill="#00C49A" />

                <rect x="42" y="70" width="7" height="7" fill="#0B1120" />
                <rect x="54" y="70" width="7" height="7" fill="#00C49A" />
                <rect x="42" y="82" width="7" height="7" fill="#0B1120" />
                <rect x="68" y="68" width="8" height="8" fill="#0B1120" />
                <rect x="82" y="68" width="8" height="8" fill="#00C49A" />
                <rect x="68" y="82" width="8" height="8" fill="#00C49A" />
                <rect x="82" y="82" width="8" height="8" fill="#0B1120" />
              </svg>
            </div>

            <div className="flex-1 w-full space-y-4">
              <div className="flex items-center gap-4">
                <div className="relative w-16 h-16 rounded-full bg-[#0F172A] border border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
                  <div className="absolute inset-2 rounded-full border border-slate-700/60" />
                  <div className="absolute inset-0 rounded-full border border-[#00C49A]/40 animate-radar-ping" />
                  <div className="absolute inset-0 animate-radar">
                    <div className="w-1/2 h-1/2 origin-bottom-right bg-gradient-to-tl from-[#00C49A]/45 to-transparent" />
                  </div>
                  <div className="w-2 h-2 rounded-full bg-[#00C49A] relative z-10" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-xs text-slate-400">{t('devices.localSocketEndpoint')}</div>
                  <div className="font-mono text-sm font-bold text-white mt-0.5 break-words">{localSocketIp}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 break-words">
                    {socketConnected ? t('devices.streaming30hz') : t('devices.listeningSubnet')}
                  </div>
                </div>
              </div>

              <button
                onClick={() => setSocketConnected((s) => !s)}
                className="min-h-[40px] w-full py-2.5 px-4 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-white transition-colors flex items-center justify-center gap-2"
              >
                {socketConnected ? (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                    <span>{t('devices.disconnectSocket')}</span>
                  </>
                ) : (
                  <>
                    <Wifi className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                    <span>{t('devices.pairSocket')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Local Persistence Card */}
        <div className="lg:col-span-5 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/30 flex items-center justify-center text-[#F59E0B] shrink-0">
                <Database className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 break-words">
                  {t('devices.offlineTitleUpper')}
                </h3>
                <p className="text-base font-bold font-mono tabular-nums text-[#F59E0B] mt-0.5">
                  {t('devices.recordsQueued', { count: queuedRecords.length })}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed break-words bg-[#0F172A] p-3.5 rounded-xl border border-[#334155]/80">
              {t('devices.offlineDesc')}
            </p>
          </div>

          <button
            onClick={handleSyncNow}
            disabled={syncing}
            className="min-h-[42px] w-full py-3 px-4 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <RefreshCcw className={`w-4 h-4 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? t('devices.syncingRecords') : t('devices.syncNow')}</span>
          </button>
        </div>
      </div>

      {/* 4. Profile Settings, Quiet Hours & Privacy Shield */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        <div className="lg:col-span-7 min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#334155]/70 pb-5 min-w-0">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-[#00C49A]/20 border border-[#00C49A]/40 flex items-center justify-center text-[#00C49A] shrink-0">
                <User className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-white truncate">{prefs.displayName}</h3>
                <p className="text-xs font-mono text-slate-400 break-words">{prefs.email}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Auto-Switch on Face Match Toggle */}
              <button
                type="button"
                onClick={() =>
                  onUpdatePrefs({
                    ...prefs,
                    autoSwitchOnFaceMatch: !prefs.autoSwitchOnFaceMatch,
                  })
                }
                className={`min-h-[38px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
                  prefs.autoSwitchOnFaceMatch
                    ? 'bg-[#00C49A]/15 border-[#00C49A]/40 text-[#00C49A]'
                    : 'bg-[#0F172A] border-[#334155] text-slate-300'
                }`}
              >
                <ScanFace className="w-3.5 h-3.5 shrink-0" />
                <span>{t('face.autoSwitchLabel')}</span>
              </button>

              {/* Quiet Hours Toggle */}
              <button
                type="button"
                onClick={() => onUpdatePrefs({ ...prefs, quietHoursEnabled: !prefs.quietHoursEnabled })}
                className={`min-h-[38px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
                  prefs.quietHoursEnabled
                    ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]'
                    : 'bg-[#0F172A] border-[#334155] text-slate-300'
                }`}
              >
                <BellOff className="w-3.5 h-3.5 shrink-0" />
                <span>{prefs.quietHoursEnabled ? t('devices.quietOn') : t('devices.quietOff')}</span>
              </button>
            </div>
          </div>

          {/* Device Ergonomic Mode (Auto / Desktop / Mobile) */}
          <div className="p-4 rounded-xl bg-[#0F172A] border border-[#334155]/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-white">{t('mode.settingsTitle')}</div>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed break-words">
                {t('mode.settingsDesc')}
              </p>
            </div>
            <div className="flex overflow-x-auto no-scrollbar p-0.5 rounded-xl bg-[#0B1120] border border-[#334155] shrink-0 self-start sm:self-center max-w-full gap-1">
              {(['auto', 'desktop', 'mobile'] as DeviceErgonomicMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onUpdatePrefs({ ...prefs, ergonomicMode: m })}
                  className={`min-h-[34px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    (prefs.ergonomicMode ?? 'auto') === m
                      ? 'bg-[#1E293B] text-[#00C49A]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m === 'auto'
                    ? t('mode.autoDetected', {
                        mode: resolvedMode === 'mobile' ? t('mode.mobileShort') : t('mode.desktopShort'),
                      })
                    : m === 'mobile'
                    ? t('mode.mobile')
                    : t('mode.desktop')}
                </button>
              ))}
            </div>
          </div>

          {/* Sliders */}
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              <Sliders className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
              <span>{t('devices.wellnessTargets')}</span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200 break-words">{t('devices.workTargetLabel')}</span>
                <span className="font-mono tabular-nums font-bold text-[#00C49A] shrink-0">
                  {t('devices.hrsMinsVal', {
                    h: Math.floor(prefs.dailyWorkTargetMins / 60),
                    m: prefs.dailyWorkTargetMins % 60,
                  })}
                </span>
              </div>
              <input
                type="range"
                min={180}
                max={600}
                step={30}
                value={prefs.dailyWorkTargetMins}
                onChange={(e) =>
                  onUpdatePrefs({ ...prefs, dailyWorkTargetMins: Number(e.target.value) })
                }
                className="w-full h-2 bg-[#0F172A] rounded-lg appearance-none cursor-pointer accent-[#00C49A]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200 break-words">{t('devices.movementGoalLabel')}</span>
                <span className="font-mono tabular-nums font-bold text-[#00C49A] shrink-0">
                  {t('devices.minsValue', { m: prefs.dailyMovementGoalMins })}
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={120}
                step={5}
                value={prefs.dailyMovementGoalMins}
                onChange={(e) =>
                  onUpdatePrefs({ ...prefs, dailyMovementGoalMins: Number(e.target.value) })
                }
                className="w-full h-2 bg-[#0F172A] rounded-lg appearance-none cursor-pointer accent-[#00C49A]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200 break-words">{t('devices.eyeIntervalLabel')}</span>
                <span className="font-mono tabular-nums font-bold text-[#00C49A] shrink-0">
                  {t('devices.minsValue', { m: prefs.eyeComfortIntervalMins })}
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={60}
                step={5}
                value={prefs.eyeComfortIntervalMins}
                onChange={(e) =>
                  onUpdatePrefs({ ...prefs, eyeComfortIntervalMins: Number(e.target.value) })
                }
                className="w-full h-2 bg-[#0F172A] rounded-lg appearance-none cursor-pointer accent-[#00C49A]"
              />
            </div>
          </div>
        </div>

        {/* Privacy Shield + Data Management */}
        <div className="lg:col-span-5 min-w-0 space-y-5 sm:space-y-6">
          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/30 flex items-center justify-center text-[#00C49A] shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-white break-words">{t('devices.zeroCloudTitle')}</h4>
                <span className="text-xs text-[#00C49A] font-medium break-words">{t('devices.zeroCloudTag')}</span>
              </div>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed break-words">{t('devices.zeroCloudDescShort')}</p>
          </div>

          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 pb-2">
              {t('devices.dataMgmtHeading')}
            </div>

            <button
              onClick={handleExportJson}
              className="w-full p-3.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] flex items-center justify-between text-xs font-semibold text-white transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <Download className="w-4 h-4 text-[#00C49A]" />
                {t('devices.exportPersonalBtn')}
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </button>

            {!confirmClear ? (
              <button
                onClick={() => setConfirmClear(true)}
                className="w-full p-3.5 rounded-xl bg-[#0F172A] hover:bg-rose-950/40 border border-[#334155] hover:border-rose-500/40 flex items-center justify-between text-xs font-semibold text-rose-400 transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <Trash2 className="w-4 h-4" />
                  {t('devices.purgeLocalBtn')}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/40 space-y-2.5">
                <p className="text-xs text-rose-200">{t('devices.confirmPurgePrompt')}</p>
                <div className="flex gap-2">
                  <button
                    onClick={handleClearLocalData}
                    className="flex-1 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
                  >
                    {t('devices.confirmPurgeBtn')}
                  </button>
                  <button
                    onClick={() => setConfirmClear(false)}
                    className="px-4 py-2 rounded-lg bg-[#0F172A] text-slate-300 text-xs font-semibold"
                  >
                    {t('shell.cancel')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 5. Isolated Per-User Biometric Posture Log */}
      <BiometricLogPanel
        userId={prefs.userId}
        displayName={prefs.displayName}
        enabled={Boolean(prefs.biometricLogEnabled)}
        entries={biometricLogs}
        onToggleEnabled={onToggleBiometricLog}
        onClearLog={onClearBiometricLogs}
        onExportLog={(format, entryCount) =>
          onLogActivity?.(
            'biometric_log_exported',
            `Exported biometric log (${format.toUpperCase()})`,
            `${entryCount} entries`,
            prefs.userId
          )
        }
      />

      {/* 6. Full Isolated Per-User Activity Log */}
      <UserActivityFeed
        variant="full"
        userId={prefs.userId}
        entries={activityLogs}
        onClear={onClearUserActivities}
      />
    </div>
  );
};

