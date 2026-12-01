import 'dotenv/config';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import Pusher from 'pusher';
import { connectToDatabase } from './lib/mongodb.ts';
import TelemetryModel from './models/Telemetry.ts';
import ScreenshotModel from './models/Screenshot.ts';
import WorkSessionModel from './models/WorkSession.ts';
import ActivityModel from './models/Activity.ts';
import {
  computeLiveErgoScore,
  createEmptyDailyWorkSession,
  DailyWorkSession,
  getLocalDateKey,
  mergeDailyWorkSessions,
  normalizeDailyWorkSession,
} from './src/lib/live-ergo-metrics.ts';
import {
  ADMIN_PROFILE_ID,
  DEFAULT_ADMIN_PIN,
  createUserActivityEntry,
  normalizePostureStatus,
  normalizeViewingDistance,
  resolveProfileRole,
} from './src/lib/role-access.ts';
import type {
  UserActivityEntry,
  UserActivityType,
  UserRole,
} from './src/types/ergosense.ts';
import {
  isSafeRasterImageDataUrl,
  safeFiniteNumber,
  safeIsoTimestamp,
  safeTimestampMs,
  sanitizeProfileText,
} from './src/lib/input-sanitizers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

function cleanEnv(val?: string): string {
  return (val || '').trim().replace(/^['"]|['"]$/g, '');
}

function isPlaceholderSecret(val: string): boolean {
  const lower = val.toLowerCase();
  return !lower || lower.includes('your_') || lower.includes('placeholder') || lower.includes('changeme');
}

const pusherAppId = cleanEnv(process.env.PUSHER_APP_ID);
const pusherKey = cleanEnv(
  process.env.PUSHER_KEY ||
    process.env.NEXT_PUBLIC_PUSHER_APP_KEY ||
    process.env.VITE_PUSHER_APP_KEY ||
    process.env.VITE_PUSHER_KEY
);
const pusherSecret = cleanEnv(process.env.PUSHER_SECRET);
const rawCluster = cleanEnv(
  process.env.PUSHER_CLUSTER ||
    process.env.NEXT_PUBLIC_PUSHER_CLUSTER ||
    process.env.VITE_PUSHER_CLUSTER ||
    'ap2'
);
const pusherCluster = /^[a-z0-9-]+$/i.test(rawCluster) ? rawCluster : 'ap2';

let pusher: Pusher | null = null;
let pusherCooldownUntil = 0;
let lastPusherError: string | null = null;

if (pusherAppId && pusherKey && !isPlaceholderSecret(pusherSecret)) {
  pusher = new Pusher({
    appId: pusherAppId,
    key: pusherKey,
    secret: pusherSecret,
    cluster: pusherCluster,
    useTLS: true,
    timeout: 5000,
  });
  console.log(`[Pusher] Initialized channel engine on cluster: ${pusherCluster}`);
} else {
  console.log('[Pusher] Running with built-in SSE real-time channel bridge (set PUSHER_SECRET for cloud Pusher)');
}

interface SseClient {
  res: Response;
  userId: string;
  scope: 'user' | 'all';
}
const sseClients = new Set<SseClient>();

export type FSMState =
  | 'UNRELIABLE_VIEW'
  | 'OPTIMAL'
  | 'TRANSIENT_SHIFT'
  | 'SUSTAINED_DEVIATION'
  | 'STATIC_FATIGUE';

export interface TelemetryRecord {
  id: string;
  userId: string;
  deviceId: string;
  persona: string;
  ergoScore: number;
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  zScore: number;
  fsmState: FSMState;
  deviceTilt: { pitch: number; roll: number };
  ambientLight: number;
  proximity: number;
  blinkRate: number;
  fatigueIndex: number;
  activeWorkMinutes: number;
  status: 'optimal' | 'attention' | 'severe';
  alertMessage: string;
  timestamp: string;
}

export interface PostureScreenshotRecord {
  id: string;
  userId: string;
  userName: string;
  deviceId: string;
  capturedAtIso: string;
  displayDate: string;
  displayTime: string;
  issueType:
    | 'Neck Flexion'
    | 'Shoulder Asymmetry'
    | 'Torso Lean'
    | 'Viewing Distance'
    | 'Multiple Deviations';
  severity: 'attention' | 'severe';
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  viewingDistanceCm: number;
  ergoScore: number;
  correctionGuidance: string;
  imageDataUrl: string;
  source: 'auto' | 'manual';
  timestamp: string;
}

export interface UserProfileRecord {
  userId: string;
  displayName: string;
  email: string;
  role: UserRole;
  persona: string;
  createdAt: string;
  baseline?: Record<string, any> | null;
  faceSignature?: Record<string, any> | null;
}

export interface FleetStation {
  deskId: string;
  occupantLabel: string;
  zoneName: string;
  occupied: boolean;
  ergoScore: number;
  neckFlexion: number;
  shoulderTilt: number;
  fsmState: FSMState;
  cameraStreamId: string;
  lastUpdated: string;
}

const configuredAdminPin = cleanEnv(process.env.ADMIN_PIN);
const ADMIN_PIN_SECRET =
  configuredAdminPin && !isPlaceholderSecret(configuredAdminPin)
    ? configuredAdminPin
    : DEFAULT_ADMIN_PIN;

function verifyAdminPin(candidatePin: string): boolean {
  if (!candidatePin) return false;
  const candidateDigest = crypto.createHash('sha256').update(candidatePin, 'utf8').digest();
  const secretDigest = crypto.createHash('sha256').update(ADMIN_PIN_SECRET, 'utf8').digest();
  return crypto.timingSafeEqual(candidateDigest, secretDigest);
}

interface AdminSessionRecord {
  token: string;
  issuedAt: number;
  expiresAt: number;
}
const activeAdminSessions = new Map<string, AdminSessionRecord>();
const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_ADMIN_SESSIONS = 50;

function pruneExpiredAdminSessions(now: number = Date.now()) {
  for (const [token, rec] of activeAdminSessions.entries()) {
    if (now > rec.expiresAt) {
      activeAdminSessions.delete(token);
    }
  }
  while (activeAdminSessions.size >= MAX_ACTIVE_ADMIN_SESSIONS) {
    const oldestKey = activeAdminSessions.keys().next().value;
    if (!oldestKey) break;
    activeAdminSessions.delete(oldestKey);
  }
}

function issueAdminSessionToken(): AdminSessionRecord {
  const now = Date.now();
  pruneExpiredAdminSessions(now);
  const token = `adm_${crypto.randomBytes(24).toString('hex')}`;
  const rec: AdminSessionRecord = {
    token,
    issuedAt: now,
    expiresAt: now + ADMIN_SESSION_TTL_MS,
  };
  activeAdminSessions.set(token, rec);
  return rec;
}

function isValidAdminToken(rawToken: unknown): boolean {
  if (typeof rawToken !== 'string') return false;
  const token = rawToken.trim();
  if (!token) return false;
  const session = activeAdminSessions.get(token);
  if (!session) return false;
  if (Date.now() > session.expiresAt) {
    activeAdminSessions.delete(token);
    return false;
  }
  return true;
}

function isAdminRequest(req: Request): boolean {
  const roleHeader = String(req.headers['x-ergo-role'] || '').toLowerCase();
  const headerToken = req.headers['x-ergo-admin-token'];
  if (roleHeader === 'admin' && isValidAdminToken(headerToken)) {
    return true;
  }
  if (typeof req.query.adminToken === 'string' && isValidAdminToken(req.query.adminToken)) {
    return true;
  }
  return false;
}

function requireAdminAccess(req: Request, res: Response, next: NextFunction) {
  if (!isAdminRequest(req)) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Admin authentication required for cross-user access.',
    });
  }
  return next();
}

const ADMIN_PROFILE_RECORD: UserProfileRecord = {
  userId: ADMIN_PROFILE_ID,
  displayName: 'ErgoSense Admin',
  email: 'admin@ergosense.ai',
  role: 'admin',
  persona: 'corporate_office',
  createdAt: new Date(Date.now() - 45 * 86400000).toISOString(),
};

const memoryActivityStore: UserActivityEntry[] = [];

const memoryUserProfiles: Map<string, UserProfileRecord> = new Map([
  [
    'usr_ergo_01',
    {
      userId: 'usr_ergo_01',
      displayName: 'Aum Patel',
      email: 'aum.patel@ergosense.ai',
      role: 'user',
      persona: 'students_developers',
      createdAt: new Date(Date.now() - 30 * 86400000).toISOString(),
    },
  ],
  [
    'usr_ergo_02',
    {
      userId: 'usr_ergo_02',
      displayName: 'Alex Morgan',
      email: 'alex.morgan@ergosense.ai',
      role: 'user',
      persona: 'corporate_office',
      createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
    },
  ],
]);

