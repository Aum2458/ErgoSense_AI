import { describe, it, expect } from 'vitest';
import {
  MovementEngine,
  DEFAULT_PERSONAL_BASELINE,
  computeCompositeErgoScore,
  generateSimulatedLandmarks,
  getPostureCorrectionGuidance,
  Point3D,
} from './movement-engine.ts';

function cloneBaseline() {
  return {
    ...DEFAULT_PERSONAL_BASELINE,
    cervicalFlexion: { ...DEFAULT_PERSONAL_BASELINE.cervicalFlexion },
    torsoInclination: { ...DEFAULT_PERSONAL_BASELINE.torsoInclination },
    shoulderAsymmetry: { ...DEFAULT_PERSONAL_BASELINE.shoulderAsymmetry },
  };
}

describe('MovementEngine — Complementary Filter (fuseImuWithCv)', () => {
  it('initializes fused angle with pitch-decoupled CV reading and alpha = 0.96', () => {
    const engine = new MovementEngine(cloneBaseline());
    const t0 = 1_000_000;

    // pitchDecoupledCv = 20 - 8 * 0.25 = 18.0
    // prevFusedAngleDeg bootstraps to 18.0 -> 0.96*(18 + 0) + 0.04*(18) = 18.0
    const res = engine.fuseImuWithCv(20, 8, 0, t0);

    expect(res.alpha).toBe(0.96);
    expect(res.thetaCvDeg).toBe(20);
    expect(res.devicePitchDeg).toBe(8);
    expect(res.thetaFusedDeg).toBe(18);
  });

  it('integrates gyroscope rate over dt and applies 0.96 / 0.04 complementary weighting', () => {
    const engine = new MovementEngine(cloneBaseline());
    const t0 = 1_000_000;

    // Step 1: Bootstrap at 10.0 deg (pitch = 0, gyro = 0)
    const first = engine.fuseImuWithCv(10, 0, 0, t0);
    expect(first.thetaFusedDeg).toBe(10);

    // Step 2: 200ms later (dt = 0.2s), gyro rotates +20 deg/s -> gyroIntegrated = 10 + 4 = 14.0
    // CV measures 15.0 deg -> fused = 0.96 * 14.0 + 0.04 * 15.0 = 13.44 + 0.60 = 14.04 -> 14.0
    const second = engine.fuseImuWithCv(15, 0, 20, t0 + 200);
    expect(second.thetaFusedDeg).toBe(14.0);

    // Step 3: 100ms later (dt = 0.1s), gyro = 10 deg/s -> gyroIntegrated = 14.04 + 1.0 = 15.04
    // CV spikes to 35.0 deg -> fused = 0.96 * 15.04 + 0.04 * 35.0 = 14.4384 + 1.4 = 15.8384 -> 15.8
    const third = engine.fuseImuWithCv(35, 0, 10, t0 + 300);
    expect(third.thetaFusedDeg).toBe(15.8);
  });

  it('dampens transient high-frequency CV noise spikes when gyroscope is stationary', () => {
    const engine = new MovementEngine(cloneBaseline());
    const t0 = 2_000_000;

    engine.fuseImuWithCv(12, 0, 0, t0);
    // Sudden noisy CV spike to 40 deg for 1 frame with 0 gyro rate:
    // 0.96 * 12 + 0.04 * 40 = 11.52 + 1.60 = 13.12 -> 13.1 (not 40!)
    const spiked = engine.fuseImuWithCv(40, 0, 0, t0 + 100);
    expect(spiked.thetaFusedDeg).toBe(13.1);
  });

  it('clamps dt to [0.01s, 0.25s] and prevents negative fused angles via pitch decoupling', () => {
    const engine = new MovementEngine(cloneBaseline());
    const t0 = 3_000_000;

    // Pitch decoupling drives target to max(0, 4 - 24 * 0.25) = 0
    const init = engine.fuseImuWithCv(4, 24, 0, t0);
    expect(init.thetaFusedDeg).toBe(0);

    // Large timestamp jump (+5000ms) must clamp dt to 0.25s:
    // gyroIntegrated = 0 + 40 * 0.25 = 10.0; CV decoupled = 10 -> fused = 10.0
    const clampedHigh = engine.fuseImuWithCv(10, 0, 40, t0 + 5000);
    expect(clampedHigh.thetaFusedDeg).toBe(10.0);

    // Very small timestamp jump (+1ms) must clamp dt to 0.01s:
    // gyroIntegrated = 10 + 100 * 0.01 = 11.0; CV = 11 -> fused = 11.0
    const clampedLow = engine.fuseImuWithCv(11, 0, 100, t0 + 5001);
    expect(clampedLow.thetaFusedDeg).toBe(11.0);
  });
});

