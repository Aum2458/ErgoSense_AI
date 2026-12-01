import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IScreenshot extends Document {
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
  timestamp: Date;
}

const ScreenshotSchema = new Schema<IScreenshot>(
  {
    id: {
      type: String,
      required: true,
      index: true,
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    userName: {
      type: String,
      default: 'Ergo User',
    },
    deviceId: {
      type: String,
      default: 'edge-client-01',
    },
    capturedAtIso: {
      type: String,
      required: true,
    },
    displayDate: {
      type: String,
      required: true,
    },
    displayTime: {
      type: String,
      required: true,
    },
    issueType: {
      type: String,
      enum: [
        'Neck Flexion',
        'Shoulder Asymmetry',
        'Torso Lean',
        'Viewing Distance',
        'Multiple Deviations',
      ],
      required: true,
    },
    severity: {
      type: String,
      enum: ['attention', 'severe'],
      default: 'attention',
    },
    neckFlexion: {
      type: Number,
      required: true,
    },
    shoulderTilt: {
      type: Number,
      required: true,
    },
    torsoLean: {
      type: Number,
      required: true,
    },
    viewingDistanceCm: {
      type: Number,
      required: true,
    },
    ergoScore: {
      type: Number,
      default: 72,
    },
    correctionGuidance: {
      type: String,
      required: true,
    },
    imageDataUrl: {
      type: String,
      required: true,
    },
    source: {
      type: String,
      enum: ['auto', 'manual'],
      default: 'auto',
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

export const ScreenshotModel: Model<IScreenshot> =
  mongoose.models.Screenshot || mongoose.model<IScreenshot>('Screenshot', ScreenshotSchema);

export default ScreenshotModel;