const memoryFleetStations: Map<string, FleetStation> = new Map([
  [
    'Desk_01',
    {
      deskId: 'Desk_01',
      occupantLabel: 'Aarav P.',
      zoneName: 'Zone A · North Row',
      occupied: true,
      ergoScore: 89,
      neckFlexion: 11.4,
      shoulderTilt: 0.9,
      fsmState: 'OPTIMAL',
      cameraStreamId: 'rtsp://192.168.1.101/cam1',
      lastUpdated: new Date().toISOString(),
    },
  ],
  [
    'Desk_02',
    {
      deskId: 'Desk_02',
      occupantLabel: 'Priya S.',
      zoneName: 'Zone A · North Row',
      occupied: true,
      ergoScore: 71,
      neckFlexion: 21.8,
      shoulderTilt: 3.9,
      fsmState: 'SUSTAINED_DEVIATION',
      cameraStreamId: 'rtsp://192.168.1.101/cam1',
      lastUpdated: new Date().toISOString(),
    },
  ],
  [
    'Desk_03',
    {
      deskId: 'Desk_03',
      occupantLabel: 'Rohan M.',
      zoneName: 'Zone B · Center Bay',
      occupied: true,
      ergoScore: 84,
      neckFlexion: 13.6,
      shoulderTilt: 1.4,
      fsmState: 'OPTIMAL',
      cameraStreamId: 'rtsp://192.168.1.102/cam2',
      lastUpdated: new Date().toISOString(),
    },
  ],
  [
    'Desk_04',
    {
      deskId: 'Desk_04',
      occupantLabel: 'Unoccupied',
      zoneName: 'Zone B · Center Bay',
      occupied: false,
      ergoScore: 100,
      neckFlexion: 0,
      shoulderTilt: 0,
      fsmState: 'UNRELIABLE_VIEW',
      cameraStreamId: 'rtsp://192.168.1.102/cam2',
      lastUpdated: new Date().toISOString(),
    },
  ],
  [
    'Desk_05',
    {
      deskId: 'Desk_05',
      occupantLabel: 'Meera I.',
      zoneName: 'Zone C · Research Pod',
      occupied: true,
      ergoScore: 76,
      neckFlexion: 14.2,
      shoulderTilt: 1.6,
      fsmState: 'STATIC_FATIGUE',
      cameraStreamId: 'rtsp://192.168.1.103/cam3',
      lastUpdated: new Date().toISOString(),
    },
  ],
  [
    'Desk_06',
    {
      deskId: 'Desk_06',
      occupantLabel: 'Karan S.',
      zoneName: 'Zone C · Research Pod',
      occupied: true,
      ergoScore: 92,
      neckFlexion: 10.5,
      shoulderTilt: 0.6,
      fsmState: 'OPTIMAL',
      cameraStreamId: 'rtsp://192.168.1.103/cam3',
      lastUpdated: new Date().toISOString(),
    },
  ],
]);

function generateSeedHistoryForUser(
  userId: string,
  persona: string,
  baseScores: number[],
  neckBase: number
): TelemetryRecord[] {
  const records: TelemetryRecord[] = [];
  const now = Date.now();

  for (let d = 29; d >= 0; d--) {
    const score = baseScores[29 - d] ?? 80;
    const dayTs = now - d * 86400000;
    const offsets = [9 * 3600000, 14 * 3600000, 18 * 3600000];
    offsets.forEach((offset, idx) => {
      const startOfDay = new Date(dayTs);
      startOfDay.setHours(0, 0, 0, 0);
      const ts = startOfDay.getTime() + offset;
      if (ts > now) return;

      const neck = idx === 1 ? neckBase + 5.8 : neckBase + (idx % 3);
      const shoulder = idx === 1 ? 3.2 : 1.1;
      const lean = idx === 1 ? 6.5 : 3.4;
      const dayScore = Math.max(52, Math.min(98, score + (idx === 0 ? 4 : idx === 1 ? -5 : 1)));
      const zVal = Number(((neck - 12.0) / 3.2).toFixed(2));
      const fsm: FSMState = dayScore >= 80 ? 'OPTIMAL' : dayScore >= 65 ? 'TRANSIENT_SHIFT' : 'SUSTAINED_DEVIATION';

      records.push({
        id: `seed_${userId}_${d}_${idx}`,
        userId,
        deviceId: `edge-${userId}`,
        persona,
        ergoScore: dayScore,
        neckFlexion: Number(neck.toFixed(1)),
        shoulderTilt: Number(shoulder.toFixed(1)),
        torsoLean: Number(lean.toFixed(1)),
        zScore: zVal,
        fsmState: fsm,
        deviceTilt: { pitch: 14, roll: 3 },
        ambientLight: idx === 2 ? 48 : 72,
        proximity: idx === 1 ? 47 : 56,
        blinkRate: idx === 1 ? 15 : 19,
        fatigueIndex: idx === 1 ? 34 : 18,
        activeWorkMinutes: 140 + idx * 130,
        status: dayScore >= 80 ? 'optimal' : dayScore >= 65 ? 'attention' : 'severe',
        alertMessage: shoulder >= 4 ? 'Drop your raised shoulder and sit evenly on both hips.' : '',
        timestamp: new Date(ts).toISOString(),
      });
    });
  }

  for (let h = 6; h >= 1; h--) {
    const ts = now - h * 3600000;
    const neck = h === 2 ? neckBase + 7.2 : neckBase + (h % 3) * 1.1;
    const shoulder = h === 2 ? 4.3 : 1.3;
    const score = h === 2 ? 69 : 80 + (h % 4) * 3;
    const zVal = Number(((neck - 12.0) / 3.2).toFixed(2));
    records.push({
      id: `today_${userId}_${h}`,
      userId,
      deviceId: `edge-${userId}`,
      persona,
      ergoScore: score,
      neckFlexion: Number(neck.toFixed(1)),
      shoulderTilt: Number(shoulder.toFixed(1)),
      torsoLean: 4.1,
      zScore: zVal,
      fsmState: score >= 80 ? 'OPTIMAL' : h === 2 ? 'SUSTAINED_DEVIATION' : 'TRANSIENT_SHIFT',
      deviceTilt: { pitch: 14, roll: 2 },
      ambientLight: 62,
      proximity: 54,
      blinkRate: 18,
      fatigueIndex: 20,
      activeWorkMinutes: 402 - h * 35,
      status: score >= 80 ? 'optimal' : 'attention',
      alertMessage: shoulder >= 4 ? 'Drop your raised shoulder and sit evenly on both hips.' : '',
      timestamp: new Date(ts).toISOString(),
    });
  }

  return records;
}

const seedScoresUser1 = [74, 79, 82, 76, 85, 88, 78, 81, 84, 79, 86, 90, 83, 77, 85, 88, 82, 79, 84, 87, 89, 76, 80, 83, 86, 91, 85, 79, 84, 88];
const seedScoresUser2 = [86, 84, 88, 82, 79, 83, 85, 87, 80, 78, 81, 84, 86, 82, 77, 80, 83, 85, 88, 84, 81, 79, 82, 85, 87, 83, 80, 82, 86, 89];

const memoryTelemetryStore: TelemetryRecord[] = [
  ...generateSeedHistoryForUser('usr_ergo_01', 'students_developers', seedScoresUser1, 10.6),
  ...generateSeedHistoryForUser('usr_ergo_02', 'corporate_office', seedScoresUser2, 9.8),
].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

const memoryScreenshotsStore: PostureScreenshotRecord[] = [];
const memoryWorkSessionsStore: Map<string, DailyWorkSession> = new Map();

function workSessionKey(userId: string, dateKey: string): string {
  return `${userId}::${dateKey}`;
}

function createInitialTelemetryForUser(userId: string): TelemetryRecord {
  const profile = memoryUserProfiles.get(userId);
  const neckFlexion = 10.4;
  const shoulderTilt = 1.1;
  const torsoLean = 3.2;
  const proximity = 55;
  const blinkRate = 18;
  const fatigueIndex = 18;
  const liveScore = computeLiveErgoScore({
    neckFlexion,
    shoulderTilt,
    torsoLean,
    viewingDistanceCm: proximity,
    blinkRate,
    fatigueIndex,
    activeWorkMinutes: 0,
    fsmState: 'OPTIMAL',
  });

  return {
    id: `live_initial_${userId}`,
    userId,
    deviceId: `edge-${userId}`,
    persona: profile?.persona || 'students_developers',
    ergoScore: liveScore.ergoScore,
    neckFlexion,
    shoulderTilt,
    torsoLean,
    zScore: 0.35,
    fsmState: 'OPTIMAL',
    deviceTilt: { pitch: 14, roll: 1 },
    ambientLight: 66,
    proximity,
    blinkRate,
    fatigueIndex,
    activeWorkMinutes: 0,
    status: liveScore.status,
    alertMessage: '',
    timestamp: new Date().toISOString(),
  };
}

const latestTelemetryByUser: Map<string, TelemetryRecord> = new Map([
  ['usr_ergo_01', createInitialTelemetryForUser('usr_ergo_01')],
  ['usr_ergo_02', createInitialTelemetryForUser('usr_ergo_02')],
]);

const lastRealTelemetryByUser: Map<string, number> = new Map();

app.use(
  cors({
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Accept',
      'X-Ergo-Role',
      'X-Ergo-Admin-Token',
    ],
  })
);
app.use(express.json({ limit: '10mb' }));