describe('MovementEngine — 30-Second Rolling Buffer & Hysteresis FSM', () => {
  const optimalLandmarks = () =>
    generateSimulatedLandmarks({
      neckDeg: 10,
      shoulderTiltDeg: 0.4,
      torsoLeanDeg: 2,
      distanceCm: 56,
    });

  const deviatedLandmarks = () =>
    generateSimulatedLandmarks({
      neckDeg: 28,
      shoulderTiltDeg: 1.5,
      torsoLeanDeg: 6,
      distanceCm: 52,
    });

  it('remains OPTIMAL when aligned frames are inside the personal comfort envelope', () => {
    const engine = new MovementEngine(cloneBaseline());
    let t = 5_000_000;
    let metrics;

    for (let i = 0; i < 12; i++) {
      t += 1000;
      metrics = engine.processFrame(optimalLandmarks(), t, 640);
    }

    expect(metrics!.state).toBe('OPTIMAL');
    expect(metrics!.deviationRatio).toBe(0);
  });

  it('suppresses false alerts as TRANSIENT_SHIFT when < 10 frames or P_dev < 0.70 inside 30s window', () => {
    const engine = new MovementEngine(cloneBaseline());
    let t = 6_000_000;

    // 18 optimal frames over 18s (deviationRatio = 0)
    for (let i = 0; i < 18; i++) {
      t += 1000;
      engine.processFrame(optimalLandmarks(), t, 640);
    }

    // Brief 4-second reach / shoulder tilt (4 / 22 = 0.18 < 0.70 threshold)
    const reachLandmarks = () =>
      generateSimulatedLandmarks({
        neckDeg: 28,
        shoulderTiltDeg: 8,
        torsoLeanDeg: 8,
        distanceCm: 48,
      });

    let lastMetrics;
    for (let i = 0; i < 4; i++) {
      t += 1000;
      lastMetrics = engine.processFrame(reachLandmarks(), t, 640);
    }

    expect(lastMetrics!.deviationRatio).toBeLessThan(0.7);
    expect(lastMetrics!.state).toBe('TRANSIENT_SHIFT');
  });

  it('transitions to SUSTAINED_DEVIATION once rolling buffer >= 10 frames and P_dev >= 0.70', () => {
    const engine = new MovementEngine(cloneBaseline());
    let t = 7_000_000;
    let lastMetrics;

    // 20 consecutive deviated frames (1 per second = 20s window)
    for (let i = 0; i < 20; i++) {
      t += 1000;
      lastMetrics = engine.processFrame(deviatedLandmarks(), t, 640);
    }

    expect(lastMetrics!.deviationRatio).toBeGreaterThanOrEqual(0.7);
    expect(lastMetrics!.state).toBe('SUSTAINED_DEVIATION');
  });

  it('prunes samples older than 30,000 ms so the rolling window recovers cleanly', () => {
    const engine = new MovementEngine(cloneBaseline());
    let t = 8_000_000;

    // Fill 30s buffer with 15 deviated frames (0s..15s) -> P_dev = 1.0, SUSTAINED_DEVIATION
    let deviatedState;
    for (let i = 0; i < 15; i++) {
      t += 1000;
      deviatedState = engine.processFrame(deviatedLandmarks(), t, 640);
    }
    expect(deviatedState!.state).toBe('SUSTAINED_DEVIATION');
    expect(deviatedState!.deviationRatio).toBeGreaterThanOrEqual(0.7);

    // Settle Complementary Filter (alpha=0.96) over 4s at 10 Hz back into < 15 deg envelope,
    // then hold optimal posture for >30s so all prior deviated/settling frames expire from the 30s rolling buffer.
    for (let i = 0; i < 40; i++) {
      t += 100;
      engine.processFrame(optimalLandmarks(), t, 640);
    }

    t += 31_000;
    let recoveredState;
    for (let i = 0; i < 12; i++) {
      t += 1000;
      recoveredState = engine.processFrame(optimalLandmarks(), t, 640);
    }

    expect(recoveredState!.deviationRatio).toBe(0);
    expect(recoveredState!.state).toBe('OPTIMAL');
  });

  it('returns UNRELIABLE_VIEW when landmark visibility < 0.65 or landmark array is incomplete', () => {
    const engine = new MovementEngine(cloneBaseline());

    const incomplete = engine.processFrame([], 9_000_000, 640);
    expect(incomplete.state).toBe('UNRELIABLE_VIEW');

    const occluded: Point3D[] = optimalLandmarks().map((pt) => ({ ...pt, visibility: 0.35 }));
    const lowConf = engine.processFrame(occluded, 9_001_000, 640);
    expect(lowConf.state).toBe('UNRELIABLE_VIEW');
  });

  it('detects STATIC_FATIGUE after 40+ minutes of minimal micro-motion', () => {
    const engine = new MovementEngine(cloneBaseline());
    const t0 = 10_000_000;

    // Seed initial stationary frames at t0
    for (let i = 0; i < 12; i++) {
      engine.processFrame(optimalLandmarks(), t0 + i * 200, 640);
    }

    // Advance 41 minutes later with zero motion variation (stationary within same 5-min window)
    const t41Min = t0 + 41 * 60_000;
    let staticMetrics;
    for (let i = 0; i < 12; i++) {
      staticMetrics = engine.processFrame(optimalLandmarks(), t41Min + i * 200, 640);
    }

    expect(staticMetrics!.microMotionVariance).toBeLessThan(1.2);
    expect(staticMetrics!.state).toBe('STATIC_FATIGUE');
  });
});

