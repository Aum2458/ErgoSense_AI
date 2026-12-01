import {
  BiomechanicalState,
  PersonalBaseline,
  ExerciseSessionState,
  ExerciseType,
  ExerciseFSMState,
  ResolvedErgonomicMode,
} from '../types/ergosense.ts';

export interface Point3D {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface LandmarkFrame {
  landmarks: Point3D[];
  timestamp: number;
}

export interface ComplementaryFusionResult {
  thetaFusedDeg: number;
  thetaCvDeg: number;
  devicePitchDeg: number;
  gyroRateDegPerSec: number;
  alpha: number;
}

export type PostureIssueCategory =
  | 'Optimal'
  | 'Neck Flexion'
  | 'Shoulder Asymmetry'
  | 'Torso Lean'
  | 'Viewing Distance'
  | 'Multiple Deviations';

export interface PostureCorrectionAnalysis {
  hasIssue: boolean;
  issueType: PostureIssueCategory;
  severity: 'optimal' | 'attention' | 'severe';
  headline: string;
  guidance: string;
  actionItems: string[];
}

export interface BiomechanicalMetrics {
  cervicalAngleDeg: number;       // theta_fused / responsive filtered cervical angle
  rawCvCervicalDeg: number;       // calibrated CV cervical angle
  rawUncalibratedNeckDeg: number; // uncalibrated raw neck angle before baseline subtraction
  rawTorsoDeg: number;            // uncalibrated raw torso lean before baseline subtraction
  rawShoulderTiltDeg: number;     // uncalibrated raw shoulder tilt before baseline subtraction
  midShoulderZ: number;           // current mid-shoulder depth for baseline capture
  devicePitchDeg: number;         // theta_device_pitch
  torsoInclinationDeg: number;    // theta_torso
  shoulderAsymmetryRatio: number; // Delta_shoulder
  shoulderTiltDeg: number;
  shoulderWidthPx: number;
  viewingDistanceCm: number;      // D_cm
  zScore: number;                 // signed/max personal Z_i
  landmarkConfidence: number;     // mean visibility
  hipsVisible: boolean;
  microMotionVariance: number;    // sigma^2_motion
  state: BiomechanicalState;
  deviationRatio: number;         // P_dev in 30s rolling buffer
  guidanceText: string;
  correction: PostureCorrectionAnalysis;
}

// Default baseline when not yet calibrated
export const DEFAULT_PERSONAL_BASELINE: PersonalBaseline = {
  cervicalFlexion: { mean: 11.5, stdDev: 3.5, minComfortable: 4.0, maxComfortable: 16.0 },
  torsoInclination: { mean: 4.0, stdDev: 2.5, minComfortable: 0.0, maxComfortable: 10.0 },
  shoulderAsymmetry: { mean: 0.02, stdDev: 0.025, minComfortable: 0.0, maxComfortable: 0.06 },
  baselineZDepth: -0.45,
  shoulderPixelWidth: 185,
  calibratedAt: Date.now(),
  isCalibrated: false,
  phaseACompleted: false,
  phaseBCompleted: false,
};

export interface ErgonomicDistanceTargets {
  referenceDistanceCm: number;
  minSafeCm: number;
  maxSafeCm: number;
  maxWarnCm: number;
}

export function getErgonomicDistanceTargets(
  mode: ResolvedErgonomicMode = 'desktop'
): ErgonomicDistanceTargets {
  if (mode === 'mobile') {
    return {
      referenceDistanceCm: 40,
      minSafeCm: 35,
      maxSafeCm: 60,
      maxWarnCm: 68,
    };
  }
  return {
    referenceDistanceCm: 50,
    minSafeCm: 45,
    maxSafeCm: 70,
    maxWarnCm: 75,
  };
}

/**
 * Computes actionable, step-by-step body-balance correction guidance for any combination of
 * neck flexion, shoulder asymmetry, torso lean, or viewing distance deviations.
 */
export function getPostureCorrectionGuidance(params: {
  neckFlexionDeg: number;
  shoulderTiltDeg: number;
  torsoInclinationDeg: number;
  viewingDistanceCm: number;
  neckThresholdDeg?: number;
  shoulderThresholdDeg?: number;
  torsoThresholdDeg?: number;
  mode?: ResolvedErgonomicMode;
}): PostureCorrectionAnalysis {
  const mode = params.mode ?? 'desktop';
  const distTargets = getErgonomicDistanceTargets(mode);
  const neckLimit = params.neckThresholdDeg ?? 15;
  const shoulderLimit = params.shoulderThresholdDeg ?? 4;
  const torsoLimit = params.torsoThresholdDeg ?? 6;

  const neckOut = params.neckFlexionDeg > neckLimit;
  const shoulderOut = Math.abs(params.shoulderTiltDeg) >= shoulderLimit;
  const torsoOut = params.torsoInclinationDeg > torsoLimit;
  const tooClose = params.viewingDistanceCm > 0 && params.viewingDistanceCm < distTargets.minSafeCm;
  const tooFar = params.viewingDistanceCm > distTargets.maxWarnCm;

  const actionItems: string[] = [];
  const activeIssues: Exclude<PostureIssueCategory, 'Optimal' | 'Multiple Deviations'>[] = [];

  if (neckOut) {
    activeIssues.push('Neck Flexion');
    actionItems.push(
      `Neck / Head Balance (${params.neckFlexionDeg.toFixed(1)}° vs < ${neckLimit}°): Align your ears directly above your shoulders and tuck your chin gently—avoid pushing your face forward toward the camera.`
    );
  }

  if (shoulderOut) {
    activeIssues.push('Shoulder Asymmetry');
    actionItems.push(
      `Shoulder & Torso Balance (${Math.abs(params.shoulderTiltDeg).toFixed(1)}° tilt vs < ${shoulderLimit}°): Keep both shoulders relaxed at the same height, plant both feet flat on the floor, and distribute weight evenly across left and right.`
    );
  }

  if (torsoOut) {
    activeIssues.push('Torso Lean');
    actionItems.push(
      `Torso Alignment (${params.torsoInclinationDeg.toFixed(1)}° lean vs ≤ ${torsoLimit}°): Keep both shoulders relaxed at the same height, plant both feet flat on the floor, and distribute weight evenly across left and right.`
    );
  }

  if (tooClose || tooFar) {
    activeIssues.push('Viewing Distance');
    actionItems.push(
      mode === 'mobile'
        ? `Distance & Camera Balance (${Math.round(params.viewingDistanceCm)} cm vs ${distTargets.minSafeCm}–${distTargets.maxSafeCm} cm): Hold or prop your phone around 38–55 cm away and raise the screen closer to eye level to reduce neck drop.`
        : `Distance & Camera Balance (${Math.round(params.viewingDistanceCm)} cm vs ${distTargets.minSafeCm}–${distTargets.maxSafeCm} cm): Adjust your seating distance to ~50–65 cm and keep the camera near eye level so your head and both shoulders are framed cleanly.`
    );
  }

  if (activeIssues.length === 0) {
    return {
      hasIssue: false,
      issueType: 'Optimal',
      severity: 'optimal',
      headline: 'Balanced Posture',
      guidance: `Balanced Posture — ears aligned above shoulders, shoulders level, and safe ${distTargets.minSafeCm}–${distTargets.maxSafeCm} cm distance.`,
      actionItems: [
        'Balanced Posture maintained. Keep your shoulders relaxed, both feet grounded, and violation auto-captures paused.',
      ],
    };
  }

  const issueType: PostureIssueCategory =
    activeIssues.length > 1 ? 'Multiple Deviations' : activeIssues[0];

  const isSevere =
    params.neckFlexionDeg > neckLimit + 7 ||
    Math.abs(params.shoulderTiltDeg) >= shoulderLimit + 2 ||
    params.torsoInclinationDeg > torsoLimit + 5 ||
    activeIssues.length >= 2;

  const headline =
    activeIssues.length > 1
      ? `${activeIssues.length} Body-Balance Adjustments Needed`
      : `Adjust ${activeIssues[0]}`;

  return {
    hasIssue: true,
    issueType,
    severity: isSevere ? 'severe' : 'attention',
    headline,
    guidance: actionItems[0],
    actionItems,
  };
}

/**
 * Composite ErgoScore Formula (0 - 100):
 * ErgoScore = 0.35*S_spine + 0.20*S_eye + 0.20*S_fatigue + 0.15*S_breaks + 0.10*S_recovery
 */
export function computeCompositeErgoScore(weights: {
  spine: number;
  eye: number;
  fatigue: number;
  breaks: number;
  recovery: number;
}): number {
  const raw =
    0.35 * weights.spine +
    0.2 * weights.eye +
    0.2 * weights.fatigue +
    0.15 * weights.breaks +
    0.1 * weights.recovery;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Synthesizes 33 MediaPipe-compatible landmarks from ergonomic angles so
 * Simulation Mode runs through the identical MovementEngine math pipeline.
 */
export function generateSimulatedLandmarks(params: {
  neckDeg: number;
  shoulderTiltDeg: number;
  torsoLeanDeg: number;
  distanceCm: number;
}): Point3D[] {
  const pts: Point3D[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: -0.35,
    visibility: 0.96,
  }));

