import { FaceSignatureDescriptor } from '../types/ergosense.ts';
import { Point3D } from './movement-engine.ts';

export const FACE_SIGNATURE_VERSION = 1;
export const DEFAULT_FACE_MATCH_THRESHOLD = 0.78;

interface Vec2 {
  x: number;
  y: number;
}

function dist2D(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function rotatePoint(pt: Vec2, origin: Vec2, angleRad: number): Vec2 {
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const dx = pt.x - origin.x;
  const dy = pt.y - origin.y;
  return {
    x: dx * cosA - dy * sinA,
    y: dx * sinA + dy * cosA,
  };
}

function l2Normalize(vec: number[]): number[] {
  const mag = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  if (!Number.isFinite(mag) || mag < 1e-8) {
    return vec.map(() => 0);
  }
  return vec.map((v) => Number((v / mag).toFixed(5)));
}

// Canonical anthropometric centering baselines & scale factors so distinct faces
// distribute evenly around zero on the unit hypersphere instead of clustering in (+,...,+).
const FACEMESH_CENTER = [
  0.34, // left eye width / iod
  0.34, // right eye width / iod
  0.35, // inner eye spacing / iod
  0.54, // nose bridge to tip / iod
  0.42, // nose tip to mouth center / iod
  0.66, // mouth width / iod
  1.15, // jawline chin drop / iod
  1.65, // cheekbone width / iod
  0.22, // left brow height / iod
  0.22, // right brow height / iod
  0.42, // nose tip to chin / face height
  0.60, // mouth width / face width
  0.40, // eye-to-mouth / face height
  0.44, // brow-to-mouth / face height
  0.28, // nose width (cheek-wing proxy) / face width
  0.28, // left eye aspect (inner-outer to brow)
];

const FACEMESH_SCALE = [
  0.045, 0.045, 0.055, 0.08, 0.07, 0.09, 0.14, 0.16,
  0.05, 0.05, 0.06, 0.08, 0.06, 0.06, 0.05, 0.05,
];

const POSE_FACE_CENTER = [
  0.55, // ear span / iod
  0.58, // mouth width / iod
  0.42, // nose-to-eye vertical / iod
  0.48, // nose-to-mouth vertical / iod
  0.18, // left eye span / iod
  0.18, // right eye span / iod
  0.90, // eye-to-mouth / ear span
  0.34, // inner eye width / iod
];

const POSE_FACE_SCALE = [0.22, 0.10, 0.10, 0.10, 0.035, 0.035, 0.15, 0.06];

/**
 * Extracts a scale-, roll-, yaw-, and pitch-normalized 16-D geometric descriptor locally
 * from MediaPipe FaceLandmarker keypoints (468+ points). Zero raw image pixels are used.
 */
export function extractFaceSignatureFromFaceMesh(
  landmarks: Point3D[],
  sampleCount: number = 1
): FaceSignatureDescriptor | null {
  if (!landmarks || landmarks.length < 460) return null;

  const leftOuter = landmarks[33];
  const leftInner = landmarks[133];
  const rightInner = landmarks[362];
  const rightOuter = landmarks[263];
  const noseBridge = landmarks[168];
  const noseTip = landmarks[1];
  const noseLeft = landmarks[98];
  const noseRight = landmarks[327];
  const mouthLeft = landmarks[61];
  const mouthRight = landmarks[291];
  const upperLip = landmarks[13];
  const lowerLip = landmarks[14];
  const leftBrow = landmarks[105];
  const rightBrow = landmarks[334];
  const leftCheek = landmarks[234];
  const rightCheek = landmarks[454];
  const chin = landmarks[152];
  const forehead = landmarks[10];

  if (
    !leftOuter ||
    !leftInner ||
    !rightInner ||
    !rightOuter ||
    !noseBridge ||
    !noseTip ||
    !mouthLeft ||
    !mouthRight ||
    !chin ||
    !forehead ||
    !leftCheek ||
    !rightCheek
  ) {
    return null;
  }

  const leftEyeCenter: Vec2 = {
    x: (leftOuter.x + leftInner.x) / 2,
    y: (leftOuter.y + leftInner.y) / 2,
  };
  const rightEyeCenter: Vec2 = {
    x: (rightOuter.x + rightInner.x) / 2,
    y: (rightOuter.y + rightInner.y) / 2,
  };
  const interOcularDist = dist2D(leftEyeCenter, rightEyeCenter);
  if (!Number.isFinite(interOcularDist) || interOcularDist < 0.025) {
    return null;
  }

  const midEye: Vec2 = {
    x: (leftEyeCenter.x + rightEyeCenter.x) / 2,
    y: (leftEyeCenter.y + rightEyeCenter.y) / 2,
  };

  // In-plane roll alignment angle
  const rollRad = Math.atan2(
    rightEyeCenter.y - leftEyeCenter.y,
    rightEyeCenter.x - leftEyeCenter.x
  );

  const norm = (pt: Vec2): Vec2 => {
    const r = rotatePoint(pt, midEye, -rollRad);
    return {
      x: r.x / interOcularDist,
      y: r.y / interOcularDist,
    };
  };

  const nLeftOuter = norm(leftOuter);
  const nLeftInner = norm(leftInner);
  const nRightInner = norm(rightInner);
  const nRightOuter = norm(rightOuter);
  const nBridge = norm(noseBridge);
  const nNose = norm(noseTip);
  const nNoseLeft = noseLeft ? norm(noseLeft) : { x: nNose.x - 0.16, y: nNose.y };
  const nNoseRight = noseRight ? norm(noseRight) : { x: nNose.x + 0.16, y: nNose.y };
  const nMouthL = norm(mouthLeft);
  const nMouthR = norm(mouthRight);
  const nMouthCenter: Vec2 = upperLip && lowerLip
    ? {
        x: (norm(upperLip).x + norm(lowerLip).x) / 2,
        y: (norm(upperLip).y + norm(lowerLip).y) / 2,
      }
    : {
        x: (nMouthL.x + nMouthR.x) / 2,
        y: (nMouthL.y + nMouthR.y) / 2,
      };
  const nLeftBrow = leftBrow ? norm(leftBrow) : { x: -0.5, y: -0.22 };
  const nRightBrow = rightBrow ? norm(rightBrow) : { x: 0.5, y: -0.22 };
  const nLeftCheek = norm(leftCheek);
  const nRightCheek = norm(rightCheek);
  const nChin = norm(chin);
  const nForehead = norm(forehead);

  // Mild yaw & pitch foreshortening compensation
  const yawProxy = Math.min(0.45, Math.abs(nNose.x));
  const yawComp = 1 / Math.max(0.75, Math.cos(yawProxy * 1.1));
  const faceHeight = Math.max(0.8, Math.abs(nChin.y - nForehead.y));
  const pitchOffset = Math.min(0.35, Math.max(-0.35, nNose.y - 0.52));
  const pitchComp = 1 / Math.max(0.8, 1 - Math.abs(pitchOffset) * 0.35);

  const leftEyeWidth = dist2D(nLeftOuter, nLeftInner) * yawComp;
  const rightEyeWidth = dist2D(nRightInner, nRightOuter) * yawComp;
  const innerEyeSpan = dist2D(nLeftInner, nRightInner) * yawComp;
  const noseLength = dist2D(nBridge, nNose) * pitchComp;
  const noseToMouth = dist2D(nNose, nMouthCenter) * pitchComp;
  const mouthWidth = dist2D(nMouthL, nMouthR) * yawComp;
  const chinDrop = Math.max(0.4, nChin.y) * pitchComp;
  const faceWidth = Math.max(0.9, dist2D(nLeftCheek, nRightCheek) * yawComp);
  const leftBrowDist = Math.abs(nLeftBrow.y - norm(leftEyeCenter).y) * pitchComp;
  const rightBrowDist = Math.abs(nRightBrow.y - norm(rightEyeCenter).y) * pitchComp;
  const noseToChin = Math.max(0.2, nChin.y - nNose.y) * pitchComp;
  const eyeToMouth = Math.max(0.3, nMouthCenter.y) * pitchComp;
  const midBrowY = (nLeftBrow.y + nRightBrow.y) / 2;
  const browToMouth = Math.max(0.4, nMouthCenter.y - midBrowY) * pitchComp;
  const noseWingWidth = dist2D(nNoseLeft, nNoseRight) * yawComp;

  const rawRatios = [
    leftEyeWidth,
    rightEyeWidth,
    innerEyeSpan,
    noseLength,
    noseToMouth,
    mouthWidth,
    chinDrop,
    faceWidth,
    leftBrowDist,
    rightBrowDist,
    noseToChin / faceHeight,
    mouthWidth / faceWidth,
    eyeToMouth / faceHeight,
    browToMouth / faceHeight,
    noseWingWidth / faceWidth,
    (leftEyeWidth + rightEyeWidth) / (2 * Math.max(0.8, browToMouth)),
  ];

  const centered = rawRatios.map(
    (val, i) => (val - FACEMESH_CENTER[i]) / FACEMESH_SCALE[i]
  );

  return {
    descriptor: l2Normalize(centered),
    version: FACE_SIGNATURE_VERSION,
    source: 'facemesh',
    enrolledAt: new Date().toISOString(),
    sampleCount,
  };
}

/**
 * Fallback normalized geometric descriptor using upper facial landmarks [0..10]
 * from MediaPipe PoseLandmarker when FaceLandmarker WASM is unavailable offline.
 */
export function extractFaceSignatureFromPoseLandmarks(
  landmarks: Point3D[],
  sampleCount: number = 1
): FaceSignatureDescriptor | null {
  if (!landmarks || landmarks.length < 11) return null;

  const nose = landmarks[0];
  const leftEyeInner = landmarks[1];
  const leftEye = landmarks[2];
  const leftEyeOuter = landmarks[3];
  const rightEyeInner = landmarks[4];
  const rightEye = landmarks[5];
  const rightEyeOuter = landmarks[6];
  const leftEar = landmarks[7];
  const rightEar = landmarks[8];
  const mouthLeft = landmarks[9];
  const mouthRight = landmarks[10];

  const avgConf =
    [nose, leftEye, rightEye, mouthLeft, mouthRight].reduce(
      (s, pt) => s + (pt?.visibility ?? 0.9),
      0
    ) / 5;
  if (avgConf < 0.55) return null;

  const iod = dist2D(leftEye, rightEye);
  if (!Number.isFinite(iod) || iod < 0.015) return null;

  const midEye: Vec2 = {
    x: (leftEye.x + rightEye.x) / 2,
    y: (leftEye.y + rightEye.y) / 2,
  };
  const rollRad = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
  const norm = (pt: Vec2): Vec2 => {
    const r = rotatePoint(pt, midEye, -rollRad);
    return { x: r.x / iod, y: r.y / iod };
  };

  const nNose = norm(nose);
  const nMouthL = norm(mouthLeft);
  const nMouthR = norm(mouthRight);
  const nMouthMid: Vec2 = {
    x: (nMouthL.x + nMouthR.x) / 2,
    y: (nMouthL.y + nMouthR.y) / 2,
  };
  const nEarL = norm(leftEar);
  const nEarR = norm(rightEar);

  const earSpan = Math.max(0.5, dist2D(nEarL, nEarR));
  const mouthW = dist2D(nMouthL, nMouthR);
  const noseY = Math.max(0.1, nNose.y);
  const noseToMouth = Math.max(0.1, nMouthMid.y - nNose.y);
  const leftEyeW = dist2D(norm(leftEyeOuter), norm(leftEyeInner));
  const rightEyeW = dist2D(norm(rightEyeInner), norm(rightEyeOuter));
  const eyeToMouth = Math.max(0.2, nMouthMid.y);
  const innerSpan = dist2D(norm(leftEyeInner), norm(rightEyeInner));

  const ratios = [
    earSpan / 4,
    mouthW,
    noseY,
    noseToMouth,
    leftEyeW,
    rightEyeW,
    eyeToMouth / Math.max(1.2, earSpan / 2),
    innerSpan,
  ];

  const centered = ratios.map(
    (val, i) => (val - POSE_FACE_CENTER[i]) / POSE_FACE_SCALE[i]
  );

  return {
    descriptor: l2Normalize(centered),
    version: FACE_SIGNATURE_VERSION,
    source: 'pose-fallback',
    enrolledAt: new Date().toISOString(),
    sampleCount,
  };
}

export function averageFaceSignatures(
  samples: FaceSignatureDescriptor[]
): FaceSignatureDescriptor | null {
  if (!samples || samples.length === 0) return null;
  const primarySource = samples[samples.length - 1].source;
  const matching = samples.filter(
    (s) =>
      s.source === primarySource &&
      s.descriptor.length === samples[samples.length - 1].descriptor.length
  );
  if (matching.length === 0) return null;

  const dims = matching[0].descriptor.length;
  const sum = new Array<number>(dims).fill(0);
  for (const s of matching) {
    for (let i = 0; i < dims; i++) {
      sum[i] += s.descriptor[i];
    }
  }
  const avg = sum.map((v) => v / matching.length);
  return {
    descriptor: l2Normalize(avg),
    version: FACE_SIGNATURE_VERSION,
    source: primarySource,
    enrolledAt: new Date().toISOString(),
    sampleCount: matching.reduce((acc, s) => acc + Math.max(1, s.sampleCount), 0),
  };
}

export function computeFaceSimilarity(
  a?: FaceSignatureDescriptor | null,
  b?: FaceSignatureDescriptor | null
): number {
  if (!a || !b) return 0;
  if (a.source !== b.source) return 0;
  if (a.descriptor.length === 0 || a.descriptor.length !== b.descriptor.length) return 0;

  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.descriptor.length; i++) {
    dot += a.descriptor[i] * b.descriptor[i];
    magA += a.descriptor[i] * a.descriptor[i];
    magB += b.descriptor[i] * b.descriptor[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (!Number.isFinite(denom) || denom < 1e-8) return 0;
  return Number(Math.max(-1, Math.min(1, dot / denom)).toFixed(4));
}

export interface FaceProfileCandidate {
  userId: string;
  displayName: string;
  faceSignature?: FaceSignatureDescriptor | null;
}

export interface FaceMatchResult {
  status: 'matched-active' | 'matched-other' | 'unrecognized' | 'no-enrolled-profiles';
  matchedProfile: FaceProfileCandidate | null;
  similarity: number;
  activeSimilarity: number;
}

export function matchFaceToProfiles(
  liveSignature: FaceSignatureDescriptor,
  profiles: FaceProfileCandidate[],
  activeUserId: string,
  threshold: number = DEFAULT_FACE_MATCH_THRESHOLD
): FaceMatchResult {
  const compatibleEnrolled = profiles.filter(
    (p) =>
      p.faceSignature &&
      p.faceSignature.source === liveSignature.source &&
      p.faceSignature.descriptor.length === liveSignature.descriptor.length
  );

  if (compatibleEnrolled.length === 0) {
    return {
      status: 'no-enrolled-profiles',
      matchedProfile: null,
      similarity: 0,
      activeSimilarity: 0,
    };
  }

  let bestProfile: FaceProfileCandidate | null = null;
  let bestScore = -1;
  let activeSimilarity = 0;

  for (const profile of compatibleEnrolled) {
    const score = computeFaceSimilarity(liveSignature, profile.faceSignature);
    if (profile.userId === activeUserId) {
      activeSimilarity = score;
    }
    if (score > bestScore) {
      bestScore = score;
      bestProfile = profile;
    }
  }

  if (bestProfile && bestScore >= threshold) {
    // Prefer staying on active user if active user's own signature also clearly matches within tight hysteresis margin
    if (activeSimilarity >= threshold && bestScore - activeSimilarity < 0.04) {
      const activeProf = compatibleEnrolled.find((p) => p.userId === activeUserId) || bestProfile;
      return {
        status: 'matched-active',
        matchedProfile: activeProf,
        similarity: activeSimilarity,
        activeSimilarity,
      };
    }

    return {
      status: bestProfile.userId === activeUserId ? 'matched-active' : 'matched-other',
      matchedProfile: bestProfile,
      similarity: bestScore,
      activeSimilarity,
    };
  }

  return {
    status: 'unrecognized',
    matchedProfile: null,
    similarity: Math.max(0, bestScore),
    activeSimilarity: Math.max(0, activeSimilarity),
  };
}
