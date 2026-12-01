// Sensor Bridge & Background Web Worker Heartbeat Clock

export class HeartbeatClock {
  private worker: Worker | null = null;
  private onTickCallback: (() => void) | null = null;

  /**
   * Spawns an unthrottled 10 Hz Web Worker using an in-memory Blob URL
   * This guarantees posture detection never freezes when the user switches tabs or apps.
   */
  public start(onTick: () => void, intervalMs: number = 100) {
    this.stop();
    this.onTickCallback = onTick;

    const workerScript = `
      let timer = null;
      self.onmessage = function(e) {
        if (e.data === 'START') {
          if (timer) clearInterval(timer);
          timer = setInterval(function() {
            self.postMessage('TICK');
          }, ${intervalMs});
        } else if (e.data === 'STOP') {
          if (timer) clearInterval(timer);
          timer = null;
        }
      };
    `;

    try {
      const blob = new Blob([workerScript], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      this.worker = new Worker(url);

      this.worker.onmessage = (e) => {
        if (e.data === 'TICK' && this.onTickCallback) {
          this.onTickCallback();
        }
      };

      this.worker.postMessage('START');
    } catch (e) {
      console.warn('Web Worker initialization fallback to window.setInterval:', e);
      // Fallback
      const timer = setInterval(() => {
        this.onTickCallback?.();
      }, intervalMs);
      (this as any).fallbackTimer = timer;
    }
  }

  public stop() {
    if (this.worker) {
      this.worker.postMessage('STOP');
      this.worker.terminate();
      this.worker = null;
    }
    if ((this as any).fallbackTimer) {
      clearInterval((this as any).fallbackTimer);
      (this as any).fallbackTimer = null;
    }
  }
}

export interface IMUSensorReading {
  accelX: number;
  accelY: number;
  accelZ: number;
  magnitude: number;
  pitch: number;
  roll: number;
  stepCadenceStepsPerMin: number;
  activityType: 'Still / Seated' | 'Walking' | 'Transit / Vehicle' | 'Active Movement';
}

export class MobileSensorBridge {
  private isListening = false;
  private onReadingCallback: ((reading: IMUSensorReading) => void) | null = null;
  private stepCount = 0;
  private lastStepTimestamp = 0;
  private simulationInterval: any = null;

  public async requestPermissions(): Promise<boolean> {
    if (typeof window === 'undefined') return false;

    // iOS 13+ permission request
    if (
      typeof (DeviceMotionEvent as any) !== 'undefined' &&
      typeof (DeviceMotionEvent as any).requestPermission === 'function'
    ) {
      try {
        const response = await (DeviceMotionEvent as any).requestPermission();
        return response === 'granted';
      } catch (e) {
        console.warn('iOS motion permission error:', e);
        return false;
      }
    }
    return true;
  }

  public startListening(onReading: (reading: IMUSensorReading) => void) {
    this.stopListening();
    this.onReadingCallback = onReading;
    this.isListening = true;

    const handleMotion = (event: DeviceMotionEvent) => {
      if (!this.isListening) return;

      const acc = event.accelerationIncludingGravity || { x: 0, y: 0, z: 9.8 };
      const ax = acc.x || 0;
      const ay = acc.y || 0;
      const az = acc.z || 9.8;

      const mag = Math.sqrt(ax * ax + ay * ay + az * az);
      const now = Date.now();

      // Step detection peak
      if (mag > 12.5 && now - this.lastStepTimestamp > 350) {
        this.stepCount++;
        this.lastStepTimestamp = now;
      }

      const pitch = Math.round(Math.atan2(-ax, Math.sqrt(ay * ay + az * az)) * (180 / Math.PI));
      const roll = Math.round(Math.atan2(ay, az) * (180 / Math.PI));

      let activity: 'Still / Seated' | 'Walking' | 'Transit / Vehicle' | 'Active Movement' = 'Still / Seated';
      if (mag > 14.0) activity = 'Active Movement';
      else if (mag > 11.2) activity = 'Walking';
      else if (Math.abs(mag - 9.8) > 0.8) activity = 'Transit / Vehicle';

      this.onReadingCallback?.({
        accelX: Number(ax.toFixed(2)),
        accelY: Number(ay.toFixed(2)),
        accelZ: Number(az.toFixed(2)),
        magnitude: Number(mag.toFixed(2)),
        pitch,
        roll,
        stepCadenceStepsPerMin: Math.min(140, Math.round(this.stepCount * 12)),
        activityType: activity,
      });
    };

    if (typeof window !== 'undefined' && 'ondevicemotion' in window) {
      window.addEventListener('devicemotion', handleMotion);
      (this as any).motionHandler = handleMotion;
    }

    // Also run simulated realistic IMU stream for desktop testing
    let tick = 0;
    this.simulationInterval = setInterval(() => {
      if (!this.isListening) return;
      tick += 0.15;
      const wave = Math.sin(tick * 3.5);
      const mag = 9.8 + wave * 1.8 + (Math.random() - 0.5) * 0.4;
      const cadence = 108 + Math.round(Math.sin(tick * 0.8) * 12);

      this.onReadingCallback?.({
        accelX: Number((Math.sin(tick * 2) * 1.5).toFixed(2)),
        accelY: Number((Math.cos(tick * 2) * 1.2).toFixed(2)),
        accelZ: Number(mag.toFixed(2)),
        magnitude: Number(mag.toFixed(2)),
        pitch: Math.round(Math.sin(tick) * 8),
        roll: Math.round(Math.cos(tick) * 5),
        stepCadenceStepsPerMin: cadence,
        activityType: 'Walking',
      });
    }, 250);
  }