  const scale = Math.max(0.65, Math.min(1.45, 50 / Math.max(30, params.distanceCm)));
  const halfShoulder = 0.145 * scale;
  const shoulderY = 0.56;
  const shoulderTiltOffset = Math.tan((params.shoulderTiltDeg * Math.PI) / 180) * halfShoulder;

  const torsoShiftX = Math.sin((params.torsoLeanDeg * Math.PI) / 180) * 0.12;
  const neckRad = (params.neckDeg * Math.PI) / 180;
  const neckHeight = 0.18 * scale;
  const midShoulderX = 0.5 + torsoShiftX;

  const earX = midShoulderX + Math.sin(neckRad) * neckHeight;
  const earY = shoulderY - Math.cos(neckRad) * neckHeight;
  const earZ = -0.36;
  const earSpan = 0.055 * scale;

  // Nose & Ears
  pts[0] = { x: earX + 0.008, y: earY + 0.015, z: -0.39, visibility: 0.98 };
  pts[7] = { x: earX - earSpan, y: earY, z: earZ, visibility: 0.97 };
  pts[8] = { x: earX + earSpan, y: earY, z: earZ, visibility: 0.97 };

  // Shoulders (11 Left, 12 Right)
  pts[11] = { x: midShoulderX - halfShoulder, y: shoulderY - shoulderTiltOffset, z: -0.36, visibility: 0.98 };
  pts[12] = { x: midShoulderX + halfShoulder, y: shoulderY + shoulderTiltOffset, z: -0.36, visibility: 0.98 };

  // Elbows & Wrists
  pts[13] = { x: pts[11].x - 0.04, y: pts[11].y + 0.18, z: -0.32, visibility: 0.9 };
  pts[14] = { x: pts[12].x + 0.04, y: pts[12].y + 0.18, z: -0.32, visibility: 0.9 };
  pts[15] = { x: pts[13].x + 0.03, y: pts[13].y + 0.15, z: -0.38, visibility: 0.85 };
  pts[16] = { x: pts[14].x - 0.03, y: pts[14].y + 0.15, z: -0.38, visibility: 0.85 };

  // Hips (occluded visibility < 0.5 when seated close, visible when further)
  const hipVis = params.distanceCm > 62 ? 0.82 : 0.42;
  pts[23] = { x: 0.5 - halfShoulder * 0.72, y: 0.86, z: -0.3, visibility: hipVis };
  pts[24] = { x: 0.5 + halfShoulder * 0.72, y: 0.86, z: -0.3, visibility: hipVis };