function broadcastChannelEvent(
  channel: string,
  event: string,
  data: any,
  options: { triggerPusher?: boolean; targetUserId?: string } = {}
) {
  const shouldTriggerPusher = options.triggerPusher !== false;
  if (pusher && shouldTriggerPusher && Date.now() >= pusherCooldownUntil) {
    // Strip heavy imageDataUrl if over 9KB for Pusher event limits, SSE sends full payload
    const pusherData =
      data && typeof data.imageDataUrl === 'string' && data.imageDataUrl.length > 8000
        ? { ...data, imageDataUrl: '' }
        : data;
    pusher
      .trigger(channel, event, pusherData)
      .then(() => {
        lastPusherError = null;
      })
      .catch((err: any) => {
        const detail = err?.error?.message || err?.body || err?.message || 'Pusher request error';
        if (lastPusherError !== detail) {
          console.info(`[Pusher] Falling back to SSE bridge (${detail})`);
        }
        lastPusherError = detail;
        pusherCooldownUntil = Date.now() + 60_000;
      });
  }

  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    if (options.targetUserId && client.scope !== 'all' && client.userId !== options.targetUserId) {
      continue;
    }
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function resolveUserId(input: unknown): string {
  const raw = typeof input === 'string' ? input.trim() : '';
  return raw || 'usr_ergo_01';
}

function normalizeIncomingPayload(body: any): TelemetryRecord {
  const payload = body && typeof body === 'object' ? body : {};
  const userId = resolveUserId(payload.userId);
  const prevUserTelemetry = latestTelemetryByUser.get(userId);
  const neckFlexion = safeFiniteNumber(payload.neckFlexion ?? payload.cervicalTiltDeg, 11.2, -30, 90);
  const shoulderTilt = safeFiniteNumber(payload.shoulderTilt ?? payload.headRollDeg, 1.2, -45, 45);
  const torsoLean = safeFiniteNumber(payload.torsoLean, 3.5, -45, 90);
  const proximity = safeFiniteNumber(payload.proximity ?? payload.proximityCm, 54.0, 10, 200);
  const ambientLight = safeFiniteNumber(payload.ambientLight ?? payload.ambientLightLux, 64, 0, 10000);

  const pitch =
    typeof payload.deviceTilt === 'object' && payload.deviceTilt !== null
      ? safeFiniteNumber(payload.deviceTilt.pitch, 14, -90, 90)
      : safeFiniteNumber(payload.deviceTilt ?? payload.headPitchDeg, 14, -90, 90);
  const roll =
    typeof payload.deviceTilt === 'object' && payload.deviceTilt !== null
      ? safeFiniteNumber(payload.deviceTilt.roll, 3, -90, 90)
      : safeFiniteNumber(payload.deviceRoll, 3, -90, 90);

  const fatigueIndex = safeFiniteNumber(payload.fatigueIndex, 20, 0, 100);
  const blinkRate = safeFiniteNumber(payload.blinkRate ?? payload.blinkRatePerMin, 18, 0, 60);
  const rawZ =
    payload.zScore !== undefined
      ? safeFiniteNumber(payload.zScore, Number.NaN, -10, 10)
      : Number.NaN;
  const zScore = Number.isFinite(rawZ)
    ? Number(rawZ.toFixed(2))
    : Number(((neckFlexion - 11.5) / 3.2).toFixed(2));
  const activeWorkMinutes = Math.round(
    safeFiniteNumber(
      payload.activeWorkMinutes,
      prevUserTelemetry?.activeWorkMinutes ?? 0,
      0,
      1440
    )
  );

  const validFsm: FSMState[] = [
    'UNRELIABLE_VIEW',
    'OPTIMAL',
    'TRANSIENT_SHIFT',
    'SUSTAINED_DEVIATION',
    'STATIC_FATIGUE',
  ];
  const initialFsm: FSMState | undefined = validFsm.includes(payload.fsmState)
    ? payload.fsmState
    : undefined;
  const dynamicEval = computeLiveErgoScore({
    neckFlexion,
    shoulderTilt,
    torsoLean,
    viewingDistanceCm: proximity,
    blinkRate,
    fatigueIndex,
    activeWorkMinutes,
    fsmState: initialFsm,
    mode: payload.mode === 'mobile' ? 'mobile' : 'desktop',
  });

  const computedScore = dynamicEval.ergoScore;
  const status: 'optimal' | 'attention' | 'severe' = dynamicEval.status;

  let fsmState: FSMState = initialFsm ?? 'OPTIMAL';
  if (!initialFsm) {
    if (status === 'severe' || Math.abs(zScore) > 2.2) fsmState = 'SUSTAINED_DEVIATION';
    else if (status === 'attention') fsmState = 'TRANSIENT_SHIFT';
  }

  let alertMessage = sanitizeProfileText(payload.alertMessage, 280);
  if (!alertMessage && Math.abs(shoulderTilt) >= 4.0) {
    alertMessage =
      'Keep both shoulders relaxed at the same height, plant both feet flat on the floor, and distribute weight evenly across left and right.';
  } else if (!alertMessage && neckFlexion > 15) {
    alertMessage =
      'Align your ears directly above your shoulders and tuck your chin gently—avoid pushing your face forward toward the camera.';
  } else if (!alertMessage && torsoLean > 6) {
    alertMessage =
      'Keep both shoulders relaxed at the same height, plant both feet flat on the floor, and distribute weight evenly across left and right.';
  }

  return {
    id: `tel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId,
    deviceId: sanitizeProfileText(payload.deviceId, 80) || `edge-${userId}`,
    persona:
      sanitizeProfileText(payload.persona, 64) ||
      memoryUserProfiles.get(userId)?.persona ||
      'students_developers',
    ergoScore: computedScore,
    neckFlexion: Number(neckFlexion.toFixed(1)),
    shoulderTilt: Number(shoulderTilt.toFixed(1)),
    torsoLean: Number(torsoLean.toFixed(1)),
    zScore,
    fsmState,
    deviceTilt: { pitch: Math.round(pitch), roll: Math.round(roll) },
    ambientLight: Math.round(ambientLight),
    proximity: Number(proximity.toFixed(1)),
    blinkRate: Math.round(blinkRate),
    fatigueIndex: Math.round(fatigueIndex),
    activeWorkMinutes,
    status,
    alertMessage,
    timestamp: safeIsoTimestamp(payload.timestamp),
  };
}

// -------------------------------------------------------------
// Admin PIN Authentication API (Dedicated admin_ergo_00)
// -------------------------------------------------------------
app.post('/api/admin/auth', (req: Request, res: Response) => {
  try {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!verifyAdminPin(pin)) {
      return res.status(401).json({
        success: false,
        data: null,
        message: 'Invalid administrator PIN.',
      });
    }

    const session = issueAdminSessionToken();
    return res.status(200).json({
      success: true,
      data: {
        token: session.token,
        expiresAt: new Date(session.expiresAt).toISOString(),
        adminProfile: ADMIN_PROFILE_RECORD,
      },
      message: 'Administrator access unlocked.',
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Admin authentication failed',
    });
  }
});

app.post('/api/admin/logout', (req: Request, res: Response) => {
  const token = String(req.headers['x-ergo-admin-token'] || req.body?.token || '').trim();
  if (token) {
    activeAdminSessions.delete(token);
  }
  return res.status(200).json({
    success: true,
    data: { revoked: Boolean(token) },
    message: 'Administrator session locked.',
  });
});

// -------------------------------------------------------------
// User Profiles API (Strict Isolation, Non-Destructive)
// -------------------------------------------------------------
app.get('/api/users', (req: Request, res: Response) => {
  const adminAuthorized = isAdminRequest(req);
  const users = Array.from(memoryUserProfiles.values())
    .filter((u) => adminAuthorized || resolveProfileRole(u) !== 'admin')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return res.status(200).json({
    success: true,
    data: users,
    message: `Loaded ${users.length} isolated user profile(s)`,
  });
});

app.post('/api/users', (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const displayName = sanitizeProfileText(body.displayName, 80);
    if (!displayName) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Display name is required to create a profile.',
      });
    }

    const slug = displayName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 20);
    const requestedId = sanitizeProfileText(body.userId, 64).replace(/[^a-zA-Z0-9_-]/g, '');
    const userId =
      requestedId || `usr_${slug || 'user'}_${Date.now().toString(36).slice(-4)}`;

    if (userId === ADMIN_PROFILE_ID && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Reserved admin profile cannot be modified without admin access.',
      });
    }

    if (!memoryUserProfiles.has(userId) && memoryUserProfiles.size >= 250) {
      return res.status(429).json({
        success: false,
        data: null,
        message: 'Maximum local user profile capacity reached.',
      });
    }

    const existing = memoryUserProfiles.get(userId);
    const incomingFaceSig =
      body.faceSignature && Array.isArray(body.faceSignature.descriptor)
        ? body.faceSignature
        : undefined;
    const profile: UserProfileRecord = {
      userId,
      displayName,
      email:
        sanitizeProfileText(body.email, 120) ||
        existing?.email ||
        `${slug || userId}@ergosense.ai`,
      role: userId === ADMIN_PROFILE_ID ? 'admin' : 'user',
      persona: sanitizeProfileText(body.persona, 64) || existing?.persona || 'students_developers',
      createdAt: existing?.createdAt || new Date().toISOString(),
      baseline: existing?.baseline ?? null,
      faceSignature: incomingFaceSig ?? existing?.faceSignature ?? null,
    };

    memoryUserProfiles.set(userId, profile);
    if (!latestTelemetryByUser.has(userId)) {
      latestTelemetryByUser.set(userId, createInitialTelemetryForUser(userId));
    }

    broadcastChannelEvent('ergosense-channel', 'user-updated', profile, {
      triggerPusher: false,
      targetUserId: userId,
    });

    return res.status(200).json({
      success: true,
      data: profile,
      message: existing ? 'User profile updated without affecting saved data' : 'Isolated user profile created',
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to save user profile',
    });
  }
});

app.put('/api/users/:userId/baseline', (req: Request, res: Response) => {
  try {
    const userId = resolveUserId(req.params.userId);
    if (userId === ADMIN_PROFILE_ID && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Reserved admin profile baseline cannot be modified without admin access.',
      });
    }
    const baseline = req.body?.baseline;
    if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Valid baseline object is required.',
      });
    }

    const existing = memoryUserProfiles.get(userId);
    const updated: UserProfileRecord = {
      userId,
      displayName: existing?.displayName || userId,
      email: existing?.email || `${userId}@ergosense.ai`,
      persona: existing?.persona || 'students_developers',
      role: existing?.role || resolveProfileRole(userId),
      createdAt: existing?.createdAt || new Date().toISOString(),
      baseline,
      faceSignature: existing?.faceSignature ?? null,
    };
    memoryUserProfiles.set(userId, updated);
    broadcastChannelEvent('ergosense-channel', 'user-updated', updated, {
      triggerPusher: false,
      targetUserId: userId,
    });

    return res.status(200).json({
      success: true,
      data: updated,
      message: `Saved isolated calibration baseline for ${userId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to save baseline',
    });
  }
});

