// POST /api/auth/signup   create a student account and log in
// POST /api/auth/login    log in with email and password
// GET  /api/auth/me       the logged-in user (needs the token)
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import { checkSignupInput, checkLoginInput } from '../utils/authInput.js';
import { createToken, TOKEN_LIFETIME } from '../utils/token.js';
import { publicUser } from '../utils/publicUser.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// bcrypt cost: each +1 doubles the time to hash. 10 takes well under a second.
const SALT_ROUNDS = 10;

// Used when the email is not found, so a wrong email takes about as long
// as a wrong password and the response time does not reveal which accounts exist
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', SALT_ROUNDS);

function sendLoginResponse(res, status, user) {
  res.status(status).json({
    token: createToken(user),
    expiresIn: TOKEN_LIFETIME,
    user: publicUser(user),
  });
}

async function signup(req, res, next) {
  const input = checkSignupInput(req.body);
  if (input.error) {
    res.status(400).json({ error: input.error });
    return;
  }

  try {
    const existing = await User.findOne({ email: input.email });
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);

    // The role is never taken from the request, so nobody can sign up as an admin
    const user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash: passwordHash,
      role: 'student',
    });

    sendLoginResponse(res, 201, user);
  } catch (err) {
    // 11000 = duplicate key: two signups with the same email at the same moment
    if (err.code === 11000) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }
    next(err);
  }
}

async function login(req, res, next) {
  const input = checkLoginInput(req.body);
  if (input.error) {
    res.status(400).json({ error: input.error });
    return;
  }

  try {
    // passwordHash has select: false in the model, so ask for it here
    const user = await User.findOne({ email: input.email }).select('+passwordHash');

    let hashToCheck = DUMMY_HASH;
    if (user) {
      hashToCheck = user.passwordHash;
    }
    const passwordMatches = await bcrypt.compare(input.password, hashToCheck);

    // Same message for both cases, so nobody can find out which emails have accounts
    if (!user || !passwordMatches) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    sendLoginResponse(res, 200, user);
  } catch (err) {
    next(err);
  }
}

function getMe(req, res) {
  res.json({ user: publicUser(req.user) });
}

router.post('/signup', signup);
router.post('/login', login);
router.get('/me', requireAuth, getMe);

export default router;
