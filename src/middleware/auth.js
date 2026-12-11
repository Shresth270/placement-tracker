// Middleware that protects routes.
// requireAuth: the request must carry a valid login token (Authorization: Bearer <token>).
// requireRole: the logged-in user must have a given role, for example 'admin'.
import mongoose from 'mongoose';
import User from '../models/User.js';
import { readToken } from '../utils/token.js';

function sendError(res, status, message) {
  res.status(status).json({ error: message });
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    sendError(res, 401, 'Please log in first');
    return;
  }
  const token = header.slice('Bearer '.length).trim();

  let payload;
  try {
    payload = readToken(token);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      sendError(res, 401, 'Your session has expired, please log in again');
      return;
    }
    sendError(res, 401, 'Invalid login token, please log in again');
    return;
  }

  if (!mongoose.isValidObjectId(payload.userId)) {
    sendError(res, 401, 'Invalid login token, please log in again');
    return;
  }

  // Load the user on every request, so a deleted account or a changed role
  // takes effect at once instead of when the token expires
  let user;
  try {
    user = await User.findById(payload.userId);
  } catch (err) {
    next(err);
    return;
  }

  if (!user) {
    sendError(res, 401, 'This account no longer exists');
    return;
  }

  req.user = user;
  next();
}

// requireRole('admin') returns a middleware that only lets admins through.
// It must come after requireAuth, which sets req.user.
export function requireRole(role) {
  return function checkRole(req, res, next) {
    if (!req.user) {
      sendError(res, 401, 'Please log in first');
      return;
    }
    if (req.user.role !== role) {
      sendError(res, 403, 'You do not have permission to do this');
      return;
    }
    next();
  };
}
