import cron from 'node-cron';
import ingestMails from '../services/ingestion.service.js';
import extractPendingMails from '../services/extraction.service.js';
import { env } from '../config/env.js';

function startIngestionJob() {
  // Check that the schedule text is valid
  if (!cron.validate(env.INGEST_CRON)) {
    console.error('[ingest] invalid INGEST_CRON: ' + env.INGEST_CRON);
    return;
  }

  // Run the function below on every schedule tick
  cron.schedule(env.INGEST_CRON, async function () {
    // Step 1: fetch new mails
    try {
      const stats = await ingestMails();
      console.log('[ingest] run complete:', stats);
    } catch (err) {
      console.error('[ingest] run failed: ' + err.message);
    }

    // Step 2: extract opportunities from the new mails
    try {
      const extractStats = await extractPendingMails();
      console.log('[extract] run complete:', extractStats);
    } catch (err) {
      console.error('[extract] run failed: ' + err.message);
    }
  });

  console.log('[ingest] scheduled: ' + env.INGEST_CRON);
}

export default startIngestionJob;