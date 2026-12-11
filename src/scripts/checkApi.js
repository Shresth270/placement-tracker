// End-to-end check of Phase 4 (auth, roles, feed) against a running server and the
// real database. Prints PASS / FAIL for each check, like npm run verify.
//
//   1. Start the server in another terminal:  npm run dev
//   2. Run:  npm run check-api
//      or:   npm run check-api -- https://placement-tracker-lq9r.onrender.com
//
// It signs up a temporary user (apicheck.bot@vitstudent.ac.in), makes it an admin
// for the admin checks, and deletes it at the end. Exits with code 1 if anything fails.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';
import Opportunity from '../models/Opportunity.js';
import RawMail from '../models/RawMail.js';

const TEST_EMAIL = 'apicheck.bot@vitstudent.ac.in';
const TEST_PASSWORD = crypto.randomBytes(12).toString('hex');

let baseUrl = 'http://localhost:' + env.PORT;
if (process.argv[2]) {
  baseUrl = process.argv[2].replace(/\/+$/, '');
}

let passed = 0;
let failed = 0;

function check(ok, label, detail) {
  if (ok) {
    passed = passed + 1;
    console.log('PASS  ' + label);
  } else {
    failed = failed + 1;
    let line = 'FAIL  ' + label;
    if (detail !== undefined) {
      line = line + '  (' + detail + ')';
    }
    console.log(line);
  }
}

// Sends one request and returns { status, data }
async function call(method, path, body, token) {
  const options = { method: method, headers: {} };
  if (body) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  if (token) {
    options.headers.Authorization = 'Bearer ' + token;
  }

  const response = await fetch(baseUrl + path, options);
  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    data = null;
  }
  return { status: response.status, data: data };
}

function timeOf(value) {
  if (!value) {
    return 0;
  }
  return new Date(value).getTime();
}

function idsOf(items) {
  const ids = [];
  for (let i = 0; i < items.length; i++) {
    ids.push(String(items[i]._id));
  }
  return ids;
}

// Returns true if testFunction(item) is true for every item
function everyItem(items, testFunction) {
  for (let i = 0; i < items.length; i++) {
    if (!testFunction(items[i])) {
      return false;
    }
  }
  return true;
}

function isPublished(item) {
  return item.status === 'published';
}

function hasNoDescription(item) {
  return item.description === undefined;
}

function hasPostedAt(item) {
  return item.postedAt !== undefined;
}

function isInternship(item) {
  return item.type === 'internship';
}

function isTest(item) {
  return item.kind === 'test';
}

function allMatchSearch(items, word) {
  for (let i = 0; i < items.length; i++) {
    const company = (items[i].company || '').toLowerCase();
    const role = (items[i].role || '').toLowerCase();
    if (company.indexOf(word) === -1 && role.indexOf(word) === -1) {
      return false;
    }
  }
  return true;
}

function allForBatch(items, batch) {
  for (let i = 0; i < items.length; i++) {
    const batches = (items[i].eligibility || {}).batches || [];
    if (batches.length > 0 && batches.indexOf(batch) === -1) {
      return false;
    }
  }
  return true;
}

function allHaveDateAhead(items, time) {
  for (let i = 0; i < items.length; i++) {
    if (timeOf(items[i].deadline) < time && timeOf(items[i].eventDate) < time) {
      return false;
    }
  }
  return true;
}

function allNextDatesAhead(items, time) {
  for (let i = 0; i < items.length; i++) {
    if (timeOf(items[i].nextDate) < time) {
      return false;
    }
  }
  return true;
}

function isNewestFirst(items) {
  for (let i = 1; i < items.length; i++) {
    if (timeOf(items[i - 1].postedAt) < timeOf(items[i].postedAt)) {
      return false;
    }
  }
  return true;
}

function isSoonestFirst(items) {
  for (let i = 1; i < items.length; i++) {
    if (timeOf(items[i - 1].nextDate) > timeOf(items[i].nextDate)) {
      return false;
    }
  }
  return true;
}

