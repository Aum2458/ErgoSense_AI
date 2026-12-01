import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { FaceLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import {
  ADMIN_ACCOUNT_PROFILE,
  BiometricLogEntry,
  DailyWorkSession,
  FleetStation,
  LiveTelemetry,
  PostureScreenshotRecord,
  UserAccountProfile,
  UserActivityEntry,
  UserPreferences,
  UserRole,
  ViolationClip,
  WorkDistribution,
  authenticateAdminPin,
  clearAdminSessionToken,
  clearUserActivityLogs,
  clearUserBiometricLogs,
  createDefaultTelemetryForUser,
  createUserProfile,
  deleteScreenshotCapture,
  fetchDailyWorkSession,
  fetchFleetStations,
  fetchTelemetryHistory,
  fetchUserActivityLogs,
  fetchUserProfiles,
  fetchUserScreenshots,
  loadActiveUserId,
  loadAdminSessionToken,
  loadCachedProfiles,
  loadDailyWorkSession,
  loadLastRegularUserId,
  loadLatestTelemetryForUser,
  loadUserActivityLogs,
  loadUserBiometricLogs,
  loadUserPreferences,
  loadUserScreenshots,
  logoutAdminSession,
  postDailyWorkSession,
  postScreenshotCapture,
  postTelemetryUpdate,
  postUserActivityLog,
  saveActiveUserId,
  saveCachedProfiles,
  saveDailyWorkSession,
  saveLastRegularUserId,
  saveLatestTelemetryForUser,
  saveUserActivityLogs,
  saveUserBiometricLogs,
  saveUserPreferences,
  setUserScreenshots,
  subscribeToErgoSenseChannel,
  updateUserBaselineOnServer,
  updateUserFaceSignatureOnServer,
} from '../services/telemetryClient.ts';
import {
  FaceSignatureDescriptor,
  PersonalBaseline,
  ResolvedErgonomicMode,
  SupportedLanguage,
  UserActivityType,
} from '../types/ergosense.ts';
import {
  ADMIN_PROFILE_ID,
  createUserActivityEntry,
  isAdminSessionActive,
  mergeUserActivityLogs,
  resolveProfileRole,
} from '../lib/role-access.ts';
import {
  MovementEngine,
  Point3D,
  PostureCorrectionAnalysis,
  getPostureCorrectionGuidance,
} from '../lib/movement-engine.ts';
import {
  computeLiveErgoScore,
  getFriendlyPopSuggestionKey,
  getLocalDateKey,
  incrementDailyWorkSession,
  mergeBiometricLogEntries,
  mergeDailyWorkSessions,
  resolvePostureWorkBucket,
  shouldPauseWorkTracking,
  telemetryRecordToBiometricEntry,
  WorkTrackingPauseReason,
} from '../lib/live-ergo-metrics.ts';
import {
  DeviceOrientationReading,
  DeviceOrientationTracker,
  HeartbeatClock,
  resolveErgonomicMode,
} from '../lib/sensor-bridge.ts';
import {
  detectFaceOnVideoFrame,
  detectPoseOnVideoFrame,
  getFaceLandmarker,
  getPoseLandmarker,
} from '../lib/pose-landmarker.ts';
import {
  averageFaceSignatures,
  extractFaceSignatureFromFaceMesh,
  extractFaceSignatureFromPoseLandmarks,
  matchFaceToProfiles,
} from '../lib/face-signature.ts';
import { VoiceAssistant } from '../lib/speech.ts';
import { getVoiceAlertText } from '../lib/i18n.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { translatePostureIssueType } from '../i18n/translations.ts';

export interface RawFrameCapture {
  rawUncalibratedNeckDeg: number;
  rawShoulderTiltDeg: number;
  rawTorsoDeg: number;
  shoulderWidthPx: number;
  midShoulderZ: number;
  videoWidth: number;
}

export interface MatchedOtherFaceBanner {
  userId: string;
  displayName: string;
  similarity: number;
}

interface BroadcastHudPayload {
  type: 'HUD_STATE';
  userId: string;
  displayName: string;
  ergoScore: number;
  status: LiveTelemetry['status'];
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  proximity: number;
  fsmState: LiveTelemetry['fsmState'];
  workedLabel: string;
  suggestionText: string;
  backgroundGuardian: boolean;
  cameraActive: boolean;
}

type BroadcastHudCommand =
  | { type: 'HUD_CMD_CALIBRATE' }
  | { type: 'HUD_CMD_RESET_2MIN' }
  | { type: 'HUD_CMD_TOGGLE_GUARDIAN'; next: boolean };

const HUD_BROADCAST_CHANNEL = 'ergosense-hud-channel';

const TEST_PACKETS: Partial<LiveTelemetry>[] = [
  {
    neckFlexion: 10.6,
    shoulderTilt: 0.9,
    torsoLean: 3.1,
    zScore: 0.42,
    fsmState: 'OPTIMAL',
    proximity: 56,
    ambientLight: 72,
    deviceTilt: { pitch: 12, roll: 1 },
    blinkRate: 19,
    fatigueIndex: 16,
    alertMessage: '',
  },
  {
    neckFlexion: 23.4,
    shoulderTilt: 1.9,
    torsoLean: 8.4,
    zScore: 2.35,
    fsmState: 'SUSTAINED_DEVIATION',
    proximity: 43,
    ambientLight: 61,
    deviceTilt: { pitch: 19, roll: 2 },
    blinkRate: 13,
    fatigueIndex: 35,
    alertMessage:
      'Align your ears directly above your shoulders and tuck your chin gently—avoid pushing your face forward toward the camera.',
  },
  {
    neckFlexion: 16.5,
    shoulderTilt: 5.1,
    torsoLean: 5.2,
    zScore: 1.75,
    fsmState: 'TRANSIENT_SHIFT',
    proximity: 53,
    ambientLight: 66,
    deviceTilt: { pitch: 15, roll: 5 },
    blinkRate: 17,
    fatigueIndex: 25,
    alertMessage:
      'Keep both shoulders relaxed at the same height, plant both feet flat on the floor, and distribute weight evenly across left and right.',
  },
];

function formatDateStamp(dt: Date): { displayDate: string; displayTime: string } {
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  const displayDate = `${year}-${month}-${day}`;
  const displayTime = dt.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return { displayDate, displayTime };
}

function formatWorkedClock(
  session: DailyWorkSession,
  hrsShort: string,
  minsShort: string,
  secsShort: string
): string {
  const totalSec = Math.max(0, session.optimalSec + session.moderateSec + session.highRiskSec);
  if (totalSec === 0) return `0${hrsShort} 00${minsShort}`;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h === 0) {
    return `0${hrsShort} ${String(m).padStart(2, '0')}${minsShort} ${String(s).padStart(2, '0')}${secsShort}`;
  }
  return `${h}${hrsShort} ${String(m).padStart(2, '0')}${minsShort}`;
}

export interface ErgoMonitorContextValue {
  // User profiles, role access & preferences
  profiles: UserAccountProfile[];
  activeUserId: string;
  activeRole: UserRole;
  isAdmin: boolean;
  adminSessionToken: string | null;
  prefs: UserPreferences;
  resolvedMode: ResolvedErgonomicMode;
  deviceOrientation: DeviceOrientationReading;

  // Live telemetry, work session, reports, logs, activities, clips, fleet
  telemetry: LiveTelemetry;
  connectionStatus: 'connected' | 'connecting' | 'disconnected';
  workSession: DailyWorkSession;
  workDistribution: WorkDistribution;
  workTrackingStatus: WorkTrackingPauseReason;
  userScreenshots: PostureScreenshotRecord[];
  biometricLogs: BiometricLogEntry[];
  activityLogs: UserActivityEntry[];
  violationClips: ViolationClip[];
  fleetStations: FleetStation[];
  setFleetStations: React.Dispatch<React.SetStateAction<FleetStation[]>>;

  // Persistent 24/7 camera & pose engine state
  cameraActive: boolean;
  cameraLoading: boolean;
  cameraError: string | null;
  needsCameraResumePrompt: boolean;
  dismissCameraResumePrompt: () => void;
  wakeLockActive: boolean;
  mediaStream: MediaStream | null;
  persistentVideoRef: React.RefObject<HTMLVideoElement | null>;
  latestLandmarksRef: React.RefObject<Point3D[] | null>;
  hasLiveCameraPoseRef: React.RefObject<boolean>;
  rawFrameCaptureRef: React.RefObject<RawFrameCapture>;
  engineRef: React.RefObject<MovementEngine>;
  cooldownSecondsLeft: number;
  lastAutoCaptureAtRef: React.RefObject<number>;

  // Local face recognition state
  liveFaceDetected: boolean;
  latestFaceSigRef: React.RefObject<FaceSignatureDescriptor | null>;
  matchedOtherBanner: MatchedOtherFaceBanner | null;
  dismissMatchedOther: (userId: string) => void;
  newFacePromptOpen: boolean;
  dismissNewFacePrompt: () => void;

  // Floating Pop Screen & Global 2-Min Reset Modal
  inAppPiPOpen: boolean;
  setInAppPiPOpen: React.Dispatch<React.SetStateAction<boolean>>;
  openPopScreen: () => Promise<void>;
  globalResetModalOpen: boolean;
  startGlobalTwoMinReset: () => void;
  closeGlobalResetModal: () => void;
  globalNotice: string | null;
  clearGlobalNotice: () => void;

  // Actions
  startCamera: (opts?: { silentOnBlock?: boolean }) => Promise<boolean>;
  stopCamera: (opts?: { persistOff?: boolean }) => void;
  toggleCamera: () => Promise<void>;
  applyDynamicTelemetry: (
    incoming: LiveTelemetry,
    options?: { markActivity?: boolean; userIdOverride?: string }
  ) => void;
  switchUser: (userId: string) => void;
  createUser: (
    displayName: string,
    email?: string,
    initialFaceSignature?: FaceSignatureDescriptor | null
  ) => Promise<void>;
  updatePrefs: (next: UserPreferences) => void;
  toggleGuardian: (next: boolean) => void;
  toggleBiometricLog: (next: boolean) => void;
  clearBiometricLogs: () => void;
  toggleVoiceAlerts: () => void;
  changeLanguage: (language: SupportedLanguage) => void;
  requestMotionPermission: () => Promise<void>;
  updateBaseline: (baseline: PersonalBaseline) => void;
  calibrateNeutralNow: () => PersonalBaseline;
  recordComfortableFeedback: (neckDeg: number, torsoDeg: number) => PersonalBaseline;
  updateFaceSignature: (sig: FaceSignatureDescriptor, targetUserId?: string) => void;
  captureScreenshot: (
    payload: Omit<PostureScreenshotRecord, 'id' | 'timestamp'>
  ) => Promise<void>;
  captureStampedFromSource: (params: {
    neckFlexion: number;
    shoulderTilt: number;
    torsoLean: number;
    viewingDistanceCm: number;
    ergoScore: number;
    correction: PostureCorrectionAnalysis;
    source: 'auto' | 'manual';
    overlayCanvas?: HTMLCanvasElement | null;
    privacyBlackCanvas?: boolean;
  }) => void;
  deleteScreenshot: (id: string) => Promise<void>;
  addViolationClip: (clip: ViolationClip) => void;
  triggerAutoViolationClip: (
    peakNeck: number,
    peakShoulder: number,
    zVal: number,
    fallbackCanvas?: HTMLCanvasElement | null
  ) => void;
  sendTestPayload: () => Promise<void>;
  unlockAdminMode: (pin: string) => Promise<{ ok: boolean; message?: string }>;
  lockAdminMode: () => void;
  logUserActivity: (
    activityType: UserActivityType,
    summary: string,
    details?: string,
    userIdOverride?: string,
    metadata?: {
      viewingDistance?: number;
      postureStatus?: LiveTelemetry['status'];
    }
  ) => void;
  clearUserActivities: () => void;
}

const ErgoMonitorContext = createContext<ErgoMonitorContextValue | null>(null);

