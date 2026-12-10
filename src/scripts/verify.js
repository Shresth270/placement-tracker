import mongoose from 'mongoose';
import cron from 'node-cron';
import { connectDB } from '../config/db.js';
import { env } from '../config/env.js';
import RawMail from '../models/RawMail.js';
import Opportunity from '../models/Opportunity.js';
import app from '../app.js';

// Health check of the whole backend against the REAL database.
// It only reads data (it never changes or deletes anything) and prints one line per check:
//   PASS = fine, WARN = worth a look, FAIL = a real bug
// Usage: npm run verify

const results = { pass: 0, warn: 0, fail: 0 };
const DAY_MS = 24 * 60 * 60 * 1000;

function pass(message) {
  results.pass = results.pass + 1;
  console.log('PASS | ' + message);
}
function warn(message) {
  results.warn = results.warn + 1;
  console.log('WARN | ' + message);
}
function fail(message) {
  results.fail = results.fail + 1;
  console.log('FAIL | ' + message);
}

// prints at most 5 examples under a WARN or FAIL line
function showExamples(list) {
  for (let i = 0; i < list.length && i < 5; i++) {
    console.log('       - ' + list[i]);
  }
  if (list.length > 5) {
    console.log('       ... and ' + (list.length - 5) + ' more');
  }
}

// ---------- 1. settings ----------
function checkSettings() {
  console.log('\n--- Settings (.env) ---');

  const imapNames = ['IMAP_HOST', 'IMAP_PORT', 'IMAP_USER', 'IMAP_PASS', 'IMAP_MAILBOX'];
  const missing = [];
  for (let i = 0; i < imapNames.length; i++) {
    if (!env[imapNames[i]]) {
      missing.push(imapNames[i]);
    }
  }
  if (missing.length === 0) {
    pass('mailbox settings are all set');
  } else {
    fail('missing mailbox settings: ' + missing.join(', '));
  }

  if (env.INGEST_CRON && cron.validate(env.INGEST_CRON)) {
    pass('INGEST_CRON is a valid schedule: ' + env.INGEST_CRON);
  } else {
    fail('INGEST_CRON is missing or invalid: ' + env.INGEST_CRON);
  }

  if (!env.INGEST_SECRET) {
    fail('INGEST_SECRET is not set, so the pinger endpoint can never be used');
  } else if (env.INGEST_SECRET.length < 16) {
    warn('INGEST_SECRET is short (' + env.INGEST_SECRET.length + ' characters); use 16 or more');
  } else {
    pass('INGEST_SECRET is set and long enough');
  }

  if (!env.INGEST_SINCE_DAYS || isNaN(env.INGEST_SINCE_DAYS)) {
    fail('INGEST_SINCE_DAYS is missing or not a number');
  } else if (env.INGEST_SINCE_DAYS > 30) {
    warn('INGEST_SINCE_DAYS is ' + env.INGEST_SINCE_DAYS + ' (fine for a backfill on your laptop; keep it at 7 on Render)');
  } else {
    pass('INGEST_SINCE_DAYS is ' + env.INGEST_SINCE_DAYS);
  }

  if (env.ANTHROPIC_API_KEY) {
    pass('ANTHROPIC_API_KEY is set: the AI fallback is on');
  } else {
    warn('ANTHROPIC_API_KEY is not set: the AI fallback is off (allowed; incomplete mails go to review)');
  }
}

