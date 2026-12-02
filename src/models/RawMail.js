import mongoose from 'mongoose';

const rawMailSchema = new mongoose.Schema(
  {
    messageId: { type: String, required: true, unique: true },
    subject: { type: String, default: '' },
    from: { type: String, default: '' },
    receivedAt: { type: Date, required: true },
    bodyText: { type: String, default: '' },
    bodyHtml: { type: String, default: '' },
    status: {
      type: String,
      enum: ['pending', 'processed', 'failed', 'ignored'],
      default: 'pending',
      index: true,
    },
    processingError: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model('RawMail', rawMailSchema);