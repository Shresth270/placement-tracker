import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import ingestRoutes from './routes/ingest.routes.js';
import healthRoutes from './routes/health.routes.js';
import authRoutes from './routes/auth.routes.js'; // Phase 4
import opportunityRoutes from './routes/opportunity.routes.js'; // Phase 4
import adminRoutes from './routes/admin.routes.js'; // Phase 4

const app = express();

// The ingest route is mounted before the other middleware (as in Phase 2-3)
app.use('/api/ingest', ingestRoutes);

let corsOrigin = env.CLIENT_URL;
if (env.CLIENT_URL === '*') {
  corsOrigin = true;
}

let logFormat = 'dev';
if (env.NODE_ENV === 'production') {
  logFormat = 'combined';
}

app.use(helmet());
app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: '1mb' }));
app.use(morgan(logFormat));

app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes); // Phase 4
app.use('/api/opportunities', opportunityRoutes); // Phase 4
app.use('/api/admin', adminRoutes); // Phase 4

function notFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}

// Express knows this is the error handler because it has 4 parameters
function handleError(err, req, res, next) {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Server error' });
}

app.use(notFound);
app.use(handleError);

export default app;
