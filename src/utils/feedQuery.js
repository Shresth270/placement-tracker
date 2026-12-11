// Turns the query string of GET /api/opportunities into a MongoDB filter and an
// aggregation pipeline. No database here, so it is easy to unit-test.
//
// Query parameters (all optional):
//   type      placement | internship | other
//   kind      registration | test | shortlist | result | info
//   q         text to search in company and role (max 50 characters)
//   batch     e.g. 2028 -> opportunities for that batch, or with no batch listed
//   upcoming  true -> only items whose deadline or event date is still ahead, soonest first
//   status    admins only: published (default) | review | rejected | expired | all
//   page      1, 2, 3 ... (default 1)
//   limit     items per page, 1 to 50 (default 20)

export const TYPES = ['placement', 'internship', 'other'];
export const KINDS = ['registration', 'test', 'shortlist', 'result', 'info'];
export const STATUSES = ['published', 'review', 'rejected', 'expired'];
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;
const MAX_SEARCH_LENGTH = 50;
const PARAM_NAMES = ['type', 'kind', 'q', 'batch', 'upcoming', 'status', 'page', 'limit'];

// Fields sent for each card in the feed. The long description is only sent
// by the detail route, to keep the feed small.
export const LIST_FIELDS = {
  type: 1,
  kind: 1,
  company: 1,
  role: 1,
  ctc: 1,
  stipend: 1,
  location: 1,
  deadline: 1,
  eventDate: 1,
  eligibility: 1,
  applyLink: 1,
  status: 1,
  postedAt: 1,
  nextDate: 1,
};

// Puts a \ before every character that has a special meaning in a regex,
// so a search like "C++ (dev)" is matched as plain text
export function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readText(query, name) {
  if (query[name] === undefined) {
    return '';
  }
  return query[name].trim();
}

function fail(result, status, message) {
  result.errorStatus = status;
  result.error = message;
  return result;
}

// Returns { error, errorStatus, filter, upcoming, page, limit }.
// error is '' when the query is fine; errorStatus is 400 (bad value) or 403 (not allowed).
export function parseFeedQuery(query, isAdmin, now) {
  const q = query || {};
  const result = { error: '', errorStatus: 0, filter: {}, upcoming: false, page: 1, limit: DEFAULT_LIMIT };
  const conditions = [];

  // ?type=a&type=b arrives as an array; only one value per parameter is allowed
  for (let i = 0; i < PARAM_NAMES.length; i++) {
    const name = PARAM_NAMES[i];
    if (q[name] !== undefined && typeof q[name] !== 'string') {
      return fail(result, 400, 'Send ' + name + ' only once');
    }
  }

  // status: students only ever see published opportunities
  const status = readText(q, 'status');
  if (status === '' || status === 'published') {
    conditions.push({ status: 'published' });
  } else if (status === 'all' || STATUSES.indexOf(status) !== -1) {
    if (!isAdmin) {
      return fail(result, 403, 'Only admins can see opportunities that are not published');
    }
    if (status !== 'all') {
      conditions.push({ status: status });
    }
  } else {
    return fail(result, 400, 'status must be one of: ' + STATUSES.join(', ') + ', all');
  }

  const type = readText(q, 'type');
  if (type !== '') {
    if (TYPES.indexOf(type) === -1) {
      return fail(result, 400, 'type must be one of: ' + TYPES.join(', '));
    }
    conditions.push({ type: type });
  }

  const kind = readText(q, 'kind');
  if (kind !== '') {
    if (KINDS.indexOf(kind) === -1) {
      return fail(result, 400, 'kind must be one of: ' + KINDS.join(', '));
    }
    conditions.push({ kind: kind });
  }

  const search = readText(q, 'q');
  if (search !== '') {
    if (search.length > MAX_SEARCH_LENGTH) {
      return fail(result, 400, 'Search text can be at most ' + MAX_SEARCH_LENGTH + ' characters');
    }
    const pattern = new RegExp(escapeRegex(search), 'i');
    conditions.push({ $or: [{ company: pattern }, { role: pattern }] });
  }

  const batchText = readText(q, 'batch');
  if (batchText !== '') {
    if (!/^\d{4}$/.test(batchText)) {
      return fail(result, 400, 'batch must be a year like 2028');
    }
    const batch = Number(batchText);
    // Keep items that list this batch, and items that list no batch at all
    conditions.push({
      $or: [
        { 'eligibility.batches': batch },
        { 'eligibility.batches': { $size: 0 } },
        { 'eligibility.batches': { $exists: false } },
      ],
    });
  }

  const upcoming = readText(q, 'upcoming');
  if (upcoming === 'true') {
    result.upcoming = true;
    conditions.push({ $or: [{ deadline: { $gte: now } }, { eventDate: { $gte: now } }] });
  } else if (upcoming !== '' && upcoming !== 'false') {
    return fail(result, 400, 'upcoming must be true or false');
  }

  const pageText = readText(q, 'page');
  if (pageText !== '') {
    if (!/^\d+$/.test(pageText) || Number(pageText) < 1) {
      return fail(result, 400, 'page must be a whole number from 1');
    }
    result.page = Number(pageText);
  }

  const limitText = readText(q, 'limit');
  if (limitText !== '') {
    if (!/^\d+$/.test(limitText) || Number(limitText) < 1 || Number(limitText) > MAX_LIMIT) {
      return fail(result, 400, 'limit must be a whole number from 1 to ' + MAX_LIMIT);
    }
    result.limit = Number(limitText);
  }

  if (conditions.length > 0) {
    result.filter = { $and: conditions };
  }
  return result;
}

// { $cond: [if, then, else] }: the date itself if it is still ahead, otherwise null
function dateIfAhead(field, now) {
  return { $cond: [{ $gte: [field, now] }, field, null] };
}

// Builds the aggregation pipeline for one page of the feed.
// options: { filter, upcoming, now, page, limit, mailCollection }
export function buildFeedPipeline(options) {
  const pipeline = [];

  // 1. Keep only the opportunities that match the filters
  pipeline.push({ $match: options.filter });

  // 2. Bring in the date of the mail each opportunity came from (only the date,
  //    not the whole mail body), so the feed can show when it was posted
  pipeline.push({
    $lookup: {
      from: options.mailCollection,
      localField: 'rawMail',
      foreignField: '_id',
      pipeline: [{ $project: { date: 1 } }],
      as: 'mail',
    },
  });
  pipeline.push({ $addFields: { postedAt: { $arrayElemAt: ['$mail.date', 0] } } });

  // 3. Sort: "upcoming" = soonest next date first, otherwise newest mail first
  if (options.upcoming) {
    // nextDate = the nearest of deadline and event date that is still ahead ($min skips nulls)
    pipeline.push({
      $addFields: {
        nextDate: { $min: [dateIfAhead('$deadline', options.now), dateIfAhead('$eventDate', options.now)] },
      },
    });
    pipeline.push({ $sort: { nextDate: 1, _id: 1 } });
  } else {
    pipeline.push({ $sort: { postedAt: -1, _id: -1 } });
  }

  // 4. Cut out one page
  pipeline.push({ $skip: (options.page - 1) * options.limit });
  pipeline.push({ $limit: options.limit });

  // 5. Send only the fields a feed card needs
  pipeline.push({ $project: LIST_FIELDS });
  return pipeline;
}