  return pts;
}

export class MovementEngine {
  private smoothedLandmarks: Point3D[] = [];
  private readonly alpha = 0.45; // Fast responsive EMA landmark smoothing
  private readonly compAlpha = 0.96; // Complementary Filter gyroscope weight
  private prevFusedAngleDeg: number | null = null;
  private prevCvFilteredDeg: number | null = null;
  private prevDistanceCm: number | null = null;
  private distanceHistory: number[] = [];
  private initialUncalibratedZ: number | null = null;
  private sessionAutoAnchorShoulderPx: number | null = null;
  private sessionAutoAnchorSamples: number[] = [];
  private prevFusionTimestamp: number = Date.now();
  private focalLengthPx = 650;

  // 30-Second Rolling Temporal Buffer (stores recent deviation flags)
  private rollingBuffer: { timestamp: number; isDeviated: boolean }[] = [];
  private readonly rollingWindowMs = 30000;

  // Micro-motion variance tracking over rolling 5 minutes
  private motionHistory: { timestamp: number; x: number; y: number }[] = [];
  private readonly motionWindowMs = 300000;

  // Static load session timer
  private lastSubstantialMovementTime = Date.now();
  private lastAlertTime = 0;
  private readonly alertCooldownMs = 180000; // 3 minutes hysteresis cooldown

  // Closed-loop active baseline
  private activeBaseline: PersonalBaseline;

  // Exercise FSM Tracker
  private exerciseState: ExerciseSessionState = {
    exercise: 'squats',
    fsmState: 'READY',
    reps: 0,
    tempoSec: 0,
    symmetryScore: 95,
    currentDepthPct: 0,
    guidanceCue: 'Stand tall with feet shoulder-width apart to begin.',
  };
  private repStartTime = 0;

  private factoryElevationHistory: { timestamp: number; elevated: boolean }[] = [];
  private swayCenterHistory: { timestamp: number; x: number }[] = [];

  constructor(initialBaseline: PersonalBaseline = DEFAULT_PERSONAL_BASELINE) {
    this.activeBaseline = { ...initialBaseline };
  }

  public setBaseline(baseline: PersonalBaseline) {
    this.activeBaseline = { ...baseline };
  }

  public getBaseline(): PersonalBaseline {
    return this.activeBaseline;
  }

  public resetFilterState() {
    this.smoothedLandmarks = [];
    this.prevFusedAngleDeg = null;
    this.prevCvFilteredDeg = null;
    this.prevDistanceCm = null;
    this.distanceHistory = [];
    this.initialUncalibratedZ = null;
    this.sessionAutoAnchorShoulderPx = null;
    this.sessionAutoAnchorSamples = [];
    this.rollingBuffer = [];
  }

  public canTriggerCooldownAlert(now: number = Date.now()): boolean {
    if (now - this.lastAlertTime >= this.alertCooldownMs) {
      this.lastAlertTime = now;
      return true;
    }
    return false;
  }

  /**
   * Complementary Filter Sensor Fusion (CV + IMU):
   * theta_fused(t) = alpha * (theta_fused(t-1) + omega_gyro(t)*dt) + (1 - alpha) * (theta_CV(t) - theta_device_pitch(t))
   * Uses alpha = 0.96 for gyroscope continuity and 0.04 for drift-free CV/accelerometer correction.
   */
  public fuseImuWithCv(
    thetaCvDeg: number,
    devicePitchDeg: number = 0,
    gyroRateDegPerSec: number = 0,
    timestamp: number = Date.now()
  ): ComplementaryFusionResult {
    const pitchDecoupledCv = Math.max(0, thetaCvDeg - devicePitchDeg * 0.25);
    if (this.prevFusedAngleDeg === null) {
      this.prevFusionTimestamp = timestamp;
      this.prevFusedAngleDeg = pitchDecoupledCv;
    }
    const dt = Math.max(0.01, Math.min(0.25, (timestamp - this.prevFusionTimestamp) / 1000));
    this.prevFusionTimestamp = timestamp;

    const gyroIntegrated = this.prevFusedAngleDeg + gyroRateDegPerSec * dt;
    const fused = this.compAlpha * gyroIntegrated + (1 - this.compAlpha) * pitchDecoupledCv;
    this.prevFusedAngleDeg = fused;

    return {
      thetaFusedDeg: Number(Math.max(0, fused).toFixed(1)),
      thetaCvDeg: Number(thetaCvDeg.toFixed(1)),
      devicePitchDeg: Number(devicePitchDeg.toFixed(1)),
      gyroRateDegPerSec: Number(gyroRateDegPerSec.toFixed(2)),
      alpha: this.compAlpha,
    };
  }

  /**
   * Responsive EMA low-pass filtering on raw landmarks
   */
  public smoothLandmarks(raw: Point3D[]): Point3D[] {
    if (!this.smoothedLandmarks || this.smoothedLandmarks.length !== raw.length) {
      this.smoothedLandmarks = raw.map((p) => ({ ...p }));
      return this.smoothedLandmarks;
    }

    this.smoothedLandmarks = raw.map((p, i) => {
      const prev = this.smoothedLandmarks[i];
      return {
        x: this.alpha * p.x + (1 - this.alpha) * prev.x,
        y: this.alpha * p.y + (1 - this.alpha) * prev.y,
        z: this.alpha * p.z + (1 - this.alpha) * prev.z,
        visibility: p.visibility !== undefined ? p.visibility : 1.0,
      };
    });

    return this.smoothedLandmarks;
  }

