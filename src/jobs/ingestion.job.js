import cron from 'node-cron';
import ingestMails from '../services/ingestion.service.js';
import { env } from '../config/env.js';

function startIngestionJob() {
  // Check that the schedule text is valid
  if (!cron.validate(env.INGEST_CRON)) {
    console.error('[ingest] invalid INGEST_CRON: ' + env.INGEST_CRON);
    return;
  }

  // Run the function below on every schedule tick
  cron.schedule(env.INGEST_CRON, async function () {
    try {
      const stats = await ingestMails();
      console.log('[ingest] run complete:', stats);
    } catch (err) {
      console.error('[ingest] run failed: ' + err.message);
    }
  });

  console.log('[ingest] scheduled: ' + env.INGEST_CRON);
}

export default startIngestionJob;