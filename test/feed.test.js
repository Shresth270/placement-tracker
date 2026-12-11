// Phase 4 unit tests for the feed query: filters, validation, admin-only status
// and the aggregation pipeline. No database needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeedQuery, buildFeedPipeline, escapeRegex, DEFAULT_LIMIT } from '../src/utils/feedQuery.js';

const NOW = new Date('2026-12-11T06:30:00Z');

// Finds the condition in filter.$and that has the given key
function findCondition(filter, key) {
  const conditions = filter.$and || [];
  for (let i = 0; i < conditions.length; i++) {
    if (conditions[i][key] !== undefined) {
      return conditions[i];
    }
  }
  return null;
}

test('feed query: defaults are published only, page 1, 20 per page', function () {
  const parsed = parseFeedQuery({}, false, NOW);
  assert.equal(parsed.error, '');
  assert.deepEqual(parsed.filter, { $and: [{ status: 'published' }] });
  assert.equal(parsed.page, 1);
  assert.equal(parsed.limit, DEFAULT_LIMIT);
  assert.equal(parsed.upcoming, false);

  // No query object at all
  assert.equal(parseFeedQuery(undefined, false, NOW).error, '');
});

test('feed query: type and kind are checked against the allowed lists', function () {
  const parsed = parseFeedQuery({ type: 'internship', kind: 'test' }, false, NOW);
  assert.equal(parsed.error, '');
  assert.deepEqual(findCondition(parsed.filter, 'type'), { type: 'internship' });
  assert.deepEqual(findCondition(parsed.filter, 'kind'), { kind: 'test' });

  const badType = parseFeedQuery({ type: 'job' }, false, NOW);
  assert.equal(badType.errorStatus, 400);
  assert.match(badType.error, /type must be one of/);

  const badKind = parseFeedQuery({ kind: 'webinar' }, false, NOW);
  assert.equal(badKind.errorStatus, 400);
});

test('feed query: status other than published is for admins only', function () {
  const student = parseFeedQuery({ status: 'review' }, false, NOW);
  assert.equal(student.errorStatus, 403);

  const studentAll = parseFeedQuery({ status: 'all' }, false, NOW);
  assert.equal(studentAll.errorStatus, 403);

  const admin = parseFeedQuery({ status: 'review' }, true, NOW);
  assert.equal(admin.error, '');
  assert.deepEqual(admin.filter, { $and: [{ status: 'review' }] });

  // status=all removes the status condition; with no other filter the filter is empty
  const adminAll = parseFeedQuery({ status: 'all' }, true, NOW);
  assert.equal(adminAll.error, '');
  assert.deepEqual(adminAll.filter, {});

  // An unknown value is a 400 for everyone
  assert.equal(parseFeedQuery({ status: 'deleted' }, true, NOW).errorStatus, 400);
  assert.equal(parseFeedQuery({ status: 'deleted' }, false, NOW).errorStatus, 400);
});

test('feed query: search text is matched literally, not as a regex', function () {
  assert.equal(escapeRegex('C++ (dev)'), 'C\\+\\+ \\(dev\\)');

  const parsed = parseFeedQuery({ q: 'C++ (dev)' }, false, NOW);
  const condition = findCondition(parsed.filter, '$or');
  const pattern = condition.$or[0].company;
  assert.equal(pattern.test('Senior C++ (Dev) Engineer'), true);
  assert.equal(pattern.test('Cdev'), false);
  assert.deepEqual(Object.keys(condition.$or[1]), ['role']);

  const tooLong = parseFeedQuery({ q: 'x'.repeat(51) }, false, NOW);
  assert.equal(tooLong.errorStatus, 400);
});