async function checkAuth() {
  console.log('\n-- 4.1 auth --');

  let res = await call('POST', '/api/auth/signup', { name: 'API Check', email: 'apicheck@gmail.com', password: TEST_PASSWORD });
  check(res.status === 400, 'signup with a non-VIT email is refused (400)', res.status);

  res = await call('POST', '/api/auth/signup', { name: 'API Check', email: TEST_EMAIL, password: 'short' });
  check(res.status === 400, 'signup with a short password is refused (400)', res.status);

  res = await call('POST', '/api/auth/signup', { name: 'API Check', email: TEST_EMAIL, password: TEST_PASSWORD, role: 'admin' });
  check(res.status === 201, 'signup works (201)', res.status);
  const signupData = res.data || {};
  const signupUser = signupData.user || {};
  check(typeof signupData.token === 'string' && signupData.token.length > 20, 'signup returns a token');
  check(signupUser.role === 'student', 'role sent in the body is ignored (student)', signupUser.role);
  check(signupUser.passwordHash === undefined, 'signup response has no passwordHash');

  const stored = await User.findOne({ email: TEST_EMAIL }).select('+passwordHash');
  check(
    stored && stored.passwordHash.startsWith('$2') && stored.passwordHash !== TEST_PASSWORD,
    'password is stored as a bcrypt hash'
  );

  res = await call('POST', '/api/auth/signup', { name: 'API Check', email: TEST_EMAIL, password: TEST_PASSWORD });
  check(res.status === 409, 'second signup with the same email is refused (409)', res.status);

  res = await call('POST', '/api/auth/login', { email: TEST_EMAIL, password: TEST_PASSWORD + 'x' });
  const wrongPasswordError = (res.data || {}).error;
  check(res.status === 401, 'login with a wrong password fails (401)', res.status);

  res = await call('POST', '/api/auth/login', { email: 'nobody.here@vitstudent.ac.in', password: TEST_PASSWORD });
  check(
    res.status === 401 && (res.data || {}).error === wrongPasswordError,
    'unknown email gets the same 401 message',
    res.status
  );

  res = await call('POST', '/api/auth/login', { email: TEST_EMAIL.toUpperCase(), password: TEST_PASSWORD });
  check(res.status === 200, 'login works, email is not case-sensitive (200)', res.status);
  const token = (res.data || {}).token;
  check(((res.data || {}).user || {}).passwordHash === undefined, 'login response has no passwordHash');

  res = await call('GET', '/api/auth/me');
  check(res.status === 401, '/me without a token is refused (401)', res.status);

  res = await call('GET', '/api/auth/me', null, 'not-a-real-token');
  check(res.status === 401, '/me with a fake token is refused (401)', res.status);

  res = await call('GET', '/api/auth/me', null, token);
  check(res.status === 200 && ((res.data || {}).user || {}).email === TEST_EMAIL, '/me returns the logged-in user', res.status);

  return token;
}

