import mongoose from 'mongoose';

// A schema describes the shape of one document (like a struct in C++)
const rawMailSchema = new mongoose.Schema(
  {
    messageId: { type: String, required: true, unique: true },
    imapUid: Number,
    from: { name: String, address: String },
    to: [String],
    subject: String,
    date: Date,
    textBody: String,
    htmlBody: String,
    attachments: [
      { filename: String, contentType: String, size: Number },
    ],
    extractionStatus: {
      type: String,
      enum: ['new', 'extracted', 'needs_review', 'failed', 'ignored'],
      default: 'new',
      index: true,
    },
    extractionError: String,
    // filled by the filter: placement, internship, private, other ...
    category: { type: String, default: '' },
    // why the mail was ignored (for example "OTP or security alert mail")
    ignoreReason: { type: String, default: '' },
  },
  { timestamps: true }
);

const RawMail = mongoose.model('RawMail', rawMailSchema);

export default RawMail;