  /**
   * Computes raw cervical flexion angle from the normalized angle between mid-shoulder,
   * ear/head midpoint, and vertical axis with below-eye laptop & mobile camera pitch compensation.
   */
  public computeRawNeckFlexionDeg(
    lm: Point3D[],
    imuPitchOffsetDeg: number = 0,
    mode: ResolvedErgonomicMode = 'desktop'
  ): number {
    const nose = lm[0];
    const leftEarVis = lm[7]?.visibility ?? 1.0;
    const rightEarVis = lm[8]?.visibility ?? 1.0;

    // Weight visible ears cleanly; fall back gracefully toward nose when one ear is turned away
    let midEarX = (lm[7].x + lm[8].x) / 2;
    let midEarY = (lm[7].y + lm[8].y) / 2;
    let midEarZ = (lm[7].z + lm[8].z) / 2;

    if (leftEarVis < 0.45 && rightEarVis >= 0.45) {
      midEarX = lm[8].x * 0.7 + nose.x * 0.3;
      midEarY = lm[8].y;
      midEarZ = lm[8].z;
    } else if (rightEarVis < 0.45 && leftEarVis >= 0.45) {
      midEarX = lm[7].x * 0.7 + nose.x * 0.3;
      midEarY = lm[7].y;
      midEarZ = lm[7].z;
    }

    const midShoulder = {
      x: (lm[11].x + lm[12].x) / 2,
      y: (lm[11].y + lm[12].y) / 2,
      z: (lm[11].z + lm[12].z) / 2,
    };

    const shoulderWidth2D = Math.hypot(lm[11].x - lm[12].x, lm[11].y - lm[12].y) || 0.28;
    const earVerticalSpan = Math.max(0.015, midShoulder.y - midEarY);

    // 1. Normalized frontal angle between ear/head midpoint, mid-shoulder, and vertical axis
    const lateralAngleDeg = Math.atan2(Math.abs(midEarX - midShoulder.x), earVerticalSpan) * (180 / Math.PI);

    // 2. Forward head protrusion beyond natural front-facing webcam / mobile depth offset
    const headDepthZ = midEarZ * 0.65 + nose.z * 0.35;
    const normalizedForwardDepth = Math.max(0, -(headDepthZ - midShoulder.z) / shoulderWidth2D);
    const depthNeutral = mode === 'mobile' ? 0.72 : 0.66;
    const depthProtrusion = Math.max(0, normalizedForwardDepth - depthNeutral);

    // 3. Chin / nose drop below ear line + vertical foreshortening below typical camera angle
    const noseDropNeutral = mode === 'mobile' ? 0.16 : 0.13;
    const verticalNeutral = mode === 'mobile' ? 0.38 : 0.42;
    const noseDropRatio = Math.max(0, (nose.y - midEarY) / shoulderWidth2D - noseDropNeutral);
    const verticalRatio = earVerticalSpan / shoulderWidth2D;
    const verticalCompression = Math.max(0, verticalNeutral - verticalRatio);

    // Camera / device pitch compensation (prevents below-eye webcam or handheld phone tilt from inflating upright readings)
    const pitchCompensationDeg = Math.max(
      0,
      Math.min(mode === 'mobile' ? 12 : 9, Math.max(0, imuPitchOffsetDeg) * 0.25)
    );
    const rawForwardDeg = Math.max(
      0,
      depthProtrusion * 65 + noseDropRatio * 130 + verticalCompression * 95 - pitchCompensationDeg
    );

    const combinedDeg = Math.min(48, Math.hypot(lateralAngleDeg, rawForwardDeg));
    return Number(combinedDeg.toFixed(1));
  }