describe('MovementEngine — Adaptive Baseline & Composite ErgoScore', () => {
  it('widens stdDev by 10% on recordComfortableFeedback and tightens by 10% on tightenThresholds', () => {
    const engine = new MovementEngine(cloneBaseline());
    const initialStdDev = engine.getBaseline().cervicalFlexion.stdDev; // 3.5

    const widened = engine.recordComfortableFeedback(18, 6);
    expect(widened.cervicalFlexion.stdDev).toBe(Number((initialStdDev * 1.1).toFixed(2))); // 3.85

    const tightened = engine.tightenThresholds();
    expect(tightened.cervicalFlexion.stdDev).toBe(Number((3.85 * 0.9).toFixed(2))); // 3.47
  });

  it('computes weighted composite ErgoScore (0.35 Spine + 0.20 Eye + 0.20 Fatigue + 0.15 Breaks + 0.10 Recovery)', () => {
    const score = computeCompositeErgoScore({
      spine: 90,
      eye: 80,
      fatigue: 85,
      breaks: 100,
      recovery: 70,
    });
    // 0.35*90 + 0.20*80 + 0.20*85 + 0.15*100 + 0.10*70 = 31.5 + 16 + 17 + 15 + 7 = 86.5 -> 87
    expect(score).toBe(87);
    expect(computeCompositeErgoScore({ spine: 150, eye: 150, fatigue: 150, breaks: 150, recovery: 150 })).toBe(100);
    expect(computeCompositeErgoScore({ spine: -20, eye: -10, fatigue: 0, breaks: 0, recovery: 0 })).toBe(0);
  });
});

