import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Crosshair,
  EyeOff,
  FileText,
  Film,
  Ghost,
  Sliders,
  ThumbsUp,
  UserCheck,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import {
  BiometricLogEntry,
  DeviceErgonomicMode,
  LiveTelemetry,
  PostureScreenshotRecord,
  UserAccountProfile,
  UserPreferences,
  ViolationClip,
  postTelemetryUpdate,
} from '../../services/telemetryClient.ts';
import {
  PostureCorrectionAnalysis,
  computeCompositeErgoScore,
  generateSimulatedLandmarks,
  getErgonomicDistanceTargets,
  getPostureCorrectionGuidance,
} from '../../lib/movement-engine.ts';
import { DeviceOrientationReading } from '../../lib/sensor-bridge.ts';
import {
  FaceSignatureDescriptor,
  PersonalBaseline,
  ResolvedErgonomicMode,
} from '../../types/ergosense.ts';
import { useErgoMonitor } from '../../context/ErgoMonitorContext.tsx';
import { useLanguage } from '../../i18n/LanguageContext.tsx';
import {
  getLocalizedPostureCorrectionGuidance,
  translateFsmState,
  translatePostureIssueType,
  translateStoredGuidanceText,
} from '../../i18n/translations.ts';
import { AppRoutePath } from '../../components/DashboardShell.tsx';
import { BiometricLogPanel } from '../../components/BiometricLogPanel.tsx';

interface LiveMonitorPageProps {
  telemetry: LiveTelemetry;
  prefs: UserPreferences;
  profiles: UserAccountProfile[];
  resolvedMode: ResolvedErgonomicMode;
  deviceOrientation: DeviceOrientationReading;
  userScreenshots: PostureScreenshotRecord[];
  biometricLogs: BiometricLogEntry[];
  onLocalTelemetry: (next: LiveTelemetry) => void;
  onUpdateBaseline: (baseline: PersonalBaseline) => void;
  onUpdateFaceSignature: (faceSignature: FaceSignatureDescriptor, targetUserId?: string) => void;
  onUpdatePrefs: (next: UserPreferences) => void;
  onToggleBiometricLog: (next: boolean) => void;
  onClearBiometricLogs: () => void;
  onRequestMotionPermission: () => Promise<void> | void;
  onSwitchUser: (userId: string) => void;
  onCreateUser: (
    displayName: string,
    email?: string,
    initialFaceSignature?: FaceSignatureDescriptor | null
  ) => Promise<void> | void;
  onAddViolationClip: (clip: ViolationClip) => void;
  onCaptureScreenshot: (
    payload: Omit<PostureScreenshotRecord, 'id' | 'timestamp'>
  ) => Promise<void> | void;
  onNavigate: (path: AppRoutePath) => void;
}

