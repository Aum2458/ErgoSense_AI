import mongoose, { Schema, Document, Model } from 'mongoose';

export type FSMState =
  | 'UNRELIABLE_VIEW'
  | 'OPTIMAL'
  | 'TRANSIENT_SHIFT'
  | 'SUSTAINED_DEVIATION'
  | 'STATIC_FATIGUE';

export interface ITelemetry extends Document {
  userId: string;
  deviceId: string;
  persona: string;
  ergoScore: number;
  neckFlexion: number;
  shoulderTilt: number;
  torsoLean: number;
  zScore: number;
  fsmState: FSMState;
  deviceTilt: {
    pitch: number;
    roll: number;
  };
  ambientLight: number;
  proximity: number;
  blinkRate: number;
  fatigueIndex: number;
  activeWorkMinutes: number;
  status: 'optimal' | 'attention' | 'severe';
  alertMessage: string;
  timestamp: Date;
}

const TelemetrySchema = new Schema<ITelemetry>(
  {
    userId: {
      type: String,
      default: 'usr_ergo_01',
      index: true,
    },
    deviceId: {
      type: String,
      default: 'edge-client-01',
    },
    persona: {
      type: String,
      default: 'students_developers',
    },
    ergoScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      default: 78,
    },
    neckFlexion: {
      type: Number,
      required: true,
      default: 14,
    },
    shoulderTilt: {
      type: Number,
      required: true,
      default: 1.5,
    },
    torsoLean: {
      type: Number,
      required: true,
      default: 4,
    },
    zScore: {
      type: Number,
      default: 0.4,
    },
    fsmState: {
      type: String,
      enum: ['UNRELIABLE_VIEW', 'OPTIMAL', 'TRANSIENT_SHIFT', 'SUSTAINED_DEVIATION', 'STATIC_FATIGUE'],
      default: 'OPTIMAL',
    },
    deviceTilt: {
      pitch: { type: Number, default: 14 },
      roll: { type: Number, default: 3 },
    },
    ambientLight: {
      type: Number,
      required: true,
      default: 60,
    },
    proximity: {
      type: Number,
      default: 54,
    },
    blinkRate: {
      type: Number,
      default: 18,
    },
    fatigueIndex: {
      type: Number,
      default: 22,
    },
    activeWorkMinutes: {
      type: Number,
      default: 402,
    },
    status: {
      type: String,
      enum: ['optimal', 'attention', 'severe'],
      default: 'optimal',
    },
    alertMessage: {
      type: String,
      default: '',
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

export const TelemetryModel: Model<ITelemetry> =
  mongoose.models.Telemetry || mongoose.model<ITelemetry>('Telemetry', TelemetrySchema);

export default TelemetryModel;