  /**
   * Evaluates biomechanical state from 33 MediaPipe Pose landmarks + optional IMU sensor fusion
   */
  public processFrame(
    rawLandmarks: Point3D[],
    timestamp: number = Date.now(),
    videoWidth: number = 640,
    imuPitchOffsetDeg: number = 0,
    gyroRateDegPerSec: number = 0,
    thresholds?: {
      neckThresholdDeg?: number;
      shoulderThresholdDeg?: number;
      mode?: ResolvedErgonomicMode;
      deviceRollDeg?: number;
      videoHeight?: number;
      autoAnchorUncalibrated?: boolean;
    }
  ): BiomechanicalMetrics {
    if (!rawLandmarks || rawLandmarks.length < 25) {
      return this.createUnreliableMetrics('Camera feed unavailable or landmarks undetected.');
    }

    const mode: ResolvedErgonomicMode = thresholds?.mode ?? 'desktop';
    const distTargets = getErgonomicDistanceTargets(mode);
    const deviceRollDeg = Math.max(-20, Math.min(20, thresholds?.deviceRollDeg ?? 0));

    const lm = this.smoothLandmarks(rawLandmarks);

    // Upper-body landmark confidence check (< 0.65 -> UNRELIABLE_VIEW)
    const upperBodyIndices = [0, 7, 8, 11, 12];
    const meanConfidence =
      upperBodyIndices.reduce((acc, idx) => acc + (lm[idx]?.visibility ?? 1.0), 0) /
      upperBodyIndices.length;

    if (meanConfidence < 0.65) {
      return this.createUnreliableMetrics('Adjust camera angle or lighting to align face and shoulders.');
    }

    const midShoulder = {
      x: (lm[11].x + lm[12].x) / 2,
      y: (lm[11].y + lm[12].y) / 2,
      z: (lm[11].z + lm[12].z) / 2,
    };

    // 1. Calibrated Cervical Flexion with ±2° Deadband & Responsive Smoothing Filter
    const rawUncalibratedNeckDeg = this.computeRawNeckFlexionDeg(lm, imuPitchOffsetDeg, mode);
    let rawCvCervicalDeg = rawUncalibratedNeckDeg;

    if (this.activeBaseline.isCalibrated) {
      const baselineNeckDeg =
        this.activeBaseline.neutralNeckOffsetDeg ?? this.activeBaseline.cervicalFlexion.mean;
      const relativeNeck = rawUncalibratedNeckDeg - baselineNeckDeg;
      rawCvCervicalDeg =
        Math.abs(relativeNeck) <= 2.0 ? 0 : Number(Math.max(0, relativeNeck - 2.0).toFixed(1));
    }

    let cervicalAngleDeg = rawCvCervicalDeg;
    if (Math.abs(gyroRateDegPerSec) >= 0.01) {
      const fusion = this.fuseImuWithCv(rawCvCervicalDeg, imuPitchOffsetDeg, gyroRateDegPerSec, timestamp);
      cervicalAngleDeg = fusion.thetaFusedDeg;
    } else {
      if (this.prevCvFilteredDeg === null) {
        this.prevCvFilteredDeg = rawCvCervicalDeg;
      } else {
        // Smoothing deadband (±2°): damp subtle micro-motion without delaying genuine posture shifts
        const delta = Math.abs(rawCvCervicalDeg - this.prevCvFilteredDeg);
        const emaWeight = delta <= 2.0 ? 0.18 : 0.55;
        const nextFiltered = emaWeight * rawCvCervicalDeg + (1 - emaWeight) * this.prevCvFilteredDeg;
        this.prevCvFilteredDeg = rawCvCervicalDeg === 0 && nextFiltered <= 0.35 ? 0 : nextFiltered;
      }
      cervicalAngleDeg = Number(Math.max(0, this.prevCvFilteredDeg).toFixed(1));
    }

    // 2. Hip Visibility Check & Seated Desk Occlusion Fallback
    const leftHipVis = lm[23]?.visibility ?? 0;
    const rightHipVis = lm[24]?.visibility ?? 0;
    const hipsVisible = Math.min(leftHipVis, rightHipVis) >= 0.5;

    let rawTorsoDeg = 0;
    let shoulderAsymmetryRatio = 0;

    const shoulderDx = lm[11].x - lm[12].x;
    const shoulderDy = lm[11].y - lm[12].y;
    const shoulderDz = lm[11].z - lm[12].z;
    const shoulderWidth3D = Math.sqrt(shoulderDx ** 2 + shoulderDy ** 2 + shoulderDz ** 2) || 0.35;
    const shoulderWidthPx = Math.max(40, Math.hypot(shoulderDx, shoulderDy) * videoWidth);

    const signedShoulderTiltRad = Math.atan2(
      lm[11].y - lm[12].y,
      Math.abs(lm[11].x - lm[12].x) || 0.001
    );
    const signedShoulderTiltDeg = signedShoulderTiltRad * (180 / Math.PI);
    // Compensate shoulder tilt for handheld/propped device roll so tilted phones do not trigger false unevenness
    const rollCompensatedTiltDeg = Math.abs(signedShoulderTiltDeg - deviceRollDeg);
    const rawShoulderTiltDeg = Number(
      (Math.abs(deviceRollDeg) > 0.5 && rollCompensatedTiltDeg <= 0.8 ? 0 : rollCompensatedTiltDeg).toFixed(1)
    );

    let shoulderTiltDeg = rawShoulderTiltDeg;
    if (this.activeBaseline.isCalibrated && this.activeBaseline.neutralShoulderTiltDeg !== undefined) {
      const deltaSh = Math.max(0, rawShoulderTiltDeg - this.activeBaseline.neutralShoulderTiltDeg);
      shoulderTiltDeg = deltaSh <= 1.0 ? 0 : Number(deltaSh.toFixed(1));
    }

    if (hipsVisible) {
      const midHip = {
        x: (lm[23].x + lm[24].x) / 2,
        y: (lm[23].y + lm[24].y) / 2,
        z: (lm[23].z + lm[24].z) / 2,
      };
      const torsoVec = {
        x: midShoulder.x - midHip.x,
        y: midShoulder.y - midHip.y,
        z: midShoulder.z - midHip.z,
      };
      const torsoMag = Math.sqrt(torsoVec.x ** 2 + torsoVec.y ** 2 + torsoVec.z ** 2) || 1;
      const torsoCos = Math.max(-1, Math.min(1, (torsoVec.y * -1) / torsoMag));
      rawTorsoDeg = Number((Math.acos(torsoCos) * (180 / Math.PI)).toFixed(1));
      shoulderAsymmetryRatio = Number((Math.abs(lm[11].y - lm[12].y) / torsoMag).toFixed(3));
    } else {
      // Seated Hip-Occlusion Fallback anchored to calibrated or initial Z depth
      if (this.initialUncalibratedZ === null) {
        this.initialUncalibratedZ = midShoulder.z;
      }
      const refZ = this.activeBaseline.isCalibrated
        ? this.activeBaseline.baselineZDepth
        : this.initialUncalibratedZ;
      shoulderAsymmetryRatio = Number((Math.abs(lm[11].y - lm[12].y) / shoulderWidth3D).toFixed(3));
      const zShift = midShoulder.z - refZ;
      const estimatedLean = Math.max(0, (-zShift - 0.03) * 25);
      rawTorsoDeg = Number(Math.min(35, estimatedLean).toFixed(1));
    }

    let torsoInclinationDeg = rawTorsoDeg;
    if (this.activeBaseline.isCalibrated && this.activeBaseline.neutralTorsoOffsetDeg !== undefined) {
      const deltaTorso = Math.max(0, rawTorsoDeg - this.activeBaseline.neutralTorsoOffsetDeg);
      torsoInclinationDeg = deltaTorso <= 1.5 ? 0 : Number((deltaTorso - 1.5).toFixed(1));
    }

    // 3. Robust Calibrated Viewing Distance Filter: D_cm(t) = D_0 * (W_shoulder,0 / W_shoulder(t))
    // Desktop D_0 = 50 cm (Safe 45-70 cm), Mobile D_0 = 40 cm (Safe 35-60 cm)
    const refD0 = distTargets.referenceDistanceCm;
    let rawDistanceCm: number;
    if (this.activeBaseline.isCalibrated && this.activeBaseline.shoulderPixelWidth > 40) {
      const calibWidth = this.activeBaseline.calibratedVideoWidth || videoWidth;
      const refShoulderPx = this.activeBaseline.shoulderPixelWidth * (videoWidth / calibWidth);
      rawDistanceCm = refD0 * (refShoulderPx / shoulderWidthPx);
    } else if (thresholds?.autoAnchorUncalibrated) {
      // Auto-anchor to user's initial balanced webcam framing (first 6 stable frames) so different camera FOVs
      // never falsely collapse to ~31 cm while still tracking real lean-in / lean-back accurately.
      const widthFrac = shoulderWidthPx / Math.max(1, videoWidth);
      if (
        this.sessionAutoAnchorShoulderPx === null &&
        widthFrac >= 0.22 &&
        widthFrac <= 0.72 &&
        rawShoulderTiltDeg < 6
      ) {
        const firstSample = this.sessionAutoAnchorSamples[0];
        if (
          firstSample === undefined ||
          Math.abs(shoulderWidthPx - firstSample) / Math.max(1, firstSample) <= 0.1
        ) {
          this.sessionAutoAnchorSamples.push(shoulderWidthPx);
          if (this.sessionAutoAnchorSamples.length >= 6) {
            const sorted = [...this.sessionAutoAnchorSamples].sort((a, b) => a - b);
            this.sessionAutoAnchorShoulderPx = sorted[Math.floor(sorted.length / 2)];
          }
        } else if (this.sessionAutoAnchorSamples.length > 0) {
          // User already moved noticeably from initial framing; lock immediately to initial stable samples
          const sorted = [...this.sessionAutoAnchorSamples].sort((a, b) => a - b);
          this.sessionAutoAnchorShoulderPx = sorted[Math.floor(sorted.length / 2)];
        }
      }
      const anchorPx =
        this.sessionAutoAnchorShoulderPx ??
        (this.sessionAutoAnchorSamples.length > 0
          ? this.sessionAutoAnchorSamples[0]
          : Math.max(80, (mode === 'mobile' ? 0.48 : 0.37) * videoWidth));
      rawDistanceCm = refD0 * (anchorPx / shoulderWidthPx);
    } else {
      // Uncalibrated baseline scaled proportionally to frame width & portrait/landscape aspect
      const isPortrait = (thresholds?.videoHeight ?? 0) > videoWidth;
      const shoulderFrac = mode === 'mobile' ? (isPortrait ? 0.52 : 0.42) : 0.36;
      const earFrac = mode === 'mobile' ? (isPortrait ? 0.19 : 0.15) : 0.138;
      const refShoulderPx = Math.max(80, shoulderFrac * videoWidth);
      const shoulderTriangulatedCm = refD0 * (refShoulderPx / shoulderWidthPx);
      const refEarPx = Math.max(28, earFrac * videoWidth);
      const earDistancePx = Math.max(15, Math.abs(lm[7].x - lm[8].x) * videoWidth);
      const earTriangulatedCm = refD0 * (refEarPx / earDistancePx);
      rawDistanceCm = 0.7 * shoulderTriangulatedCm + 0.3 * earTriangulatedCm;
    }

    const clampedDistCm = Math.max(25, Math.min(95, rawDistanceCm));
    this.distanceHistory.push(clampedDistCm);
    if (this.distanceHistory.length > 5) {
      this.distanceHistory.shift();
    }
    const sortedDist = [...this.distanceHistory].sort((a, b) => a - b);
    const medianDistCm = sortedDist[Math.floor(sortedDist.length / 2)];

    if (this.prevDistanceCm === null) {
      this.prevDistanceCm = medianDistCm;
    } else {
      const deltaDist = medianDistCm - this.prevDistanceCm;
      const rateLimitedDist = this.prevDistanceCm + Math.max(-6, Math.min(6, deltaDist));
      const distAlpha = Math.abs(rateLimitedDist - this.prevDistanceCm) <= 1.2 ? 0.15 : 0.3;
      this.prevDistanceCm = distAlpha * rateLimitedDist + (1 - distAlpha) * this.prevDistanceCm;
    }
    const viewingDistanceCm = Math.round(this.prevDistanceCm);

    // 4. Personal Baseline Z-Scores: directional flexion/lean above personal neutral baseline
    const zNeck =
      Math.max(0, cervicalAngleDeg - this.activeBaseline.cervicalFlexion.mean) /
      Math.max(this.activeBaseline.cervicalFlexion.stdDev, 2.0);

    const zTorso =
      Math.max(0, torsoInclinationDeg - this.activeBaseline.torsoInclination.mean) /
      Math.max(this.activeBaseline.torsoInclination.stdDev, 2.0);

    const zShoulder =
      Math.abs(shoulderAsymmetryRatio - this.activeBaseline.shoulderAsymmetry.mean) /
      Math.max(this.activeBaseline.shoulderAsymmetry.stdDev, 0.02);

    const maxZScore = Number(Math.max(zNeck, zTorso, zShoulder).toFixed(2));

    // 5. Micro-motion variance tracking over 5 minutes (detect "statue sitting")
    if (this.motionHistory.length === 0 && this.rollingBuffer.length === 0) {
      this.lastSubstantialMovementTime = timestamp;
    }
    this.motionHistory.push({ timestamp, x: lm[0].x, y: lm[0].y });
    this.motionHistory = this.motionHistory.filter((p) => timestamp - p.timestamp <= this.motionWindowMs);

    let microMotionVariance = 2.0;
    if (this.motionHistory.length >= 10) {
      const meanX = this.motionHistory.reduce((s, p) => s + p.x, 0) / this.motionHistory.length;
      const meanY = this.motionHistory.reduce((s, p) => s + p.y, 0) / this.motionHistory.length;
      const varSum = this.motionHistory.reduce((s, p) => s + (p.x - meanX) ** 2 + (p.y - meanY) ** 2, 0);
      microMotionVariance = Number(((varSum / this.motionHistory.length) * 10000).toFixed(2));
    }

    if (microMotionVariance > 4.0 || maxZScore > 3.0) {
      this.lastSubstantialMovementTime = timestamp;
    }

    // 6. 30-Second Rolling Temporal Buffer (P_dev >= 0.70 triggers SUSTAINED_DEVIATION)
    const neckLimit = thresholds?.neckThresholdDeg ?? 15;
    const shoulderLimit = thresholds?.shoulderThresholdDeg ?? 4;
    const torsoLimit = 6;

    const ergonomicLimitExceeded =
      cervicalAngleDeg > neckLimit ||
      shoulderTiltDeg >= shoulderLimit ||
      torsoInclinationDeg > torsoLimit ||
      viewingDistanceCm < distTargets.minSafeCm ||
      viewingDistanceCm > distTargets.maxWarnCm;

    const zScoreExceeded =
      maxZScore > 2.0 &&
      (cervicalAngleDeg > neckLimit * 0.9 ||
        torsoInclinationDeg > torsoLimit * 0.9 ||
        shoulderTiltDeg >= shoulderLimit);

    const isFrameDeviated = ergonomicLimitExceeded || zScoreExceeded;

    this.rollingBuffer.push({ timestamp, isDeviated: isFrameDeviated });
    this.rollingBuffer = this.rollingBuffer.filter((item) => timestamp - item.timestamp <= this.rollingWindowMs);

    const deviatedCount = this.rollingBuffer.filter((i) => i.isDeviated).length;
    const deviationRatio = this.rollingBuffer.length > 0 ? deviatedCount / this.rollingBuffer.length : 0;

    // 7. Actionable Body-Balance Correction Guidance + 5-State Hysteresis FSM
    const correction = getPostureCorrectionGuidance({
      neckFlexionDeg: cervicalAngleDeg,
      shoulderTiltDeg,
      torsoInclinationDeg,
      viewingDistanceCm,
      neckThresholdDeg: neckLimit,
      shoulderThresholdDeg: shoulderLimit,
      mode,
    });

    let state: BiomechanicalState = 'OPTIMAL';
    let guidanceText = correction.guidance;

    const staticDurationMins = (timestamp - this.lastSubstantialMovementTime) / 60000;

    if (staticDurationMins >= 40 && microMotionVariance < 1.2) {
      state = 'STATIC_FATIGUE';
      guidanceText = 'Prolonged static posture detected (40+ mins). Stand up for a 2-minute chest and neck stretch.';
    } else if (isFrameDeviated) {
      if (deviationRatio >= 0.7 && this.rollingBuffer.length >= 10) {
        state = 'SUSTAINED_DEVIATION';
        guidanceText = correction.guidance;
      } else {
        state = 'TRANSIENT_SHIFT';
        guidanceText = correction.hasIssue
          ? correction.guidance
          : 'Brief movement detected inside 30s buffer (alert suppressed).';
      }
    } else {
      state = 'OPTIMAL';
      guidanceText = correction.guidance;
    }

    return {
      cervicalAngleDeg,
      rawCvCervicalDeg,
      rawUncalibratedNeckDeg,
      rawTorsoDeg,
      rawShoulderTiltDeg,
      midShoulderZ: Number(midShoulder.z.toFixed(3)),
      devicePitchDeg: Number(imuPitchOffsetDeg.toFixed(1)),
      torsoInclinationDeg,
      shoulderAsymmetryRatio,
      shoulderTiltDeg,
      shoulderWidthPx: Math.round(shoulderWidthPx),
      viewingDistanceCm,
      zScore: maxZScore,
      landmarkConfidence: Number(meanConfidence.toFixed(2)),
      hipsVisible,
      microMotionVariance,
      state,
      deviationRatio: Number(deviationRatio.toFixed(2)),
      guidanceText,
      correction,
    };
  }

