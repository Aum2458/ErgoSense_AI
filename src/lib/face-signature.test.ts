import { describe, it, expect } from 'vitest';
import { Point3D } from './movement-engine.ts';
import {
  averageFaceSignatures,
  computeFaceSimilarity,
  extractFaceSignatureFromFaceMesh,
  extractFaceSignatureFromPoseLandmarks,
  matchFaceToProfiles,
} from './face-signature.ts';

function buildSyntheticFaceMesh(overrides?: {
  scale?: number;
  offsetX?: number;
  offsetY?: number;
  rollDeg?: number;
  noseDrop?: number;
  mouthWidthScale?: number;
  cheekWidthScale?: number;
  chinLengthScale?: number;
  browLift?: number;
}): Point3D[] {
  const pts: Point3D[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  const s = overrides?.scale ?? 1.0;
  const ox = overrides?.offsetX ?? 0.5;
  const oy = overrides?.offsetY ?? 0.45;
  const roll = ((overrides?.rollDeg ?? 0) * Math.PI) / 180;
  const noseDrop = overrides?.noseDrop ?? 0;
  const mouthW = overrides?.mouthWidthScale ?? 1.0;
  const cheekW = overrides?.cheekWidthScale ?? 1.0;
  const chinS = overrides?.chinLengthScale ?? 1.0;
  const browLift = overrides?.browLift ?? 0;

  const place = (dx: number, dy: number): Point3D => {
    const sx = dx * s;
    const sy = dy * s;
    const rx = sx * Math.cos(roll) - sy * Math.sin(roll);
    const ry = sx * Math.sin(roll) + sy * Math.cos(roll);
    return { x: ox + rx, y: oy + ry, z: 0, visibility: 1 };
  };

  // Eyes (inter-ocular centers at ±0.05)
  pts[33] = place(-0.067, 0);
  pts[133] = place(-0.033, 0);
  pts[362] = place(0.033, 0);
  pts[263] = place(0.067, 0);

  // Nose bridge & tip
  pts[168] = place(0, -0.005);
  pts[6] = place(0, 0.015);
  pts[1] = place(0, 0.050 + noseDrop);
  pts[98] = place(-0.022, 0.052 + noseDrop);
  pts[327] = place(0.022, 0.052 + noseDrop);

  // Mouth
  pts[61] = place(-0.034 * mouthW, 0.095);
  pts[291] = place(0.034 * mouthW, 0.095);
  pts[13] = place(0, 0.092);
  pts[14] = place(0, 0.098);

  // Brows
  pts[105] = place(-0.05, -0.023 - browLift);
  pts[334] = place(0.05, -0.023 - browLift);

  // Cheeks, chin & forehead
  pts[234] = place(-0.085 * cheekW, 0.03);
  pts[454] = place(0.085 * cheekW, 0.03);
  pts[152] = place(0, 0.145 * chinS);
  pts[10] = place(0, -0.09);

  return pts;
}

describe('Local Face Signature Extraction & Multi-User Isolation Matching', () => {
  it('stays scale- and roll-invariant for the same person across camera distance and head tilt', () => {
    const enrolledFrame = extractFaceSignatureFromFaceMesh(buildSyntheticFaceMesh())!;
    const closerTiltedFrame = extractFaceSignatureFromFaceMesh(
      buildSyntheticFaceMesh({ scale: 1.35, offsetX: 0.42, offsetY: 0.52, rollDeg: 11 })
    )!;

    expect(enrolledFrame).not.toBeNull();
    expect(enrolledFrame.descriptor.length).toBe(16);

    const similarity = computeFaceSimilarity(enrolledFrame, closerTiltedFrame);
    expect(similarity).toBeGreaterThan(0.92);
  });

  it('distinguishes a distinct new face from enrolled profiles and classifies it as unrecognized', () => {
    const userA = extractFaceSignatureFromFaceMesh(buildSyntheticFaceMesh())!;
    const userB = extractFaceSignatureFromFaceMesh(
      buildSyntheticFaceMesh({
        noseDrop: 0.024,
        mouthWidthScale: 1.24,
        cheekWidthScale: 1.18,
        chinLengthScale: 0.84,
        browLift: 0.015,
      })
    )!;

    const match = matchFaceToProfiles(
      userB,
      [{ userId: 'usr_ergo_01', displayName: 'Aum Patel', faceSignature: userA }],
      'usr_ergo_01'
    );

    expect(match.status).toBe('unrecognized');
    expect(match.similarity).toBeLessThan(0.78);
  });

  it('identifies a returning user profile when active user differs and keeps profiles isolated', () => {
    const aumSig = extractFaceSignatureFromFaceMesh(buildSyntheticFaceMesh())!;
    const alexSig = extractFaceSignatureFromFaceMesh(
      buildSyntheticFaceMesh({
        noseDrop: -0.018,
        mouthWidthScale: 0.82,
        cheekWidthScale: 1.22,
        chinLengthScale: 1.18,
        browLift: -0.008,
      })
    )!;

    const averagedAum = averageFaceSignatures([aumSig, aumSig])!;

    const result = matchFaceToProfiles(
      averagedAum,
      [
        { userId: 'usr_ergo_01', displayName: 'Aum Patel', faceSignature: aumSig },
        { userId: 'usr_ergo_02', displayName: 'Alex Morgan', faceSignature: alexSig },
      ],
      'usr_ergo_02'
    );

    expect(result.status).toBe('matched-other');
    expect(result.matchedProfile?.userId).toBe('usr_ergo_01');
    expect(result.similarity).toBeGreaterThan(0.9);
  });

  it('supports lightweight pose-landmark facial fallback geometry cleanly', () => {
    const poseLandmarks: Point3D[] = Array.from({ length: 33 }, () => ({
      x: 0.5,
      y: 0.5,
      z: 0,
      visibility: 0.95,
    }));
    poseLandmarks[0] = { x: 0.5, y: 0.34, z: -0.1, visibility: 0.96 };
    poseLandmarks[1] = { x: 0.48, y: 0.30, z: -0.1, visibility: 0.96 };
    poseLandmarks[2] = { x: 0.465, y: 0.30, z: -0.1, visibility: 0.96 };
    poseLandmarks[3] = { x: 0.45, y: 0.30, z: -0.1, visibility: 0.96 };
    poseLandmarks[4] = { x: 0.52, y: 0.30, z: -0.1, visibility: 0.96 };
    poseLandmarks[5] = { x: 0.535, y: 0.30, z: -0.1, visibility: 0.96 };
    poseLandmarks[6] = { x: 0.55, y: 0.30, z: -0.1, visibility: 0.96 };
    poseLandmarks[7] = { x: 0.41, y: 0.32, z: 0, visibility: 0.95 };
    poseLandmarks[8] = { x: 0.59, y: 0.32, z: 0, visibility: 0.95 };
    poseLandmarks[9] = { x: 0.475, y: 0.38, z: -0.1, visibility: 0.96 };
    poseLandmarks[10] = { x: 0.525, y: 0.38, z: -0.1, visibility: 0.96 };

    const sig = extractFaceSignatureFromPoseLandmarks(poseLandmarks);
    expect(sig).not.toBeNull();
    expect(sig?.source).toBe('pose-fallback');
    expect(sig?.descriptor.length).toBe(8);
  });
});
