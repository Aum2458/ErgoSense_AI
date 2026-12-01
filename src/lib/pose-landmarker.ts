import { FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { Point3D } from './movement-engine.ts';

type WasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

let cachedFileset: WasmFileset | null = null;
let loadingFilesetPromise: Promise<WasmFileset> | null = null;
let cachedVideoLandmarker: PoseLandmarker | null = null;
let cachedImageLandmarker: PoseLandmarker | null = null;
let cachedFaceLandmarker: FaceLandmarker | null = null;
let loadingVideoPromise: Promise<PoseLandmarker | null> | null = null;
let loadingImagePromise: Promise<PoseLandmarker | null> | null = null;
let loadingFacePromise: Promise<FaceLandmarker | null> | null = null;
let stderrFilterInstalled = false;

// Strictly monotonic millisecond counters across each VIDEO landmarker instance lifetime
let lastVideoTimestampMs = 0;
let lastFaceTimestampMs = 0;

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const BENIGN_MEDIAPIPE_STDERR_PATTERNS = [
  /^INFO:\s+Created TensorFlow Lite XNNPACK delegate for CPU\.?/i,
  /^INFO:\s+.*TensorFlow Lite/i,
  /^WARNING:\s+.*(TensorFlow Lite|XNNPACK|gl_context|feedback manager)/i,
  /^[IW]\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+.*(gl_context|inference_feedback_manager|landmark_projection_calculator|xnnpack|tflite|mediapipe)/i,
];

function isBenignMediaPipeStderr(args: unknown[]): boolean {
  if (!args || args.length === 0) return false;
  const first = args[0];
  if (typeof first !== 'string') return false;
  const trimmed = first.trim();
  return BENIGN_MEDIAPIPE_STDERR_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * MediaPipe's Emscripten WASM runtime writes C++ INFO/WARNING diagnostics
 * (such as "INFO: Created TensorFlow Lite XNNPACK delegate for CPU.") to stderr,
 * which Emscripten routes to console.error. Downgrade strictly those known benign
 * WASM info lines to console.debug while forwarding all real errors untouched.
 */
export function installMediaPipeStderrFilter(): void {
  if (stderrFilterInstalled || typeof console === 'undefined' || typeof console.error !== 'function') {
    return;
  }
  stderrFilterInstalled = true;
  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    if (isBenignMediaPipeStderr(args)) {
      if (typeof console.debug === 'function') {
        console.debug(...args);
      }
      return;
    }
    originalConsoleError(...args);
  };
}

async function getVisionFileset(): Promise<WasmFileset> {
  installMediaPipeStderrFilter();
  if (cachedFileset) return cachedFileset;
  if (loadingFilesetPromise) return loadingFilesetPromise;

  loadingFilesetPromise = FilesetResolver.forVisionTasks(WASM_CDN)
    .then((fileset) => {
      cachedFileset = fileset;
      return fileset;
    })
    .finally(() => {
      loadingFilesetPromise = null;
    });

  return loadingFilesetPromise;
}

async function createLandmarker(runningMode: 'VIDEO' | 'IMAGE'): Promise<PoseLandmarker | null> {
  installMediaPipeStderrFilter();
  try {
    const vision = await getVisionFileset();
    return await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MODEL_URL,
        delegate: 'GPU',
      },
      runningMode,
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  } catch {
    try {
      const vision = await getVisionFileset();
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'CPU',
        },
        runningMode,
        numPoses: 1,
      });
    } catch {
      return null;
    }
  }
}

async function createFaceLandmarker(): Promise<FaceLandmarker | null> {
  installMediaPipeStderrFilter();
  try {
    const vision = await getVisionFileset();
    return await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: FACE_MODEL_URL,
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      numFaces: 1,
      minFaceDetectionConfidence: 0.55,
      minFacePresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    });
  } catch {
    try {
      const vision = await getVisionFileset();
      return await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: FACE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numFaces: 1,
      });
    } catch {
      return null;
    }
  }
}

/**
 * Loads MediaPipe PoseLandmarker in VIDEO mode for live webcam streaming.
 */