export const ErgoMonitorProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { lang, setLang, t } = useLanguage();
  const langRef = useRef(lang);
  const tRef = useRef(t);
  useEffect(() => {
    langRef.current = lang;
    tRef.current = t;
  }, [lang, t]);

  // Core per-user state & role/admin session guard
  const [adminSessionToken, setAdminSessionToken] = useState<string | null>(() =>
    loadAdminSessionToken()
  );
  const [profiles, setProfiles] = useState<UserAccountProfile[]>(() => {
    const cached = loadCachedProfiles().map((p) => ({
      ...p,
      role: resolveProfileRole(p),
    }));
    const token = loadAdminSessionToken();
    if (token && !cached.some((p) => p.userId === ADMIN_PROFILE_ID)) {
      return [...cached, ADMIN_ACCOUNT_PROFILE];
    }
    return cached;
  });
  const [activeUserId, setActiveUserId] = useState<string>(() => {
    const stored = loadActiveUserId();
    const token = loadAdminSessionToken();
    // Never leave admin_ergo_00 unlocked across a fresh session without a verified admin token
    if (stored === ADMIN_PROFILE_ID && !token) {
      const fallback = loadLastRegularUserId();
      saveActiveUserId(fallback);
      return fallback;
    }
    return stored;
  });
  const [prefs, setPrefs] = useState<UserPreferences>(() => {
    const stored = loadActiveUserId();
    const token = loadAdminSessionToken();
    const uid = stored === ADMIN_PROFILE_ID && !token ? loadLastRegularUserId() : stored;
    const prof =
      uid === ADMIN_PROFILE_ID
        ? ADMIN_ACCOUNT_PROFILE
        : loadCachedProfiles().find((p) => p.userId === uid);
    const loaded = { ...loadUserPreferences(uid, prof), language: lang };
    if (loaded.autoStartOnLaunch !== false && !loaded.backgroundGuardian) {
      return { ...loaded, backgroundGuardian: true };
    }
    return loaded;
  });

  const [telemetry, setTelemetry] = useState<LiveTelemetry>(() =>
    loadLatestTelemetryForUser(activeUserId)
  );
  const [connectionStatus, setConnectionStatus] = useState<
    'connected' | 'connecting' | 'disconnected'
  >('connecting');
  const [workSession, setWorkSession] = useState<DailyWorkSession>(() =>
    loadDailyWorkSession(activeUserId, getLocalDateKey())
  );
  const [workTrackingStatus, setWorkTrackingStatus] = useState<WorkTrackingPauseReason>('active');
  const [userScreenshots, setLocalScreenshots] = useState<PostureScreenshotRecord[]>(() =>
    loadUserScreenshots(activeUserId)
  );
  const [biometricLogs, setBiometricLogs] = useState<BiometricLogEntry[]>(() =>
    loadUserBiometricLogs(activeUserId)
  );
  const [activityLogs, setActivityLogs] = useState<UserActivityEntry[]>(() =>
    loadUserActivityLogs(activeUserId)
  );
  const [resolvedMode, setResolvedMode] = useState<ResolvedErgonomicMode>(() =>
    resolveErgonomicMode(loadUserPreferences(activeUserId).ergonomicMode)
  );
  const [deviceOrientation, setDeviceOrientation] = useState<DeviceOrientationReading>({
    pitchDeg: 0,
    rollDeg: 0,
    hasHardwareSensor: false,
  });
  const [violationClips, setViolationClips] = useState<ViolationClip[]>([]);
  const [fleetStations, setFleetStations] = useState<FleetStation[]>([]);

  // Persistent camera & background pose engine state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [needsCameraResumePrompt, setNeedsCameraResumePrompt] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [cooldownSecondsLeft, setCooldownSecondsLeft] = useState(0);

  // Face analysis state
  const [liveFaceDetected, setLiveFaceDetected] = useState(false);
  const [matchedOtherBanner, setMatchedOtherBanner] = useState<MatchedOtherFaceBanner | null>(null);
  const [newFacePromptOpen, setNewFacePromptOpen] = useState(false);

  // Pop Screen & global reset modal state
  const [inAppPiPOpen, setInAppPiPOpen] = useState(false);
  const [globalResetModalOpen, setGlobalResetModalOpen] = useState(false);
  const [globalNotice, setGlobalNotice] = useState<string | null>(null);

  // Persistent DOM/engine refs (never torn down on route switches)
  const persistentVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<PoseLandmarker | null>(null);
  const faceLandmarkerRef = useRef<FaceLandmarker | null>(null);
  const engineRef = useRef<MovementEngine>(new MovementEngine(prefs.personalBaseline));
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const preRollChunksRef = useRef<Blob[]>([]);
  const clipCapturingRef = useRef(false);
  const latestLandmarksRef = useRef<Point3D[] | null>(null);
  const hasLiveCameraPoseRef = useRef<boolean>(false);
  const rawFrameCaptureRef = useRef<RawFrameCapture>({
    rawUncalibratedNeckDeg: 10.5,
    rawShoulderTiltDeg: 0.8,
    rawTorsoDeg: 3.0,
    shoulderWidthPx: 248,
    midShoulderZ: -0.36,
    videoWidth: 800,
  });

  const packetIdxRef = useRef(0);
  const pipWindowRef = useRef<Window | null>(null);
  const broadcastChannelRef = useRef<BroadcastChannel | null>(null);
  const wakeLockSentinelRef = useRef<any>(null);
  const heartbeatRef = useRef<HeartbeatClock | null>(null);
  const orientationTrackerRef = useRef<DeviceOrientationTracker | null>(null);
  const telemetryRef = useRef<LiveTelemetry>(telemetry);
  const activeUserIdRef = useRef<string>(activeUserId);
  const prefsRef = useRef<UserPreferences>(prefs);
  const profilesRef = useRef<UserAccountProfile[]>(profiles);
  const resolvedModeRef = useRef<ResolvedErgonomicMode>(resolvedMode);
  const deviceOrientationRef = useRef<DeviceOrientationReading>(deviceOrientation);
  const workSessionRef = useRef<DailyWorkSession>(workSession);
  const cameraActiveRef = useRef<boolean>(cameraActive);
  const lastActivityAtRef = useRef<number>(Date.now());
  const isTabVisibleRef = useRef<boolean>(
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const lastVoiceAlertRef = useRef<number>(0);
  const lastBiometricLogAtRef = useRef<number>(0);
  const lastLoggedFsmRef = useRef<string>('');
  const lastLoggedStatusRef = useRef<string>('');
  const lastPoseProcessAtRef = useRef<number>(0);
  const lastBackendPushAtRef = useRef<number>(0);
  const lastAutoCaptureAtRef = useRef<number>(0);
  const wasDeviatedRef = useRef<boolean>(false);
  const deviatedStreakRef = useRef<number>(0);
  const cameraStartedAtRef = useRef<number>(0);

  // Face analysis refs
  const faceSamplesRef = useRef<FaceSignatureDescriptor[]>([]);
  const latestFaceSigRef = useRef<FaceSignatureDescriptor | null>(null);
  const lastFaceCheckTsRef = useRef<number>(0);
  const faceMatchStreakRef = useRef<{ userId: string; count: number }>({ userId: '', count: 0 });
  const unknownFaceStreakRef = useRef<number>(0);
  const dismissedMatchUserIdRef = useRef<string | null>(null);
  const stayOnCurrentDismissedRef = useRef<boolean>(false);
  const lastAutoSwitchAtRef = useRef<number>(0);
  const liveFaceDetectedRef = useRef<boolean>(false);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((msg: string, durationMs = 4200) => {
    setGlobalNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setGlobalNotice(null);
      noticeTimerRef.current = null;
    }, durationMs);
  }, []);

  // Keep refs synchronized
  useEffect(() => {
    telemetryRef.current = telemetry;
  }, [telemetry]);
  useEffect(() => {
    activeUserIdRef.current = activeUserId;
  }, [activeUserId]);
  useEffect(() => {
    prefsRef.current = prefs;
    engineRef.current.setBaseline(prefs.personalBaseline);
  }, [prefs]);
  useEffect(() => {
    profilesRef.current = profiles;
  }, [profiles]);
  useEffect(() => {
    resolvedModeRef.current = resolvedMode;
  }, [resolvedMode]);
  useEffect(() => {
    deviceOrientationRef.current = deviceOrientation;
  }, [deviceOrientation]);
  useEffect(() => {
    workSessionRef.current = workSession;
  }, [workSession]);
  useEffect(() => {
    cameraActiveRef.current = cameraActive;
  }, [cameraActive]);

  const lastDeviationActivityAtRef = useRef<number>(0);

  const logUserActivity = useCallback(
    (
      activityType: UserActivityType,
      summary: string,
      details?: string,
      userIdOverride?: string,
      metadata?: {
        viewingDistance?: number;
        postureStatus?: LiveTelemetry['status'];
      }
    ) => {
      const uid = (userIdOverride || activeUserIdRef.current || '').trim();
      if (!uid || !summary.trim()) return;

      // Read the telemetry snapshot strictly scoped to `uid` so cross-user metrics never mix
      const snapshotTelemetry =
        uid === activeUserIdRef.current && telemetryRef.current.userId === uid
          ? telemetryRef.current
          : loadLatestTelemetryForUser(uid);

      const resolvedViewingDistance =
        typeof metadata?.viewingDistance === 'number' && Number.isFinite(metadata.viewingDistance)
          ? metadata.viewingDistance
          : typeof snapshotTelemetry?.proximity === 'number' &&
            Number.isFinite(snapshotTelemetry.proximity)
          ? snapshotTelemetry.proximity
          : undefined;

      const resolvedPostureStatus =
        metadata?.postureStatus ?? snapshotTelemetry?.status ?? undefined;

      const entry = createUserActivityEntry({
        userId: uid,
        activityType,
        summary,
        details,
        viewingDistance: resolvedViewingDistance,
        postureStatus: resolvedPostureStatus,
      });

      if (uid === activeUserIdRef.current) {
        setActivityLogs((prev) => {
          const next = mergeUserActivityLogs(uid, [entry], prev);
          saveUserActivityLogs(uid, next);
          return next;
        });
      } else {
        const existing = loadUserActivityLogs(uid);
        saveUserActivityLogs(uid, mergeUserActivityLogs(uid, [entry], existing));
      }

      postUserActivityLog(entry).catch(() => {});
    },
    []
  );

  const clearUserActivities = useCallback(() => {
    const uid = activeUserIdRef.current;
    clearUserActivityLogs(uid);
    setActivityLogs([]);
  }, []);

  const updatePrefs = useCallback((next: UserPreferences) => {
    prefsRef.current = next;
    setPrefs(next);
    saveUserPreferences(next.userId, next);
  }, []);

  const applyDynamicTelemetry = useCallback(
    (incoming: LiveTelemetry, options?: { markActivity?: boolean; userIdOverride?: string }) => {
      const uid = options?.userIdOverride || activeUserIdRef.current;
      if (incoming.userId && incoming.userId !== uid) return;

      const curPrefs = prefsRef.current;
      const curMode = resolvedModeRef.current;
      const curSession = workSessionRef.current;
      const sessionWorkedMins =
        curSession.userId === uid
          ? Math.round((curSession.optimalSec + curSession.moderateSec + curSession.highRiskSec) / 60)
          : incoming.activeWorkMinutes || 0;

      const evalResult = computeLiveErgoScore({
        neckFlexion: incoming.neckFlexion,
        shoulderTilt: incoming.shoulderTilt,
        torsoLean: incoming.torsoLean,
        viewingDistanceCm: incoming.proximity,
        blinkRate: incoming.blinkRate,
        fatigueIndex: incoming.fatigueIndex,
        activeWorkMinutes: sessionWorkedMins,
        fsmState: incoming.fsmState,
        neckThresholdDeg: curPrefs.neckThresholdDeg,
        shoulderThresholdDeg: curPrefs.shoulderThresholdDeg,
        mode: curMode,
      });

      const enriched: LiveTelemetry = {
        ...incoming,
        userId: uid,
        ergoScore: evalResult.ergoScore,
        status: evalResult.status,
        activeWorkMinutes: sessionWorkedMins,
      };

      if (options?.markActivity) {
        lastActivityAtRef.current = Date.now();
      }

      saveLatestTelemetryForUser(uid, enriched);
      telemetryRef.current = enriched;
      setTelemetry(enriched);

      // Record posture deviation activity on sustained/severe deviation with 45s per-user cooldown
      if (
        (enriched.fsmState === 'SUSTAINED_DEVIATION' || enriched.status === 'severe') &&
        options?.markActivity
      ) {
        const nowMs = Date.now();
        if (nowMs - lastDeviationActivityAtRef.current >= 45_000) {
          lastDeviationActivityAtRef.current = nowMs;
          logUserActivity(
            'posture_deviation',
            `Posture deviation detected (ErgoScore ${enriched.ergoScore})`,
            `Neck ${enriched.neckFlexion.toFixed(1)}° · Shoulder ${Math.abs(enriched.shoulderTilt).toFixed(1)}° · Distance ${Math.round(enriched.proximity)} cm`,
            uid,
            {
              viewingDistance: enriched.proximity,
              postureStatus: enriched.status,
            }
          );
        }
      }
    },
    [logUserActivity]
  );

  const captureScreenshot = useCallback(
    async (payload: Omit<PostureScreenshotRecord, 'id' | 'timestamp'>) => {
      const tempId = `shot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const localRecord: PostureScreenshotRecord = {
        ...payload,
        id: tempId,
        timestamp: payload.capturedAtIso,
      };

      setLocalScreenshots((prev) => {
        const next = [localRecord, ...prev];
        setUserScreenshots(payload.userId, next);
        return next;
      });

      logUserActivity(
        'screenshot_captured',
        `Captured ${payload.source === 'manual' ? 'manual' : 'auto'} posture screenshot (${payload.issueType})`,
        `Score ${payload.ergoScore} · Neck ${payload.neckFlexion.toFixed(1)}° · ${payload.displayDate} ${payload.displayTime}`,
        payload.userId,
        {
          viewingDistance: payload.viewingDistanceCm,
          postureStatus: payload.severity === 'severe' ? 'severe' : 'attention',
        }
      );

      try {
        const saved = await postScreenshotCapture({ ...payload, id: tempId });
        setLocalScreenshots((prev) => {
          const next = prev.map((s) => (s.id === tempId ? saved : s));
          setUserScreenshots(payload.userId, next);
          return next;
        });
      } catch {
        // Preserved cleanly in local per-user storage when offline
      }
    },
    [logUserActivity]
  );

  // Renders a dated, stamped posture screenshot from either Live Studio's canvas or the persistent hidden camera video
  const captureStampedFromSource = useCallback(
    (params: {
      neckFlexion: number;
      shoulderTilt: number;
      torsoLean: number;
      viewingDistanceCm: number;
      ergoScore: number;
      correction: PostureCorrectionAnalysis;
      source: 'auto' | 'manual';
      overlayCanvas?: HTMLCanvasElement | null;
      privacyBlackCanvas?: boolean;
    }) => {
      const now = new Date();
      const { displayDate, displayTime } = formatDateStamp(now);
      const activePrefs = prefsRef.current;

      const out = document.createElement('canvas');
      out.width = 800;
      out.height = 540;
      const octx = out.getContext('2d');
      if (!octx) return;

      octx.fillStyle = '#090F1E';
      octx.fillRect(0, 0, out.width, out.height);

      const video = persistentVideoRef.current;
      if (cameraActiveRef.current && !params.privacyBlackCanvas && video && video.readyState >= 2) {
        octx.save();
        octx.translate(out.width, 0);
        octx.scale(-1, 1);
        octx.drawImage(video, 0, 0, out.width, 464);
        octx.restore();
      }

      if (params.overlayCanvas) {
        octx.drawImage(params.overlayCanvas, 0, 0, out.width, 464);
      } else if (latestLandmarksRef.current && latestLandmarksRef.current.length >= 25) {
        // Minimal skeletal overlay when capturing in background outside Live AI Studio
        const lm = latestLandmarksRef.current;
        const px = (idx: number) => ({
          x: (cameraActiveRef.current ? 1 - lm[idx].x : lm[idx].x) * out.width,
          y: lm[idx].y * 464,
        });
        const leftSh = px(11);
        const rightSh = px(12);
        const leftEar = px(7);
        const rightEar = px(8);
        const midSh = { x: (leftSh.x + rightSh.x) / 2, y: (leftSh.y + rightSh.y) / 2 };
        const midEar = { x: (leftEar.x + rightEar.x) / 2, y: (leftEar.y + rightEar.y) / 2 };
        octx.strokeStyle = '#3B82F6';
        octx.lineWidth = 4;
        octx.beginPath();
        octx.moveTo(midSh.x, midSh.y);
        octx.lineTo(midEar.x, midEar.y);
        octx.stroke();
        octx.strokeStyle = '#EF4444';
        octx.lineWidth = 4;
        octx.beginPath();
        octx.moveTo(leftSh.x, leftSh.y);
        octx.lineTo(rightSh.x, rightSh.y);
        octx.stroke();
      }

      // Top-right real-time clock watermark
      octx.fillStyle = 'rgba(11, 17, 32, 0.86)';
      octx.fillRect(out.width - 258, 12, 244, 30);
      octx.strokeStyle = 'rgba(0, 196, 154, 0.5)';
      octx.lineWidth = 1;
      octx.strokeRect(out.width - 258, 12, 244, 30);
      octx.fillStyle = '#F8FAFC';
      octx.font = 'bold 12px "JetBrains Mono", monospace';
      octx.fillText(`${displayDate} | ${displayTime}`, out.width - 246, 31);

      // Bottom telemetry & correction advice stamp panel
      octx.fillStyle = '#0B1120';
      octx.fillRect(0, 464, out.width, 76);
      octx.fillStyle =
        params.correction.severity === 'severe'
          ? '#F43F5E'
          : params.correction.hasIssue
          ? '#F59E0B'
          : '#00C49A';
      octx.fillRect(0, 464, out.width, 3);

      const issueLabel = params.correction.hasIssue ? params.correction.issueType : 'Neck Flexion';
      octx.fillStyle = '#FFFFFF';
      octx.font = 'bold 12px "JetBrains Mono", monospace';
      octx.fillText(
        `USER: ${activePrefs.displayName} (${activePrefs.userId})   ·   ISSUE: ${issueLabel.toUpperCase()}   ·   ${displayDate} ${displayTime}`,
        14,
        486
      );

      octx.fillStyle = '#00C49A';
      octx.font = 'bold 12px "JetBrains Mono", monospace';
      octx.fillText(
        `Neck: ${params.neckFlexion.toFixed(1)}°   |   Shoulder: ${Math.abs(params.shoulderTilt).toFixed(1)}°   |   Torso: ${params.torsoLean.toFixed(1)}°   |   Distance: ${Math.round(params.viewingDistanceCm)} cm   |   Score: ${params.ergoScore}`,
        14,
        506
      );

      octx.fillStyle = '#E2E8F0';
      octx.font = '12px sans-serif';
      const advice = params.correction.guidance.slice(0, 108);
      octx.fillText(`Fix: ${advice}`, 14, 527);

      const imageDataUrl = out.toDataURL('image/jpeg', 0.85);

      captureScreenshot({
        userId: activePrefs.userId,
        userName: activePrefs.displayName,
        deviceId: `edge-${activePrefs.userId}`,
        capturedAtIso: now.toISOString(),
        displayDate,
        displayTime,
        issueType: (params.correction.hasIssue
          ? params.correction.issueType
          : 'Neck Flexion') as PostureScreenshotRecord['issueType'],
        severity: params.correction.severity === 'severe' ? 'severe' : 'attention',
        neckFlexion: Number(params.neckFlexion.toFixed(1)),
        shoulderTilt: Number(params.shoulderTilt.toFixed(1)),
        torsoLean: Number(params.torsoLean.toFixed(1)),
        viewingDistanceCm: Math.round(params.viewingDistanceCm),
        ergoScore: params.ergoScore,
        correctionGuidance: params.correction.guidance,
        imageDataUrl,
        source: params.source,
      }).catch(() => {});
    },
    [captureScreenshot]
  );

  const addViolationClip = useCallback((clip: ViolationClip) => {
    setViolationClips((prev) => [{ ...clip, userId: activeUserIdRef.current }, ...prev].slice(0, 12));
  }, []);

  const triggerAutoViolationClip = useCallback(
    (
      peakNeck: number,
      peakShoulder: number,
      zVal: number,
      fallbackCanvas?: HTMLCanvasElement | null
    ) => {
      if (clipCapturingRef.current) return;
      clipCapturingRef.current = true;
      const preRoll = [...preRollChunksRef.current];

      if (cameraActiveRef.current && preRoll.length > 0 && mediaRecorderRef.current) {
        window.setTimeout(() => {
          const allChunks = [...preRoll, ...preRollChunksRef.current.slice(-5)];
          const blob = new Blob(allChunks, { type: 'video/webm' });
          const blobUrl = URL.createObjectURL(blob);
          addViolationClip({
            id: `clip_live_${Date.now()}`,
            userId: prefsRef.current.userId,
            title: 'Live Monitor Auto-Capture',
            startTimeSec: 0,
            endTimeSec: 10,
            durationSec: 10,
            peakNeckDeg: Number(peakNeck.toFixed(1)),
            peakShoulderDeg: Number(Math.abs(peakShoulder).toFixed(1)),
            zScore: zVal,
            blobUrl,
            thumbnailDataUrl: fallbackCanvas?.toDataURL('image/png'),
            createdAt: new Date().toISOString(),
            source: 'live',
          });
          clipCapturingRef.current = false;
          showNotice(tRef.current('live.noticeAutoClipLive'));
        }, 4500);
        return;
      }

      if (
        fallbackCanvas &&
        typeof (fallbackCanvas as any).captureStream === 'function' &&
        typeof MediaRecorder !== 'undefined'
      ) {
        try {
          const stream = (fallbackCanvas as any).captureStream(15);
          const mr = new MediaRecorder(stream, { mimeType: 'video/webm' });
          const chunks: Blob[] = [];
          mr.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };
          mr.onstop = () => {
            const blob = new Blob(chunks, { type: 'video/webm' });
            const blobUrl = URL.createObjectURL(blob);
            addViolationClip({
              id: `clip_sim_${Date.now()}`,
              userId: prefsRef.current.userId,
              title: 'Auto-Clipped Deviation Segment',
              startTimeSec: 0,
              endTimeSec: 10,
              durationSec: 10,
              peakNeckDeg: Number(peakNeck.toFixed(1)),
              peakShoulderDeg: Number(Math.abs(peakShoulder).toFixed(1)),
              zScore: zVal,
              blobUrl,
              thumbnailDataUrl: fallbackCanvas.toDataURL('image/png'),
              createdAt: new Date().toISOString(),
              source: 'live',
            });
            clipCapturingRef.current = false;
            showNotice(tRef.current('live.noticeAutoClipSim'));
          };
          mr.start();
          window.setTimeout(() => {
            if (mr.state !== 'inactive') mr.stop();
          }, 2500);
          return;
        } catch {
          // ignore
        }
      }
      clipCapturingRef.current = false;
    },
    [addViolationClip, showNotice]
  );

  // Explicitly stop hardware camera stream ONLY when user clicks Stop / Pause Monitoring
  const stopCamera = useCallback(
    (opts?: { persistOff?: boolean }) => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      mediaRecorderRef.current = null;
      preRollChunksRef.current = [];

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      setMediaStream(null);
      if (persistentVideoRef.current) {
        persistentVideoRef.current.srcObject = null;
      }
      latestLandmarksRef.current = null;
      hasLiveCameraPoseRef.current = false;
      engineRef.current.resetFilterState();
      faceSamplesRef.current = [];
      latestFaceSigRef.current = null;
      faceMatchStreakRef.current = { userId: '', count: 0 };
      unknownFaceStreakRef.current = 0;
      dismissedMatchUserIdRef.current = null;
      stayOnCurrentDismissedRef.current = false;
      liveFaceDetectedRef.current = false;
      setLiveFaceDetected(false);
      setMatchedOtherBanner(null);
      setNewFacePromptOpen(false);
      setCameraActive(false);

      if (opts?.persistOff !== false) {
        const cur = prefsRef.current;
        if (cur.cameraWasEnabled) {
          updatePrefs({ ...cur, cameraWasEnabled: false });
        }
      }
    },
    [updatePrefs]
  );

  const startCamera = useCallback(
    async (opts?: { silentOnBlock?: boolean }): Promise<boolean> => {
      if (cameraActiveRef.current && streamRef.current) return true;
      setCameraLoading(true);
      setCameraError(null);
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error(tRef.current('live.webcamApiMissing'));
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 600 } },
          audio: false,
        });
        streamRef.current = stream;
        setMediaStream(stream);

        if (persistentVideoRef.current) {
          persistentVideoRef.current.srcObject = stream;
          await persistentVideoRef.current.play();
        }

        const [lm, faceLm] = await Promise.all([
          getPoseLandmarker(),
          getFaceLandmarker().catch(() => null),
        ]);
        landmarkerRef.current = lm;
        faceLandmarkerRef.current = faceLm;
        engineRef.current.resetFilterState();
        cameraStartedAtRef.current = Date.now();

        if (typeof MediaRecorder !== 'undefined') {
          try {
            const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
              ? 'video/webm;codecs=vp8'
              : 'video/webm';
            const mr = new MediaRecorder(stream, { mimeType: mime });
            preRollChunksRef.current = [];
            mr.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) {
                preRollChunksRef.current.push(ev.data);
                if (preRollChunksRef.current.length > 5 && !clipCapturingRef.current) {
                  preRollChunksRef.current.shift();
                }
              }
            };
            mr.start(1000);
            mediaRecorderRef.current = mr;
          } catch {
            // Optional pre-roll recorder fallback
          }
        }

        setCameraActive(true);
        setNeedsCameraResumePrompt(false);
        const cur = prefsRef.current;
        if (!cur.cameraWasEnabled || !cur.backgroundGuardian) {
          updatePrefs({ ...cur, cameraWasEnabled: true, backgroundGuardian: true });
        }
        return true;
      } catch {
        if (opts?.silentOnBlock) {
          setNeedsCameraResumePrompt(true);
        } else {
          setCameraError(tRef.current('live.cameraUnavailable'));
        }
        stopCamera({ persistOff: false });
        return false;
      } finally {
        setCameraLoading(false);
      }
    },
    [stopCamera, updatePrefs]
  );

  const toggleCamera = useCallback(async () => {
    if (cameraActiveRef.current) {
      stopCamera({ persistOff: true });
    } else {
      await startCamera({ silentOnBlock: false });
    }
  }, [startCamera, stopCamera]);

  // Switch active user strictly isolating all data, resetting transient face/filter buffers
  const switchUser = useCallback(
    (nextUserId: string) => {
      const prevUserId = activeUserIdRef.current;
      if (!nextUserId || nextUserId === prevUserId) return;

      // Block switching to reserved admin profile without an active verified token
      if (nextUserId === ADMIN_PROFILE_ID && !loadAdminSessionToken()) {
        return;
      }

      saveDailyWorkSession(prevUserId, workSessionRef.current);
      postDailyWorkSession(workSessionRef.current).catch(() => {});
      saveLatestTelemetryForUser(prevUserId, telemetryRef.current);
      saveUserPreferences(prevUserId, prefsRef.current);

      // Switching to any standard user profile exits Admin Mode cleanly so user isolation is strict
      if (nextUserId !== ADMIN_PROFILE_ID) {
        saveLastRegularUserId(nextUserId);
        if (prevUserId === ADMIN_PROFILE_ID || loadAdminSessionToken()) {
          logoutAdminSession().catch(() => {});
          clearAdminSessionToken();
          setAdminSessionToken(null);
        }
      }

      const targetProfile =
        nextUserId === ADMIN_PROFILE_ID
          ? ADMIN_ACCOUNT_PROFILE
          : profilesRef.current.find((p) => p.userId === nextUserId);
      saveActiveUserId(nextUserId);
      activeUserIdRef.current = nextUserId;
      setActiveUserId(nextUserId);

      const loadedPrefs = {
        ...loadUserPreferences(nextUserId, targetProfile),
        language: langRef.current,
      };
      prefsRef.current = loadedPrefs;
      setPrefs(loadedPrefs);

      engineRef.current.resetFilterState();
      engineRef.current.setBaseline(loadedPrefs.personalBaseline);
      wasDeviatedRef.current = false;
      deviatedStreakRef.current = 0;
      lastAutoCaptureAtRef.current = 0;
      lastBackendPushAtRef.current = 0;
      lastDeviationActivityAtRef.current = 0;
      faceMatchStreakRef.current = { userId: '', count: 0 };
      unknownFaceStreakRef.current = 0;
      dismissedMatchUserIdRef.current = null;
      stayOnCurrentDismissedRef.current = false;
      setMatchedOtherBanner(null);
      setNewFacePromptOpen(false);

      const loadedSession = loadDailyWorkSession(nextUserId, getLocalDateKey());
      workSessionRef.current = loadedSession;
      setWorkSession(loadedSession);
      setLocalScreenshots(loadUserScreenshots(nextUserId));
      setBiometricLogs(loadUserBiometricLogs(nextUserId));
      setActivityLogs(loadUserActivityLogs(nextUserId));
      lastBiometricLogAtRef.current = 0;
      lastLoggedFsmRef.current = '';
      lastLoggedStatusRef.current = '';

      applyDynamicTelemetry(loadLatestTelemetryForUser(nextUserId), {
        userIdOverride: nextUserId,
      });

      logUserActivity(
        'profile_switched',
        `Switched workspace to ${targetProfile?.displayName || nextUserId}`,
        `From ${prevUserId} → ${nextUserId}`,
        nextUserId
      );
    },
    [applyDynamicTelemetry, logUserActivity]
  );

  const unlockAdminMode = useCallback(
    async (pin: string): Promise<{ ok: boolean; message?: string }> => {
      const result = await authenticateAdminPin(pin);
      if (!result.ok || !result.token) {
        return { ok: false, message: result.message || 'Invalid administrator PIN.' };
      }

      const prevUserId = activeUserIdRef.current;
      if (prevUserId && prevUserId !== ADMIN_PROFILE_ID) {
        saveLastRegularUserId(prevUserId);
      }

      const adminProf: UserAccountProfile = {
        ...(result.adminProfile || ADMIN_ACCOUNT_PROFILE),
        role: 'admin',
      };

      setAdminSessionToken(result.token);
      setProfiles((prev) =>
        prev.some((p) => p.userId === ADMIN_PROFILE_ID)
          ? prev.map((p) => (p.userId === ADMIN_PROFILE_ID ? adminProf : p))
          : [...prev, adminProf]
      );

      saveDailyWorkSession(prevUserId, workSessionRef.current);
      postDailyWorkSession(workSessionRef.current).catch(() => {});
      saveLatestTelemetryForUser(prevUserId, telemetryRef.current);
      saveUserPreferences(prevUserId, prefsRef.current);

      saveActiveUserId(ADMIN_PROFILE_ID);
      activeUserIdRef.current = ADMIN_PROFILE_ID;
      setActiveUserId(ADMIN_PROFILE_ID);

      const adminPrefs = {
        ...loadUserPreferences(ADMIN_PROFILE_ID, adminProf),
        language: langRef.current,
      };
      prefsRef.current = adminPrefs;
      setPrefs(adminPrefs);

      const loadedSession = loadDailyWorkSession(ADMIN_PROFILE_ID, getLocalDateKey());
      workSessionRef.current = loadedSession;
      setWorkSession(loadedSession);
      setLocalScreenshots(loadUserScreenshots(ADMIN_PROFILE_ID));
      setBiometricLogs(loadUserBiometricLogs(ADMIN_PROFILE_ID));
      setActivityLogs(loadUserActivityLogs(ADMIN_PROFILE_ID));
      applyDynamicTelemetry(loadLatestTelemetryForUser(ADMIN_PROFILE_ID), {
        userIdOverride: ADMIN_PROFILE_ID,
      });

      logUserActivity(
        'admin_access',
        'Unlocked Administrator Mode (admin_ergo_00)',
        `Initiated from ${prevUserId}`,
        ADMIN_PROFILE_ID
      );

      return { ok: true };
    },
    [applyDynamicTelemetry, logUserActivity]
  );

  const lockAdminMode = useCallback(() => {
    const token = loadAdminSessionToken();
    logoutAdminSession(token).catch(() => {});
    clearAdminSessionToken();
    setAdminSessionToken(null);

    const targetRegular = loadLastRegularUserId();
    logUserActivity(
      'admin_access',
      'Locked Administrator Mode',
      `Returned to ${targetRegular}`,
      ADMIN_PROFILE_ID
    );

    if (activeUserIdRef.current === ADMIN_PROFILE_ID) {
      switchUser(targetRegular);
    }
  }, [logUserActivity, switchUser]);

  const createUser = useCallback(
    async (
      displayName: string,
      email?: string,
      initialFaceSignature?: FaceSignatureDescriptor | null
    ) => {
      let created: UserAccountProfile;
      try {
        created = await createUserProfile({
          displayName,
          email,
          persona: 'students_developers',
          faceSignature: initialFaceSignature ?? undefined,
        });
      } catch {
        const slug = displayName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 20);
        created = {
          userId: `usr_${slug || 'user'}_${Date.now().toString(36).slice(-4)}`,
          displayName,
          email: email || `${slug || 'user'}@ergosense.ai`,
          role: 'user',
          persona: 'students_developers',
          faceSignature: initialFaceSignature ?? null,
          createdAt: new Date().toISOString(),
        };
      }
      created = { ...created, role: 'user' };

      setProfiles((prev) => {
        const next = prev.some((p) => p.userId === created.userId)
          ? prev.map((p) => (p.userId === created.userId ? { ...p, ...created } : p))
          : [...prev, created];
        saveCachedProfiles(next.filter((p) => resolveProfileRole(p) !== 'admin'));
        return next;
      });

      const prevUserId = activeUserIdRef.current;
      saveDailyWorkSession(prevUserId, workSessionRef.current);
      postDailyWorkSession(workSessionRef.current).catch(() => {});
      saveLatestTelemetryForUser(prevUserId, telemetryRef.current);
      saveUserPreferences(prevUserId, prefsRef.current);

      if (loadAdminSessionToken()) {
        logoutAdminSession().catch(() => {});
        clearAdminSessionToken();
        setAdminSessionToken(null);
      }

      saveLastRegularUserId(created.userId);
      saveActiveUserId(created.userId);
      activeUserIdRef.current = created.userId;
      setActiveUserId(created.userId);
      const freshPrefs: UserPreferences = {
        ...loadUserPreferences(created.userId, created),
        faceSignature: initialFaceSignature ?? created.faceSignature ?? null,
        language: langRef.current,
      };
      saveUserPreferences(created.userId, freshPrefs);
      prefsRef.current = freshPrefs;
      setPrefs(freshPrefs);

      engineRef.current.resetFilterState();
      engineRef.current.setBaseline(freshPrefs.personalBaseline);
      const freshSession = loadDailyWorkSession(created.userId, getLocalDateKey());
      workSessionRef.current = freshSession;
      setWorkSession(freshSession);
      setLocalScreenshots([]);
      setBiometricLogs([]);
      setActivityLogs([]);
      lastBiometricLogAtRef.current = 0;
      lastLoggedFsmRef.current = '';
      lastLoggedStatusRef.current = '';
      lastDeviationActivityAtRef.current = 0;
      applyDynamicTelemetry(createDefaultTelemetryForUser(created.userId), {
        userIdOverride: created.userId,
      });

      logUserActivity(
        'profile_created',
        `Created isolated profile for ${created.displayName}`,
        `${created.userId} · role: user`,
        created.userId
      );
    },
    [applyDynamicTelemetry, logUserActivity]
  );

  const updateBaseline = useCallback(
    (personalBaseline: PersonalBaseline) => {
      const cur = prefsRef.current;
      engineRef.current.resetFilterState();
      engineRef.current.setBaseline(personalBaseline);
      updatePrefs({
        ...cur,
        personalBaseline,
        baseline: {
          neckFlexion: personalBaseline.cervicalFlexion.mean,
          shoulderTilt: Number((personalBaseline.shoulderAsymmetry.mean * 100).toFixed(1)),
          torsoLean: personalBaseline.torsoInclination.mean,
          calibratedAt: new Date(personalBaseline.calibratedAt).toISOString(),
        },
      });
      updateUserBaselineOnServer(cur.userId, personalBaseline).catch(() => {});
    },
    [updatePrefs]
  );

  const updateFaceSignature = useCallback(
    (faceSignature: FaceSignatureDescriptor, targetUserId?: string) => {
      const uid = targetUserId || prefsRef.current.userId;
      setProfiles((prev) => {
        const next = prev.map((p) => (p.userId === uid ? { ...p, faceSignature } : p));
        saveCachedProfiles(next);
        return next;
      });
      if (uid === activeUserIdRef.current) {
        updatePrefs({
          ...prefsRef.current,
          faceSignature,
        });
      } else {
        const targetProf = profilesRef.current.find((p) => p.userId === uid);
        const existingPrefs = loadUserPreferences(uid, targetProf);
        saveUserPreferences(uid, { ...existingPrefs, faceSignature });
      }
      updateUserFaceSignatureOnServer(uid, faceSignature).catch(() => {});
    },
    [updatePrefs]
  );

  const calibrateNeutralNow = useCallback((): PersonalBaseline => {
    const rawCap = rawFrameCaptureRef.current;
    const nextBaseline: PersonalBaseline = {
      cervicalFlexion: { mean: 2.0, stdDev: 2.4, minComfortable: 0, maxComfortable: 8.0 },
      torsoInclination: { mean: 1.5, stdDev: 2.0, minComfortable: 0, maxComfortable: 6.0 },
      shoulderAsymmetry: {
        mean: Number((Math.abs(rawCap.rawShoulderTiltDeg) / 90).toFixed(3)),
        stdDev: 0.025,
        minComfortable: 0,
        maxComfortable: 0.07,
      },
      baselineZDepth: Number(rawCap.midShoulderZ.toFixed(3)),
      shoulderPixelWidth: Math.max(100, Math.round(rawCap.shoulderWidthPx)),
      calibratedVideoWidth: rawCap.videoWidth || 800,
      neutralNeckOffsetDeg: Number(rawCap.rawUncalibratedNeckDeg.toFixed(1)),
      neutralShoulderTiltDeg: Number(Math.min(3.5, rawCap.rawShoulderTiltDeg).toFixed(1)),
      neutralTorsoOffsetDeg: Number(rawCap.rawTorsoDeg.toFixed(1)),
      calibratedAt: Date.now(),
      isCalibrated: true,
      phaseACompleted: true,
      phaseBCompleted: true,
    };
    updateBaseline(nextBaseline);
    if (cameraActiveRef.current && latestFaceSigRef.current) {
      updateFaceSignature(latestFaceSigRef.current, prefsRef.current.userId);
    }
    logUserActivity(
      'calibration_completed',
      'Neutral ergonomic posture calibration completed',
      `Neck offset ${nextBaseline.neutralNeckOffsetDeg ?? 0}° · Shoulder width ${nextBaseline.shoulderPixelWidth}px`,
      prefsRef.current.userId
    );
    showNotice(
      tRef.current('live.noticeCalibratedQuick', {
        name: prefsRef.current.displayName,
        width: nextBaseline.shoulderPixelWidth,
        offset: String(nextBaseline.neutralNeckOffsetDeg ?? 0),
      })
    );
    return nextBaseline;
  }, [logUserActivity, showNotice, updateBaseline, updateFaceSignature]);

  const recordComfortableFeedback = useCallback(
    (neckDeg: number, torsoDeg: number): PersonalBaseline => {
      const updated = engineRef.current.recordComfortableFeedback(neckDeg, torsoDeg);
      updateBaseline(updated);
      logUserActivity(
        'calibration_completed',
        'Adaptive posture baseline updated from user feedback',
        `Neck ${neckDeg.toFixed(1)}° · Torso ${torsoDeg.toFixed(1)}°`,
        prefsRef.current.userId
      );
      showNotice(tRef.current('live.noticeFalseAlert', { name: prefsRef.current.displayName }));
      return updated;
    },
    [logUserActivity, showNotice, updateBaseline]
  );

  const toggleGuardian = useCallback(
    (next: boolean) => {
      const cur = prefsRef.current;
      updatePrefs({ ...cur, backgroundGuardian: next });
      logUserActivity(
        next ? 'guardian_active' : 'guardian_paused',
        next ? '24/7 Background Guardian activated' : '24/7 Background Guardian paused',
        cur.displayName,
        cur.userId
      );
      if (!next && cameraActiveRef.current) {
        stopCamera({ persistOff: true });
      }
    },
    [logUserActivity, stopCamera, updatePrefs]
  );

  const recordBiometricSnapshotNow = useCallback((syncToServer: boolean) => {
    const uid = activeUserIdRef.current;
    const curPrefs = prefsRef.current;
    if (!curPrefs.biometricLogEnabled) return;

    const cur = telemetryRef.current;
    if (cur.userId && cur.userId !== uid) return;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const session = workSessionRef.current;
    const workedMins = Math.round((session.optimalSec + session.moderateSec + session.highRiskSec) / 60);

    const snapshot: LiveTelemetry = {
      ...cur,
      userId: uid,
      activeWorkMinutes: workedMins,
      timestamp: nowIso,
    };

    const entry = telemetryRecordToBiometricEntry(snapshot, uid, resolvedModeRef.current, {
      neckThresholdDeg: curPrefs.neckThresholdDeg,
      shoulderThresholdDeg: curPrefs.shoulderThresholdDeg,
    });
    entry.id = `bio_${uid}_${nowMs}_${Math.random().toString(36).slice(2, 5)}`;

    lastBiometricLogAtRef.current = nowMs;
    lastLoggedFsmRef.current = entry.fsmState;
    lastLoggedStatusRef.current = entry.status;

    setBiometricLogs((prev) => {
      const next = [entry, ...prev.filter((item) => item.userId === uid)].slice(0, 250);
      saveUserBiometricLogs(uid, next);
      return next;
    });

    if (syncToServer) {
      postTelemetryUpdate({
        userId: uid,
        deviceId: snapshot.deviceId,
        persona: curPrefs.persona,
        ergoScore: entry.ergoScore,
        neckFlexion: entry.neckFlexion,
        shoulderTilt: entry.shoulderTilt,
        torsoLean: entry.torsoLean,
        zScore: snapshot.zScore,
        fsmState: entry.fsmState,
        deviceTilt: { pitch: entry.devicePitchDeg, roll: entry.deviceRollDeg },
        ambientLight: snapshot.ambientLight,
        proximity: entry.viewingDistanceCm,
        blinkRate: snapshot.blinkRate,
        fatigueIndex: snapshot.fatigueIndex,
        activeWorkMinutes: workedMins,
        status: entry.status,
        alertMessage: snapshot.alertMessage,
        timestamp: nowIso,
      }).catch(() => {});
    }
  }, []);

  const toggleBiometricLog = useCallback(
    (nextEnabled: boolean) => {
      updatePrefs({
        ...prefsRef.current,
        biometricLogEnabled: nextEnabled,
        biometricLogUserSet: true,
      });
      logUserActivity(
        'biometric_log_toggled',
        nextEnabled ? 'Biometric Posture Log enabled' : 'Biometric Posture Log paused',
        nextEnabled ? '10s interval + posture transitions' : 'Manual logging paused',
        prefsRef.current.userId
      );
      if (nextEnabled) {
        lastBiometricLogAtRef.current = 0;
        recordBiometricSnapshotNow(true);
      }
    },
    [logUserActivity, recordBiometricSnapshotNow, updatePrefs]
  );

  const clearBiometricLogs = useCallback(() => {
    clearUserBiometricLogs(activeUserIdRef.current);
    setBiometricLogs([]);
    lastBiometricLogAtRef.current = 0;
    lastLoggedFsmRef.current = '';
    lastLoggedStatusRef.current = '';
  }, []);

  const requestMotionPermission = useCallback(async () => {
    const tracker = orientationTrackerRef.current;
    if (!tracker) return;
    const ok = await tracker.requestPermissionIfNeeded();
    if (ok) {
      tracker.start((reading) => setDeviceOrientation(reading), 280);
    }
  }, []);

  const changeLanguage = useCallback(
    (language: SupportedLanguage) => {
      setLang(language);
      updatePrefs({ ...prefsRef.current, language });
    },
    [setLang, updatePrefs]
  );

  const toggleVoiceAlerts = useCallback(() => {
    updatePrefs({
      ...prefsRef.current,
      voiceAlertsEnabled: !prefsRef.current.voiceAlertsEnabled,
    });
  }, [updatePrefs]);

  const deleteScreenshot = useCallback(async (id: string) => {
    const uid = activeUserIdRef.current;
    setLocalScreenshots((prev) => {
      const next = prev.filter((s) => s.id !== id);
      setUserScreenshots(uid, next);
      return next;
    });
    try {
      await deleteScreenshotCapture(id, uid);
    } catch {
      // ignore offline
    }
  }, []);

  const sendTestPayload = useCallback(async () => {
    const payload = TEST_PACKETS[packetIdxRef.current % TEST_PACKETS.length];
    packetIdxRef.current += 1;
    try {
      const updated = await postTelemetryUpdate({
        ...payload,
        userId: activeUserIdRef.current,
        persona: prefsRef.current.persona,
      });
      applyDynamicTelemetry(updated, {
        markActivity: true,
        userIdOverride: activeUserIdRef.current,
      });
    } catch (err) {
      console.warn('Edge packet dispatch fallback:', err);
    }
  }, [applyDynamicTelemetry]);

  // Persistent camera frame evaluation step — invoked by 10 Hz Web Worker HeartbeatClock
  // so tracking NEVER stops across route switches, hidden tabs, or other desktop/mobile apps.
  const processCameraPoseTick = useCallback(() => {
    if (!cameraActiveRef.current) return;
    const video = persistentVideoRef.current;
    if (!video || video.readyState < 2) return;

    const now = Date.now();
    const activeMode = resolvedModeRef.current;
    const minIntervalMs = activeMode === 'mobile' ? 140 : 95;
    if (now - lastPoseProcessAtRef.current < minIntervalMs) return;
    lastPoseProcessAtRef.current = now;

    const nowPerf = performance.now();
    const t0 = nowPerf;
    const detected = detectPoseOnVideoFrame(landmarkerRef.current, video, nowPerf);
    const latencyMs = Math.max(6, Math.round(performance.now() - t0));
    const hasPose = Boolean(detected && detected.length >= 25);
    hasLiveCameraPoseRef.current = hasPose;
    if (hasPose && detected) {
      latestLandmarksRef.current = detected;
    }

    const activePrefs = prefsRef.current;

    // Local geometric face analysis (~2.4 Hz)
    if (now - lastFaceCheckTsRef.current >= 420) {
      lastFaceCheckTsRef.current = now;
      const faceMeshPts = detectFaceOnVideoFrame(faceLandmarkerRef.current, video, nowPerf);
      const rawSig = faceMeshPts
        ? extractFaceSignatureFromFaceMesh(faceMeshPts, 1)
        : hasPose && detected
        ? extractFaceSignatureFromPoseLandmarks(detected, 1)
        : null;

      if (rawSig) {
        if (!liveFaceDetectedRef.current) {
          liveFaceDetectedRef.current = true;
          setLiveFaceDetected(true);
        }
        const compatiblePrev = faceSamplesRef.current.filter((s) => s.source === rawSig.source);
        faceSamplesRef.current = [...compatiblePrev.slice(-4), rawSig];
        const averagedSig = averageFaceSignatures(faceSamplesRef.current) || rawSig;
        latestFaceSigRef.current = averagedSig;

        const match = matchFaceToProfiles(averagedSig, profilesRef.current, activePrefs.userId);
        if (match.status === 'matched-active') {
          faceMatchStreakRef.current = { userId: activePrefs.userId, count: 0 };
          unknownFaceStreakRef.current = 0;
          setMatchedOtherBanner(null);
          setNewFacePromptOpen(false);
        } else if (match.status === 'matched-other' && match.matchedProfile) {
          unknownFaceStreakRef.current = 0;
          setNewFacePromptOpen(false);
          const candidate = match.matchedProfile;
          if (faceMatchStreakRef.current.userId === candidate.userId) {
            faceMatchStreakRef.current.count += 1;
          } else {
            faceMatchStreakRef.current = { userId: candidate.userId, count: 1 };
          }
          if (faceMatchStreakRef.current.count >= 4) {
            if (activePrefs.autoSwitchOnFaceMatch && now - lastAutoSwitchAtRef.current > 10_000) {
              lastAutoSwitchAtRef.current = now;
              switchUser(candidate.userId);
              showNotice(
                tRef.current('face.noticeAutoSwitched', {
                  name: candidate.displayName,
                  id: candidate.userId,
                })
              );
            } else if (dismissedMatchUserIdRef.current !== candidate.userId) {
              setMatchedOtherBanner({
                userId: candidate.userId,
                displayName: candidate.displayName,
                similarity: match.similarity,
              });
            }
          }
        } else if (match.status === 'unrecognized') {
          faceMatchStreakRef.current = { userId: '', count: 0 };
          setMatchedOtherBanner(null);
          unknownFaceStreakRef.current += 1;
          if (unknownFaceStreakRef.current >= 4 && !stayOnCurrentDismissedRef.current) {
            setNewFacePromptOpen(true);
          }
        }
      } else if (liveFaceDetectedRef.current && !hasPose) {
        liveFaceDetectedRef.current = false;
        setLiveFaceDetected(false);
      }
    }

    if (!hasPose || !detected) return;

    const orient = deviceOrientationRef.current;
    const curTelemetry = telemetryRef.current;
    const livePitch = orient.hasHardwareSensor ? orient.pitchDeg : curTelemetry.deviceTilt.pitch;
    const liveRoll = orient.hasHardwareSensor ? orient.rollDeg : 0;
    const w = video.videoWidth || 800;
    const h = video.videoHeight || 500;

    const metrics = engineRef.current.processFrame(detected, now, w, livePitch, 0, {
      neckThresholdDeg: activePrefs.neckThresholdDeg,
      shoulderThresholdDeg: activePrefs.shoulderThresholdDeg,
      mode: activeMode,
      deviceRollDeg: liveRoll,
      videoHeight: h,
      autoAnchorUncalibrated: true,
    });

    rawFrameCaptureRef.current = {
      rawUncalibratedNeckDeg: metrics.rawUncalibratedNeckDeg,
      rawShoulderTiltDeg: metrics.rawShoulderTiltDeg,
      rawTorsoDeg: metrics.rawTorsoDeg,
      shoulderWidthPx: metrics.shoulderWidthPx,
      midShoulderZ: metrics.midShoulderZ,
      videoWidth: w,
    };

    const correction = getPostureCorrectionGuidance({
      neckFlexionDeg: metrics.cervicalAngleDeg,
      shoulderTiltDeg: metrics.shoulderTiltDeg,
      torsoInclinationDeg: metrics.torsoInclinationDeg,
      viewingDistanceCm: metrics.viewingDistanceCm,
      neckThresholdDeg: activePrefs.neckThresholdDeg,
      shoulderThresholdDeg: activePrefs.shoulderThresholdDeg,
      mode: activeMode,
    });

    const evalScore = computeLiveErgoScore({
      neckFlexion: metrics.cervicalAngleDeg,
      shoulderTilt: metrics.shoulderTiltDeg,
      torsoLean: metrics.torsoInclinationDeg,
      viewingDistanceCm: metrics.viewingDistanceCm,
      blinkRate: curTelemetry.blinkRate,
      fatigueIndex: curTelemetry.fatigueIndex,
      activeWorkMinutes: curTelemetry.activeWorkMinutes,
      fsmState: metrics.state,
      neckThresholdDeg: activePrefs.neckThresholdDeg,
      shoulderThresholdDeg: activePrefs.shoulderThresholdDeg,
      mode: activeMode,
    });

    const nextTelemetry: LiveTelemetry = {
      ...curTelemetry,
      userId: activePrefs.userId,
      ergoScore: evalScore.ergoScore,
      neckFlexion: Number(metrics.cervicalAngleDeg.toFixed(1)),
      shoulderTilt: Number(metrics.shoulderTiltDeg.toFixed(1)),
      torsoLean: Number(metrics.torsoInclinationDeg.toFixed(1)),
      proximity: Math.round(metrics.viewingDistanceCm),
      zScore: metrics.zScore,
      fsmState: metrics.state,
      thetaCvDeg: metrics.rawCvCervicalDeg,
      latencyMs,
      deviationRatio: metrics.deviationRatio,
      hipsVisible: metrics.hipsVisible,
      alertMessage: correction.hasIssue ? correction.guidance : '',
      deviceTilt: {
        pitch: Math.round(livePitch),
        roll: Math.round(orient.hasHardwareSensor ? liveRoll : metrics.shoulderTiltDeg),
      },
      status: evalScore.status,
      timestamp: new Date().toISOString(),
    };

    applyDynamicTelemetry(nextTelemetry, {
      markActivity: true,
      userIdOverride: activePrefs.userId,
    });

    if (now - lastBackendPushAtRef.current >= 4000) {
      lastBackendPushAtRef.current = now;
      postTelemetryUpdate(nextTelemetry).catch(() => {});
    }

    // Automatic dated screenshot capture on uneven posture (works across all sections & background apps)
    const canCaptureAfterStart = now - cameraStartedAtRef.current >= 1500;
    if (correction.hasIssue && canCaptureAfterStart) {
      deviatedStreakRef.current += 1;
      const enteredDeviation = !wasDeviatedRef.current && deviatedStreakRef.current >= 2;
      const cooldownElapsed = now - lastAutoCaptureAtRef.current >= 15_000;
      if (
        (enteredDeviation || (wasDeviatedRef.current && cooldownElapsed)) &&
        deviatedStreakRef.current >= 2
      ) {
        lastAutoCaptureAtRef.current = now;
        wasDeviatedRef.current = true;
        captureStampedFromSource({
          neckFlexion: metrics.cervicalAngleDeg,
          shoulderTilt: metrics.shoulderTiltDeg,
          torsoLean: metrics.torsoInclinationDeg,
          viewingDistanceCm: metrics.viewingDistanceCm,
          ergoScore: evalScore.ergoScore,
          correction,
          source: 'auto',
        });
        showNotice(
          tRef.current('live.noticeAutoShot', {
            issue: translatePostureIssueType(correction.issueType, langRef.current),
            name: activePrefs.displayName,
          })
        );
      }
    } else {
      deviatedStreakRef.current = 0;
      wasDeviatedRef.current = false;
    }

    if (metrics.state === 'SUSTAINED_DEVIATION') {
      triggerAutoViolationClip(metrics.cervicalAngleDeg, metrics.shoulderTiltDeg, metrics.zScore);
    }
  }, [applyDynamicTelemetry, captureStampedFromSource, showNotice, switchUser, triggerAutoViolationClip]);

  // 15s screenshot cooldown display timer
  useEffect(() => {
    const id = window.setInterval(() => {
      const elapsed = Date.now() - lastAutoCaptureAtRef.current;
      if (lastAutoCaptureAtRef.current > 0 && elapsed < 15000) {
        setCooldownSecondsLeft(Math.ceil((15000 - elapsed) / 1000));
      } else {
        setCooldownSecondsLeft(0);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  // Screen Wake Lock (keeps mobile screens and background tracking awake when 24/7 Guardian is active)
  useEffect(() => {
    let cancelled = false;
    const acquireWakeLock = async () => {
      if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
      if (!prefs.backgroundGuardian) return;
      if (document.visibilityState !== 'visible') return;
      try {
        const sentinel = await (navigator as any).wakeLock.request('screen');
        if (cancelled) {
          sentinel.release().catch(() => {});
          return;
        }
        wakeLockSentinelRef.current = sentinel;
        setWakeLockActive(true);
        sentinel.addEventListener('release', () => {
          setWakeLockActive(false);
        });
      } catch {
        setWakeLockActive(false);
      }
    };

    if (prefs.backgroundGuardian) {
      acquireWakeLock();
    } else if (wakeLockSentinelRef.current) {
      wakeLockSentinelRef.current.release().catch(() => {});
      wakeLockSentinelRef.current = null;
      setWakeLockActive(false);
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && prefsRef.current.backgroundGuardian) {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (wakeLockSentinelRef.current) {
        wakeLockSentinelRef.current.release().catch(() => {});
        wakeLockSentinelRef.current = null;
      }
      setWakeLockActive(false);
    };
  }, [prefs.backgroundGuardian, cameraActive]);

  // Auto-Start / Auto-Resume on Launch (mobile & laptop startup)
  useEffect(() => {
    const initialPrefs = prefsRef.current;
    if (initialPrefs.autoStartOnLaunch === false) return;

    if (!initialPrefs.backgroundGuardian) {
      updatePrefs({ ...initialPrefs, backgroundGuardian: true });
    }

    const attemptAutoResumeCamera = async () => {
      if (!initialPrefs.cameraWasEnabled) return;
      try {
        if (navigator.permissions?.query) {
          const perm = await navigator.permissions.query({ name: 'camera' as PermissionName });
          if (perm.state === 'granted') {
            await startCamera({ silentOnBlock: true });
            return;
          }
        }
      } catch {
        // Fallback when Permissions API does not support 'camera'
      }
      setNeedsCameraResumePrompt(true);
    };

    logUserActivity(
      'session_start',
      `Monitoring session initialized for ${initialPrefs.displayName}`,
      initialPrefs.backgroundGuardian ? '24/7 Background Guardian active' : 'Manual tracking mode',
      initialPrefs.userId
    );

    attemptAutoResumeCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // BroadcastChannel for live cross-window Pop Screen sync & commands
  useEffect(() => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(HUD_BROADCAST_CHANNEL);
    broadcastChannelRef.current = ch;

    ch.onmessage = (ev: MessageEvent<BroadcastHudCommand>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'HUD_CMD_CALIBRATE') {
        calibrateNeutralNow();
      } else if (msg.type === 'HUD_CMD_RESET_2MIN') {
        setGlobalResetModalOpen(true);
      } else if (msg.type === 'HUD_CMD_TOGGLE_GUARDIAN') {
        toggleGuardian(msg.next);
      }
    };

    return () => {
      ch.close();
      broadcastChannelRef.current = null;
    };
  }, [calibrateNeutralNow, toggleGuardian]);

  // Track user interaction, visibility, and Auto-Pop mini-HUD on app/tab switch
  useEffect(() => {
    const markActive = () => {
      lastActivityAtRef.current = Date.now();
    };
    const handleVisibility = () => {
      const visible = document.visibilityState === 'visible';
      isTabVisibleRef.current = visible;
      if (visible) {
        lastActivityAtRef.current = Date.now();
      } else if (prefsRef.current.backgroundGuardian && prefsRef.current.autoPopOnTabSwitch !== false) {
        // Ensure floating Pop Screen mini-HUD is ready when switching apps/tabs
        if (!pipWindowRef.current || pipWindowRef.current.closed) {
          setInAppPiPOpen(true);
        }
      }
    };

    const events: (keyof WindowEventMap)[] = [
      'pointerdown',
      'pointermove',
      'keydown',
      'touchstart',
      'scroll',
    ];
    events.forEach((evt) => window.addEventListener(evt, markActive, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, markActive));
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    const updateMode = () => {
      setResolvedMode(resolveErgonomicMode(prefs.ergonomicMode));
    };
    updateMode();
    window.addEventListener('resize', updateMode);
    return () => window.removeEventListener('resize', updateMode);
  }, [prefs.ergonomicMode]);

  // DeviceOrientation IMU sensor listener
  useEffect(() => {
    const tracker = new DeviceOrientationTracker();
    orientationTrackerRef.current = tracker;
    tracker.start((reading) => {
      setDeviceOrientation(reading);
    }, 280);
    return () => {
      tracker.stop();
      orientationTrackerRef.current = null;
    };
  }, []);

  // Load user profiles & fleet stations on mount
  useEffect(() => {
    fetchUserProfiles()
      .then((serverProfiles) => {
        if (serverProfiles && serverProfiles.length > 0) {
          setProfiles((prev) => {
            const mergedMap = new Map<string, UserAccountProfile>();
            prev.forEach((p) => mergedMap.set(p.userId, p));
            serverProfiles.forEach((p) => mergedMap.set(p.userId, p));
            const merged = Array.from(mergedMap.values());
            saveCachedProfiles(merged);
            return merged;
          });
          const activeProf = serverProfiles.find((p) => p.userId === activeUserIdRef.current);
          if (activeProf) {
            const cur = prefsRef.current;
            const nextBaseline =
              activeProf.baseline && !cur.personalBaseline.isCalibrated
                ? { ...cur.personalBaseline, ...activeProf.baseline }
                : cur.personalBaseline;
            const nextFace = cur.faceSignature ?? activeProf.faceSignature ?? null;
            if (
              (activeProf.baseline && !cur.personalBaseline.isCalibrated) ||
              (!cur.faceSignature && activeProf.faceSignature)
            ) {
              updatePrefs({
                ...cur,
                personalBaseline: nextBaseline,
                faceSignature: nextFace,
              });
            }
          }
        }
      })
      .catch(() => {});

    fetchFleetStations()
      .then((rows) => setFleetStations(rows))
      .catch(() => {});
  }, [updatePrefs]);

  // Per-user telemetry channel subscription + work session, biometric logs, & screenshots hydration
  useEffect(() => {
    const uid = activeUserId;
    const todayKey = getLocalDateKey();

    fetchDailyWorkSession(uid, todayKey)
      .then((res) => {
        if (activeUserIdRef.current !== uid || !res?.today) return;
        setWorkSession((prev) => {
          const base =
            prev.userId === uid && prev.dateKey === todayKey
              ? prev
              : loadDailyWorkSession(uid, todayKey);
          const merged = mergeDailyWorkSessions(base, res.today);
          saveDailyWorkSession(uid, merged);
          return merged;
        });
      })
      .catch(() => {});

    fetchTelemetryHistory(7, uid)
      .then((res) => {
        if (activeUserIdRef.current !== uid) return;
        if (res?.latest) {
          applyDynamicTelemetry(res.latest, { userIdOverride: uid });
        }
        const historyRecords = Array.isArray(res?.records) ? res.records : [];
        if (historyRecords.length > 0) {
          const curPrefs = prefsRef.current;
          setBiometricLogs((prev) => {
            const localSeed = prev.some((e) => e.userId === uid)
              ? prev
              : loadUserBiometricLogs(uid);
            const merged = mergeBiometricLogEntries(
              uid,
              localSeed,
              historyRecords,
              resolvedModeRef.current,
              {
                neckThresholdDeg: curPrefs.neckThresholdDeg,
                shoulderThresholdDeg: curPrefs.shoulderThresholdDeg,
              }
            );
            saveUserBiometricLogs(uid, merged);
            return merged;
          });
        }
      })
      .catch(() => {});

    fetchUserScreenshots(uid)
      .then((serverShots) => {
        if (activeUserIdRef.current !== uid) return;
        const localShots = loadUserScreenshots(uid);
        const byId = new Map<string, PostureScreenshotRecord>();
        localShots.forEach((s) => {
          if (s.userId === uid) byId.set(s.id, s);
        });
        serverShots.forEach((s) => {
          if (s.userId === uid) byId.set(s.id, s);
        });
        const merged = Array.from(byId.values()).sort(
          (a, b) => new Date(b.capturedAtIso).getTime() - new Date(a.capturedAtIso).getTime()
        );
        setLocalScreenshots(merged);
        setUserScreenshots(uid, merged);
      })
      .catch(() => {});

    fetchUserActivityLogs(uid)
      .then((mergedActs) => {
        if (activeUserIdRef.current !== uid) return;
        setActivityLogs(mergedActs);
      })
      .catch(() => {});

    const unsubscribe = subscribeToErgoSenseChannel(
      uid,
      (incoming) => {
        if (activeUserIdRef.current === uid && (!incoming.userId || incoming.userId === uid)) {
          applyDynamicTelemetry(incoming, { markActivity: true, userIdOverride: uid });
        }
      },
      (status) => setConnectionStatus(status),
      (station) => {
        setFleetStations((prev) => {
          const exists = prev.some((s) => s.deskId === station.deskId);
          return exists
            ? prev.map((s) => (s.deskId === station.deskId ? station : s))
            : [...prev, station];
        });
      },
      (shot) => {
        if (activeUserIdRef.current !== uid || shot.userId !== uid) return;
        setLocalScreenshots((prev) => {
          if (prev.some((p) => p.id === shot.id)) return prev;
          const next = [shot, ...prev];
          setUserScreenshots(uid, next);
          return next;
        });
      },
      (activity) => {
        if (activeUserIdRef.current !== uid || activity.userId !== uid) return;
        setActivityLogs((prev) => {
          const next = mergeUserActivityLogs(uid, [activity], prev);
          saveUserActivityLogs(uid, next);
          return next;
        });
      }
    );

    return () => unsubscribe();
  }, [activeUserId, applyDynamicTelemetry]);

  // Unthrottled 10 Hz Web Worker HeartbeatClock:
  // Drives live camera pose detection (even in background tabs/other apps!), Daily Working Hours,
  // and 10-second periodic Biometric Posture Log recording.
  useEffect(() => {
    if (!prefs.backgroundGuardian && !cameraActive) {
      setWorkTrackingStatus('guardian_off');
      heartbeatRef.current?.stop();
      heartbeatRef.current = null;
      return;
    }

    const clock = new HeartbeatClock();
    heartbeatRef.current = clock;
    let tickCount = 0;

    clock.start(() => {
      tickCount += 1;

      // Run MediaPipe pose inference at ~10 Hz desktop / ~7 Hz mobile even when hidden/backgrounded
      if (cameraActiveRef.current) {
        processCameraPoseTick();
      }

      // 1 Hz working-hours & periodic biometric snapshot cadence
      if (tickCount % 10 !== 0) return;

      const nowMs = Date.now();
      const pauseCheck = shouldPauseWorkTracking({
        guardianEnabled: prefsRef.current.backgroundGuardian,
        isTabVisible: isTabVisibleRef.current,
        lastActivityMs: lastActivityAtRef.current,
        nowMs,
        continuousBackgroundActive:
          prefsRef.current.backgroundGuardian && cameraActiveRef.current,
      });

      setWorkTrackingStatus((prev) => (prev === pauseCheck.reason ? prev : pauseCheck.reason));
      if (pauseCheck.paused) return;

      const uid = activeUserIdRef.current;
      const cur = telemetryRef.current;
      const bucket = resolvePostureWorkBucket(cur.fsmState, cur.status);

      setWorkSession((prev) => {
        const base = prev.userId === uid ? prev : loadDailyWorkSession(uid, getLocalDateKey(nowMs));
        const { session, rolledOverFrom } = incrementDailyWorkSession(
          base,
          bucket,
          1,
          new Date(nowMs)
        );
        if (rolledOverFrom) {
          saveDailyWorkSession(uid, rolledOverFrom);
          postDailyWorkSession(rolledOverFrom).catch(() => {});
        }
        const totalSec = session.optimalSec + session.moderateSec + session.highRiskSec;
        if (totalSec % 5 === 0 || rolledOverFrom) {
          saveDailyWorkSession(uid, session);
        }
        if (totalSec % 30 === 0) {
          postDailyWorkSession(session).catch(() => {});
        }
        return session;
      });

      if (tickCount % 300 === 0) {
        applyDynamicTelemetry(telemetryRef.current, { userIdOverride: uid });
      }

      if (tickCount % 100 === 0 && prefsRef.current.biometricLogEnabled) {
        if (nowMs - lastBiometricLogAtRef.current >= 9500) {
          recordBiometricSnapshotNow(true);
        }
      }
    }, 100);

    return () => {
      clock.stop();
      const latestSession = workSessionRef.current;
      if (latestSession.userId === activeUserId) {
        saveDailyWorkSession(activeUserId, latestSession);
        postDailyWorkSession(latestSession).catch(() => {});
      }
    };
  }, [
    prefs.backgroundGuardian,
    cameraActive,
    activeUserId,
    processCameraPoseTick,
    applyDynamicTelemetry,
    recordBiometricSnapshotNow,
  ]);

  // Keep prefs.language aligned with LanguageContext
  useEffect(() => {
    setPrefs((prev) => (prev.language === lang ? prev : { ...prev, language: lang }));
  }, [lang]);

  // Multilingual Voice Coaching & Chime Alert on SUSTAINED_DEVIATION
  useEffect(() => {
    if (telemetry.fsmState !== 'SUSTAINED_DEVIATION') return;
    if (prefs.quietHoursEnabled) return;

    const now = Date.now();
    if (now - lastVoiceAlertRef.current < 180_000) return;

    lastVoiceAlertRef.current = now;
    if (prefs.voiceAlertsEnabled) {
      const msg = getVoiceAlertText(telemetry.neckFlexion, telemetry.shoulderTilt, lang);
      VoiceAssistant.speak(msg, lang);
    } else {
      VoiceAssistant.playChime('subtle_nudge');
    }
  }, [
    telemetry.fsmState,
    telemetry.neckFlexion,
    telemetry.shoulderTilt,
    prefs.voiceAlertsEnabled,
    prefs.quietHoursEnabled,
    lang,
  ]);

  // Immediately log a real Biometric Posture entry whenever posture state/status shifts (2s debounce)
  useEffect(() => {
    if (!prefs.biometricLogEnabled) return;
    if (telemetry.userId && telemetry.userId !== activeUserId) return;

    const now = Date.now();
    const stateChanged =
      lastLoggedFsmRef.current !== '' &&
      (lastLoggedFsmRef.current !== telemetry.fsmState ||
        lastLoggedStatusRef.current !== telemetry.status);
    const isInitialCapture = lastBiometricLogAtRef.current === 0;

    if (!isInitialCapture && !stateChanged) return;
    if (!isInitialCapture && now - lastBiometricLogAtRef.current < 2000) return;

    recordBiometricSnapshotNow(!isInitialCapture);
  }, [
    prefs.biometricLogEnabled,
    activeUserId,
    telemetry.fsmState,
    telemetry.status,
    telemetry.timestamp,
    resolvedMode,
    recordBiometricSnapshotNow,
  ]);

  // Compute live friendly suggestion & broadcast to Pop Screen PiP window + BroadcastChannel
  const friendlySuggestionKey = getFriendlyPopSuggestionKey({
    neckFlexion: telemetry.neckFlexion,
    shoulderTilt: telemetry.shoulderTilt,
    torsoLean: telemetry.torsoLean,
    viewingDistanceCm: telemetry.proximity,
    fsmState: telemetry.fsmState,
    neckThresholdDeg: prefs.neckThresholdDeg,
    shoulderThresholdDeg: prefs.shoulderThresholdDeg,
    mode: resolvedMode,
  });
  const friendlySuggestionText = t(friendlySuggestionKey);
  const workedLabel = formatWorkedClock(
    workSession,
    t('common.hrsShort'),
    t('common.minsShort'),
    t('common.secondsShort')
  );

  // Sync live data to Document Picture-in-Picture window & BroadcastChannel
  useEffect(() => {
    const statusColorHex =
      telemetry.status === 'optimal'
        ? '#00C49A'
        : telemetry.status === 'severe'
        ? '#F43F5E'
        : '#F59E0B';
    const statusLabel =
      telemetry.status === 'optimal'
        ? t('pip.statusBalanced')
        : telemetry.status === 'severe'
        ? t('pip.statusSlouchAlert')
        : t('pip.statusAdjust');

    if (broadcastChannelRef.current) {
      const payload: BroadcastHudPayload = {
        type: 'HUD_STATE',
        userId: prefs.userId,
        displayName: prefs.displayName,
        ergoScore: telemetry.ergoScore,
        status: telemetry.status,
        neckFlexion: telemetry.neckFlexion,
        shoulderTilt: telemetry.shoulderTilt,
        torsoLean: telemetry.torsoLean,
        proximity: telemetry.proximity,
        fsmState: telemetry.fsmState,
        workedLabel,
        suggestionText: friendlySuggestionText,
        backgroundGuardian: prefs.backgroundGuardian,
        cameraActive,
      };
      try {
        broadcastChannelRef.current.postMessage(payload);
      } catch {
        // ignore
      }
    }

    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed) return;

    const scoreEl = pipWin.document.getElementById('pip-ergoscore');
    const neckEl = pipWin.document.getElementById('pip-neck');
    const shEl = pipWin.document.getElementById('pip-shoulder');
    const proxEl = pipWin.document.getElementById('pip-proximity');
    const workedEl = pipWin.document.getElementById('pip-worked');
    const summaryEl = pipWin.document.getElementById('pip-summary');
    const suggestionEl = pipWin.document.getElementById('pip-suggestion');
    const pauseBtn = pipWin.document.getElementById('pip-pause-btn');

    if (scoreEl) {
      scoreEl.textContent = String(telemetry.ergoScore);
      scoreEl.style.color = statusColorHex;
    }
    if (summaryEl) {
      summaryEl.textContent = statusLabel;
      summaryEl.style.color = statusColorHex;
    }
    if (neckEl) neckEl.textContent = `${telemetry.neckFlexion.toFixed(1)}°`;
    if (shEl) shEl.textContent = `${Math.abs(telemetry.shoulderTilt).toFixed(1)}°`;
    if (proxEl) proxEl.textContent = `${telemetry.proximity.toFixed(0)} cm`;
    if (workedEl) workedEl.textContent = workedLabel;
    if (suggestionEl) suggestionEl.textContent = friendlySuggestionText;
    if (pauseBtn) {
      pauseBtn.textContent = prefs.backgroundGuardian
        ? t('pip.pause247')
        : t('pip.resume247');
    }
  }, [
    telemetry,
    prefs.userId,
    prefs.displayName,
    prefs.backgroundGuardian,
    cameraActive,
    workedLabel,
    friendlySuggestionText,
    t,
  ]);

  // Open user-friendly floating Pop Screen (Document PiP when supported, draggable in-app HUD fallback)
  const openPopScreen = useCallback(async () => {
    const statusColorHex =
      telemetryRef.current.status === 'optimal'
        ? '#00C49A'
        : telemetryRef.current.status === 'severe'
        ? '#F43F5E'
        : '#F59E0B';
    const statusLabel =
      telemetryRef.current.status === 'optimal'
        ? tRef.current('pip.statusBalanced')
        : telemetryRef.current.status === 'severe'
        ? tRef.current('pip.statusSlouchAlert')
        : tRef.current('pip.statusAdjust');

    if (typeof window !== 'undefined' && 'documentPictureInPicture' in window) {
      try {
        const pipWin: Window = await (window as any).documentPictureInPicture.requestWindow({
          width: 370,
          height: 255,
        });
        pipWindowRef.current = pipWin;
        const curT = telemetryRef.current;
        const curP = prefsRef.current;
        const curWorked = formatWorkedClock(
          workSessionRef.current,
          tRef.current('common.hrsShort'),
          tRef.current('common.minsShort'),
          tRef.current('common.secondsShort')
        );
        const curSuggest = tRef.current(
          getFriendlyPopSuggestionKey({
            neckFlexion: curT.neckFlexion,
            shoulderTilt: curT.shoulderTilt,
            torsoLean: curT.torsoLean,
            viewingDistanceCm: curT.proximity,
            fsmState: curT.fsmState,
            neckThresholdDeg: curP.neckThresholdDeg,
            shoulderThresholdDeg: curP.shoulderThresholdDeg,
            mode: resolvedModeRef.current,
          })
        );

        const doc = pipWin.document;
        const container = doc.createElement('div');
        container.style.cssText =
          'background:#0B1120;color:#F8FAFC;font-family:system-ui,-apple-system,sans-serif;height:100vh;box-sizing:border-box;padding:14px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;';

        const headerRow = doc.createElement('div');
        headerRow.style.cssText =
          'display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1E293B;padding-bottom:6px;gap:8px;';
        const titleSpan = doc.createElement('span');
        titleSpan.style.cssText =
          'font-size:11px;font-weight:700;color:#00C49A;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        titleSpan.textContent = `${tRef.current('pip.popScreenTitle')} · ${curP.displayName}`;
        const workedSpan = doc.createElement('span');
        workedSpan.id = 'pip-worked';
        workedSpan.style.cssText =
          'font-size:11px;font-family:monospace;color:#CBD5E1;font-weight:600;white-space:nowrap;';
        workedSpan.textContent = curWorked;
        headerRow.append(titleSpan, workedSpan);

        const metricsRow = doc.createElement('div');
        metricsRow.style.cssText =
          'display:flex;justify-content:space-between;align-items:baseline;gap:8px;';
        const scoreWrap = doc.createElement('div');
        scoreWrap.style.cssText = 'display:flex;align-items:baseline;gap:8px;';
        const scoreSpan = doc.createElement('span');
        scoreSpan.id = 'pip-ergoscore';
        scoreSpan.style.cssText = `font-size:36px;font-weight:800;font-family:monospace;color:${statusColorHex};line-height:1;`;
        scoreSpan.textContent = String(curT.ergoScore);
        const summarySpan = doc.createElement('span');
        summarySpan.id = 'pip-summary';
        summarySpan.style.cssText = `font-size:12px;font-weight:700;color:${statusColorHex};`;
        summarySpan.textContent = statusLabel;
        scoreWrap.append(scoreSpan, summarySpan);

        const anglesWrap = doc.createElement('div');
        anglesWrap.style.cssText =
          'display:flex;gap:10px;font-family:monospace;font-size:11px;color:#E2E8F0;white-space:nowrap;';
        const makeMetricItem = (labelText: string, id: string, valText: string) => {
          const wrap = doc.createElement('span');
          if (labelText) {
            wrap.append(doc.createTextNode(`${labelText} `));
          }
          const strong = doc.createElement('strong');
          strong.id = id;
          strong.textContent = valText;
          wrap.append(strong);
          return wrap;
        };
        anglesWrap.append(
          makeMetricItem(tRef.current('common.neck'), 'pip-neck', `${curT.neckFlexion.toFixed(1)}°`),
          makeMetricItem(
            tRef.current('common.shoulder'),
            'pip-shoulder',
            `${Math.abs(curT.shoulderTilt).toFixed(1)}°`
          ),
          makeMetricItem('', 'pip-proximity', `${curT.proximity.toFixed(0)} cm`)
        );
        metricsRow.append(scoreWrap, anglesWrap);

        const suggestionBox = doc.createElement('div');
        suggestionBox.id = 'pip-suggestion';
        suggestionBox.style.cssText =
          'background:#0F172A;border:1px solid #334155;border-radius:10px;padding:8px 10px;font-size:12px;color:#F1F5F9;font-weight:600;line-height:1.35;';
        suggestionBox.textContent = curSuggest;

        const actionsGrid = doc.createElement('div');
        actionsGrid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;';
        const makeBtn = (id: string, style: string, text: string) => {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.id = id;
          btn.style.cssText = style;
          btn.textContent = text;
          return btn;
        };
        const calibBtn = makeBtn(
          'pip-calib-btn',
          'background:#0F172A;border:1px solid #334155;color:#E2E8F0;border-radius:8px;padding:7px 4px;font-size:11px;font-weight:600;cursor:pointer;',
          tRef.current('pip.btnBalanced')
        );
        const resetBtn = makeBtn(
          'pip-reset-btn',
          'background:#00C49A;border:none;color:#0B1120;border-radius:8px;padding:7px 4px;font-size:11px;font-weight:700;cursor:pointer;',
          tRef.current('pip.btnReset2Min')
        );
        const pauseBtn = makeBtn(
          'pip-pause-btn',
          'background:#0F172A;border:1px solid #334155;color:#F59E0B;border-radius:8px;padding:7px 4px;font-size:11px;font-weight:600;cursor:pointer;',
          curP.backgroundGuardian ? tRef.current('pip.pause247') : tRef.current('pip.resume247')
        );
        actionsGrid.append(calibBtn, resetBtn, pauseBtn);

        container.append(headerRow, metricsRow, suggestionBox, actionsGrid);
        doc.body.style.margin = '0';
        doc.body.replaceChildren(container);

        calibBtn.addEventListener('click', () => {
          calibrateNeutralNow();
        });
        resetBtn.addEventListener('click', () => {
          setGlobalResetModalOpen(true);
          window.focus();
        });
        pauseBtn.addEventListener('click', () => {
          toggleGuardian(!prefsRef.current.backgroundGuardian);
        });
        pipWin.addEventListener('pagehide', () => {
          pipWindowRef.current = null;
        });
        return;
      } catch {
        // Fall through smoothly to draggable in-app mini-HUD
      }
    }

    setInAppPiPOpen((prev) => !prev);
  }, [calibrateNeutralNow, toggleGuardian]);

  // Clean up hardware tracks ONLY when the root application itself unmounts
  useEffect(() => {
    return () => {
      stopCamera({ persistOff: false });
    };
  }, [stopCamera]);

  const activeProfile =
    activeUserId === ADMIN_PROFILE_ID
      ? ADMIN_ACCOUNT_PROFILE
      : profiles.find((p) => p.userId === activeUserId) || null;
  const isAdmin = isAdminSessionActive(activeProfile, adminSessionToken);
  const activeRole: UserRole = isAdmin ? 'admin' : 'user';

  const activeUserClips = violationClips.filter((c) => !c.userId || c.userId === activeUserId);
  const activeUserBiometricLogs = biometricLogs.filter((b) => b.userId === activeUserId);
  const activeUserActivities = activityLogs.filter((a) => a.userId === activeUserId);
  const workDistribution: WorkDistribution = {
    optimalMins: workSession.optimalMins,
    moderateMins: workSession.moderateMins,
    highRiskMins: workSession.highRiskMins,
    optimalSec: workSession.optimalSec,
    moderateSec: workSession.moderateSec,
    highRiskSec: workSession.highRiskSec,
    dateKey: workSession.dateKey,
    updatedAt: workSession.updatedAt,
  };

  return (
    <ErgoMonitorContext.Provider
      value={{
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
        workSession,
        workDistribution,
        workTrackingStatus,
        userScreenshots,
        biometricLogs: activeUserBiometricLogs,
        activityLogs: activeUserActivities,
        violationClips: activeUserClips,
        fleetStations,
        setFleetStations,
        cameraActive,
        cameraLoading,
        cameraError,
        needsCameraResumePrompt,
        dismissCameraResumePrompt: () => setNeedsCameraResumePrompt(false),
        wakeLockActive,
        mediaStream,
        persistentVideoRef,
        latestLandmarksRef,
        hasLiveCameraPoseRef,
        rawFrameCaptureRef,
        engineRef,
        cooldownSecondsLeft,
        lastAutoCaptureAtRef,
        liveFaceDetected,
        latestFaceSigRef,
        matchedOtherBanner,
        dismissMatchedOther: (uid: string) => {
          dismissedMatchUserIdRef.current = uid;
          setMatchedOtherBanner(null);
        },
        newFacePromptOpen,
        dismissNewFacePrompt: () => {
          stayOnCurrentDismissedRef.current = true;
          setNewFacePromptOpen(false);
        },
        inAppPiPOpen,
        setInAppPiPOpen,
        openPopScreen,
        globalResetModalOpen,
        startGlobalTwoMinReset: () => setGlobalResetModalOpen(true),
        closeGlobalResetModal: () => setGlobalResetModalOpen(false),
        globalNotice,
        clearGlobalNotice: () => setGlobalNotice(null),
        startCamera,
        stopCamera,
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
        recordComfortableFeedback,
        updateFaceSignature,
        captureScreenshot,
        captureStampedFromSource,
        deleteScreenshot,
        addViolationClip,
        triggerAutoViolationClip,
        sendTestPayload,
        unlockAdminMode,
        lockAdminMode,
        logUserActivity,
        clearUserActivities,
      }}
    >
      {/* Hidden persistent video element keeps webcam & MediaPipe alive across ALL section switches */}
      <video
        ref={persistentVideoRef}
        playsInline
        muted
        aria-hidden="true"
        className="fixed -left-[9999px] top-0 w-1 h-1 opacity-0 pointer-events-none"
      />
      {children}
    </ErgoMonitorContext.Provider>
  );
};

export function useErgoMonitor(): ErgoMonitorContextValue {
  const ctx = useContext(ErgoMonitorContext);
  if (!ctx) {
    throw new Error('useErgoMonitor must be used within ErgoMonitorProvider');
  }
  return ctx;
}