// ---------- 2. raw mails ----------
async function checkRawMails() {
  console.log('\n--- Raw mails ---');

  const total = await RawMail.countDocuments({});
  if (total > 0) {
    pass('raw mails stored: ' + total);
  } else {
    fail('no raw mails in the database: run npm run ingest');
    return;
  }

  // the unique index on messageId is what stops duplicate mails
  await RawMail.init();
  const indexes = await RawMail.collection.indexes();
  let hasUnique = false;
  for (let i = 0; i < indexes.length; i++) {
    if (indexes[i].key.messageId === 1 && indexes[i].unique === true) {
      hasUnique = true;
    }
  }
  if (hasUnique) {
    pass('unique index on messageId exists');
  } else {
    fail('no unique index on messageId: duplicate mails are possible');
  }

  const dupes = await RawMail.aggregate([
    { $group: { _id: '$messageId', count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ]);
  if (dupes.length === 0) {
    pass('no duplicate mails');
  } else {
    fail(dupes.length + ' messageIds are stored more than once');
  }

  // privacy: OTP and security alert mails must have no content
  const leaky = await RawMail.countDocuments({
    category: 'private',
    $or: [{ textBody: { $nin: ['', null] } }, { htmlBody: { $nin: ['', null] } }],
  });
  const privateCount = await RawMail.countDocuments({ category: 'private' });
  if (leaky === 0) {
    pass('all ' + privateCount + ' private mails (OTP, security alerts) have empty bodies');
  } else {
    fail(leaky + ' private mails still contain their text: run npm run clean');
  }

  const privateNotIgnored = await RawMail.countDocuments({ category: 'private', extractionStatus: { $ne: 'ignored' } });
  if (privateNotIgnored === 0) {
    pass('no private mail is waiting for extraction');
  } else {
    fail(privateNotIgnored + ' private mails are not marked ignored');
  }

  const unclassified = await RawMail.countDocuments({ $or: [{ category: '' }, { category: null }, { category: { $exists: false } }] });
  if (unclassified === 0) {
    pass('every mail has a category');
  } else {
    warn(unclassified + ' mails have no category: run npm run extract -- --redo');
  }

  const stuck = await RawMail.countDocuments({ extractionStatus: 'new' });
  if (stuck === 0) {
    pass('no mail is waiting for extraction');
  } else {
    warn(stuck + ' mails are still "new": run npm run extract');
  }

  const failed = await RawMail.find({ extractionStatus: 'failed' }).select('subject extractionError');
  if (failed.length === 0) {
    pass('no mail failed extraction');
  } else {
    const list = [];
    for (let i = 0; i < failed.length; i++) {
      list.push(failed[i].subject + '  =>  ' + failed[i].extractionError);
    }
    fail(failed.length + ' mails failed extraction:');
    showExamples(list);
  }
}

// ---------- 3. opportunities ----------
async function checkOpportunities() {
  console.log('\n--- Opportunities ---');

  const opps = await Opportunity.find({});
  if (opps.length > 0) {
    pass('opportunities stored: ' + opps.length);
  } else {
    fail('no opportunities: run npm run extract');
    return;
  }

  // load the mail of every opportunity once
  const mailIds = [];
  for (let i = 0; i < opps.length; i++) {
    mailIds.push(opps[i].rawMail);
  }
  const mails = await RawMail.find({ _id: { $in: mailIds } }).select('subject date');
  const mailById = {};
  for (let j = 0; j < mails.length; j++) {
    mailById[String(mails[j]._id)] = mails[j];
  }

  const orphans = [];
  const badConfidence = [];
  const dirtyCompany = [];
  const publishedIncomplete = [];
  const strangeDates = [];
  const leakedNames = [];
  const midnightEvents = [];
  const groups = {};

  // prefixes that must never stay in a company name (the bug fixed in 3d)
  const dirtyPrefix = /^(re|fwd|fw|update|updated|reminder|urgent|shortlist|ads shortlist|congratulations|slot\s*\d)\b|^[!:\-]/i;
  // a VIT register number like 24BCE0152
  const regNumber = /\b\d{2}[A-Z]{3}\d{4}\b/;

  for (let i = 0; i < opps.length; i++) {
    const o = opps[i];
    const mail = mailById[String(o.rawMail)];
    const label = (o.company || '(no company)') + ' [' + o.kind + ']';

    if (!mail) {
      orphans.push(label);
      continue;
    }
    if (typeof o.confidence !== 'number' || o.confidence < 0 || o.confidence > 1) {
      badConfidence.push(label + ' confidence ' + o.confidence);
    }
    if (o.company && dirtyPrefix.test(o.company.trim())) {
      dirtyCompany.push('"' + o.company + '"  from  ' + mail.subject);
    }
    if (o.status === 'published' && !o.company) {
      publishedIncomplete.push(label + ' is published without a company');
    }
    if (o.status === 'published' && o.kind === 'registration' && (!o.deadline || !o.applyLink)) {
      publishedIncomplete.push(label + ' is published without a deadline or apply link');
    }

    // dates must be close to the date the mail was sent
    const sent = mail.date.getTime();
    if (o.deadline && (o.deadline.getTime() < sent - DAY_MS || o.deadline.getTime() > sent + 120 * DAY_MS)) {
      strangeDates.push(label + ' deadline ' + o.deadline.toISOString() + ' for a mail sent ' + mail.date.toISOString());
    }
    if (o.eventDate && (o.eventDate.getTime() < sent - 3 * DAY_MS || o.eventDate.getTime() > sent + 120 * DAY_MS)) {
      strangeDates.push(label + ' event ' + o.eventDate.toISOString() + ' for a mail sent ' + mail.date.toISOString());
    }

    // a test at exactly 00:00 India time means the time was not found
    if (o.kind === 'test' && o.eventDate) {
      const ist = new Date(o.eventDate.getTime() + 330 * 60 * 1000);
      if (ist.getUTCHours() === 0 && ist.getUTCMinutes() === 0) {
        midnightEvents.push(mail.subject);
      }
    }

    // privacy: no register numbers in anything we show to users
    const shown = (o.description || '') + ' ' + (o.company || '') + ' ' + (o.role || '');
    if (regNumber.test(shown)) {
      leakedNames.push(label + ' contains a register number');
    }

    // possible duplicates: same company, same kind, same day
    let day = '';
    if (o.kind === 'test' && o.eventDate) {
      day = o.eventDate.toISOString().slice(0, 10);
    } else if (o.kind === 'registration' && o.deadline) {
      day = o.deadline.toISOString().slice(0, 10);
    }
    if (o.relatedKey && day !== '') {
      const key = o.relatedKey + ' | ' + o.kind + ' | ' + day;
      if (groups[key] === undefined) {
        groups[key] = 0;
      }
      groups[key] = groups[key] + 1;
    }
  }

  if (orphans.length === 0) {
    pass('every opportunity points to a stored mail');
  } else {
    fail(orphans.length + ' opportunities point to a mail that does not exist:');
    showExamples(orphans);
  }

  if (badConfidence.length === 0) {
    pass('every confidence is between 0 and 1');
  } else {
    fail(badConfidence.length + ' opportunities have an invalid confidence:');
    showExamples(badConfidence);
  }

  if (dirtyCompany.length === 0) {
    pass('no company name starts with Update/Reminder/Urgent/Shortlist/Re/!!');
  } else {
    fail(dirtyCompany.length + ' company names still have a prefix (run npm run extract -- --redo):');
    showExamples(dirtyCompany);
  }

  if (publishedIncomplete.length === 0) {
    pass('every published opportunity has its required fields');
  } else {
    fail(publishedIncomplete.length + ' published opportunities are incomplete:');
    showExamples(publishedIncomplete);
  }

  if (strangeDates.length === 0) {
    pass('all deadlines and event dates are close to the mail date');
  } else {
    warn(strangeDates.length + ' dates look wrong (e.g. the wrong year):');
    showExamples(strangeDates);
  }

  if (leakedNames.length === 0) {
    pass('no register numbers stored in opportunities');
  } else {
    fail(leakedNames.length + ' opportunities contain student register numbers:');
    showExamples(leakedNames);
  }

  const dupes = [];
  for (const key in groups) {
    if (groups[key] > 1) {
      dupes.push(key + '  (' + groups[key] + ' times)');
    }
  }
  if (dupes.length === 0) {
    pass('no duplicate opportunities (same company, kind and day)');
  } else {
    warn(dupes.length + ' possible duplicates:');
    showExamples(dupes);
  }

  if (midnightEvents.length === 0) {
    pass('every test or interview has a time');
  } else {
    warn(midnightEvents.length + ' tests have no time in the mail (shown as 00:00); check the subject has none:');
    showExamples(midnightEvents);
  }

  let published = 0;
  let review = 0;
  for (let k = 0; k < opps.length; k++) {
    if (opps[k].status === 'published') {
      published = published + 1;
    }
    if (opps[k].status === 'review') {
      review = review + 1;
    }
  }
  console.log('INFO | ' + published + ' published, ' + review + ' waiting for admin review');
}

// ---------- 4. the HTTP server ----------
async function checkServer() {
  console.log('\n--- HTTP server ---');

  // start the app on a free port, only for this check
  const server = app.listen(0);
  await new Promise(function (resolve) {
    server.on('listening', resolve);
  });
  const base = 'http://127.0.0.1:' + server.address().port;

  try {
    const health = await fetch(base + '/api/health');
    const body = await health.json();
    if (health.status === 200 && body.db === 'connected') {
      pass('GET /api/health answers 200 with db connected');
    } else {
      fail('GET /api/health answered ' + health.status + ' ' + JSON.stringify(body));
    }

    const noSecret = await fetch(base + '/api/ingest/run', { method: 'POST' });
    if (noSecret.status === 401) {
      pass('POST /api/ingest/run without the secret is refused (401)');
    } else {
      fail('POST /api/ingest/run without the secret answered ' + noSecret.status + ' (should be 401)');
    }

    const wrongSecret = await fetch(base + '/api/ingest/run', { method: 'POST', headers: { 'x-ingest-secret': 'wrong-secret' } });
    if (wrongSecret.status === 401) {
      pass('POST /api/ingest/run with a wrong secret is refused (401)');
    } else {
      fail('POST /api/ingest/run with a wrong secret answered ' + wrongSecret.status + ' (should be 401)');
    }

    const unknown = await fetch(base + '/api/this-does-not-exist');
    if (unknown.status === 404) {
      pass('unknown routes answer 404');
    } else {
      fail('unknown route answered ' + unknown.status + ' (should be 404)');
    }
  } finally {
    // close open connections first and WAIT until the server is really closed;
    // exiting while it is still closing crashes Node on Windows
    server.closeAllConnections();
    await new Promise(function (resolve) {
      server.close(resolve);
    });
  }
}

async function main() {
  try {
    checkSettings();
    await connectDB();
    await checkRawMails();
    await checkOpportunities();
    await checkServer();
  } catch (err) {
    fail('the check itself crashed: ' + err.message);
  }

  console.log('\nRESULT: ' + results.pass + ' passed, ' + results.warn + ' warnings, ' + results.fail + ' failed');
  await mongoose.disconnect();

  // let Node finish by itself instead of process.exit (avoids the Windows crash);
  // the exit code is 1 when something failed
  if (results.fail > 0) {
    process.exitCode = 1;
  }
}

main();