export const LiveMonitorPage: React.FC<LiveMonitorPageProps> = ({
  telemetry,
  prefs,
  resolvedMode,
  deviceOrientation,
  userScreenshots,
  biometricLogs,
  onLocalTelemetry,
  onUpdateBaseline,
  onUpdateFaceSignature,
  onUpdatePrefs,
  onToggleBiometricLog,
  onClearBiometricLogs,
  onRequestMotionPermission,
  onSwitchUser,
  onCreateUser,
  onNavigate,
}) => {
  const { lang, t } = useLanguage();
  const langRef = useRef(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  // Persistent 24/7 camera stream, pose engine, landmarks, and face state owned at app root
  const {
    cameraActive,
    cameraLoading,
    cameraError,
    mediaStream,
    latestLandmarksRef,
    rawFrameCaptureRef,
    engineRef,
    cooldownSecondsLeft,
    lastAutoCaptureAtRef,
    liveFaceDetected,
    latestFaceSigRef,
    matchedOtherBanner,
    dismissMatchedOther,
    newFacePromptOpen,
    dismissNewFacePrompt,
    toggleCamera,
    calibrateNeutralNow,
    recordComfortableFeedback,
    captureStampedFromSource,
    triggerAutoViolationClip,
  } = useErgoMonitor();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Visualization toggles (local to Live AI Studio viewport)
  const [privacyBlackCanvas, setPrivacyBlackCanvas] = useState(false);
  const [showGhostSilhouette, setShowGhostSilhouette] = useState(true);

  // Interactive simulation controls (active only when live webcam is off)
  const [simNeckDeg, setSimNeckDeg] = useState(11.0);
  const [simShoulderDeg, setSimShoulderDeg] = useState(1.0);
  const [simTorsoDeg, setSimTorsoDeg] = useState(3.2);
  const [simDistCm, setSimDistCm] = useState(55);
  const [simDevicePitch, setSimDevicePitch] = useState(14);

  const buildCorrectionFor = (
    neck: number,
    shoulder: number,
    torso: number,
    dist: number,
    modeVal: ResolvedErgonomicMode
  ) =>
    getPostureCorrectionGuidance({
      neckFlexionDeg: neck,
      shoulderTiltDeg: shoulder,
      torsoInclinationDeg: torso,
      viewingDistanceCm: dist,
      neckThresholdDeg: prefs.neckThresholdDeg,
      shoulderThresholdDeg: prefs.shoulderThresholdDeg,
      mode: modeVal,
    });

  const initialCorrection = buildCorrectionFor(
    telemetry.neckFlexion,
    telemetry.shoulderTilt,
    telemetry.torsoLean,
    telemetry.proximity,
    resolvedMode
  );

  const [liveMetrics, setLiveMetrics] = useState<{
    cervicalAngleDeg: number;
    rawCvCervicalDeg: number;
    devicePitchDeg: number;
    shoulderTiltDeg: number;
    torsoInclinationDeg: number;
    viewingDistanceCm: number;
    zScore: number;
    deviationRatio: number;
    hipsVisible: boolean;
    state: LiveTelemetry['fsmState'];
    guidanceText: string;
    latencyMs: number;
    ergoScore: number;
    correction: PostureCorrectionAnalysis;
  }>(() => ({
    cervicalAngleDeg: telemetry.neckFlexion,
    rawCvCervicalDeg: telemetry.thetaCvDeg ?? telemetry.neckFlexion,
    devicePitchDeg: telemetry.deviceTilt.pitch,
    shoulderTiltDeg: telemetry.shoulderTilt,
    torsoInclinationDeg: telemetry.torsoLean,
    viewingDistanceCm: telemetry.proximity,
    zScore: telemetry.zScore,
    deviationRatio: telemetry.deviationRatio ?? 0.0,
    hipsVisible: telemetry.hipsVisible ?? false,
    state: telemetry.fsmState,
    guidanceText: initialCorrection.guidance,
    latencyMs: telemetry.latencyMs ?? 18,
    ergoScore: telemetry.ergoScore,
    correction: initialCorrection,
  }));

  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);

  // Create profile for detected unrecognized face modal
  const [createFaceModalOpen, setCreateFaceModalOpen] = useState(false);
  const [newFaceName, setNewFaceName] = useState('');
  const [newFaceEmail, setNewFaceEmail] = useState('');
  const [creatingFaceUser, setCreatingFaceUser] = useState(false);
  const [capturedFaceForCreate, setCapturedFaceForCreate] =
    useState<FaceSignatureDescriptor | null>(null);

  // 60-Second Two-Phase Calibration Modal state
  const [calibModalOpen, setCalibModalOpen] = useState(false);
  const [calibPhase, setCalibPhase] = useState<'A' | 'B' | 'DONE'>('A');
  const [calibSecondsLeft, setCalibSecondsLeft] = useState(30);
  const calibSamplesRef = useRef<
    { neck: number; torso: number; asym: number; shoulderTilt: number; width: number; midZ: number }[]
  >([]);

  // Stable refs for 60fps RAF loop
  const simRef = useRef({ simNeckDeg, simShoulderDeg, simTorsoDeg, simDistCm, simDevicePitch });
  const cameraActiveRef = useRef(cameraActive);
  const privacyRef = useRef(privacyBlackCanvas);
  const ghostRef = useRef(showGhostSilhouette);
  const prefsRef = useRef(prefs);
  const resolvedModeRef = useRef<ResolvedErgonomicMode>(resolvedMode);
  const deviceOrientationRef = useRef<DeviceOrientationReading>(deviceOrientation);
  const telemetryRef = useRef(telemetry);
  const liveMetricsRef = useRef(liveMetrics);
  const onLocalTelemetryRef = useRef(onLocalTelemetry);
  const captureStampedRef = useRef(captureStampedFromSource);

  const wasDeviatedSimRef = useRef<boolean>(false);
  const deviatedSimStreakRef = useRef<number>(0);
  const mountedAtRef = useRef<number>(Date.now());
  const lastSimBackendPushAtRef = useRef<number>(0);

  useEffect(() => {
    simRef.current = { simNeckDeg, simShoulderDeg, simTorsoDeg, simDistCm, simDevicePitch };
  }, [simNeckDeg, simShoulderDeg, simTorsoDeg, simDistCm, simDevicePitch]);

  useEffect(() => {
    cameraActiveRef.current = cameraActive;
  }, [cameraActive]);

  useEffect(() => {
    privacyRef.current = privacyBlackCanvas;
  }, [privacyBlackCanvas]);

  useEffect(() => {
    ghostRef.current = showGhostSilhouette;
  }, [showGhostSilhouette]);

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    resolvedModeRef.current = resolvedMode;
  }, [resolvedMode]);

  useEffect(() => {
    deviceOrientationRef.current = deviceOrientation;
  }, [deviceOrientation]);

  useEffect(() => {
    telemetryRef.current = telemetry;
  }, [telemetry]);

  useEffect(() => {
    liveMetricsRef.current = liveMetrics;
  }, [liveMetrics]);

  useEffect(() => {
    onLocalTelemetryRef.current = onLocalTelemetry;
    captureStampedRef.current = captureStampedFromSource;
  }, [onLocalTelemetry, captureStampedFromSource]);

  // Attach shared persistent MediaStream to local preview <video> — NEVER stop tracks on unmount!
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    if (cameraActive && mediaStream) {
      if (videoEl.srcObject !== mediaStream) {
        videoEl.srcObject = mediaStream;
      }
      videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }

    return () => {
      // Only detach the preview element; persistent MediaStream keeps running 24/7 in ErgoMonitorContext!
      videoEl.srcObject = null;
    };
  }, [cameraActive, mediaStream]);

  // Mirror real-time camera telemetry directly into liveMetrics when 24/7 camera is active
  useEffect(() => {
    if (!cameraActive) return;
    const correction = getPostureCorrectionGuidance({
      neckFlexionDeg: telemetry.neckFlexion,
      shoulderTiltDeg: telemetry.shoulderTilt,
      torsoInclinationDeg: telemetry.torsoLean,
      viewingDistanceCm: telemetry.proximity,
      neckThresholdDeg: prefs.neckThresholdDeg,
      shoulderThresholdDeg: prefs.shoulderThresholdDeg,
      mode: resolvedMode,
    });

    setLiveMetrics({
      cervicalAngleDeg: telemetry.neckFlexion,
      rawCvCervicalDeg: telemetry.thetaCvDeg ?? telemetry.neckFlexion,
      devicePitchDeg: telemetry.deviceTilt.pitch,
      shoulderTiltDeg: telemetry.shoulderTilt,
      torsoInclinationDeg: telemetry.torsoLean,
      viewingDistanceCm: telemetry.proximity,
      zScore: telemetry.zScore,
      deviationRatio: telemetry.deviationRatio ?? 0,
      hipsVisible: telemetry.hipsVisible ?? false,
      state: telemetry.fsmState,
      guidanceText: correction.guidance,
      latencyMs: telemetry.latencyMs ?? 12,
      ergoScore: telemetry.ergoScore,
      correction,
    });
  }, [cameraActive, telemetry, prefs.neckThresholdDeg, prefs.shoulderThresholdDeg, resolvedMode]);

  // Reset simulation sliders cleanly when switching user profile
  useEffect(() => {
    wasDeviatedSimRef.current = false;
    deviatedSimStreakRef.current = 0;
    lastSimBackendPushAtRef.current = 0;
    setSimNeckDeg(10.5);
    setSimShoulderDeg(1.0);
    setSimTorsoDeg(3.0);
    setSimDistCm(55);
  }, [prefs.userId]);

  // Calibration countdown timer (reads shared rawFrameCaptureRef from persistent camera or simulation)
  useEffect(() => {
    if (!calibModalOpen || calibPhase === 'DONE') return;

    const timer = setInterval(() => {
      const rawCap = rawFrameCaptureRef.current;
      calibSamplesRef.current.push({
        neck: rawCap.rawUncalibratedNeckDeg,
        torso: rawCap.rawTorsoDeg,
        asym: Math.abs(rawCap.rawShoulderTiltDeg) / 90,
        shoulderTilt: rawCap.rawShoulderTiltDeg,
        width: rawCap.shoulderWidthPx,
        midZ: rawCap.midShoulderZ,
      });

      setCalibSecondsLeft((prev) => {
        if (prev <= 1) {
          if (calibPhase === 'A') {
            setCalibPhase('B');
            return 30;
          } else {
            finalizeCalibration();
            return 0;
          }
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [calibModalOpen, calibPhase]);

  const buildBaselineFromSamples = (
    samples: { neck: number; torso: number; asym: number; shoulderTilt: number; width: number; midZ: number }[],
    videoWidth: number
  ): PersonalBaseline => {
    const meanRawNeck = samples.reduce((s, a) => s + a.neck, 0) / samples.length;
    const meanRawTorso = samples.reduce((s, a) => s + a.torso, 0) / samples.length;
    const meanAsym = samples.reduce((s, a) => s + a.asym, 0) / samples.length;
    const meanShoulderTilt = samples.reduce((s, a) => s + a.shoulderTilt, 0) / samples.length;
    const meanWidthPx = samples.reduce((s, a) => s + a.width, 0) / samples.length;
    const meanZ = samples.reduce((s, a) => s + a.midZ, 0) / samples.length;
    const neckVar = samples.reduce((s, a) => s + (a.neck - meanRawNeck) ** 2, 0) / samples.length;
    const torsoVar = samples.reduce((s, a) => s + (a.torso - meanRawTorso) ** 2, 0) / samples.length;

    return {
      cervicalFlexion: {
        mean: 2.0,
        stdDev: Number(Math.max(2.2, Math.sqrt(neckVar)).toFixed(2)),
        minComfortable: 0,
        maxComfortable: 8.0,
      },
      torsoInclination: {
        mean: 1.5,
        stdDev: Number(Math.max(2.0, Math.sqrt(torsoVar)).toFixed(2)),
        minComfortable: 0,
        maxComfortable: 6.0,
      },
      shoulderAsymmetry: {
        mean: Number(meanAsym.toFixed(3)),
        stdDev: 0.025,
        minComfortable: 0,
        maxComfortable: 0.07,
      },
      baselineZDepth: Number(meanZ.toFixed(3)),
      shoulderPixelWidth: Math.max(100, Math.round(meanWidthPx)),
      calibratedVideoWidth: videoWidth,
      neutralNeckOffsetDeg: Number(meanRawNeck.toFixed(1)),
      neutralShoulderTiltDeg: Number(Math.min(3.5, meanShoulderTilt).toFixed(1)),
      neutralTorsoOffsetDeg: Number(meanRawTorso.toFixed(1)),
      calibratedAt: Date.now(),
      isCalibrated: true,
      phaseACompleted: true,
      phaseBCompleted: true,
    };
  };

  const finalizeCalibration = () => {
    const rawCap = rawFrameCaptureRef.current;
    const samples = calibSamplesRef.current.length
      ? calibSamplesRef.current
      : [
          {
            neck: rawCap.rawUncalibratedNeckDeg,
            torso: rawCap.rawTorsoDeg,
            asym: Math.abs(rawCap.rawShoulderTiltDeg) / 90,
            shoulderTilt: rawCap.rawShoulderTiltDeg,
            width: rawCap.shoulderWidthPx,
            midZ: rawCap.midShoulderZ,
          },
        ];

    const nextBaseline = buildBaselineFromSamples(samples, rawCap.videoWidth);
    onUpdateBaseline(nextBaseline);
    if (cameraActiveRef.current && latestFaceSigRef.current) {
      onUpdateFaceSignature(latestFaceSigRef.current, prefsRef.current.userId);
    }
    setCalibPhase('DONE');
    setNoticeBanner(
      t('live.noticeCalibrated60s', {
        name: prefsRef.current.displayName,
        offset: String(nextBaseline.neutralNeckOffsetDeg ?? 0),
        width: nextBaseline.shoulderPixelWidth,
      })
    );
    setTimeout(() => setNoticeBanner(null), 4500);
  };

  const handleInstantNeutralCalibration = () => {
    const nextBaseline = calibrateNeutralNow();
    setNoticeBanner(
      t('live.noticeCalibratedQuick', {
        name: prefsRef.current.displayName,
        width: nextBaseline.shoulderPixelWidth,
        offset: String(nextBaseline.neutralNeckOffsetDeg ?? 0),
      })
    );
    setTimeout(() => setNoticeBanner(null), 4500);
  };

  // Single stable 60fps Canvas Render Loop (draws shared persistent landmarks when camera is ON,
  // or runs interactive simulation when camera is OFF)
  useEffect(() => {
    let rafId = 0;
    let lastSimProcessTs = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');

      if (canvas && ctx) {
        const w = canvas.width;
        const h = canvas.height;
        const now = Date.now();
        const isCam = cameraActiveRef.current;
        const curSim = simRef.current;
        const activePrefs = prefsRef.current;
        const curTelemetry = telemetryRef.current;

        const simLandmarks = generateSimulatedLandmarks({
          neckDeg: curSim.simNeckDeg,
          shoulderTiltDeg: curSim.simShoulderDeg,
          torsoLeanDeg: curSim.simTorsoDeg,
          distanceCm: curSim.simDistCm,
        });

        const rawLandmarks =
          isCam && latestLandmarksRef.current && latestLandmarksRef.current.length >= 25
            ? latestLandmarksRef.current
            : simLandmarks;

        // Interactive Simulation Processing (only when real 24/7 camera is OFF)
        if (!isCam) {
          const activeMode = resolvedModeRef.current;
          const frameIntervalMs = activeMode === 'mobile' ? 140 : 85;
          if (now - lastSimProcessTs >= frameIntervalMs) {
            lastSimProcessTs = now;
            const orient = deviceOrientationRef.current;
            const livePitch = orient.hasHardwareSensor ? orient.pitchDeg : curSim.simDevicePitch;
            const liveRoll = orient.hasHardwareSensor ? orient.rollDeg : 0;

            const metrics = engineRef.current.processFrame(
              simLandmarks,
              now,
              w,
              livePitch,
              0,
              {
                neckThresholdDeg: activePrefs.neckThresholdDeg,
                shoulderThresholdDeg: activePrefs.shoulderThresholdDeg,
                mode: activeMode,
                deviceRollDeg: liveRoll,
                videoHeight: h,
                autoAnchorUncalibrated: false,
              }
            );

            rawFrameCaptureRef.current = {
              rawUncalibratedNeckDeg: metrics.rawUncalibratedNeckDeg,
              rawShoulderTiltDeg: metrics.rawShoulderTiltDeg,
              rawTorsoDeg: metrics.rawTorsoDeg,
              shoulderWidthPx: metrics.shoulderWidthPx,
              midShoulderZ: metrics.midShoulderZ,
              videoWidth: w,
            };

            const effectiveNeck = curSim.simNeckDeg;
            const effectiveShoulder = curSim.simShoulderDeg;
            const effectiveTorso = curSim.simTorsoDeg;
            const effectiveDist = curSim.simDistCm;

            const distTargetsNow = getErgonomicDistanceTargets(activeMode);
            const correction = getPostureCorrectionGuidance({
              neckFlexionDeg: effectiveNeck,
              shoulderTiltDeg: effectiveShoulder,
              torsoInclinationDeg: effectiveTorso,
              viewingDistanceCm: effectiveDist,
              neckThresholdDeg: activePrefs.neckThresholdDeg,
              shoulderThresholdDeg: activePrefs.shoulderThresholdDeg,
              mode: activeMode,
            });

            const ergoScore = computeCompositeErgoScore({
              spine: Math.max(
                15,
                100 -
                  Math.max(0, effectiveNeck - 12) * 2.8 -
                  Math.abs(effectiveShoulder) * 4.5 -
                  Math.max(0, effectiveTorso - 5) * 2.5
              ),
              eye: Math.max(
                30,
                100 -
                  (effectiveDist < distTargetsNow.minSafeCm
                    ? (distTargetsNow.minSafeCm - effectiveDist) * 2.2
                    : 0)
              ),
              fatigue: 100 - curTelemetry.fatigueIndex,
              breaks: 86,
              recovery: 88,
            });

            setLiveMetrics({
              cervicalAngleDeg: effectiveNeck,
              rawCvCervicalDeg: metrics.rawCvCervicalDeg,
              devicePitchDeg: livePitch,
              shoulderTiltDeg: effectiveShoulder,
              torsoInclinationDeg: effectiveTorso,
              viewingDistanceCm: effectiveDist,
              zScore: metrics.zScore,
              deviationRatio: metrics.deviationRatio,
              hipsVisible: metrics.hipsVisible,
              state: metrics.state,
              guidanceText: correction.guidance,
              latencyMs: 12,
              ergoScore,
              correction,
            });

            const nextTelemetry: LiveTelemetry = {
              ...curTelemetry,
              userId: activePrefs.userId,
              ergoScore,
              neckFlexion: Number(effectiveNeck.toFixed(1)),
              shoulderTilt: Number(effectiveShoulder.toFixed(1)),
              torsoLean: Number(effectiveTorso.toFixed(1)),
              proximity: Math.round(effectiveDist),
              zScore: metrics.zScore,
              fsmState: metrics.state,
              thetaCvDeg: metrics.rawCvCervicalDeg,
              latencyMs: 12,
              deviationRatio: metrics.deviationRatio,
              hipsVisible: metrics.hipsVisible,
              alertMessage: correction.hasIssue ? correction.guidance : '',
              deviceTilt: {
                pitch: Math.round(livePitch),
                roll: Math.round(orient.hasHardwareSensor ? liveRoll : effectiveShoulder),
              },
              status:
                correction.severity === 'severe' || metrics.state === 'SUSTAINED_DEVIATION'
                  ? 'severe'
                  : correction.hasIssue || metrics.state === 'TRANSIENT_SHIFT'
                  ? 'attention'
                  : 'optimal',
              timestamp: new Date().toISOString(),
            };
            onLocalTelemetryRef.current(nextTelemetry);

            if (now - lastSimBackendPushAtRef.current >= 4000) {
              lastSimBackendPushAtRef.current = now;
              postTelemetryUpdate(nextTelemetry).catch(() => {});
            }

            // Auto-capture timestamped screenshot in simulation mode with 15s cooldown
            const canCaptureAfterMount = now - mountedAtRef.current >= 1200;
            if (correction.hasIssue && canCaptureAfterMount) {
              deviatedSimStreakRef.current += 1;
              const enteredDeviation = !wasDeviatedSimRef.current && deviatedSimStreakRef.current >= 2;
              const cooldownElapsed = now - lastAutoCaptureAtRef.current >= 15_000;

              if ((enteredDeviation || (wasDeviatedSimRef.current && cooldownElapsed)) && deviatedSimStreakRef.current >= 2) {
                lastAutoCaptureAtRef.current = now;
                wasDeviatedSimRef.current = true;
                captureStampedRef.current({
                  neckFlexion: effectiveNeck,
                  shoulderTilt: effectiveShoulder,
                  torsoLean: effectiveTorso,
                  viewingDistanceCm: effectiveDist,
                  ergoScore,
                  correction,
                  source: 'auto',
                  overlayCanvas: canvasRef.current,
                  privacyBlackCanvas: privacyRef.current,
                });
                setNoticeBanner(
                  t('live.noticeAutoShot', {
                    issue: translatePostureIssueType(correction.issueType, langRef.current),
                    name: activePrefs.displayName,
                  })
                );
                setTimeout(() => setNoticeBanner(null), 4000);
              }
            } else {
              deviatedSimStreakRef.current = 0;
              wasDeviatedSimRef.current = false;
            }
          }
        }

        // Draw Canvas Background
        ctx.clearRect(0, 0, w, h);
        if (!isCam || privacyRef.current) {
          const bgGrad = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, w * 0.72);
          bgGrad.addColorStop(0, '#131F38');
          bgGrad.addColorStop(1, '#090F1E');
          ctx.fillStyle = bgGrad;
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
          ctx.lineWidth = 1;
          for (let gx = 40; gx < w; gx += 40) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, h);
            ctx.stroke();
          }
          for (let gy = 40; gy < h; gy += 40) {
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(w, gy);
            ctx.stroke();
          }
        }

        // Ghost Silhouette ("Shadow Mirror")
        if (ghostRef.current) {
          ctx.save();
          ctx.strokeStyle = 'rgba(0, 196, 154, 0.32)';
          ctx.fillStyle = 'rgba(0, 196, 154, 0.06)';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 5]);
          const gx = w / 2;
          ctx.beginPath();
          ctx.ellipse(gx, h * 0.3, 42, 54, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(gx - 135, h * 0.56);
          ctx.quadraticCurveTo(gx, h * 0.48, gx + 135, h * 0.56);
          ctx.lineTo(gx + 115, h * 0.85);
          ctx.lineTo(gx - 115, h * 0.85);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }

        // Pixel skeleton points
        const lm = rawLandmarks;
        const mirrorX = isCam && latestLandmarksRef.current !== null;
        const px = (idx: number) => ({
          x: (mirrorX ? 1 - lm[idx].x : lm[idx].x) * w,
          y: lm[idx].y * h,
        });

        const nose = px(0);
        const leftEar = px(7);
        const rightEar = px(8);
        const leftSh = px(11);
        const rightSh = px(12);
        const midSh = { x: (leftSh.x + rightSh.x) / 2, y: (leftSh.y + rightSh.y) / 2 };
        const midEar = { x: (leftEar.x + rightEar.x) / 2, y: (leftEar.y + rightEar.y) / 2 };
        const hipMid = {
          x: (px(23).x + px(24).x) / 2,
          y: Math.min(h - 28, (px(23).y + px(24).y) / 2),
        };

        const curM = liveMetricsRef.current;
        const stateColor =
          curM.correction.severity === 'severe' || curM.state === 'SUSTAINED_DEVIATION'
            ? '#F43F5E'
            : curM.correction.hasIssue
            ? '#F59E0B'
            : '#00C49A';

        // 1. Live Joint Protractor Arcs
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(midSh.x, midSh.y);
        ctx.lineTo(midSh.x, midSh.y - 110);
        ctx.stroke();
        ctx.setLineDash([]);

        const neckVecAngle = Math.atan2(midEar.y - midSh.y, midEar.x - midSh.x);
        ctx.strokeStyle = stateColor;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(midSh.x, midSh.y, 46, -Math.PI / 2, neckVecAngle, neckVecAngle < -Math.PI / 2);
        ctx.stroke();
        ctx.fillStyle = stateColor;
        ctx.font = 'bold 12px "JetBrains Mono", monospace';
        ctx.fillText(`${curM.cervicalAngleDeg.toFixed(1)}°`, midSh.x + 12, midSh.y - 54);
        ctx.restore();

        // 2. Blue Spinal Vertical Axis
        ctx.strokeStyle = '#3B82F6';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(hipMid.x, hipMid.y);
        ctx.lineTo(midSh.x, midSh.y);
        ctx.lineTo(midEar.x, midEar.y);
        ctx.lineTo(midEar.x, midEar.y - 42);
        ctx.stroke();

        // 3. Horizontal Shoulder & Ear Crossbars
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(leftSh.x, leftSh.y);
        ctx.lineTo(rightSh.x, rightSh.y);
        ctx.stroke();

        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(leftEar.x, leftEar.y);
        ctx.lineTo(rightEar.x, rightEar.y);
        ctx.stroke();

        const drawNode = (pt: { x: number; y: number }, r: number, color: string) => {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#0B1120';
          ctx.stroke();
        };

        drawNode(leftSh, 7, '#EF4444');
        drawNode(rightSh, 7, '#EF4444');
        drawNode(leftEar, 5, '#EF4444');
        drawNode(rightEar, 5, '#EF4444');
        drawNode(nose, 5, '#EF4444');
        drawNode(midSh, 7, '#3B82F6');
        drawNode(hipMid, 6, '#3B82F6');
        drawNode({ x: midEar.x, y: midEar.y - 42 }, 6, '#00C49A');

        // Bottom HUD Strip inside canvas
        ctx.font = '12px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
        ctx.fillText(
          `${curM.state} · Z=${curM.zScore.toFixed(2)}σ · ${
            curM.hipsVisible ? 'FULL SPINE' : 'SEATED UPPER-BODY TRACKING'
          }`,
          24,
          h - 20
        );
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleComfortableFeedback = () => {
    recordComfortableFeedback(
      liveMetrics.cervicalAngleDeg,
      liveMetrics.torsoInclinationDeg
    );
    setNoticeBanner(t('live.noticeFalseAlert', { name: prefs.displayName }));
    setTimeout(() => setNoticeBanner(null), 4000);
  };

  const handleManualSnapshot = () => {
    const cur = liveMetricsRef.current;
    captureStampedFromSource({
      neckFlexion: cur.cervicalAngleDeg,
      shoulderTilt: cur.shoulderTiltDeg,
      torsoLean: cur.torsoInclinationDeg,
      viewingDistanceCm: cur.viewingDistanceCm,
      ergoScore: cur.ergoScore,
      correction: cur.correction,
      source: 'manual',
      overlayCanvas: canvasRef.current,
      privacyBlackCanvas,
    });
    setNoticeBanner(t('live.noticeManualShot', { name: prefs.displayName }));
    setTimeout(() => setNoticeBanner(null), 3500);
  };

  const handleTestShoulderAlert = async () => {
    setSimNeckDeg(21.5);
    setSimShoulderDeg(5.2);
    setSimTorsoDeg(7.1);
    const correction = getPostureCorrectionGuidance({
      neckFlexionDeg: 21.5,
      shoulderTiltDeg: 5.2,
      torsoInclinationDeg: 7.1,
      viewingDistanceCm: simDistCm,
      neckThresholdDeg: prefs.neckThresholdDeg,
      shoulderThresholdDeg: prefs.shoulderThresholdDeg,
    });
    captureStampedFromSource({
      neckFlexion: 21.5,
      shoulderTilt: 5.2,
      torsoLean: 7.1,
      viewingDistanceCm: simDistCm,
      ergoScore: 66,
      correction,
      source: 'auto',
      overlayCanvas: canvasRef.current,
      privacyBlackCanvas,
    });
    setNoticeBanner(t('live.noticeTestDev'));
    setTimeout(() => setNoticeBanner(null), 3500);
    try {
      const updated = await postTelemetryUpdate({
        userId: prefs.userId,
        neckFlexion: 21.5,
        shoulderTilt: 5.2,
        torsoLean: 7.1,
        proximity: simDistCm,
        fsmState: 'SUSTAINED_DEVIATION',
        alertMessage: correction.guidance,
      });
      onLocalTelemetry(updated);
    } catch {
      // handled locally
    }
  };

  const handleManualEnrollFace = () => {
    if (!cameraActiveRef.current || !latestFaceSigRef.current) {
      setNoticeBanner(t('face.noticeNoCameraFace'));
      setTimeout(() => setNoticeBanner(null), 4000);
      return;
    }
    onUpdateFaceSignature(latestFaceSigRef.current, prefs.userId);
    dismissNewFacePrompt();
    setNoticeBanner(t('face.noticeEnrolled', { name: prefs.displayName }));
    setTimeout(() => setNoticeBanner(null), 4500);
  };

  const handleOpenCreateFaceModal = () => {
    setCapturedFaceForCreate(latestFaceSigRef.current);
    setNewFaceName('');
    setNewFaceEmail('');
    setCreateFaceModalOpen(true);
  };

  const handleCreateFaceUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFaceName.trim();
    if (!trimmed || creatingFaceUser) return;
    setCreatingFaceUser(true);
    try {
      await onCreateUser(trimmed, newFaceEmail.trim() || undefined, capturedFaceForCreate);
      setCreateFaceModalOpen(false);
      dismissNewFacePrompt();
      setNewFaceName('');
      setNewFaceEmail('');
      setCapturedFaceForCreate(null);
      setNoticeBanner(t('devices.noticeCreatedIsolated', { name: trimmed }));
      setTimeout(() => setNoticeBanner(null), 4500);
    } finally {
      setCreatingFaceUser(false);
    }
  };

  const distTargets = getErgonomicDistanceTargets(resolvedMode);
  const localizedCorrection = getLocalizedPostureCorrectionGuidance(
    {
      neckFlexionDeg: liveMetrics.cervicalAngleDeg,
      shoulderTiltDeg: liveMetrics.shoulderTiltDeg,
      torsoInclinationDeg: liveMetrics.torsoInclinationDeg,
      viewingDistanceCm: liveMetrics.viewingDistanceCm,
      neckThresholdDeg: prefs.neckThresholdDeg,
      shoulderThresholdDeg: prefs.shoulderThresholdDeg,
      mode: resolvedMode,
    },
    lang
  );

  const rollingPct = Math.round((liveMetrics.deviationRatio || 0) * 100);
  const isolatedScreenshots = userScreenshots.filter((s) => s.userId === prefs.userId);
  const recentCaptures = isolatedScreenshots.slice(0, 4);
  const currentModePref: DeviceErgonomicMode = prefs.ergonomicMode ?? 'auto';

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6">
      {noticeBanner && (
        <div className="bg-[#00C49A]/15 border border-[#00C49A]/40 rounded-xl p-3.5 flex items-start sm:items-center justify-between gap-3 text-xs text-[#00C49A]">
          <div className="flex items-start sm:items-center gap-2 font-semibold min-w-0 flex-1">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            <span className="break-words min-w-0">{noticeBanner}</span>
          </div>
          <button type="button" onClick={() => setNoticeBanner(null)} aria-label={t('common.close')} className="p-1 text-slate-300 hover:text-white shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Returning Recognized Face Banner */}
      {matchedOtherBanner && (
        <div className="bg-[#00C49A]/12 border border-[#00C49A]/45 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <UserCheck className="w-4 h-4 text-[#00C49A] shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="font-bold text-white break-words">
                {t('face.detectedMatchTitle', {
                  name: matchedOtherBanner.displayName,
                  id: matchedOtherBanner.userId,
                })}
              </div>
              <div className="text-[11px] text-slate-300 font-mono tabular-nums">
                {t('face.matchSimilarity', {
                  pct: Math.round(matchedOtherBanner.similarity * 100),
                })}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const target = matchedOtherBanner;
                dismissMatchedOther(target.userId);
                onSwitchUser(target.userId);
                setNoticeBanner(
                  t('face.noticeSwitched', { name: target.displayName, id: target.userId })
                );
                setTimeout(() => setNoticeBanner(null), 4000);
              }}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold whitespace-nowrap"
            >
              {t('face.switchUserBtn')}
            </button>
            <button
              type="button"
              onClick={() => dismissMatchedOther(matchedOtherBanner.userId)}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0F172A] border border-[#334155] text-slate-300 hover:text-white font-semibold whitespace-nowrap"
            >
              {t('face.dismissBtn')}
            </button>
          </div>
        </div>
      )}

      {/* Unrecognized / New Face Detected Prompt Banner (active user tracking continues seamlessly) */}
      {newFacePromptOpen && (
        <div className="bg-[#F59E0B]/12 border border-[#F59E0B]/45 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <UserPlus className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="font-bold text-white break-words">{t('face.newFaceTitle')}</div>
              <div className="text-[11px] text-slate-300 leading-relaxed mt-0.5 break-words">
                {t('face.newFaceDesc', { name: prefs.displayName })}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenCreateFaceModal}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-amber-400 text-[#0B1120] font-bold whitespace-nowrap"
            >
              {t('face.createProfileBtn')}
            </button>
            <button
              type="button"
              onClick={dismissNewFacePrompt}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0F172A] border border-[#334155] text-slate-300 hover:text-white font-semibold whitespace-nowrap"
            >
              {t('face.stayCurrentBtn')}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Left: Live Viewport + Correction Guidance + Buffer + Simulator */}
        <div className="lg:col-span-8 min-w-0 space-y-5">
          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-4">
            {/* Viewport Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-200 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    cameraActive ? 'bg-[#00C49A]' : 'bg-[#F59E0B]'
                  }`}
                />
                <span className="break-words">
                  {cameraActive
                    ? t('live.webcamActiveStatus', {
                        fps: resolvedMode === 'mobile' ? 7 : 10,
                        ms: liveMetrics.latencyMs,
                      })
                    : t('live.simActiveStatus', { ms: liveMetrics.latencyMs })}
                </span>
                {deviceOrientation.hasHardwareSensor && (
                  <span className="text-[11px] text-[#00C49A] break-words">
                    · {t('mode.mobileTiltActive', { pitch: deviceOrientation.pitchDeg, roll: deviceOrientation.rollDeg })}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {/* Auto / Desktop / Mobile Ergonomic Mode Switch */}
                <div
                  role="group"
                  aria-label={t('mode.label')}
                  className="flex overflow-x-auto no-scrollbar max-w-full p-0.5 rounded-xl bg-[#0F172A] border border-[#334155] gap-0.5"
                >
                  {(['auto', 'desktop', 'mobile'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdatePrefs({ ...prefs, ergonomicMode: m })}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        currentModePref === m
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

                {resolvedMode === 'mobile' && !deviceOrientation.hasHardwareSensor && (
                  <button
                    type="button"
                    onClick={() => onRequestMotionPermission()}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-[#0F172A] border border-[#00C49A]/40 text-[#00C49A] hover:bg-slate-800 whitespace-nowrap"
                  >
                    {t('mode.enableMotionBtn')}
                  </button>
                )}

                <button
                  onClick={() => {
                    toggleCamera().catch(() => {});
                  }}
                  disabled={cameraLoading}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    cameraActive
                      ? 'bg-[#F43F5E]/20 text-[#F43F5E] border border-[#F43F5E]/40'
                      : 'bg-[#00C49A] text-[#0B1120] hover:bg-[#00b08a]'
                  }`}
                >
                  {cameraActive ? <CameraOff className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                  <span>{cameraLoading ? t('live.loadingWasm') : cameraActive ? t('live.stopCamera') : t('live.startCamera')}</span>
                </button>

                <button
                  onClick={() => setPrivacyBlackCanvas((p) => !p)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
                    privacyBlackCanvas
                      ? 'bg-[#00C49A]/15 text-[#00C49A] border-[#00C49A]/40'
                      : 'bg-[#0F172A] text-slate-300 border-[#334155] hover:text-white'
                  }`}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>{t('live.privacyCanvas')}</span>
                </button>

                <button
                  onClick={() => setShowGhostSilhouette((g) => !g)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
                    showGhostSilhouette
                      ? 'bg-[#00C49A]/15 text-[#00C49A] border-[#00C49A]/40'
                      : 'bg-[#0F172A] text-slate-300 border-[#334155] hover:text-white'
                  }`}
                >
                  <Ghost className="w-3.5 h-3.5" />
                  <span>{t('live.shadowMirror')}</span>
                </button>
              </div>
            </div>

            {cameraError && (
              <div className="text-xs text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3 py-2 rounded-xl">
                {cameraError}
              </div>
            )}

            {/* Video + Canvas Stage */}
            <div className="relative w-full aspect-[16/10] bg-[#090F1E] rounded-xl overflow-hidden border border-[#334155]/70">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`absolute inset-0 w-full h-full object-cover scale-x-[-1] ${
                  cameraActive && !privacyBlackCanvas ? 'opacity-70' : 'hidden'
                }`}
              />
              <canvas ref={canvasRef} width={800} height={500} className="relative z-10 w-full h-full block" />
            </div>

            {/* Live Actionable Correction Guidance Banner */}
            <div
              className={`rounded-xl p-4 border space-y-2 ${
                localizedCorrection.severity === 'severe'
                  ? 'bg-[#F43F5E]/10 border-[#F43F5E]/40'
                  : localizedCorrection.hasIssue
                  ? 'bg-[#F59E0B]/10 border-[#F59E0B]/40'
                  : 'bg-[#00C49A]/10 border-[#00C49A]/35'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="flex items-start sm:items-center gap-2 text-xs font-bold min-w-0 flex-1">
                  {localizedCorrection.hasIssue ? (
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${
                        localizedCorrection.severity === 'severe' ? 'text-[#F43F5E]' : 'text-[#F59E0B]'
                      }`}
                    />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-[#00C49A] shrink-0 mt-0.5 sm:mt-0" />
                  )}
                  <span className="text-white break-words min-w-0">
                    {t('live.correctionTitle')} ·{' '}
                    <span className={localizedCorrection.hasIssue ? 'text-[#F59E0B]' : 'text-[#00C49A]'}>
                      {localizedCorrection.headline}
                    </span>
                  </span>
                </div>

                <span className="text-[11px] font-mono tabular-nums text-slate-300 shrink-0">
                  {!localizedCorrection.hasIssue
                    ? t('live.autoCapturePaused')
                    : cooldownSecondsLeft > 0
                    ? t('live.autoCaptureCooldown', { sec: cooldownSecondsLeft })
                    : t('live.autoCaptureArmed')}
                </span>
              </div>

              <ul className="space-y-1.5 text-xs text-slate-200">
                {localizedCorrection.actionItems.map((cue, idx) => (
                  <li key={idx} className="flex items-start gap-2 min-w-0">
                    <span className="font-mono font-bold text-[#00C49A] shrink-0">→</span>
                    <span className="break-words min-w-0">{cue}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* 30-Second Rolling Temporal Buffer Progress Bar */}
            <div className="bg-[#0F172A] border border-[#334155]/70 rounded-xl p-4 space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-200 break-words">
                  {t('live.hysteresisTitle')}
                </span>
                <span className="font-mono tabular-nums font-bold text-[#00C49A] break-words">
                  {t('live.deviationRatio', { pct: rollingPct })} · {translateFsmState(liveMetrics.state, lang)}
                </span>
              </div>
              <div className="relative w-full h-3 bg-[#0B1120] rounded-full overflow-hidden border border-[#334155]/60">
                <div
                  className={`h-full transition-all duration-300 ${
                    rollingPct >= 70 ? 'bg-[#F43F5E]' : rollingPct >= 30 ? 'bg-[#F59E0B]' : 'bg-[#00C49A]'
                  }`}
                  style={{ width: `${Math.min(100, rollingPct)}%` }}
                />
                <div className="absolute top-0 bottom-0 left-[70%] w-0.5 bg-white/80" />
              </div>
            </div>

            {/* Interactive Simulation Sliders (when camera is off) */}
            {!cameraActive && (
              <div className="bg-[#0F172A] border border-[#334155]/70 rounded-xl p-4 space-y-3 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-white">{t('live.simPanelTitle')}</span>
                    <span className="text-[11px] text-slate-400 sm:ml-2 block sm:inline break-words">{t('live.simPanelHint')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSimNeckDeg(11.0);
                      setSimShoulderDeg(1.0);
                      setSimTorsoDeg(3.2);
                      setSimDistCm(55);
                      setSimDevicePitch(14);
                    }}
                    className="text-xs text-[#00C49A] hover:underline font-semibold shrink-0"
                  >
                    {t('live.resetUpright')}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-3 mb-1 min-w-0">
                      <span className="text-slate-400 min-w-0 break-words">{t('home.neckFlexion')}</span>
                      <span className="font-mono tabular-nums text-white whitespace-nowrap shrink-0">{simNeckDeg.toFixed(1)}°</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={35}
                      step={0.5}
                      value={simNeckDeg}
                      onChange={(e) => setSimNeckDeg(Number(e.target.value))}
                      className="w-full accent-[#00C49A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-3 mb-1 min-w-0">
                      <span className="text-slate-400 min-w-0 break-words">{t('home.shoulderAsymmetry')}</span>
                      <span className="font-mono tabular-nums text-white whitespace-nowrap shrink-0">{simShoulderDeg.toFixed(1)}°</span>
                    </div>
                    <input
                      type="range"
                      min={-10}
                      max={10}
                      step={0.2}
                      value={simShoulderDeg}
                      onChange={(e) => setSimShoulderDeg(Number(e.target.value))}
                      className="w-full accent-[#00C49A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-3 mb-1 min-w-0">
                      <span className="text-slate-400 min-w-0 break-words">{t('home.torsoLean')}</span>
                      <span className="font-mono tabular-nums text-white whitespace-nowrap shrink-0">{simTorsoDeg.toFixed(1)}°</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={18}
                      step={0.5}
                      value={simTorsoDeg}
                      onChange={(e) => setSimTorsoDeg(Number(e.target.value))}
                      className="w-full accent-[#00C49A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-3 mb-1 min-w-0">
                      <span className="text-slate-400 min-w-0 break-words">{t('home.viewingDistance')}</span>
                      <span className="font-mono tabular-nums text-white whitespace-nowrap shrink-0">{simDistCm} cm</span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={80}
                      step={1}
                      value={simDistCm}
                      onChange={(e) => setSimDistCm(Number(e.target.value))}
                      className="w-full accent-[#00C49A]"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Live Dated Captures Strip (Scoped to Active User) */}
          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-white break-words">
                  {t('live.autoScreenshotsTitle', { name: prefs.displayName })} ({isolatedScreenshots.length})
                </h3>
                <p className="text-xs text-slate-400 break-words">
                  {t('reports.subtitle', { name: prefs.displayName })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/reports')}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-[#00C49A] flex items-center gap-1.5 shrink-0 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>{t('live.openPostureReports')}</span>
              </button>
            </div>

            {recentCaptures.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#0F172A] border border-[#334155]/70 text-xs text-slate-400 break-words">
                {t('reports.emptyAllTitle', { name: prefs.displayName })}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recentCaptures.map((shot) => (
                  <div
                    key={shot.id}
                    className="min-w-0 rounded-xl bg-[#0F172A] border border-[#334155]/80 overflow-hidden flex flex-col sm:flex-row gap-3 p-2.5 items-start sm:items-center"
                  >
                    <img
                      src={shot.imageDataUrl}
                      alt={translatePostureIssueType(shot.issueType, lang)}
                      className="w-full sm:w-24 h-28 sm:h-16 rounded-lg object-cover shrink-0 bg-[#090F1E]"
                    />
                    <div className="min-w-0 flex-1 space-y-1 w-full">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                        <span className="text-xs font-bold text-[#F59E0B] break-words">
                          {translatePostureIssueType(shot.issueType, lang)}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                          {shot.displayDate} · {shot.displayTime}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-300 break-words">
                        {t('common.neck')} {shot.neckFlexion.toFixed(1)}° · {t('common.shoulder')} {Math.abs(shot.shoulderTilt).toFixed(1)}° · {shot.viewingDistanceCm} cm
                      </div>
                      <p className="text-[11px] text-slate-400 leading-snug break-words">
                        {translateStoredGuidanceText(shot.correctionGuidance, lang)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Live Joint Telemetry + Calibration + Snapshot Controls */}
        <div className="lg:col-span-4 min-w-0 space-y-5">
          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#334155]/70 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <Sliders className="w-4 h-4 text-[#00C49A] shrink-0" />
                <h3 className="text-sm font-bold text-white truncate">{t('home.liveErgonomicMetrics')}</h3>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#00C49A] shrink-0">Z = {liveMetrics.zScore.toFixed(2)}σ</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0F172A] border border-[#334155]/60 min-w-0">
              <div className="flex items-center justify-between gap-3 text-xs text-slate-400 min-w-0">
                <span className="min-w-0 break-words">{t('home.neckFlexion')}</span>
                <span className="font-mono tabular-nums whitespace-nowrap shrink-0">{t('home.targetLess', { val: prefs.neckThresholdDeg })}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3 mt-1 min-w-0">
                <span
                  className={`text-2xl font-extrabold font-mono tabular-nums whitespace-nowrap shrink-0 ${
                    liveMetrics.cervicalAngleDeg > prefs.neckThresholdDeg ? 'text-[#F59E0B]' : 'text-[#00C49A]'
                  }`}
                >
                  {liveMetrics.cervicalAngleDeg.toFixed(1)}°
                </span>
                <span className="text-xs font-semibold text-slate-300 text-right min-w-0 break-words">
                  {liveMetrics.cervicalAngleDeg > prefs.neckThresholdDeg ? t('common.forwardTilt') : t('common.aligned')}
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0F172A] border border-[#334155]/60 min-w-0">
              <div className="flex items-center justify-between gap-3 text-xs text-slate-400 min-w-0">
                <span className="min-w-0 break-words">{t('home.shoulderAsymmetry')}</span>
                <span className="font-mono tabular-nums whitespace-nowrap shrink-0">{t('home.targetLess', { val: prefs.shoulderThresholdDeg })}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3 mt-1 min-w-0">
                <span
                  className={`text-2xl font-extrabold font-mono tabular-nums whitespace-nowrap shrink-0 ${
                    Math.abs(liveMetrics.shoulderTiltDeg) >= prefs.shoulderThresholdDeg
                      ? 'text-[#F43F5E]'
                      : 'text-[#00C49A]'
                  }`}
                >
                  {Math.abs(liveMetrics.shoulderTiltDeg).toFixed(1)}°
                </span>
                <span className="text-xs font-semibold text-slate-300 text-right min-w-0 break-words">
                  {Math.abs(liveMetrics.shoulderTiltDeg) >= prefs.shoulderThresholdDeg ? t('common.uneven') : t('common.balanced')}
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0F172A] border border-[#334155]/60 min-w-0">
              <div className="flex items-center justify-between gap-3 text-xs text-slate-400 min-w-0">
                <span className="min-w-0 break-words">{t('home.torsoLean')}</span>
                <span className="font-mono tabular-nums whitespace-nowrap shrink-0">{t('home.targetLess', { val: 6 })}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3 mt-1 min-w-0">
                <span
                  className={`text-2xl font-extrabold font-mono tabular-nums whitespace-nowrap shrink-0 ${
                    liveMetrics.torsoInclinationDeg > 6 ? 'text-[#F59E0B]' : 'text-[#00C49A]'
                  }`}
                >
                  {liveMetrics.torsoInclinationDeg.toFixed(1)}°
                </span>
                <span className="text-xs font-semibold text-slate-300 text-right min-w-0 break-words">
                  {liveMetrics.torsoInclinationDeg > 6 ? t('common.leaning') : t('common.neutral')}
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0F172A] border border-[#334155]/60 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-400 min-w-0">
                <span className="min-w-0 break-words">{t('home.viewingDistance')}</span>
                <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
                  D₀ = {distTargets.referenceDistanceCm} cm ·{' '}
                  {t('home.safeRangeTarget', {
                    min: distTargets.minSafeCm,
                    max: distTargets.maxSafeCm,
                  })}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3 mt-1 min-w-0">
                <span
                  className={`text-2xl font-extrabold font-mono tabular-nums whitespace-nowrap shrink-0 ${
                    liveMetrics.viewingDistanceCm < distTargets.minSafeCm ||
                    liveMetrics.viewingDistanceCm > distTargets.maxWarnCm
                      ? 'text-[#F59E0B]'
                      : 'text-[#00C49A]'
                  }`}
                >
                  {liveMetrics.viewingDistanceCm} cm
                </span>
                <span className="text-xs font-semibold text-slate-300 text-right min-w-0 break-words">
                  {liveMetrics.viewingDistanceCm < distTargets.minSafeCm
                    ? t('common.tooClose')
                    : liveMetrics.viewingDistanceCm > distTargets.maxWarnCm
                    ? t('common.tooFar')
                    : t('common.safeRange')}
                </span>
              </div>
            </div>
          </div>

          {/* Calibration, Dated Screenshot & Closed-Loop Controls */}
          <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <h4 className="text-sm font-bold text-white min-w-0 break-words">{t('live.baselineControlsTitle')}</h4>
              <span className="text-[10px] font-mono tabular-nums text-[#00C49A] whitespace-nowrap shrink-0">
                {prefs.personalBaseline.isCalibrated
                  ? `${t('live.calibratedBadge')} · W₀=${prefs.personalBaseline.shoulderPixelWidth}px`
                  : t('live.uncalibratedBadge')}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed break-words">
              {t('live.calibPhaseADesc')}
            </p>

            <button
              onClick={handleInstantNeutralCalibration}
              className="w-full py-3 px-4 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] font-bold text-xs flex items-center justify-center gap-2"
            >
              <Crosshair className="w-4 h-4" />
              <span>{t('live.lockNeutralBtn')}</span>
            </button>

            <button
              onClick={() => {
                calibSamplesRef.current = [];
                setCalibPhase('A');
                setCalibSecondsLeft(30);
                setCalibModalOpen(true);
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-slate-200 flex items-center justify-center gap-2"
            >
              <Crosshair className="w-3.5 h-3.5 text-[#00C49A]" />
              <span>{t('live.start60sCalibBtn')}</span>
            </button>

            <button
              onClick={handleManualSnapshot}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#00C49A]/40 text-xs font-semibold text-[#00C49A] flex items-center justify-center gap-2"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{t('live.captureSnapshotBtn')}</span>
            </button>

            <button
              onClick={handleComfortableFeedback}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-slate-200 flex items-center justify-center gap-2"
            >
              <ThumbsUp className="w-3.5 h-3.5 text-[#00C49A]" />
              <span>{t('live.comfortableBtn')}</span>
            </button>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={handleTestShoulderAlert}
                className="py-2 px-3 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#F59E0B]/40 text-[11px] font-semibold text-[#F59E0B] flex items-center justify-center gap-1.5"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{t('live.testDeviationBtn')}</span>
              </button>
              <button
                onClick={() =>
                  triggerAutoViolationClip(
                    Math.max(22, liveMetrics.cervicalAngleDeg),
                    liveMetrics.shoulderTiltDeg,
                    Math.max(2.3, liveMetrics.zScore),
                    canvasRef.current
                  )
                }
                className="py-2 px-3 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-[11px] font-semibold text-slate-200 flex items-center justify-center gap-1.5"
              >
                <Film className="w-3.5 h-3.5 text-[#00C49A]" />
                <span>{t('live.autoClipBtn')}</span>
              </button>
            </div>

            {/* Local On-Device Face Signature Enrollment & Auto-Switch */}
            <div className="pt-3 mt-1 border-t border-[#334155]/70 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-300">{t('face.statusLabel')}</span>
                <span
                  className={`font-mono ${
                    prefs.faceSignature ? 'text-[#00C49A]' : 'text-slate-400'
                  }`}
                >
                  {prefs.faceSignature
                    ? t('face.enrolledStatus', {
                        samples: prefs.faceSignature.sampleCount,
                        source: prefs.faceSignature.source,
                      })
                    : t('face.notEnrolledStatus')}
                </span>
              </div>

              <button
                onClick={handleManualEnrollFace}
                className={`w-full py-2.5 px-4 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
                  cameraActive && liveFaceDetected
                    ? 'bg-[#0F172A] hover:bg-slate-800 border-[#00C49A]/50 text-[#00C49A]'
                    : 'bg-[#0F172A] hover:bg-slate-800 border-[#334155] text-slate-300'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>
                  {prefs.faceSignature ? t('face.reEnrollFaceBtn') : t('face.enrollFaceBtn')}
                </span>
              </button>

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#0F172A] border border-[#334155]/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(prefs.autoSwitchOnFaceMatch)}
                  onChange={(e) =>
                    onUpdatePrefs({ ...prefs, autoSwitchOnFaceMatch: e.target.checked })
                  }
                  className="mt-0.5 accent-[#00C49A]"
                />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-200">
                    {t('face.autoSwitchLabel')}
                  </div>
                  <div className="text-[10px] text-slate-400 leading-snug">
                    {t('face.autoSwitchDesc')}
                  </div>
                </div>
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Per-User Biometric Posture Log in Live AI Studio */}
      <BiometricLogPanel
        userId={prefs.userId}
        displayName={prefs.displayName}
        enabled={Boolean(prefs.biometricLogEnabled)}
        entries={biometricLogs}
        onToggleEnabled={onToggleBiometricLog}
        onClearLog={onClearBiometricLogs}
      />

      {/* 60-Second Two-Phase Calibration Modal */}
      {calibModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#334155]/70 pb-3">
              <h3 className="text-base font-bold text-white">{t('live.calibModalTitle')}</h3>
              <button
                onClick={() => setCalibModalOpen(false)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {calibPhase !== 'DONE' ? (
              <>
                <div className="text-center py-5 rounded-xl bg-[#0B1120] border border-[#334155]/70 space-y-1.5">
                  <div className="text-xs font-semibold text-[#00C49A] px-3">
                    {t('live.calibModalPhase', { phase: calibPhase === 'A' ? 1 : 2, sec: calibSecondsLeft })}
                  </div>
                  <div className="text-5xl font-extrabold font-mono tabular-nums text-white">
                    {calibSecondsLeft}s
                  </div>
                  <div className="text-xs font-semibold text-slate-200 px-4 pt-1">
                    {calibPhase === 'A' ? t('live.calibPhaseATitle') : t('live.calibPhaseBTitle')}
                  </div>
                  <div className="text-[11px] text-slate-400 px-4 leading-relaxed">
                    {calibPhase === 'A' ? t('live.calibPhaseADesc') : t('live.calibPhaseBDesc')}
                  </div>
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      if (calibPhase === 'A') {
                        setCalibPhase('B');
                        setCalibSecondsLeft(30);
                      } else {
                        finalizeCalibration();
                      }
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#00C49A] text-[#0B1120] text-xs font-bold"
                  >
                    {calibPhase === 'A' ? t('home.nextStep') : t('live.calibModalDone')}
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[#00C49A]/15 border border-[#00C49A]/40 text-xs text-[#00C49A] font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{t('live.calibDoneTitle')}</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {t('live.calibDoneDesc', {
                    name: prefs.displayName,
                    width: prefs.personalBaseline.shoulderPixelWidth,
                    offset: String(prefs.personalBaseline.neutralNeckOffsetDeg ?? 0),
                  })}
                </p>
                <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                  <div className="p-3 rounded-xl bg-[#0B1120] border border-[#334155]/70">
                    <span className="text-slate-400 font-sans block">Mean μ₀</span>
                    <span className="text-white font-bold">{prefs.personalBaseline.cervicalFlexion.mean}°</span>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0B1120] border border-[#334155]/70">
                    <span className="text-slate-400 font-sans block">Floor σ₀</span>
                    <span className="text-white font-bold">{prefs.personalBaseline.cervicalFlexion.stdDev}°</span>
                  </div>
                </div>
                <button
                  onClick={() => setCalibModalOpen(false)}
                  className="w-full py-2.5 rounded-xl bg-[#00C49A] text-[#0B1120] text-xs font-bold"
                >
                  {t('live.doneBtn')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create New Isolated Profile for Unrecognized Detected Face */}
      {createFaceModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFaceUserSubmit}
            className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#334155]/70 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">{t('face.createModalTitle')}</h3>
                <p className="text-xs text-slate-400 mt-0.5">{t('face.createModalDesc')}</p>
              </div>
              <button
                type="button"
                onClick={() => setCreateFaceModalOpen(false)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  {t('face.displayNameLabel')}
                </label>
                <input
                  type="text"
                  required
                  value={newFaceName}
                  onChange={(e) => setNewFaceName(e.target.value)}
                  placeholder={t('shell.displayNamePlaceholder')}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B1120] border border-[#334155] text-white focus:outline-none focus:border-[#00C49A]"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  {t('face.emailLabel')}
                </label>
                <input
                  type="email"
                  value={newFaceEmail}
                  onChange={(e) => setNewFaceEmail(e.target.value)}
                  placeholder={t('shell.emailPlaceholder')}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B1120] border border-[#334155] text-white focus:outline-none focus:border-[#00C49A]"
                />
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCreateFaceModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-[#1E293B] text-slate-300 text-xs font-semibold"
              >
                {t('shell.cancel')}
              </button>
              <button
                type="submit"
                disabled={creatingFaceUser || !newFaceName.trim()}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold disabled:opacity-60"
              >
                {creatingFaceUser ? t('shell.creating') : t('shell.createSwitch')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