app.put('/api/users/:userId/face-signature', (req: Request, res: Response) => {
  try {
    const userId = resolveUserId(req.params.userId);
    if (userId === ADMIN_PROFILE_ID && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Reserved admin profile face signature cannot be modified without admin access.',
      });
    }
    const faceSignature = req.body?.faceSignature;
    if (
      !faceSignature ||
      typeof faceSignature !== 'object' ||
      !Array.isArray(faceSignature.descriptor) ||
      faceSignature.descriptor.length < 4 ||
      faceSignature.descriptor.length > 512
    ) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Valid faceSignature descriptor is required.',
      });
    }

    const existing = memoryUserProfiles.get(userId);
    const updated: UserProfileRecord = {
      userId,
      displayName: existing?.displayName || userId,
      email: existing?.email || `${userId}@ergosense.ai`,
      persona: existing?.persona || 'students_developers',
      role: existing?.role || resolveProfileRole(userId),
      createdAt: existing?.createdAt || new Date().toISOString(),
      baseline: existing?.baseline ?? null,
      faceSignature,
    };
    memoryUserProfiles.set(userId, updated);
    broadcastChannelEvent('ergosense-channel', 'user-updated', updated, {
      triggerPusher: false,
      targetUserId: userId,
    });

    return res.status(200).json({
      success: true,
      data: updated,
      message: `Saved isolated face signature for ${userId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to save face signature',
    });
  }
});

// -------------------------------------------------------------
// POST /api/telemetry
// Strict per-user storage and live channel broadcast
// -------------------------------------------------------------
app.post('/api/telemetry', async (req: Request, res: Response) => {
  try {
    const normalized = normalizeIncomingPayload(req.body || {});
    latestTelemetryByUser.set(normalized.userId, normalized);
    lastRealTelemetryByUser.set(normalized.userId, Date.now());

    memoryTelemetryStore.push(normalized);
    // Keep up to 5000 entries while preserving older users' seeded history fairly
    if (memoryTelemetryStore.length > 5000) {
      const idx = memoryTelemetryStore.findIndex((r) => r.userId === normalized.userId);
      memoryTelemetryStore.splice(idx >= 0 ? idx : 0, 1);
    }

    broadcastChannelEvent('ergosense-channel', 'new-telemetry', normalized, {
      triggerPusher: true,
      targetUserId: normalized.userId,
    });

    connectToDatabase()
      .then((db) => {
        if (db) {
          return TelemetryModel.create({
            userId: normalized.userId,
            deviceId: normalized.deviceId,
            persona: normalized.persona,
            ergoScore: normalized.ergoScore,
            neckFlexion: normalized.neckFlexion,
            shoulderTilt: normalized.shoulderTilt,
            torsoLean: normalized.torsoLean,
            zScore: normalized.zScore,
            fsmState: normalized.fsmState,
            deviceTilt: normalized.deviceTilt,
            ambientLight: normalized.ambientLight,
            proximity: normalized.proximity,
            blinkRate: normalized.blinkRate,
            fatigueIndex: normalized.fatigueIndex,
            activeWorkMinutes: normalized.activeWorkMinutes,
            status: normalized.status,
            alertMessage: normalized.alertMessage,
            timestamp: new Date(normalized.timestamp),
          });
        }
        return null;
      })
      .catch((err) => {
        console.warn('[MongoDB Async Write Error]:', err.message);
      });

    return res.status(200).json({
      success: true,
      data: normalized,
      message: `Telemetry persisted for ${normalized.userId}`,
    });
  } catch (err: any) {
    console.error('[POST /api/telemetry Error]:', err);
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to process telemetry payload',
    });
  }
});

// -------------------------------------------------------------
// GET /api/telemetry?days=7&userId=usr_ergo_01
// Strict per-user historical snapshots & aggregated trend buckets
// -------------------------------------------------------------
app.get('/api/telemetry', async (req: Request, res: Response) => {
  try {
    const rawUid = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    if ((rawUid === '*' || req.query.scope === 'all') && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Cross-user telemetry queries require admin access.',
      });
    }
    const userId = resolveUserId(rawUid || undefined);
    const days = Math.max(1, Math.min(90, parseInt((req.query.days as string) || '7', 10) || 7));
    const cutoff = new Date(Date.now() - days * 86400000);

    let records: TelemetryRecord[] = [];
    const db = await connectToDatabase();

    if (db) {
      const docs = await TelemetryModel.find({
        userId,
        timestamp: { $gte: cutoff },
      })
        .sort({ timestamp: 1 })
        .limit(1000)
        .lean();

      if (docs && docs.length > 0) {
        records = docs.map((d: any) => ({
          id: String(d._id),
          userId: d.userId || userId,
          deviceId: d.deviceId || `edge-${userId}`,
          persona: d.persona || 'students_developers',
          ergoScore: d.ergoScore,
          neckFlexion: d.neckFlexion,
          shoulderTilt: d.shoulderTilt,
          torsoLean: d.torsoLean,
          zScore: d.zScore ?? 0.4,
          fsmState: d.fsmState || 'OPTIMAL',
          deviceTilt: d.deviceTilt || { pitch: 14, roll: 3 },
          ambientLight: d.ambientLight,
          proximity: d.proximity ?? 54,
          blinkRate: d.blinkRate ?? 18,
          fatigueIndex: d.fatigueIndex ?? 22,
          activeWorkMinutes: d.activeWorkMinutes ?? 0,
          status: d.status || 'optimal',
          alertMessage: d.alertMessage || '',
          timestamp: new Date(d.timestamp).toISOString(),
        }));
      }
    }

    if (records.length === 0) {
      records = memoryTelemetryStore.filter(
        (r) => r.userId === userId && new Date(r.timestamp).getTime() >= cutoff.getTime()
      );
    }

    const buckets: { label: string; ergoScore: number; neckFlexion: number; shoulderTilt: number; count: number; isToday?: boolean }[] = [];

    if (days === 1) {
      const hourMap = new Map<string, { scoreSum: number; neckSum: number; shSum: number; count: number; hourNum: number }>();
      const currentHour = new Date().getHours();
      records.forEach((r) => {
        const dt = new Date(r.timestamp);
        const h = dt.getHours();
        const label = `${h.toString().padStart(2, '0')}:00`;
        const entry = hourMap.get(label) || { scoreSum: 0, neckSum: 0, shSum: 0, count: 0, hourNum: h };
        entry.scoreSum += r.ergoScore;
        entry.neckSum += r.neckFlexion;
        entry.shSum += Math.abs(r.shoulderTilt);
        entry.count += 1;
        hourMap.set(label, entry);
      });

      hourMap.forEach((v, label) => {
        buckets.push({
          label,
          ergoScore: Math.round(v.scoreSum / v.count),
          neckFlexion: Number((v.neckSum / v.count).toFixed(1)),
          shoulderTilt: Number((v.shSum / v.count).toFixed(1)),
          count: v.count,
          isToday: v.hourNum === currentHour,
        });
      });
    } else {
      const dayMap = new Map<string, { scoreSum: number; neckSum: number; shSum: number; count: number; ts: number }>();
      const todayKey = new Date().toISOString().slice(0, 10);

      records.forEach((r) => {
        const dt = new Date(r.timestamp);
        const key = dt.toISOString().slice(0, 10);
        const entry = dayMap.get(key) || { scoreSum: 0, neckSum: 0, shSum: 0, count: 0, ts: dt.getTime() };
        entry.scoreSum += r.ergoScore;
        entry.neckSum += r.neckFlexion;
        entry.shSum += Math.abs(r.shoulderTilt);
        entry.count += 1;
        dayMap.set(key, entry);
      });

      Array.from(dayMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .forEach(([key, v]) => {
          const dt = new Date(key + 'T12:00:00');
          const label =
            days <= 7
              ? dt.toLocaleDateString('en-US', { weekday: 'short' })
              : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
          buckets.push({
            label,
            ergoScore: Math.round(v.scoreSum / v.count),
            neckFlexion: Number((v.neckSum / v.count).toFixed(1)),
            shoulderTilt: Number((v.shSum / v.count).toFixed(1)),
            count: v.count,
            isToday: key === todayKey,
          });
        });
    }

    const latestForUser =
      latestTelemetryByUser.get(userId) ||
      (records.length > 0 ? records[records.length - 1] : createInitialTelemetryForUser(userId));

    return res.status(200).json({
      success: true,
      data: {
        latest: latestForUser,
        trend: buckets,
        records: records.slice(-50),
        source: db ? 'mongodb' : 'local-cache',
      },
      message: `Fetched ${records.length} telemetry snapshots for ${userId} (${days}d)`,
    });
  } catch (err: any) {
    console.error('[GET /api/telemetry Error]:', err);
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to retrieve telemetry history',
    });
  }
});

// -------------------------------------------------------------
// Daily Working Hours & Shift Summary API (Strictly Per-User & Per-Date)
// -------------------------------------------------------------
app.get('/api/work-sessions', async (req: Request, res: Response) => {
  try {
    const userId = resolveUserId(req.query.userId);
    const dateKey =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getLocalDateKey();

    let todaySession =
      memoryWorkSessionsStore.get(workSessionKey(userId, dateKey)) ||
      createEmptyDailyWorkSession(userId, dateKey);

    const historyMap = new Map<string, DailyWorkSession>();
    for (const sess of memoryWorkSessionsStore.values()) {
      if (sess.userId === userId) {
        historyMap.set(sess.dateKey, sess);
      }
    }

    const db = await connectToDatabase();
    if (db) {
      const docs = await WorkSessionModel.find({ userId })
        .sort({ dateKey: -1 })
        .limit(60)
        .lean();
      for (const d of docs as any[]) {
        const norm = normalizeDailyWorkSession(
          {
            userId,
            dateKey: d.dateKey,
            optimalSec: d.optimalSec,
            moderateSec: d.moderateSec,
            highRiskSec: d.highRiskSec,
            optimalMins: d.optimalMins,
            moderateMins: d.moderateMins,
            highRiskMins: d.highRiskMins,
            updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : undefined,
          },
          userId,
          d.dateKey
        );
        const existing = historyMap.get(norm.dateKey);
        const merged = existing ? mergeDailyWorkSessions(existing, norm) : norm;
        historyMap.set(norm.dateKey, merged);
        memoryWorkSessionsStore.set(workSessionKey(userId, norm.dateKey), merged);
        if (norm.dateKey === dateKey) {
          todaySession = mergeDailyWorkSessions(todaySession, merged);
        }
      }
    }

    const history = Array.from(historyMap.values()).sort((a, b) =>
      b.dateKey.localeCompare(a.dateKey)
    );

    return res.status(200).json({
      success: true,
      data: {
        today: todaySession,
        history,
      },
      message: `Loaded work session for ${userId} (${dateKey})`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to load daily work session',
    });
  }
});

app.post('/api/work-sessions', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const userId = resolveUserId(body.userId);
    const dateKey =
      typeof body.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dateKey)
        ? body.dateKey
        : getLocalDateKey();

    const incoming = normalizeDailyWorkSession(body, userId, dateKey);
    const key = workSessionKey(userId, dateKey);
    const existing = memoryWorkSessionsStore.get(key) || createEmptyDailyWorkSession(userId, dateKey);
    const merged = mergeDailyWorkSessions(existing, incoming);
    memoryWorkSessionsStore.set(key, merged);

    connectToDatabase()
      .then((db) => {
        if (db) {
          return WorkSessionModel.findOneAndUpdate(
            { userId, dateKey },
            {
              $set: {
                optimalSec: merged.optimalSec,
                moderateSec: merged.moderateSec,
                highRiskSec: merged.highRiskSec,
                optimalMins: merged.optimalMins,
                moderateMins: merged.moderateMins,
                highRiskMins: merged.highRiskMins,
                updatedAt: new Date(merged.updatedAt),
              },
            },
            { upsert: true, new: true }
          );
        }
        return null;
      })
      .catch((err) => {
        console.warn('[MongoDB WorkSession Write Error]:', err.message);
      });

    broadcastChannelEvent('ergosense-channel', 'work-session-updated', merged, {
      triggerPusher: false,
      targetUserId: userId,
    });

    return res.status(200).json({
      success: true,
      data: merged,
      message: `Saved daily work session for ${userId} (${dateKey})`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to save daily work session',
    });
  }
});

// -------------------------------------------------------------
// Timestamped Posture Violation Screenshots API (Strictly Per-User)
// -------------------------------------------------------------
app.get('/api/screenshots', async (req: Request, res: Response) => {
  try {
    const rawUid = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    if ((rawUid === '*' || req.query.scope === 'all') && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Cross-user screenshot queries require admin access.',
      });
    }
    const userId = resolveUserId(rawUid || undefined);
    let screenshots: PostureScreenshotRecord[] = [];
    const db = await connectToDatabase();

    if (db) {
      const docs = await ScreenshotModel.find({ userId })
        .sort({ timestamp: -1 })
        .limit(120)
        .lean();

      if (docs && docs.length > 0) {
        screenshots = docs.map((d: any) => ({
          id: d.id || String(d._id),
          userId: d.userId,
          userName: d.userName || 'Ergo User',
          deviceId: d.deviceId || `edge-${userId}`,
          capturedAtIso: d.capturedAtIso,
          displayDate: d.displayDate,
          displayTime: d.displayTime,
          issueType: d.issueType,
          severity: d.severity || 'attention',
          neckFlexion: Number(d.neckFlexion),
          shoulderTilt: Number(d.shoulderTilt),
          torsoLean: Number(d.torsoLean),
          viewingDistanceCm: Number(d.viewingDistanceCm),
          ergoScore: Number(d.ergoScore ?? 72),
          correctionGuidance: d.correctionGuidance,
          imageDataUrl: isSafeRasterImageDataUrl(d.imageDataUrl) ? d.imageDataUrl : '',
          source: d.source || 'auto',
          timestamp: safeIsoTimestamp(d.timestamp || d.capturedAtIso),
        }));
      }
    }

    if (screenshots.length === 0) {
      screenshots = memoryScreenshotsStore
        .filter((s) => s.userId === userId)
        .sort((a, b) => safeTimestampMs(b.capturedAtIso) - safeTimestampMs(a.capturedAtIso));
    }

    return res.status(200).json({
      success: true,
      data: screenshots,
      message: `Fetched ${screenshots.length} captured screenshot(s) for ${userId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to retrieve posture screenshots',
    });
  }
});