describe('MovementEngine — Webcam Neck Flexion Accuracy & Correction Guidance', () => {
  it('avoids false 28.8 deg tilt when seated upright facing webcam with normal facial depth z-offset', () => {
    const engine = new MovementEngine(cloneBaseline());
    const uprightWebcamLandmarks = generateSimulatedLandmarks({
      neckDeg: 2,
      shoulderTiltDeg: 2.6,
      torsoLeanDeg: 2,
      distanceCm: 49,
    });
    // Inject realistic MediaPipe front-webcam facial z depth (-0.10 ears, -0.18 nose relative to shoulders)
    uprightWebcamLandmarks[0].z = uprightWebcamLandmarks[11].z - 0.16;
    uprightWebcamLandmarks[7].z = uprightWebcamLandmarks[11].z - 0.08;
    uprightWebcamLandmarks[8].z = uprightWebcamLandmarks[12].z - 0.08;

    const metrics = engine.processFrame(uprightWebcamLandmarks, 11_000_000, 640, 14, 0);
    expect(metrics.cervicalAngleDeg).toBeLessThan(12);
    expect(metrics.state).toBe('OPTIMAL');
  });

  it('tracks genuine forward head protrusion / chin dip accurately and responsively', () => {
    const engine = new MovementEngine(cloneBaseline());
    const slouchedWebcam = generateSimulatedLandmarks({
      neckDeg: 6,
      shoulderTiltDeg: 1.5,
      torsoLeanDeg: 4,
      distanceCm: 48,
    });
    // Simulate severe forward head crane & downward chin dip
    slouchedWebcam[0].y = slouchedWebcam[7].y + 0.07; // chin drops well below ear plane
    slouchedWebcam[7].y = slouchedWebcam[11].y - 0.10; // ear-to-shoulder vertical span compressed
    slouchedWebcam[8].y = slouchedWebcam[12].y - 0.10;
    slouchedWebcam[0].z = slouchedWebcam[11].z - 0.34;
    slouchedWebcam[7].z = slouchedWebcam[11].z - 0.24;
    slouchedWebcam[8].z = slouchedWebcam[12].z - 0.24;

    const frame1 = engine.processFrame(slouchedWebcam, 12_000_000, 640, 14, 0);
    const frame2 = engine.processFrame(slouchedWebcam, 12_000_100, 640, 14, 0);
    expect(frame1.cervicalAngleDeg).toBeGreaterThan(15);
    expect(frame2.cervicalAngleDeg).toBeGreaterThan(18);
  });

  it('generates clear specific body-balance guidance for out-of-range neck, shoulder, torso, and distance', () => {
    const neckOnly = getPostureCorrectionGuidance({
      neckFlexionDeg: 21.4,
      shoulderTiltDeg: 1.8,
      torsoInclinationDeg: 3.5,
      viewingDistanceCm: 54,
    });
    expect(neckOnly.hasIssue).toBe(true);
    expect(neckOnly.issueType).toBe('Neck Flexion');
    expect(neckOnly.guidance).toContain('Align your ears directly above your shoulders');

    const shoulderOnly = getPostureCorrectionGuidance({
      neckFlexionDeg: 10.2,
      shoulderTiltDeg: 5.4,
      torsoInclinationDeg: 3.0,
      viewingDistanceCm: 54,
    });
    expect(shoulderOnly.hasIssue).toBe(true);
    expect(shoulderOnly.issueType).toBe('Shoulder Asymmetry');
    expect(shoulderOnly.guidance).toContain('Keep both shoulders relaxed at the same height');

    const combined = getPostureCorrectionGuidance({
      neckFlexionDeg: 22.0,
      shoulderTiltDeg: 5.5,
      torsoInclinationDeg: 9.0,
      viewingDistanceCm: 40,
    });
    expect(combined.issueType).toBe('Multiple Deviations');
    expect(combined.actionItems.length).toBe(4);
    expect(combined.severity).toBe('severe');

    const balanced = getPostureCorrectionGuidance({
      neckFlexionDeg: 4.0,
      shoulderTiltDeg: 2.1,
      torsoInclinationDeg: 0.0,
      viewingDistanceCm: 52,
    });
    expect(balanced.hasIssue).toBe(false);
    expect(balanced.headline).toBe('Balanced Posture');
  });

  it('subtracts calibrated neutral baseline offset with ±2° deadband and computes accurate 800px viewing distance', () => {
    const engine = new MovementEngine(cloneBaseline());
    const sittingNeutral = generateSimulatedLandmarks({
      neckDeg: 12,
      shoulderTiltDeg: 1.5,
      torsoLeanDeg: 2,
      distanceCm: 50,
    });
    // Simulate typical below-eye webcam foreshortening at 800px canvas width
    sittingNeutral[7].y = sittingNeutral[11].y - 0.11;
    sittingNeutral[8].y = sittingNeutral[12].y - 0.11;

    const rawMetrics = engine.processFrame(sittingNeutral, 13_000_000, 800, 14, 0);
    // Uncalibrated 800px viewing distance should stay near ~50cm safe range, NOT false 31cm Too Close
    expect(rawMetrics.viewingDistanceCm).toBeGreaterThanOrEqual(45);
    expect(rawMetrics.viewingDistanceCm).toBeLessThanOrEqual(65);

    // Apply user's calibrated baseline captured at this exact sitting posture
    const calibrated = {
      ...cloneBaseline(),
      cervicalFlexion: { mean: 2.0, stdDev: 2.2, minComfortable: 0, maxComfortable: 8 },
      torsoInclination: { mean: 1.5, stdDev: 2.0, minComfortable: 0, maxComfortable: 6 },
      shoulderPixelWidth: rawMetrics.shoulderWidthPx,
      calibratedVideoWidth: 800,
      neutralNeckOffsetDeg: rawMetrics.rawUncalibratedNeckDeg,
      neutralShoulderTiltDeg: rawMetrics.rawShoulderTiltDeg,
      neutralTorsoOffsetDeg: rawMetrics.rawTorsoDeg,
      baselineZDepth: rawMetrics.midShoulderZ,
      isCalibrated: true,
    };
    engine.resetFilterState();
    engine.setBaseline(calibrated);

    const calMetrics = engine.processFrame(sittingNeutral, 13_001_000, 800, 14, 0);
    expect(calMetrics.cervicalAngleDeg).toBe(0);
    expect(calMetrics.viewingDistanceCm).toBe(50);
    expect(calMetrics.state).toBe('OPTIMAL');
    expect(calMetrics.correction.headline).toBe('Balanced Posture');
  });

  it('rejects single-frame viewing distance glitches and keeps minor below-limit neck shifts out of SUSTAINED_DEVIATION', () => {
    const engine = new MovementEngine(cloneBaseline());
    const neutral = generateSimulatedLandmarks({
      neckDeg: 10,
      shoulderTiltDeg: 1.0,
      torsoLeanDeg: 1.5,
      distanceCm: 50,
    });

    const baselineCapture = engine.processFrame(neutral, 14_000_000, 800, 14, 0);
    engine.resetFilterState();
    engine.setBaseline({
      ...cloneBaseline(),
      cervicalFlexion: { mean: 2.0, stdDev: 2.0, minComfortable: 0, maxComfortable: 8 },
      torsoInclination: { mean: 1.5, stdDev: 2.0, minComfortable: 0, maxComfortable: 6 },
      shoulderPixelWidth: baselineCapture.shoulderWidthPx,
      calibratedVideoWidth: 800,
      neutralNeckOffsetDeg: baselineCapture.rawUncalibratedNeckDeg,
      neutralShoulderTiltDeg: baselineCapture.rawShoulderTiltDeg,
      neutralTorsoOffsetDeg: baselineCapture.rawTorsoDeg,
      baselineZDepth: baselineCapture.midShoulderZ,
      isCalibrated: true,
    });

    // Seed 5 frames at calibrated 50cm distance
    let t = 14_001_000;
    for (let i = 0; i < 5; i++) {
      t += 1000;
      const m = engine.processFrame(neutral, t, 800, 14, 0);
      expect(m.viewingDistanceCm).toBe(50);
    }

    // Inject a 1-frame MediaPipe shoulder-width glitch (simulating sudden 30cm jump)
    const glitched = generateSimulatedLandmarks({
      neckDeg: 10,
      shoulderTiltDeg: 1.0,
      torsoLeanDeg: 1.5,
      distanceCm: 30,
    });
    const spikeMetrics = engine.processFrame(glitched, t + 1000, 800, 14, 0);
    expect(spikeMetrics.viewingDistanceCm).toBeGreaterThanOrEqual(46);
    expect(spikeMetrics.state).toBe('OPTIMAL');

    // Slight calibrated neck variation (~8 deg, well below 15 deg ergonomic target) over 12 frames must stay OPTIMAL
    const mildTilt = generateSimulatedLandmarks({
      neckDeg: 19,
      shoulderTiltDeg: 1.0,
      torsoLeanDeg: 1.5,
      distanceCm: 50,
    });
    let mildMetrics;
    for (let i = 0; i < 12; i++) {
      t += 1000;
      mildMetrics = engine.processFrame(mildTilt, t, 800, 14, 0);
    }
    expect(mildMetrics!.cervicalAngleDeg).toBeLessThan(15);
    expect(mildMetrics!.state).toBe('OPTIMAL');
  });
});

