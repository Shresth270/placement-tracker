import "dotenv/config";

const required = ["MONGODB_URI", "JWT_SECRET"];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing env var: ${key}`);
}

export const env = {
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: process.env.PORT || 5000,
  MONGODB_URI: process.env.MONGODB_URI,
  JWT_SECRET: process.env.JWT_SECRET,
  CLIENT_URL: process.env.CLIENT_URL || "*",
  IMAP_HOST: process.env.IMAP_HOST,
  IMAP_PORT: Number(process.env.IMAP_PORT),
  IMAP_USER: process.env.IMAP_USER,
  IMAP_PASS: process.env.IMAP_PASS,
  IMAP_MAILBOX: process.env.IMAP_MAILBOX,
  INGEST_SINCE_DAYS: Number(process.env.INGEST_SINCE_DAYS),
  INGEST_CRON: process.env.INGEST_CRON,
  INGEST_SECRET: process.env.INGEST_SECRET,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
};
