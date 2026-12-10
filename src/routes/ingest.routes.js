import express from "express";
import ingestMails from "../services/ingestion.service.js";
import extractPendingMails from "../services/extraction.service.js";
import { env } from "../config/env.js";

const router = express.Router();

// POST /api/ingest/run  (called by the external pinger)
router.post("/run", async function (req, res) {
  // Read the secret sent in the request header
  const secret = req.get("x-ingest-secret");

  // Reject if the secret is missing or wrong
  if (!env.INGEST_SECRET || secret !== env.INGEST_SECRET) {
    return res.status(401).json({ ok: false, message: "Unauthorized" });
  }

  // Reply immediately so the pinger does not wait
  res.status(202).json({ ok: true, message: "Ingestion started" });

  // Then do the actual work
  // Then do the actual work
  try {
    const stats = await ingestMails();
    console.log("[ingest] triggered run complete:", stats);
  } catch (err) {
    console.error("[ingest] triggered run failed: " + err.message);
  }

  try {
    const extractStats = await extractPendingMails();
    console.log("[extract] triggered run complete:", extractStats);
  } catch (err) {
    console.error("[extract] triggered run failed: " + err.message);
  }
});

export default router;
