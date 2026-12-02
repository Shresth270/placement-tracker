import mongoose from 'mongoose';

const userTrackingSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    opportunity: { type: mongoose.Schema.Types.ObjectId, ref: 'Opportunity', required: true },
    status: {
      type: String,
      enum: ['saved', 'applied', 'shortlisted', 'interviewing', 'offered', 'rejected'],
      default: 'saved',
    },
    notes: { type: String, default: '' },
    reminderAt: { type: Date },
  },
  { timestamps: true }
);

userTrackingSchema.index({ user: 1, opportunity: 1 }, { unique: true });

export default mongoose.model('UserTracking', userTrackingSchema);