  /**
   * Closed-Loop Adaptive Baseline Tuning
   * User clicks "I'm Comfortable / False Alert" -> widens sigma_0 by 10%
   */
  public recordComfortableFeedback(currentCervical: number, currentTorso: number) {
    const prev = this.activeBaseline;
    this.activeBaseline = {
      ...prev,
      cervicalFlexion: {
        ...prev.cervicalFlexion,
        stdDev: Number(Math.min(prev.cervicalFlexion.stdDev * 1.1, 8.0).toFixed(2)),
        mean: Number((prev.cervicalFlexion.mean * 0.9 + currentCervical * 0.1).toFixed(1)),
      },
      torsoInclination: {
        ...prev.torsoInclination,
        stdDev: Number(Math.min(prev.torsoInclination.stdDev * 1.1, 7.0).toFixed(2)),
        mean: Number((prev.torsoInclination.mean * 0.9 + currentTorso * 0.1).toFixed(1)),
      },
    };
    return this.activeBaseline;
  }

  /**
   * Adaptive Threshold Tightening
   */
  public tightenThresholds() {
    const prev = this.activeBaseline;
    this.activeBaseline = {
      ...prev,
      cervicalFlexion: {
        ...prev.cervicalFlexion,
        stdDev: Number(Math.max(prev.cervicalFlexion.stdDev * 0.9, 2.0).toFixed(2)),
      },
      torsoInclination: {
        ...prev.torsoInclination,
        stdDev: Number(Math.max(prev.torsoInclination.stdDev * 0.9, 1.8).toFixed(2)),
      },
    };
    return this.activeBaseline;
  }

