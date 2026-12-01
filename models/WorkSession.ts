import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IWorkSession extends Document {
  userId: string;
  dateKey: string;
  optimalSec: number;
  moderateSec: number;
  highRiskSec: number;
  optimalMins: number;
  moderateMins: number;
  highRiskMins: number;
  updatedAt: Date;
}

const WorkSessionSchema = new Schema<IWorkSession>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    dateKey: {
      type: String,
      required: true,
      index: true,
    },
    optimalSec: {
      type: Number,
      default: 0,
      min: 0,
    },
    moderateSec: {
      type: Number,
      default: 0,
      min: 0,
    },
    highRiskSec: {
      type: Number,
      default: 0,
      min: 0,
    },
    optimalMins: {
      type: Number,
      default: 0,
      min: 0,
    },
    moderateMins: {
      type: Number,
      default: 0,
      min: 0,
    },
    highRiskMins: {
      type: Number,
      default: 0,
      min: 0,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

WorkSessionSchema.index({ userId: 1, dateKey: 1 }, { unique: true });

export const WorkSessionModel: Model<IWorkSession> =
  mongoose.models.WorkSession || mongoose.model<IWorkSession>('WorkSession', WorkSessionSchema);

export default WorkSessionModel;
