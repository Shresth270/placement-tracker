import mongoose from 'mongoose';

const opportunitySchema = new mongoose.Schema(
  {
    rawMail: { type: mongoose.Schema.Types.ObjectId, ref: 'RawMail', required: true, index: true },
    type: { type: String, enum: ['placement', 'internship', 'other'], default: 'other' },
    // what this mail is about: a registration call, a test, a shortlist, a result or just information
    kind: {
      type: String,
      enum: ['registration', 'test', 'shortlist', 'result', 'info'],
      default: 'info',
    },
    // groups repeat mails about the same opportunity, e.g. "futures first|internship|2028"
    relatedKey: { type: String, trim: true, lowercase: true, index: true },
    company: { type: String, trim: true },
    role: { type: String, trim: true },
    ctc: { type: String, trim: true },
    stipend: { type: String, trim: true },
    location: { type: String, trim: true },
    deadline: { type: Date, index: true },
    // date and time of a test or interview round
    eventDate: { type: Date },
    eligibility: {
      minCgpa: { type: Number },
      maxBacklogs: { type: Number },
      branches: [{ type: String, trim: true }],
      batches: [{ type: Number }],
    },
    applyLink: { type: String, trim: true },
    description: { type: String, default: '' },
    extractionMethod: { type: String, enum: ['rules', 'llm', 'manual'], default: 'rules' },
    confidence: { type: Number, min: 0, max: 1, default: 0 },
    status: {
      type: String,
      enum: ['review', 'published', 'rejected', 'expired'],
      default: 'review',
      index: true,
    },
  },
  { timestamps: true }
);

export default mongoose.model('Opportunity', opportunitySchema);