export async function getPoseLandmarker(): Promise<PoseLandmarker | null> {
  installMediaPipeStderrFilter();
  if (cachedVideoLandmarker) return cachedVideoLandmarker;
  if (loadingVideoPromise) return loadingVideoPromise;

  loadingVideoPromise = createLandmarker('VIDEO')
    .then((lm) => {
      cachedVideoLandmarker = lm;
      return lm;
    })
    .finally(() => {
      loadingVideoPromise = null;
    });

  return loadingVideoPromise;
}

/**
 * Loads MediaPipe FaceLandmarker in VIDEO mode strictly in browser memory for local face descriptors.
 */
export async function getFaceLandmarker(): Promise<FaceLandmarker | null> {
  if (cachedFaceLandmarker) return cachedFaceLandmarker;
  if (loadingFacePromise) return loadingFacePromise;

  loadingFacePromise = createFaceLandmarker()
    .then((lm) => {
      cachedFaceLandmarker = lm;
      return lm;
    })
    .finally(() => {
      loadingFacePromise = null;
    });

  return loadingFacePromise;
}

/**
 * Loads an independent MediaPipe PoseLandmarker in IMAGE mode for seeked offline video audits.
 * Prevents timestamp conflicts on the VIDEO stream's norm_rect calculator graph.
 */
export async function getImagePoseLandmarker(): Promise<PoseLandmarker | null> {
  if (cachedImageLandmarker) return cachedImageLandmarker;
  if (loadingImagePromise) return loadingImagePromise;

  loadingImagePromise = createLandmarker('IMAGE')
    .then((lm) => {
      cachedImageLandmarker = lm;
      return lm;
    })
    .finally(() => {
      loadingImagePromise = null;
    });

  return loadingImagePromise;
}

export function detectPoseOnVideoFrame(
  landmarker: PoseLandmarker | null,
  video: HTMLVideoElement,
  timestampMs: number
): Point3D[] | null {
  if (
    !landmarker ||
    !video ||
    video.paused ||
    video.ended ||
    video.readyState < 2 ||
    video.videoWidth === 0 ||
    video.videoHeight === 0
  ) {
    return null;
  }

  try {
    const safeTs = Math.max(Math.round(timestampMs), lastVideoTimestampMs + 1);
    lastVideoTimestampMs = safeTs;
    const result = landmarker.detectForVideo(video, safeTs);
    if (result?.landmarks && result.landmarks.length > 0) {
      return result.landmarks[0].map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z,
        visibility: lm.visibility ?? 0.9,
      }));
    }
  } catch {
    // Ignore transient decode errors
  }
  return null;
}

export function detectFaceOnVideoFrame(
  faceLandmarker: FaceLandmarker | null,
  video: HTMLVideoElement,
  timestampMs: number
): Point3D[] | null {
  if (
    !faceLandmarker ||
    !video ||
    video.paused ||
    video.ended ||
    video.readyState < 2 ||
    video.videoWidth === 0 ||
    video.videoHeight === 0
  ) {
    return null;
  }

  try {
    const safeTs = Math.max(Math.round(timestampMs), lastFaceTimestampMs + 1);
    lastFaceTimestampMs = safeTs;
    const result = faceLandmarker.detectForVideo(video, safeTs);
    if (result?.faceLandmarks && result.faceLandmarks.length > 0) {
      return result.faceLandmarks[0].map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z,
        visibility: 1,
      }));
    }
  } catch {
    // Ignore transient decode errors
  }
  return null;
}

export function detectPoseOnImageFrame(
  landmarker: PoseLandmarker | null,
  source: HTMLVideoElement | HTMLCanvasElement
): Point3D[] | null {
  if (!landmarker || !source) return null;
  if (source instanceof HTMLVideoElement && (source.readyState < 2 || source.videoWidth === 0 || source.videoHeight === 0)) {
    return null;
  }

  try {
    const result = landmarker.detect(source);
    if (result?.landmarks && result.landmarks.length > 0) {
      return result.landmarks[0].map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z,
        visibility: lm.visibility ?? 0.9,
      }));
    }
  } catch {
    // Ignore transient frame errors
  }
  return null;
}