  /**
   * Exercise Form Coach 4-State Finite State Machine
   */
  public processExerciseFrame(
    exercise: ExerciseType,
    rawLandmarks: Point3D[],
    timestamp: number = Date.now()
  ): ExerciseSessionState {
    const lm = this.smoothLandmarks(rawLandmarks);

    if (exercise === 'squats') {
      const hipY = (lm[23].y + lm[24].y) / 2;
      const depthPct = Math.max(0, Math.min(100, Math.round(((hipY - 0.5) / 0.3) * 100)));
      const kneeSymmetry = Math.round(100 - Math.abs(lm[25].y - lm[26].y) * 200);

      const fsm = this.exerciseState.fsmState;
      let nextFsm: ExerciseFSMState = fsm;
      let cue = this.exerciseState.guidanceCue;

      if (fsm === 'READY') {
        if (depthPct > 20) {
          nextFsm = 'ECCENTRIC';
          this.repStartTime = timestamp;
          cue = 'Lowering with control. Keep knees tracking over toes.';
        } else {
          cue = 'Stand tall with feet shoulder-width apart to begin.';
        }
      } else if (fsm === 'ECCENTRIC') {
        if (depthPct >= 75) {
          nextFsm = 'HOLD';
          cue = 'Parallel depth reached! Hold steady.';
        } else {
          cue = `Lowering: ${depthPct}%. Drive hips back smoothly.`;
        }
      } else if (fsm === 'HOLD') {
        if (depthPct < 60) {
          nextFsm = 'CONCENTRIC';
          cue = 'Power up through midfoot and glutes.';
        }
      } else if (fsm === 'CONCENTRIC') {
        if (depthPct <= 15) {
          nextFsm = 'READY';
          this.exerciseState.reps += 1;
          const tempo = ((timestamp - this.repStartTime) / 1000).toFixed(1);
          cue = `Rep completed in ${tempo}s! Symmetry: ${kneeSymmetry}%. Reset for next rep.`;
        }
      }

      this.exerciseState = {
        ...this.exerciseState,
        exercise,
        fsmState: nextFsm,
        currentDepthPct: depthPct,
        symmetryScore: Math.max(70, Math.min(100, kneeSymmetry)),
        guidanceCue: cue,
      };
    } else if (exercise === 'chin_tucks') {
      const earZ = (lm[7].z + lm[8].z) / 2;
      const noseZ = lm[0].z;
      const tuckDepth = Math.max(0, Math.min(100, Math.round((noseZ - earZ + 0.05) * 800)));

      let nextFsm = this.exerciseState.fsmState;
      let cue = this.exerciseState.guidanceCue;

      if (this.exerciseState.fsmState === 'READY') {
        if (tuckDepth > 30) {
          nextFsm = 'ECCENTRIC';
          this.repStartTime = timestamp;
          cue = 'Glide chin horizontally back like making a gentle double chin.';
        }
      } else if (this.exerciseState.fsmState === 'ECCENTRIC') {
        if (tuckDepth > 65) {
          nextFsm = 'HOLD';
          cue = 'Hold cervical retraction. Lengthen the back of the neck.';
        }
      } else if (this.exerciseState.fsmState === 'HOLD') {
        if (tuckDepth < 40) {
          nextFsm = 'CONCENTRIC';
        }
      } else if (this.exerciseState.fsmState === 'CONCENTRIC') {
        if (tuckDepth < 20) {
          nextFsm = 'READY';
          this.exerciseState.reps += 1;
          cue = 'Rep complete. Relax jaw and repeat.';
        }
      }

      this.exerciseState = {
        ...this.exerciseState,
        exercise,
        fsmState: nextFsm,
        currentDepthPct: tuckDepth,
        symmetryScore: 96,
        guidanceCue: cue,
      };
    }

    return this.exerciseState;
  }

