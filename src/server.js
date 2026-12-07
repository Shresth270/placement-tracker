import startIngestionJob from './jobs/ingestion.job.js';
import app from './app.js';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import './models/User.js';
import './models/RawMail.js';
import './models/Opportunity.js';
import './models/UserTracking.js';

try {
  await connectDB();
  app.listen(env.PORT, () => console.log(`Server running on port ${env.PORT}`));
  startIngestionJob();
} catch (err) {
  console.error('Startup failed:', err.message);
  process.exit(1);
}