import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import ingestMails from '../services/ingestion.service.js';
import { env } from '../config/env.js';
async function main() {
  await connectDB();
  const stats = await ingestMails();
  console.log('Result:', stats);
  await mongoose.disconnect();
  process.exit(0);
}

main();