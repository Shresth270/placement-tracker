import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['student', 'admin'], default: 'student' },
    regNo: { type: String, trim: true, uppercase: true },
    branch: { type: String, trim: true },
    batch: { type: Number },
    cgpa: { type: Number, min: 0, max: 10 },
    tenthPercent: { type: Number, min: 0, max: 100 },
    twelfthPercent: { type: Number, min: 0, max: 100 },
    activeBacklogs: { type: Number, default: 0, min: 0 },
    skills: [{ type: String, trim: true }],
  },
  { timestamps: true }
);

export default mongoose.model('User', userSchema);