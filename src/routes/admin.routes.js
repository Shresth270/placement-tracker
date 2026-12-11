// Admin-only routes. Every route in this file needs a logged-in admin.
// GET /api/admin/stats   counts of users, opportunities and mails
// (The review-queue routes come in Phase 4 session J.)
import { Router } from 'express';
import User from '../models/User.js';
import Opportunity from '../models/Opportunity.js';
import RawMail from '../models/RawMail.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// Runs for every route below: first check the token, then check the role
router.use(requireAuth);
router.use(requireRole('admin'));

const USER_ROLES = ['student', 'admin'];
const OPPORTUNITY_STATUSES = ['published', 'review', 'rejected', 'expired'];
const MAIL_STATUSES = ['new', 'extracted', 'needs_review', 'failed', 'ignored'];

// Counts the documents for each value of one field,
// e.g. countEach(User, 'role', ['student', 'admin']) -> { student: 12, admin: 1, total: 13 }
async function countEach(Model, field, values) {
  const counts = {};
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    const filter = {};
    filter[field] = values[i];
    const count = await Model.countDocuments(filter);
    counts[values[i]] = count;
    total = total + count;
  }
  counts.total = total;
  return counts;
}

async function getStats(req, res, next) {
  try {
    const users = await countEach(User, 'role', USER_ROLES);
    const opportunities = await countEach(Opportunity, 'status', OPPORTUNITY_STATUSES);
    const mails = await countEach(RawMail, 'extractionStatus', MAIL_STATUSES);
    res.json({ users: users, opportunities: opportunities, mails: mails });
  } catch (err) {
    next(err);
  }
}

router.get('/stats', getStats);

export default router;