async function checkFeed(token) {
  console.log('\n-- 4.3 feed --');

  let res = await call('GET', '/api/opportunities');
  check(res.status === 401, 'feed without a token is refused (401)', res.status);

  const publishedCount = await Opportunity.countDocuments({ status: 'published' });
  res = await call('GET', '/api/opportunities?limit=50', null, token);
  const feed = res.data || {};
  const items = feed.items || [];
  check(res.status === 200, 'feed works (200)', res.status);
  check(
    feed.total === publishedCount,
    'feed total = published opportunities in the database',
    feed.total + ' vs ' + publishedCount
  );
  check(everyItem(items, isPublished), 'students only see published items');
  check(isNewestFirst(items), 'latest view is sorted newest mail first');
  check(everyItem(items, hasNoDescription), 'feed cards do not carry the long description');
  check(everyItem(items, hasPostedAt), 'every card has postedAt (date of its mail)');

  if (publishedCount > 5) {
    const page1 = await call('GET', '/api/opportunities?limit=5&page=1', null, token);
    const page2 = await call('GET', '/api/opportunities?limit=5&page=2', null, token);
    const ids1 = idsOf((page1.data || {}).items || []);
    const ids2 = idsOf((page2.data || {}).items || []);
    let overlap = false;
    for (let i = 0; i < ids2.length; i++) {
      if (ids1.indexOf(ids2[i]) !== -1) {
        overlap = true;
      }
    }
    check(ids1.length === 5 && ids2.length > 0 && !overlap, 'page 1 and page 2 do not overlap');
    check((page1.data || {}).totalPages === Math.ceil(publishedCount / 5), 'totalPages is right');
  }

  const typeCount = await Opportunity.countDocuments({ status: 'published', type: 'internship' });
  res = await call('GET', '/api/opportunities?type=internship&limit=50', null, token);
  check(
    res.status === 200 && res.data.total === typeCount && everyItem(res.data.items, isInternship),
    'type=internship filter',
    (res.data || {}).total + ' vs ' + typeCount
  );

  const kindCount = await Opportunity.countDocuments({ status: 'published', kind: 'test' });
  res = await call('GET', '/api/opportunities?kind=test&limit=50', null, token);
  check(
    res.status === 200 && res.data.total === kindCount && everyItem(res.data.items, isTest),
    'kind=test filter',
    (res.data || {}).total + ' vs ' + kindCount
  );

  let company = '';
  for (let i = 0; i < items.length; i++) {
    if (!company && items[i].company) {
      company = items[i].company;
    }
  }
  if (company) {
    const word = company.split(' ')[0].toLowerCase();
    res = await call('GET', '/api/opportunities?q=' + encodeURIComponent(word) + '&limit=50', null, token);
    const matches = allMatchSearch((res.data || {}).items || [], word);
    check(
      res.status === 200 && res.data.total >= 1 && matches,
      'search q=' + word + ' finds matching items only',
      (res.data || {}).total
    );
  }

  const batchFilter = {
    status: 'published',
    $or: [
      { 'eligibility.batches': 2028 },
      { 'eligibility.batches': { $size: 0 } },
      { 'eligibility.batches': { $exists: false } },
    ],
  };
  const batchCount = await Opportunity.countDocuments(batchFilter);
  res = await call('GET', '/api/opportunities?batch=2028&limit=50', null, token);
  check(
    res.status === 200 && res.data.total === batchCount && allForBatch(res.data.items, 2028),
    'batch=2028 filter',
    (res.data || {}).total + ' vs ' + batchCount
  );

  const before = new Date();
  res = await call('GET', '/api/opportunities?upcoming=true&limit=50', null, token);
  const upcomingCount = await Opportunity.countDocuments({
    status: 'published',
    $or: [{ deadline: { $gte: before } }, { eventDate: { $gte: before } }],
  });
  const upcomingItems = (res.data || {}).items || [];
  check(res.status === 200 && (res.data || {}).view === 'upcoming', 'upcoming view works (200)', res.status);
  check(allHaveDateAhead(upcomingItems, before.getTime()), 'upcoming items all have a date still ahead');
  check(allNextDatesAhead(upcomingItems, before.getTime()), 'every upcoming item has nextDate ahead');
  check(isSoonestFirst(upcomingItems), 'upcoming view is sorted soonest first');
  check(
    (res.data || {}).total === upcomingCount,
    'upcoming total matches the database',
    (res.data || {}).total + ' vs ' + upcomingCount
  );

  res = await call('GET', '/api/opportunities?type=job', null, token);
  check(res.status === 400, 'bad type is refused (400)', res.status);
  res = await call('GET', '/api/opportunities?limit=500', null, token);
  check(res.status === 400, 'limit over 50 is refused (400)', res.status);
  res = await call('GET', '/api/opportunities?status=review', null, token);
  check(res.status === 403, 'student asking for status=review is refused (403)', res.status);

  if (items.length > 0) {
    res = await call('GET', '/api/opportunities/' + items[0]._id, null, token);
    const detail = (res.data || {}).opportunity || {};
    check(res.status === 200 && typeof detail.description === 'string', 'detail page works and has the description', res.status);
    check(detail.confidence === undefined && detail.relatedKey === undefined, 'students do not see extraction fields');
    check(Array.isArray((res.data || {}).related), 'detail has a related list');
  }

  res = await call('GET', '/api/opportunities/abc', null, token);
  check(res.status === 400, 'invalid id is refused (400)', res.status);
  res = await call('GET', '/api/opportunities/000000000000000000000000', null, token);
  check(res.status === 404, 'unknown id gives 404', res.status);

  const reviewItem = await Opportunity.findOne({ status: 'review' });
  if (reviewItem) {
    res = await call('GET', '/api/opportunities/' + reviewItem._id, null, token);
    check(res.status === 404, 'student cannot open a review item (404)', res.status);
  }
}

