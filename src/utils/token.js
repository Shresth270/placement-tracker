// Creates and reads the JWT login tokens.
// The token only holds the user's id. The user's role is read from the database
// on every request, so making someone an admin works without logging in again.
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const TOKEN_LIFETIME = '7d';

export function createToken(user) {
  const payload = { userId: String(user._id) };
  return jwt.sign(payload, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: TOKEN_LIFETIME });
}

// Returns the payload, or throws if the token is fake, changed or expired.
// Only HS256 is accepted, so a token cannot pick a weaker algorithm for itself.
export function readToken(token) {
  return jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
}