test('feed query: batch keeps items for that batch or with no batch listed', function () {
  const parsed = parseFeedQuery({ batch: '2028' }, false, NOW);
  assert.equal(parsed.error, '');
  const condition = parsed.filter.$and[1];
  assert.deepEqual(condition.$or[0], { 'eligibility.batches': 2028 });
  assert.deepEqual(condition.$or[1], { 'eligibility.batches': { $size: 0 } });

  assert.equal(parseFeedQuery({ batch: '28' }, false, NOW).errorStatus, 400);
  assert.equal(parseFeedQuery({ batch: 'abcd' }, false, NOW).errorStatus, 400);
});

test('feed query: upcoming=true keeps items with a deadline or event date still ahead', function () {
  const parsed = parseFeedQuery({ upcoming: 'true' }, false, NOW);
  assert.equal(parsed.upcoming, true);
  const condition = parsed.filter.$and[1];
  assert.deepEqual(condition, { $or: [{ deadline: { $gte: NOW } }, { eventDate: { $gte: NOW } }] });

  assert.equal(parseFeedQuery({ upcoming: 'false' }, false, NOW).upcoming, false);
  assert.equal(parseFeedQuery({ upcoming: 'yes' }, false, NOW).errorStatus, 400);
});

test('feed query: page and limit must be whole numbers in range', function () {
  const parsed = parseFeedQuery({ page: '3', limit: '10' }, false, NOW);
  assert.equal(parsed.page, 3);
  assert.equal(parsed.limit, 10);

  assert.equal(parseFeedQuery({ page: '0' }, false, NOW).errorStatus, 400);
  assert.equal(parseFeedQuery({ page: '2.5' }, false, NOW).errorStatus, 400);
  assert.equal(parseFeedQuery({ page: '-1' }, false, NOW).errorStatus, 400);
  assert.equal(parseFeedQuery({ limit: '0' }, false, NOW).errorStatus, 400);
  assert.equal(parseFeedQuery({ limit: '51' }, false, NOW).errorStatus, 400);
  assert.equal(parseFeedQuery({ limit: '50' }, false, NOW).limit, 50);
});

test('feed query: a parameter sent twice is refused', function () {
  // Express turns ?type=placement&type=internship into an array
  const parsed = parseFeedQuery({ type: ['placement', 'internship'] }, false, NOW);
  assert.equal(parsed.errorStatus, 400);
  assert.match(parsed.error, /only once/);
});

test('feed pipeline: latest view sorts by mail date and pages correctly', function () {
  const pipeline = buildFeedPipeline({
    filter: { $and: [{ status: 'published' }] },
    upcoming: false,
    now: NOW,
    page: 3,
    limit: 10,
    mailCollection: 'rawmails',
  });

  assert.deepEqual(pipeline[0], { $match: { $and: [{ status: 'published' }] } });
  assert.equal(pipeline[1].$lookup.from, 'rawmails');
  assert.deepEqual(pipeline[1].$lookup.pipeline, [{ $project: { date: 1 } }]);
  assert.deepEqual(pipeline[3], { $sort: { postedAt: -1, _id: -1 } });
  assert.deepEqual(pipeline[4], { $skip: 20 });
  assert.deepEqual(pipeline[5], { $limit: 10 });

  const project = pipeline[6].$project;
  assert.equal(project.description, undefined);
  assert.equal(project.company, 1);
  assert.equal(project.postedAt, 1);
});

test('feed pipeline: upcoming view adds nextDate and sorts soonest first', function () {
  const pipeline = buildFeedPipeline({
    filter: {},
    upcoming: true,
    now: NOW,
    page: 1,
    limit: 20,
    mailCollection: 'rawmails',
  });

  const nextDate = pipeline[3].$addFields.nextDate;
  assert.equal(nextDate.$min.length, 2);
  assert.deepEqual(nextDate.$min[0], { $cond: [{ $gte: ['$deadline', NOW] }, '$deadline', null] });
  assert.deepEqual(pipeline[4], { $sort: { nextDate: 1, _id: 1 } });
  assert.deepEqual(pipeline[5], { $skip: 0 });
});
