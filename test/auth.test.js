// Phase 4 unit tests for auth: input checks, tokens, publicUser and the
// requireAuth / requireRole middleware. No database or server needed.
import './setupEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { checkSignupInput, checkLoginInput, isVitStudentEmail } from '../src/utils/authInput.js';
import { createToken, readToken } from '../src/utils/token.js';
import { publicUser } from '../src/utils/publicUser.js';
import { requireAuth, requireRole } from '../src/middleware/auth.js';

// A pretend Express response that remembers the status and JSON it was given
function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = function (code) {
    res.statusCode = code;
    return res;
  };
  res.json = function (data) {
    res.body = data;
    return res;
  };
  return res;
}

// A pretend next() that counts how often it was called
function makeNext() {
  const next = function () {
    next.calls = next.calls + 1;
  };
  next.calls = 0;
  return next;
}

test('signup input: a good body is cleaned and role is ignored', function () {
  const input = checkSignupInput({
    name: '  Shresth   Pathak ',
    email: ' Shresth.Pathak2024@VITstudent.ac.in ',
    password: 'longenough1',
    role: 'admin',
  });
  assert.equal(input.error, '');
  assert.equal(input.name, 'Shresth Pathak');
  assert.equal(input.email, 'shresth.pathak2024@vitstudent.ac.in');
  assert.equal(input.password, 'longenough1');
  assert.equal(input.role, undefined);
});

test('signup input: only @vitstudent.ac.in emails are accepted', function () {
  assert.equal(isVitStudentEmail('a.b2024@vitstudent.ac.in'), true);
  assert.equal(isVitStudentEmail('someone@gmail.com'), false);
  assert.equal(isVitStudentEmail('someone@vit.ac.in'), false);
  assert.equal(isVitStudentEmail('x@vitstudent.ac.in.evil.com'), false);
  assert.equal(isVitStudentEmail('x@y@vitstudent.ac.in'), false);
  assert.equal(isVitStudentEmail('@vitstudent.ac.in'), false);

  const input = checkSignupInput({ name: 'Test User', email: 'someone@gmail.com', password: 'longenough1' });
  assert.match(input.error, /VIT student email/);
});

test('signup input: name and password rules', function () {
  const good = { name: 'Test User', email: 't.u2024@vitstudent.ac.in', password: 'longenough1' };

  assert.match(checkSignupInput({ email: good.email, password: good.password }).error, /Name is required/);
  assert.match(checkSignupInput({ name: 'A', email: good.email, password: good.password }).error, /Name must be/);
  assert.match(checkSignupInput({ name: good.name, email: good.email, password: 'short' }).error, /at least 8/);
  assert.match(checkSignupInput({ name: good.name, email: good.email, password: 12345678 }).error, /at least 8/);
  // 73 ASCII characters = 73 bytes, over bcrypt's 72-byte limit
  assert.match(checkSignupInput({ name: good.name, email: good.email, password: 'a'.repeat(73) }).error, /too long/);
  // 24 Hindi letters are 72 bytes in UTF-8 (3 bytes each) -> allowed; 25 are not
  assert.equal(checkSignupInput({ name: good.name, email: good.email, password: 'क'.repeat(24) }).error, '');
  assert.match(checkSignupInput({ name: good.name, email: good.email, password: 'क'.repeat(25) }).error, /too long/);
  // No body at all
  assert.match(checkSignupInput(undefined).error, /Name is required/);
});

test('login input: needs email and password', function () {
  assert.match(checkLoginInput({ email: 'a@vitstudent.ac.in' }).error, /required/);
  assert.match(checkLoginInput({ password: 'x' }).error, /required/);
  assert.match(checkLoginInput(undefined).error, /required/);

  const input = checkLoginInput({ email: ' A@VITstudent.ac.in ', password: ' keep spaces ' });
  assert.equal(input.error, '');
  assert.equal(input.email, 'a@vitstudent.ac.in');
  assert.equal(input.password, ' keep spaces ');
});

test('token: holds the user id and rejects changed or expired tokens', function () {
  const user = { _id: '6b1b2df6ef680b2593a8c3b5' };
  const token = createToken(user);
  const payload = readToken(token);
  assert.equal(payload.userId, '6b1b2df6ef680b2593a8c3b5');
  // 7 days = 604800 seconds
  assert.equal(payload.exp - payload.iat, 604800);

  // Someone edits the middle part of the token to pretend to be another user.
  // The signature no longer matches, so the token is refused.
  const parts = token.split('.');
  const fakePayload = { userId: '000000000000000000000001', iat: payload.iat, exp: payload.exp };
  parts[1] = Buffer.from(JSON.stringify(fakePayload)).toString('base64url');
  const forged = parts.join('.');
  assert.throws(function () {
    readToken(forged);
  });

  // Signed with a different secret
  const otherSecret = jwt.sign({ userId: user._id }, 'some-other-secret');
  assert.throws(function () {
    readToken(otherSecret);
  });

  // Expired 10 seconds ago
  const expired = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: -10 });
  assert.throws(
    function () {
      readToken(expired);
    },
    { name: 'TokenExpiredError' }
  );
});

test('publicUser: never includes passwordHash and fills missing fields', function () {
  const user = {
    _id: '6b1b2df6ef680b2593a8c3b5',
    name: 'Test User',
    email: 't.u2024@vitstudent.ac.in',
    passwordHash: '$2b$10$secret',
    role: 'student',
    activeBacklogs: 0,
    skills: ['Node.js', 'MongoDB'],
  };
  const result = publicUser(user);
  assert.equal(result.passwordHash, undefined);
  assert.equal(result.id, '6b1b2df6ef680b2593a8c3b5');
  assert.equal(result.regNo, '');
  assert.equal(result.batch, null);
  assert.equal(result.cgpa, null);
  assert.equal(result.activeBacklogs, 0);
  assert.deepEqual(result.skills, ['Node.js', 'MongoDB']);
});

test('requireAuth: missing, wrong or expired tokens get 401 and stop', async function () {
  const cases = [
    { header: undefined, message: /log in first/ },
    { header: 'Basic abc123', message: /log in first/ },
    { header: 'Bearer not-a-real-token', message: /Invalid login token/ },
    {
      header: 'Bearer ' + jwt.sign({ userId: '6b1b2df6ef680b2593a8c3b5' }, process.env.JWT_SECRET, { expiresIn: -10 }),
      message: /expired/,
    },
    { header: 'Bearer ' + jwt.sign({ userId: 'not-an-id' }, process.env.JWT_SECRET), message: /Invalid login token/ },
  ];

  for (let i = 0; i < cases.length; i++) {
    const req = { headers: {} };
    if (cases[i].header) {
      req.headers.authorization = cases[i].header;
    }
    const res = makeRes();
    const next = makeNext();
    await requireAuth(req, res, next);
    assert.equal(res.statusCode, 401);
    assert.match(res.body.error, cases[i].message);
    assert.equal(next.calls, 0);
  }
});

test('requireRole: 401 without a user, 403 for the wrong role, next() for the right one', function () {
  const onlyAdmins = requireRole('admin');

  let res = makeRes();
  let next = makeNext();
  onlyAdmins({}, res, next);
  assert.equal(res.statusCode, 401);
  assert.equal(next.calls, 0);

  res = makeRes();
  next = makeNext();
  onlyAdmins({ user: { role: 'student' } }, res, next);
  assert.equal(res.statusCode, 403);
  assert.equal(next.calls, 0);

  res = makeRes();
  next = makeNext();
  onlyAdmins({ user: { role: 'admin' } }, res, next);
  assert.equal(next.calls, 1);
  assert.equal(res.body, null);
});