async function checkAdmin(token) {
  console.log('\n-- 4.2 roles --');

  let res = await call('GET', '/api/admin/stats', null, token);
  check(res.status === 403, 'student cannot open admin stats (403)', res.status);

  // Same token, new role: the role is read from the database on every request
  await User.updateOne({ email: TEST_EMAIL }, { role: 'admin' });

  res = await call('GET', '/api/admin/stats', null, token);
  const stats = res.data || {};
  const publishedCount = await Opportunity.countDocuments({ status: 'published' });
  const mailCount = await RawMail.countDocuments({});
  check(res.status === 200, 'admin can open admin stats (200)', res.status);
  check((stats.opportunities || {}).published === publishedCount, 'stats: published count matches');
  check((stats.mails || {}).total === mailCount, 'stats: mail total matches', (stats.mails || {}).total + ' vs ' + mailCount);

  const reviewCount = await Opportunity.countDocuments({ status: 'review' });
  res = await call('GET', '/api/opportunities?status=review&limit=50', null, token);
  check(
    res.status === 200 && res.data.total === reviewCount,
    'admin can list status=review',
    (res.data || {}).total + ' vs ' + reviewCount
  );

  const allCount = await Opportunity.countDocuments({});
  res = await call('GET', '/api/opportunities?status=all&limit=1', null, token);
  check(
    res.status === 200 && res.data.total === allCount,
    'admin can list status=all',
    (res.data || {}).total + ' vs ' + allCount
  );

  const reviewItem = await Opportunity.findOne({ status: 'review' });
  if (reviewItem) {
    res = await call('GET', '/api/opportunities/' + reviewItem._id, null, token);
    const detail = (res.data || {}).opportunity || {};
    check(res.status === 200 && detail.confidence !== undefined, 'admin can open a review item and sees confidence', res.status);
  }
}

async function main() {
  console.log('Checking ' + baseUrl);
  await connectDB();

  try {
    let res;
    try {
      res = await call('GET', '/api/health');
    } catch (err) {
      console.log('FAIL  could not reach ' + baseUrl + ' - is the server running? (npm run dev)');
      failed = failed + 1;
      return;
    }
    check(res.status === 200 && (res.data || {}).db === 'connected', 'server is up and connected to the database');

    // Remove a test user left over from an earlier run that stopped halfway
    await User.deleteOne({ email: TEST_EMAIL });

    const token = await checkAuth();
    if (!token) {
      console.log('Stopping: login did not return a token.');
      return;
    }
    await checkFeed(token);
    await checkAdmin(token);
  } finally {
    await User.deleteOne({ email: TEST_EMAIL });
    await mongoose.disconnect();
    console.log('\n' + passed + ' passed, ' + failed + ' failed (test user removed)');
  }
}

try {
  await main();
} catch (err) {
  console.error('check-api crashed:', err);
  failed = failed + 1;
}
if (failed > 0) {
  process.exitCode = 1;
}