app.post('/api/screenshots', async (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const userId = resolveUserId(body.userId);
    if (userId === ADMIN_PROFILE_ID && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Reserved admin profile cannot be modified without admin access.',
      });
    }
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    if (!isSafeRasterImageDataUrl(imageDataUrl)) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Valid PNG, JPEG, or WEBP base64 imageDataUrl is required.',
      });
    }

    const capturedIso = safeIsoTimestamp(body.capturedAtIso);
    const now = new Date(capturedIso);
    const allowedIssueTypes = new Set([
      'Neck Flexion',
      'Shoulder Asymmetry',
      'Torso Lean',
      'Viewing Distance',
      'Multiple Deviations',
    ]);
    const issueType = allowedIssueTypes.has(body.issueType)
      ? body.issueType
      : 'Neck Flexion';
    const neckFlexion = safeFiniteNumber(body.neckFlexion, 0, -30, 90);
    const shoulderTilt = safeFiniteNumber(body.shoulderTilt, 0, -45, 45);
    const torsoLean = safeFiniteNumber(body.torsoLean, 0, -45, 90);
    const viewingDistanceCm = Math.round(safeFiniteNumber(body.viewingDistanceCm, 50, 10, 200));
    const ergoScore = Math.round(safeFiniteNumber(body.ergoScore, 72, 0, 100));

    const record: PostureScreenshotRecord = {
      id:
        sanitizeProfileText(body.id, 80) ||
        `shot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId,
      userName:
        sanitizeProfileText(body.userName, 80) ||
        memoryUserProfiles.get(userId)?.displayName ||
        'Ergo User',
      deviceId: sanitizeProfileText(body.deviceId, 80) || `edge-${userId}`,
      capturedAtIso: capturedIso,
      displayDate: sanitizeProfileText(body.displayDate, 32) || capturedIso.slice(0, 10),
      displayTime:
        sanitizeProfileText(body.displayTime, 32) ||
        now.toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }),
      issueType,
      severity: body.severity === 'severe' ? 'severe' : 'attention',
      neckFlexion: Number(neckFlexion.toFixed(1)),
      shoulderTilt: Number(shoulderTilt.toFixed(1)),
      torsoLean: Number(torsoLean.toFixed(1)),
      viewingDistanceCm,
      ergoScore,
      correctionGuidance:
        sanitizeProfileText(body.correctionGuidance, 320) ||
        'Lift your chin slightly and bring your ear line back over your shoulder.',
      imageDataUrl,
      source: body.source === 'manual' ? 'manual' : 'auto',
      timestamp: capturedIso,
    };

    // Preserve screenshots per user cleanly (cap at 120 per user so other users are never affected)
    memoryScreenshotsStore.unshift(record);
    const userShots = memoryScreenshotsStore.filter((s) => s.userId === userId);
    if (userShots.length > 120) {
      const oldestUserShot = userShots[userShots.length - 1];
      const idx = memoryScreenshotsStore.findIndex((s) => s.id === oldestUserShot.id);
      if (idx >= 0) memoryScreenshotsStore.splice(idx, 1);
    }

    broadcastChannelEvent('ergosense-channel', 'new-screenshot', record, {
      triggerPusher: false,
      targetUserId: userId,
    });

    connectToDatabase()
      .then((db) => {
        if (db) {
          return ScreenshotModel.create({
            ...record,
            timestamp: now,
          });
        }
        return null;
      })
      .catch((err) => {
        console.warn('[MongoDB Screenshot Write Error]:', err.message);
      });

    return res.status(200).json({
      success: true,
      data: record,
      message: `Screenshot captured and stored for ${userId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to save posture screenshot',
    });
  }
});

app.delete('/api/screenshots/:id', async (req: Request, res: Response) => {
  try {
    const userId = resolveUserId(req.query.userId);
    if (userId === ADMIN_PROFILE_ID && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Reserved admin screenshots cannot be modified without admin access.',
      });
    }
    const shotId = sanitizeProfileText(req.params.id, 120);
    const idx = memoryScreenshotsStore.findIndex((s) => s.id === shotId && s.userId === userId);
    if (idx >= 0) {
      memoryScreenshotsStore.splice(idx, 1);
    }

    const db = await connectToDatabase();
    if (db) {
      await ScreenshotModel.deleteOne({ id: shotId, userId }).catch(() => {});
    }

    return res.status(200).json({
      success: true,
      data: { id: shotId, userId },
      message: 'Screenshot removed for active user',
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to delete screenshot',
    });
  }
});