  public processFactoryArmCadence(rawLandmarks: Point3D[], timestamp: number = Date.now()): number {
    const lm = this.smoothLandmarks(rawLandmarks);
    const shoulderY = (lm[11].y + lm[12].y) / 2;
    const wristY = (lm[15].y + lm[16].y) / 2;
    const isElevated = wristY < shoulderY + 0.05;

    this.factoryElevationHistory.push({ timestamp, elevated: isElevated });
    this.factoryElevationHistory = this.factoryElevationHistory.filter((i) => timestamp - i.timestamp <= 60000);

    let transitions = 0;
    for (let i = 1; i < this.factoryElevationHistory.length; i++) {
      if (!this.factoryElevationHistory[i - 1].elevated && this.factoryElevationHistory[i].elevated) {
        transitions++;
      }
    }
    return transitions;
  }

  public processElderlySway(rawLandmarks: Point3D[], timestamp: number = Date.now()): number {
    const lm = this.smoothLandmarks(rawLandmarks);
    const midHipX = (lm[23].x + lm[24].x) / 2;
    this.swayCenterHistory.push({ timestamp, x: midHipX });
    this.swayCenterHistory = this.swayCenterHistory.filter((i) => timestamp - i.timestamp <= 10000);

    if (this.swayCenterHistory.length < 5) return 0.5;

    const meanX = this.swayCenterHistory.reduce((s, i) => s + i.x, 0) / this.swayCenterHistory.length;
    const variance =
      this.swayCenterHistory.reduce((s, i) => s + (i.x - meanX) ** 2, 0) / this.swayCenterHistory.length;
    return Number((Math.sqrt(variance) * 1000).toFixed(1));
  }

  private createUnreliableMetrics(guidance: string): BiomechanicalMetrics {
    return {
      cervicalAngleDeg: 10,
      rawCvCervicalDeg: 10,
      rawUncalibratedNeckDeg: 10,
      rawTorsoDeg: 4,
      rawShoulderTiltDeg: 0,
      midShoulderZ: -0.45,
      devicePitchDeg: 0,
      torsoInclinationDeg: 4,
      shoulderAsymmetryRatio: 0.02,
      shoulderTiltDeg: 0,
      shoulderWidthPx: 185,
      viewingDistanceCm: 55,
      zScore: 0.4,
      landmarkConfidence: 0.4,
      hipsVisible: false,
      microMotionVariance: 1.5,
      state: 'UNRELIABLE_VIEW',
      deviationRatio: 0,
      guidanceText: guidance,
      correction: {
        hasIssue: false,
        issueType: 'Optimal',
        severity: 'optimal',
        headline: 'Align Camera Framing',
        guidance,
        actionItems: [guidance],
      },
    };
  }
}
