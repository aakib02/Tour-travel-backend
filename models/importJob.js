import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  key: { type: String, unique: true, required: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  domain: String, status: { type: String, enum: ['running', 'completed', 'partial', 'failed'] },
  leaseUntil: Date, attempts: { type: Number, default: 0 }, result: mongoose.Schema.Types.Mixed,
}, { timestamps: true });
export default mongoose.model('ImportJob', schema);