// -------------------------------------------------------------
// Per-User Activity Tracking API (Strictly Scoped by userId)
// -------------------------------------------------------------
const ALLOWED_ACTIVITY_TYPES: ReadonlySet<UserActivityType> = new Set([
  'session_start',
  'session_resume',
  'guardian_active',
  'guardian_paused',
  'navigation',
  'calibration_completed',
  'posture_deviation',
  'screenshot_captured',
  'biometric_log_toggled',
  'biometric_log_exported',
  'profile_created',
  'profile_switched',
  'admin_access',
]);

app.get('/api/activities', async (req: Request, res: Response) => {
  try {
    const rawUid = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    if ((rawUid === '*' || req.query.scope === 'all') && !isAdminRequest(req)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Cross-user activity queries require admin access.',
      });
    }
    const userId = resolveUserId(rawUid || undefined);
    const limit = Math.max(1, Math.min(250, parseInt(String(req.query.limit || '150'), 10) || 150));

    const byId = new Map<string, UserActivityEntry>();
    memoryActivityStore
      .filter((a) => a.userId === userId)
      .forEach((a) => byId.set(a.id, a));

    const db = await connectToDatabase();
    if (db) {
      try {
        const docs = await ActivityModel.find({ userId })
          .sort({ timestamp: -1 })
          .limit(limit)
          .lean();
        for (const d of docs as any[]) {
          const entry: UserActivityEntry = {
            id: String(d.id || d._id),
            userId: String(d.userId || userId),
            activityType: ALLOWED_ACTIVITY_TYPES.has(d.activityType)
              ? (d.activityType as UserActivityType)
              : 'session_resume',
            category: d.category || 'monitoring',
            summary: String(d.summary || ''),
            details: d.details ? String(d.details) : undefined,
            viewingDistance: normalizeViewingDistance(d.viewingDistance),
            postureStatus: normalizePostureStatus(d.postureStatus),
            timestamp: new Date(d.timestamp).toISOString(),
            displayDate: String(d.displayDate || new Date(d.timestamp).toISOString().slice(0, 10)),
            displayTime: String(d.displayTime || ''),
          };
          byId.set(entry.id, entry);
        }
      } catch {
        // Fall back to memory store cleanly
      }
    }

    const entries = Array.from(byId.values())
      .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
      .slice(0, limit);

    return res.status(200).json({
      success: true,
      data: entries,
      message: `Loaded ${entries.length} activity event(s) for ${userId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to load user activities',
    });
  }
});

app.post('/api/activities', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const userId = resolveUserId(body.userId);
    const rawType = String(body.activityType || 'session_resume') as UserActivityType;
    const activityType: UserActivityType = ALLOWED_ACTIVITY_TYPES.has(rawType)
      ? rawType
      : 'session_resume';
    const summary = String(body.summary || '').trim();
    if (!summary) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Activity summary is required.',
      });
    }

    const entry = createUserActivityEntry({
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined,
      userId,
      activityType,
      summary,
      details: typeof body.details === 'string' ? body.details : undefined,
      viewingDistance: normalizeViewingDistance(body.viewingDistance),
      postureStatus: normalizePostureStatus(body.postureStatus),
      timestampIso: typeof body.timestamp === 'string' ? body.timestamp : undefined,
    });

    // Non-destructively prepend per-user activity (capped at 250 per user so other users are untouched)
    const existingIdx = memoryActivityStore.findIndex(
      (a) => a.id === entry.id && a.userId === userId
    );
    if (existingIdx >= 0) {
      memoryActivityStore[existingIdx] = entry;
    } else {
      memoryActivityStore.unshift(entry);
      const userEntries = memoryActivityStore.filter((a) => a.userId === userId);
      if (userEntries.length > 250) {
        const oldest = userEntries[userEntries.length - 1];
        const removeIdx = memoryActivityStore.findIndex((a) => a.id === oldest.id);
        if (removeIdx >= 0) memoryActivityStore.splice(removeIdx, 1);
      }
    }

    broadcastChannelEvent('ergosense-channel', 'new-activity', entry, {
      triggerPusher: false,
      targetUserId: userId,
    });

    connectToDatabase()
      .then((db) => {
        if (db) {
          return ActivityModel.findOneAndUpdate(
            { id: entry.id, userId },
            {
              $set: {
                id: entry.id,
                userId: entry.userId,
                activityType: entry.activityType,
                category: entry.category,
                summary: entry.summary,
                details: entry.details || '',
                ...(entry.viewingDistance !== undefined
                  ? { viewingDistance: entry.viewingDistance }
                  : {}),
                ...(entry.postureStatus !== undefined
                  ? { postureStatus: entry.postureStatus }
                  : {}),
                timestamp: new Date(entry.timestamp),
                displayDate: entry.displayDate,
                displayTime: entry.displayTime,
              },
            },
            { upsert: true, new: true }
          );
        }
        return null;
      })
      .catch((err) => {
        console.warn('[MongoDB Activity Write Error]:', err.message);
      });

    return res.status(200).json({
      success: true,
      data: entry,
      message: `Recorded activity for ${userId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to record user activity',
    });
  }
});