describe('MovementEngine — Mobile Mode, Device Roll Compensation & Uncalibrated Webcam Anchor', () => {
  it('auto-anchors wide-shoulder uncalibrated webcam framing near 50 cm instead of false ~31 cm, while still detecting genuine lean-in', () => {
    const engine = new MovementEngine(cloneBaseline());
    // Simulate wide-angle laptop webcam where user sits normally at ~50 cm (shoulders span ~42% of frame width)
    const normalWideFraming = generateSimulatedLandmarks({
      neckDeg: 4,
      shoulderTiltDeg: 1.2,
      torsoLeanDeg: 1.5,
      distanceCm: 36,
    });

    let t = 20_000_000;
    const anchored = engine.processFrame(normalWideFraming, t, 1280, 12, 0, {
      mode: 'desktop',
      videoHeight: 720,
      autoAnchorUncalibrated: true,
    });
    expect(anchored.viewingDistanceCm).toBeGreaterThanOrEqual(45);
    expect(anchored.viewingDistanceCm).toBeLessThanOrEqual(56);
    expect(anchored.state).toBe('OPTIMAL');

    // Now simulate leaning genuinely closer (~28% wider shoulder span -> ~39 cm)
    const leanedIn = normalWideFraming.map((pt, idx) => {
      if (idx === 11) return { ...pt, x: 0.5 - (0.5 - pt.x) * 1.28 };
      if (idx === 12) return { ...pt, x: 0.5 + (pt.x - 0.5) * 1.28 };
      return { ...pt };
    });
    let closeMetrics = anchored;
    for (let i = 0; i < 8; i++) {
      t += 300;
      closeMetrics = engine.processFrame(leanedIn, t, 1280, 12, 0, {
        mode: 'desktop',
        videoHeight: 720,
        autoAnchorUncalibrated: true,
      });
    }
    expect(closeMetrics.viewingDistanceCm).toBeLessThan(45);
    expect(closeMetrics.correction.hasIssue).toBe(true);
  });

  it('compensates handheld mobile device roll so tilted phones do not trigger false uneven-shoulder alerts', () => {
    const engine = new MovementEngine(cloneBaseline());
    // User shoulders are level in real world, but phone is held at 6.5 deg roll
    const phoneRolled = generateSimulatedLandmarks({
      neckDeg: 6,
      shoulderTiltDeg: 6.5,
      torsoLeanDeg: 2,
      distanceCm: 42,
    });

    const uncompensated = engine.processFrame(phoneRolled, 21_000_000, 480, 18, 0, {
      mode: 'mobile',
      videoHeight: 640,
      deviceRollDeg: 0,
      autoAnchorUncalibrated: true,
    });
    expect(uncompensated.shoulderTiltDeg).toBeGreaterThan(4);

    engine.resetFilterState();
    const compensated = engine.processFrame(phoneRolled, 21_005_000, 480, 18, 0, {
      mode: 'mobile',
      videoHeight: 640,
      deviceRollDeg: -6.5,
      autoAnchorUncalibrated: true,
    });
    expect(compensated.shoulderTiltDeg).toBeLessThan(1.5);
    expect(compensated.viewingDistanceCm).toBeGreaterThanOrEqual(35);
    expect(compensated.viewingDistanceCm).toBeLessThanOrEqual(60);
    expect(compensated.state).toBe('OPTIMAL');
  });

  it('uses mobile ergonomic viewing distance targets (35–60 cm) for mobile posture guidance', () => {
    const mobileOk = getPostureCorrectionGuidance({
      neckFlexionDeg: 8,
      shoulderTiltDeg: 1.5,
      torsoInclinationDeg: 2,
      viewingDistanceCm: 40,
      mode: 'mobile',
    });
    expect(mobileOk.hasIssue).toBe(false);
    expect(mobileOk.headline).toBe('Balanced Posture');
    expect(mobileOk.guidance).toContain('35–60 cm');

    const desktopTooClose = getPostureCorrectionGuidance({
      neckFlexionDeg: 8,
      shoulderTiltDeg: 1.5,
      torsoInclinationDeg: 2,
      viewingDistanceCm: 40,
      mode: 'desktop',
    });
    expect(desktopTooClose.hasIssue).toBe(true);
    expect(desktopTooClose.issueType).toBe('Viewing Distance');
  });
});


