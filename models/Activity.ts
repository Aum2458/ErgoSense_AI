import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IActivity extends Document {
  id: string;
  userId: string;
  activityType: string;
  category: string;
  summary: string;
  details?: string;
  viewingDistance?: number;
  postureStatus?: string;
  timestamp: Date;
  displayDate: string;
  displayTime: string;
}

const ActivitySchema = new Schema<IActivity>(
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
    activityType: {
      type: String,
      required: true,
      index: true,
    },
    category: {
      type: String,
      required: true,
      default: 'monitoring',
    },
    summary: {
      type: String,
      required: true,
    },
    details: {
      type: String,
      default: '',
    },
    viewingDistance: {
      type: Number,
      default: undefined,
    },
    postureStatus: {
      type: String,
      enum: ['optimal', 'attention', 'severe'],
      default: undefined,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
    displayDate: {
      type: String,
      required: true,
    },
    displayTime: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

ActivitySchema.index({ userId: 1, timestamp: -1 });
ActivitySchema.index({ id: 1, userId: 1 }, { unique: true });

export const ActivityModel: Model<IActivity> =
  mongoose.models.Activity || mongoose.model<IActivity>('Activity', ActivitySchema);

export default ActivityModel;