// -------------------------------------------------------------
// POST /api/sync
// Batch sync offline-first queued records preserving userId
// -------------------------------------------------------------
app.post('/api/sync', async (req: Request, res: Response) => {
  try {
    const defaultUserId = resolveUserId(req.body?.userId);
    const rawItems: unknown[] = Array.isArray(req.body?.records) ? req.body.records : [];
    const items = rawItems
      .filter(
        (item: unknown): item is Record<string, any> =>
          Boolean(item) && typeof item === 'object' && !Array.isArray(item)
      )
      .slice(0, 250);
    const normalizedList = items.map((item: Record<string, any>) =>
      normalizeIncomingPayload({ ...item, userId: item.userId || defaultUserId })
    );

    normalizedList.forEach((rec: TelemetryRecord) => {
      memoryTelemetryStore.push(rec);
      latestTelemetryByUser.set(rec.userId, rec);
      if (memoryTelemetryStore.length > 5000) {
        const idx = memoryTelemetryStore.findIndex((r) => r.userId === rec.userId);
        memoryTelemetryStore.splice(idx >= 0 ? idx : 0, 1);
      }
    });

    const db = await connectToDatabase();
    if (db && normalizedList.length > 0) {
      await TelemetryModel.insertMany(
        normalizedList.map((n: TelemetryRecord) => ({
          userId: n.userId,
          deviceId: n.deviceId,
          persona: n.persona,
          ergoScore: n.ergoScore,
          neckFlexion: n.neckFlexion,
          shoulderTilt: n.shoulderTilt,
          torsoLean: n.torsoLean,
          zScore: n.zScore,
          fsmState: n.fsmState,
          deviceTilt: n.deviceTilt,
          ambientLight: n.ambientLight,
          proximity: n.proximity,
          blinkRate: n.blinkRate,
          fatigueIndex: n.fatigueIndex,
          activeWorkMinutes: n.activeWorkMinutes,
          status: n.status,
          alertMessage: n.alertMessage,
          timestamp: new Date(n.timestamp),
        }))
      ).catch(() => {});
    }

    return res.status(200).json({
      success: true,
      data: { syncedCount: normalizedList.length },
      message: `Synced ${normalizedList.length} queued records for ${defaultUserId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Sync error',
    });
  }
});

// -------------------------------------------------------------
// GET /api/fleet & POST /api/fleet
// -------------------------------------------------------------
app.get('/api/fleet', (_req: Request, res: Response) => {
  const stations = Array.from(memoryFleetStations.values()).sort((a, b) => a.deskId.localeCompare(b.deskId));
  return res.status(200).json({
    success: true,
    data: stations,
    message: `Fetched ${stations.length} monitored workstations`,
  });
});

app.post('/api/fleet', (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const deskId = sanitizeProfileText(body.deskId, 48) || 'Desk_01';
    if (!memoryFleetStations.has(deskId) && memoryFleetStations.size >= 100) {
      return res.status(429).json({
        success: false,
        data: null,
        message: 'Maximum fleet workstation capacity reached.',
      });
    }
    const existing = memoryFleetStations.get(deskId);
    const neck = safeFiniteNumber(body.neckFlexion, existing?.neckFlexion ?? 14, -30, 90);
    const shoulder = safeFiniteNumber(body.shoulderTilt, existing?.shoulderTilt ?? 1.2, -45, 45);
    const occupied = body.occupied !== undefined ? Boolean(body.occupied) : true;
    const computedDefaultScore = occupied
      ? Math.max(35, Math.min(100, Math.round(100 - Math.max(0, neck - 12) * 2.5 - Math.abs(shoulder) * 3)))
      : 100;
    const score =
      body.ergoScore !== undefined
        ? Math.round(safeFiniteNumber(body.ergoScore, computedDefaultScore, 0, 100))
        : computedDefaultScore;
    const validFsm: FSMState[] = [
      'UNRELIABLE_VIEW',
      'OPTIMAL',
      'TRANSIENT_SHIFT',
      'SUSTAINED_DEVIATION',
      'STATIC_FATIGUE',
    ];
    const requestedFsm: FSMState | undefined = validFsm.includes(body.fsmState)
      ? body.fsmState
      : undefined;
    const fsmState: FSMState = !occupied
      ? 'UNRELIABLE_VIEW'
      : requestedFsm || (score >= 80 ? 'OPTIMAL' : score >= 68 ? 'TRANSIENT_SHIFT' : 'SUSTAINED_DEVIATION');

    const updated: FleetStation = {
      deskId,
      occupantLabel: sanitizeProfileText(body.occupantLabel, 64) || existing?.occupantLabel || deskId,
      zoneName: sanitizeProfileText(body.zoneName, 80) || existing?.zoneName || 'Zone A · Edge CCTV',
      occupied,
      ergoScore: score,
      neckFlexion: Number(neck.toFixed(1)),
      shoulderTilt: Number(shoulder.toFixed(1)),
      fsmState,
      cameraStreamId:
        sanitizeProfileText(body.cameraStreamId, 160) ||
        existing?.cameraStreamId ||
        'rtsp://192.168.1.101/cam1',
      lastUpdated: new Date().toISOString(),
    };

    memoryFleetStations.set(deskId, updated);
    broadcastChannelEvent('ergosense-channel', 'fleet-update', updated, { triggerPusher: false });

    return res.status(200).json({
      success: true,
      data: updated,
      message: `Updated telemetry for ${deskId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Fleet telemetry update failed',
    });
  }
});

// -------------------------------------------------------------
// Admin Panel Non-Destructive Read-Only Aggregation API
// Preserves strict userId ownership across all records
// -------------------------------------------------------------
async function buildAdminSummaryForUser(
  userId: string,
  dateKey: string,
  dbConnected: boolean
) {
  const profile = memoryUserProfiles.get(userId);
  const displayName = profile?.displayName || userId;
  const email = profile?.email || `${userId}@ergosense.ai`;
  const persona = profile?.persona || 'students_developers';
  const role: UserRole = resolveProfileRole(profile || userId);
  const createdAt = profile?.createdAt || new Date().toISOString();

  // Gather telemetry records strictly for this userId
  let userTelemetry: TelemetryRecord[] = memoryTelemetryStore
    .filter((r) => r.userId === userId)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  let telemetryCount = userTelemetry.length;
  let latestTelemetry: TelemetryRecord | null =
    latestTelemetryByUser.get(userId) ||
    (userTelemetry.length > 0 ? userTelemetry[userTelemetry.length - 1] : null);

  if (dbConnected) {
    try {
      const [dbCount, latestDoc] = await Promise.all([
        TelemetryModel.countDocuments({ userId }),
        TelemetryModel.findOne({ userId }).sort({ timestamp: -1 }).lean(),
      ]);
      telemetryCount = Math.max(telemetryCount, dbCount);
      if (latestDoc) {
        const d: any = latestDoc;
        const dbRec: TelemetryRecord = {
          id: String(d._id),
          userId: d.userId || userId,
          deviceId: d.deviceId || `edge-${userId}`,
          persona: d.persona || persona,
          ergoScore: Number(d.ergoScore ?? 88),
          neckFlexion: Number(d.neckFlexion ?? 10.5),
          shoulderTilt: Number(d.shoulderTilt ?? 1.0),
          torsoLean: Number(d.torsoLean ?? 3.0),
          zScore: Number(d.zScore ?? 0.35),
          fsmState: (d.fsmState as FSMState) || 'OPTIMAL',
          deviceTilt: d.deviceTilt || { pitch: 14, roll: 2 },
          ambientLight: Number(d.ambientLight ?? 65),
          proximity: Number(d.proximity ?? 54),
          blinkRate: Number(d.blinkRate ?? 18),
          fatigueIndex: Number(d.fatigueIndex ?? 20),
          activeWorkMinutes: Number(d.activeWorkMinutes ?? 0),
          status: d.status || 'optimal',
          alertMessage: d.alertMessage || '',
          timestamp: new Date(d.timestamp).toISOString(),
        };
        if (
          !latestTelemetry ||
          new Date(dbRec.timestamp).getTime() > new Date(latestTelemetry.timestamp).getTime()
        ) {
          latestTelemetry = dbRec;
        }
      }
    } catch {
      // Fall back cleanly to memory cache
    }
  }

  if (!latestTelemetry) {
    latestTelemetry = createInitialTelemetryForUser(userId);
  }

  // Gather today's work session strictly for this userId
  let todayWorkSession: DailyWorkSession =
    memoryWorkSessionsStore.get(workSessionKey(userId, dateKey)) ||
    createEmptyDailyWorkSession(userId, dateKey);

  if (dbConnected) {
    try {
      const wsDoc: any = await WorkSessionModel.findOne({ userId, dateKey }).lean();
      if (wsDoc) {
        const norm = normalizeDailyWorkSession(
          {
            userId,
            dateKey: wsDoc.dateKey,
            optimalSec: wsDoc.optimalSec,
            moderateSec: wsDoc.moderateSec,
            highRiskSec: wsDoc.highRiskSec,
            optimalMins: wsDoc.optimalMins,
            moderateMins: wsDoc.moderateMins,
            highRiskMins: wsDoc.highRiskMins,
            updatedAt: wsDoc.updatedAt ? new Date(wsDoc.updatedAt).toISOString() : undefined,
          },
          userId,
          dateKey
        );
        todayWorkSession = mergeDailyWorkSessions(todayWorkSession, norm);
      }
    } catch {
      // ignore
    }
  }

  // Gather screenshot counts strictly for this userId
  const memShots = memoryScreenshotsStore.filter((s) => s.userId === userId);
  let screenshotCount = memShots.length;
  let severeScreenshotCount = memShots.filter((s) => s.severity === 'severe').length;

  if (dbConnected) {
    try {
      const [dbTotalShots, dbSevereShots] = await Promise.all([
        ScreenshotModel.countDocuments({ userId }),
        ScreenshotModel.countDocuments({ userId, severity: 'severe' }),
      ]);
      screenshotCount = Math.max(screenshotCount, dbTotalShots);
      severeScreenshotCount = Math.max(severeScreenshotCount, dbSevereShots);
    } catch {
      // ignore
    }
  }

  let activityCount = memoryActivityStore.filter((a) => a.userId === userId).length;
  if (dbConnected) {
    try {
      const dbActivityCount = await ActivityModel.countDocuments({ userId });
      activityCount = Math.max(activityCount, dbActivityCount);
    } catch {
      // ignore
    }
  }

  const faceSig = profile?.faceSignature || null;
  const baseline = profile?.baseline || null;
  const faceSignatureEnrolled = Boolean(
    faceSig && Array.isArray(faceSig.descriptor) && faceSig.descriptor.length >= 4
  );

  return {
    userId,
    displayName,
    email,
    role,
    persona,
    createdAt,
    faceSignatureEnrolled,
    faceSampleCount: faceSignatureEnrolled ? Number(faceSig?.sampleCount ?? 1) : 0,
    faceSource: faceSignatureEnrolled ? (faceSig?.source || 'facemesh') : null,
    baselineCalibrated: Boolean(baseline?.isCalibrated),
    baseline,
    latestTelemetry,
    todayWorkSession,
    telemetryCount,
    biometricLogCount: telemetryCount,
    screenshotCount,
    severeScreenshotCount,
    activityCount,
    lastActiveAt: latestTelemetry.timestamp || todayWorkSession.updatedAt || createdAt,
  };
}

app.get('/api/admin/users', requireAdminAccess, async (req: Request, res: Response) => {
  try {
    const dateKey =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getLocalDateKey();

    const db = await connectToDatabase();
    const userIdSet = new Set<string>();

    memoryUserProfiles.forEach((_v, uid) => userIdSet.add(uid));
    latestTelemetryByUser.forEach((_v, uid) => userIdSet.add(uid));
    memoryTelemetryStore.forEach((r) => userIdSet.add(r.userId));
    memoryScreenshotsStore.forEach((s) => userIdSet.add(s.userId));
    memoryWorkSessionsStore.forEach((w) => userIdSet.add(w.userId));

    if (db) {
      try {
        const [tIds, sIds, wIds] = await Promise.all([
          TelemetryModel.distinct('userId'),
          ScreenshotModel.distinct('userId'),
          WorkSessionModel.distinct('userId'),
        ]);
        [...tIds, ...sIds, ...wIds].forEach((uid) => {
          if (typeof uid === 'string' && uid.trim()) {
            userIdSet.add(uid.trim());
          }
        });
      } catch {
        // Continue with in-memory userIds
      }
    }

    const userIds = Array.from(userIdSet);
    const summaries = await Promise.all(
      userIds.map((uid) => buildAdminSummaryForUser(uid, dateKey, Boolean(db)))
    );

    summaries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    return res.status(200).json({
      success: true,
      data: {
        users: summaries,
        generatedAt: new Date().toISOString(),
        source: db ? 'mongodb+local' : 'local-cache',
      },
      message: `Aggregated non-destructive admin view for ${summaries.length} user(s)`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to aggregate admin user overview',
    });
  }
});

app.get('/api/admin/users/:userId', requireAdminAccess, async (req: Request, res: Response) => {
  try {
    const userId = resolveUserId(req.params.userId);
    const dateKey =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getLocalDateKey();

    const db = await connectToDatabase();
    const summary = await buildAdminSummaryForUser(userId, dateKey, Boolean(db));

    // Telemetry history strictly scoped to userId
    const telemetryById = new Map<string, TelemetryRecord>();
    memoryTelemetryStore
      .filter((r) => r.userId === userId)
      .forEach((r) => telemetryById.set(r.id, r));

    if (db) {
      try {
        const docs = await TelemetryModel.find({ userId })
          .sort({ timestamp: -1 })
          .limit(200)
          .lean();
        for (const d of docs as any[]) {
          const rec: TelemetryRecord = {
            id: String(d._id),
            userId: d.userId || userId,
            deviceId: d.deviceId || `edge-${userId}`,
            persona: d.persona || summary.persona,
            ergoScore: Number(d.ergoScore ?? 85),
            neckFlexion: Number(d.neckFlexion ?? 10.5),
            shoulderTilt: Number(d.shoulderTilt ?? 1.0),
            torsoLean: Number(d.torsoLean ?? 3.0),
            zScore: Number(d.zScore ?? 0.35),
            fsmState: (d.fsmState as FSMState) || 'OPTIMAL',
            deviceTilt: d.deviceTilt || { pitch: 14, roll: 2 },
            ambientLight: Number(d.ambientLight ?? 65),
            proximity: Number(d.proximity ?? 54),
            blinkRate: Number(d.blinkRate ?? 18),
            fatigueIndex: Number(d.fatigueIndex ?? 20),
            activeWorkMinutes: Number(d.activeWorkMinutes ?? 0),
            status: d.status || 'optimal',
            alertMessage: d.alertMessage || '',
            timestamp: new Date(d.timestamp).toISOString(),
          };
          telemetryById.set(rec.id, rec);
        }
      } catch {
        // ignore
      }
    }

    const telemetryHistory = Array.from(telemetryById.values())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 200);

    // Screenshots strictly scoped to userId
    const shotsById = new Map<string, PostureScreenshotRecord>();
    memoryScreenshotsStore
      .filter((s) => s.userId === userId)
      .forEach((s) => shotsById.set(s.id, s));

    if (db) {
      try {
        const docs = await ScreenshotModel.find({ userId })
          .sort({ timestamp: -1 })
          .limit(120)
          .lean();
        for (const d of docs as any[]) {
          const rec: PostureScreenshotRecord = {
            id: d.id || String(d._id),
            userId: d.userId || userId,
            userName: d.userName || summary.displayName,
            deviceId: d.deviceId || `edge-${userId}`,
            capturedAtIso: d.capturedAtIso,
            displayDate: d.displayDate,
            displayTime: d.displayTime,
            issueType: d.issueType,
            severity: d.severity || 'attention',
            neckFlexion: Number(d.neckFlexion),
            shoulderTilt: Number(d.shoulderTilt),
            torsoLean: Number(d.torsoLean),
            viewingDistanceCm: Number(d.viewingDistanceCm),
            ergoScore: Number(d.ergoScore ?? 72),
            correctionGuidance: d.correctionGuidance,
            imageDataUrl: d.imageDataUrl,
            source: d.source || 'auto',
            timestamp: new Date(d.timestamp || d.capturedAtIso).toISOString(),
          };
          shotsById.set(rec.id, rec);
        }
      } catch {
        // ignore
      }
    }

    const screenshots = Array.from(shotsById.values()).sort(
      (a, b) => new Date(b.capturedAtIso).getTime() - new Date(a.capturedAtIso).getTime()
    );

    // Work history strictly scoped to userId
    const workByDate = new Map<string, DailyWorkSession>();
    for (const sess of memoryWorkSessionsStore.values()) {
      if (sess.userId === userId) {
        workByDate.set(sess.dateKey, sess);
      }
    }
    if (db) {
      try {
        const docs = await WorkSessionModel.find({ userId })
          .sort({ dateKey: -1 })
          .limit(30)
          .lean();
        for (const d of docs as any[]) {
          const norm = normalizeDailyWorkSession(
            {
              userId,
              dateKey: d.dateKey,
              optimalSec: d.optimalSec,
              moderateSec: d.moderateSec,
              highRiskSec: d.highRiskSec,
              optimalMins: d.optimalMins,
              moderateMins: d.moderateMins,
              highRiskMins: d.highRiskMins,
              updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : undefined,
            },
            userId,
            d.dateKey
          );
          const existing = workByDate.get(norm.dateKey);
          workByDate.set(norm.dateKey, existing ? mergeDailyWorkSessions(existing, norm) : norm);
        }
      } catch {
        // ignore
      }
    }

    const workHistory = Array.from(workByDate.values()).sort((a, b) =>
      b.dateKey.localeCompare(a.dateKey)
    );

    // User Activity history strictly scoped to userId
    const activityById = new Map<string, UserActivityEntry>();
    memoryActivityStore
      .filter((a) => a.userId === userId)
      .forEach((a) => activityById.set(a.id, a));

    if (db) {
      try {
        const actDocs = await ActivityModel.find({ userId })
          .sort({ timestamp: -1 })
          .limit(200)
          .lean();
        for (const d of actDocs as any[]) {
          const entry: UserActivityEntry = {
            id: String(d.id || d._id),
            userId: String(d.userId || userId),
            activityType: ALLOWED_ACTIVITY_TYPES.has(d.activityType)
              ? (d.activityType as UserActivityType)
              : 'session_resume',
            category: d.category || 'monitoring',
            summary: String(d.summary || ''),
            details: d.details ? String(d.details) : undefined,
            viewingDistance: normalizeViewingDistance(d.viewingDistance),
            postureStatus: normalizePostureStatus(d.postureStatus),
            timestamp: new Date(d.timestamp).toISOString(),
            displayDate: String(d.displayDate || new Date(d.timestamp).toISOString().slice(0, 10)),
            displayTime: String(d.displayTime || ''),
          };
          activityById.set(entry.id, entry);
        }
      } catch {
        // ignore
      }
    }

    const activityLogs = Array.from(activityById.values())
      .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))
      .slice(0, 200);

    return res.status(200).json({
      success: true,
      data: {
        summary,
        telemetryHistory,
        screenshots,
        workHistory,
        activityLogs,
        personalBaseline: summary.baseline,
      },
      message: `Loaded isolated admin drill-down for ${userId}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      message: err?.message || 'Failed to load admin user details',
    });
  }
});

// -------------------------------------------------------------
// SSE Real-time Stream (per-user ergosense-channel bridge + guarded admin scope=all)
// -------------------------------------------------------------
app.get('/api/stream', (req: Request, res: Response) => {
  const isAdminScope = req.query.scope === 'all' || req.query.userId === '*';
  if (isAdminScope && !isAdminRequest(req)) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Admin authentication required for multi-user stream.',
    });
  }
  const userId = isAdminScope ? '*' : resolveUserId(req.query.userId);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const client: SseClient = { res, userId, scope: isAdminScope ? 'all' : 'user' };
  sseClients.add(client);

  if (isAdminScope) {
    res.write(
      `event: connected\ndata: ${JSON.stringify({ status: 'connected', scope: 'all', registeredUsers: memoryUserProfiles.size })}\n\n`
    );
  } else {
    const latest = latestTelemetryByUser.get(userId) || createInitialTelemetryForUser(userId);
    res.write(`event: connected\ndata: ${JSON.stringify({ status: 'connected', userId, latest })}\n\n`);
  }

  req.on('close', () => {
    sseClients.delete(client);
  });
});

// -------------------------------------------------------------
// Health & Config Check
// -------------------------------------------------------------
app.get('/api/health', async (_req: Request, res: Response) => {
  const db = await connectToDatabase();
  return res.status(200).json({
    success: true,
    data: {
      status: 'operational',
      mongodbConnected: !!db,
      pusherConfigured: !!pusher,
      pusherLastError: lastPusherError,
      activeStreams: sseClients.size,
      registeredUsers: memoryUserProfiles.size,
      timestamp: new Date().toISOString(),
    },
    message: 'ErgoSense API operational',
  });
});

// -------------------------------------------------------------
// Background Live Telemetry Heartbeat (scoped cleanly per connected SSE userId)
// -------------------------------------------------------------
let simTick = 0;
setInterval(() => {
  if (sseClients.size === 0) return;
  simTick += 0.14;

  const activeUsers = new Set<string>();
  sseClients.forEach((c) => {
    if (c.scope === 'user' && c.userId !== '*') {
      activeUsers.add(c.userId);
    }
  });

  activeUsers.forEach((uid) => {
    const lastReal = lastRealTelemetryByUser.get(uid) || 0;
    if (Date.now() - lastReal < 8000) return;

    const phaseOffset = uid === 'usr_ergo_01' ? 0 : 1.7;
    const neckFlexion = Number((10.8 + Math.sin(simTick * 0.4 + phaseOffset) * 2.1).toFixed(1));
    const shoulderTilt = Number((Math.sin(simTick * 0.25 + phaseOffset) * 1.4).toFixed(1));
    const torsoLean = Number((3.4 + Math.cos(simTick * 0.28) * 1.2).toFixed(1));
    const proximity = Number((54 + Math.cos(simTick * 0.35) * 3).toFixed(1));
    const ambientLight = Math.round(64 + Math.sin(simTick * 0.2) * 5);

    const synthetic = normalizeIncomingPayload({
      userId: uid,
      neckFlexion,
      shoulderTilt,
      torsoLean,
      proximity,
      ambientLight,
      deviceTilt: { pitch: Math.round(14 + Math.sin(simTick) * 1.5), roll: Math.round(shoulderTilt) },
      blinkRate: Math.round(18 + Math.sin(simTick * 0.35) * 2),
      fatigueIndex: Math.round(19 + Math.sin(simTick * 0.15) * 5),
    });

    latestTelemetryByUser.set(uid, synthetic);
    broadcastChannelEvent('ergosense-channel', 'new-telemetry', synthetic, {
      triggerPusher: false,
      targetUserId: uid,
    });
  });
}, 1400);

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    let viteMiddleware: any = null;
    const viteReady = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      });
      viteMiddleware = vite.middlewares;
    })();

    const NO_WS_VITE_CLIENT_MODULE = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    if (style.parentNode) style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`;

    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(NO_WS_VITE_CLIENT_MODULE);
    });

    app.use(async (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      if (!viteMiddleware) {
        await viteReady;
      }
      if (viteMiddleware) {
        return viteMiddleware(req, res, next);
      }
      return next();
    });
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ErgoSense AI] Server listening on http://0.0.0.0:${PORT}`);
  });
}

export default app;

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start ErgoSense server:', err);
    process.exit(1);
  });
}