  public stopListening() {
    this.isListening = false;
    if (typeof window !== 'undefined' && (this as any).motionHandler) {
      window.removeEventListener('devicemotion', (this as any).motionHandler);
      (this as any).motionHandler = null;
    }
    if (this.simulationInterval) {
      clearInterval(this.simulationInterval);
      this.simulationInterval = null;
    }
  }
}

export interface DeviceOrientationReading {
  pitchDeg: number;
  rollDeg: number;
  hasHardwareSensor: boolean;
}

export function isLikelyMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const narrow = window.innerWidth < 768;
  const coarse =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  return narrow || (coarse && mobileUa);
}

export function resolveErgonomicMode(
  pref: 'auto' | 'desktop' | 'mobile' | undefined
): 'desktop' | 'mobile' {
  if (pref === 'mobile') return 'mobile';
  if (pref === 'desktop') return 'desktop';
  return isLikelyMobileDevice() ? 'mobile' : 'desktop';
}

/**
 * Lightweight, battery-friendly listener for real mobile DeviceOrientation pitch & roll.
 * Clamps and smooths pitch (relative to upright 75° ergonomic holding plane) and roll (gamma)
 * without emitting synthetic desktop noise.
 */
export class DeviceOrientationTracker {
  private active = false;
  private smoothedPitch = 0;
  private smoothedRoll = 0;
  private lastEmitMs = 0;
  private orientationHandler: ((ev: DeviceOrientationEvent) => void) | null = null;

  public async requestPermissionIfNeeded(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const DOE = (window as any).DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      try {
        const res = await DOE.requestPermission();
        return res === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }

  public start(
    onUpdate: (reading: DeviceOrientationReading) => void,
    throttleMs: number = 250
  ) {
    this.stop();
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return;
    }

    this.active = true;
    const handler = (ev: DeviceOrientationEvent) => {
      if (!this.active) return;
      if (ev.beta === null && ev.gamma === null) return;

      const now = Date.now();
      if (now - this.lastEmitMs < throttleMs) return;
      this.lastEmitMs = now;

      // Upright portrait holding is ~70–80° beta; deviation below upright represents upward camera pitch
      const rawBeta = ev.beta ?? 75;
      const rawGamma = ev.gamma ?? 0;
      const ergonomicPitch = Math.max(-25, Math.min(45, 75 - rawBeta));
      const clampedRoll = Math.max(-25, Math.min(25, rawGamma));

      this.smoothedPitch = 0.35 * ergonomicPitch + 0.65 * this.smoothedPitch;
      this.smoothedRoll = 0.35 * clampedRoll + 0.65 * this.smoothedRoll;

      onUpdate({
        pitchDeg: Math.round(this.smoothedPitch),
        rollDeg: Math.round(this.smoothedRoll),
        hasHardwareSensor: true,
      });
    };

    this.orientationHandler = handler;
    window.addEventListener('deviceorientation', handler, { passive: true });
  }

  public stop() {
    this.active = false;
    if (typeof window !== 'undefined' && this.orientationHandler) {
      window.removeEventListener('deviceorientation', this.orientationHandler);
      this.orientationHandler = null;
    }
  }
}

