// The opportunity feed. Every route here needs a logged-in user.
// GET /api/opportunities       one page of the feed, with filters (see utils/feedQuery.js)
// GET /api/opportunities/:id   one opportunity, its source mail and other mails from the same company
import { Router } from 'express';
import Opportunity from '../models/Opportunity.js';
import RawMail from '../models/RawMail.js';
import { requireAuth } from '../middleware/auth.js';
import { parseFeedQuery, buildFeedPipeline } from '../utils/feedQuery.js';

const router = Router();

router.use(requireAuth);

// A MongoDB id is 24 hexadecimal characters
const ID_PATTERN = /^[a-f0-9]{24}$/i;
const MAX_RELATED = 20;

function isAdmin(user) {
  return user.role === 'admin';
}

async function listOpportunities(req, res, next) {
  const now = new Date();
  const parsed = parseFeedQuery(req.query, isAdmin(req.user), now);
  if (parsed.error) {
    res.status(parsed.errorStatus).json({ error: parsed.error });
    return;
  }

  const pipeline = buildFeedPipeline({
    filter: parsed.filter,
    upcoming: parsed.upcoming,
    now: now,
    page: parsed.page,
    limit: parsed.limit,
    mailCollection: RawMail.collection.name,
  });

  try {
    const items = await Opportunity.aggregate(pipeline);
    const total = await Opportunity.countDocuments(parsed.filter);

    let view = 'latest';
    if (parsed.upcoming) {
      view = 'upcoming';
    }

    res.json({
      view: view,
      page: parsed.page,
      limit: parsed.limit,
      total: total,
      totalPages: Math.ceil(total / parsed.limit),
      items: items,
    });
  } catch (err) {
    next(err);
  }
}

function attachmentNames(attachments) {
  const names = [];
  if (attachments) {
    for (let i = 0; i < attachments.length; i++) {
      names.push(attachments[i].filename);
    }
  }
  return names;
}

// Turns the opportunity (with its populated mail) into the object the API sends
function toDetail(opportunity, admin) {
  const data = opportunity.toObject();
  const mail = data.rawMail;

  data.postedAt = null;
  data.sourceMail = null;
  if (mail) {
    data.postedAt = mail.date;
    data.sourceMail = {
      subject: mail.subject,
      date: mail.date,
      attachments: attachmentNames(mail.attachments),
    };
  }

  delete data.rawMail;
  delete data.__v;
  // Extraction details are only useful to admins
  if (!admin) {
    delete data.confidence;
    delete data.extractionMethod;
    delete data.relatedKey;
  }
  return data;
}

function timeOf(date) {
  if (!date) {
    return 0;
  }
  return new Date(date).getTime();
}

// Oldest mail first, so the list reads like a timeline: registration -> test -> result
function compareByPostedAt(a, b) {
  return timeOf(a.postedAt) - timeOf(b.postedAt);
}

// Other opportunities with the same relatedKey (same company), e.g. the test and the
// shortlist that followed a registration
async function findRelated(opportunity, admin) {
  if (!opportunity.relatedKey) {
    return [];
  }

  const filter = { relatedKey: opportunity.relatedKey, _id: { $ne: opportunity._id } };
  if (!admin) {
    filter.status = 'published';
  }

  const docs = await Opportunity.find(filter)
    .select('type kind company role deadline eventDate status rawMail')
    .populate('rawMail', 'date')
    .limit(MAX_RELATED);

  const related = [];
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    let postedAt = null;
    if (doc.rawMail) {
      postedAt = doc.rawMail.date;
    }
    related.push({
      _id: doc._id,
      type: doc.type,
      kind: doc.kind,
      company: doc.company,
      role: doc.role,
      deadline: doc.deadline,
      eventDate: doc.eventDate,
      status: doc.status,
      postedAt: postedAt,
    });
  }

  related.sort(compareByPostedAt);
  return related;
}

async function getOpportunity(req, res, next) {
  const id = req.params.id;
  if (!ID_PATTERN.test(id)) {
    res.status(400).json({ error: 'Invalid opportunity id' });
    return;
  }

  const admin = isAdmin(req.user);
  try {
    const opportunity = await Opportunity.findById(id).populate('rawMail', 'subject date attachments');

    // Students get 404 for unpublished items, so they cannot tell that the item exists
    if (!opportunity || (!admin && opportunity.status !== 'published')) {
      res.status(404).json({ error: 'Opportunity not found' });
      return;
    }

    const related = await findRelated(opportunity, admin);
    res.json({ opportunity: toDetail(opportunity, admin), related: related });
  } catch (err) {
    next(err);
  }
}

router.get('/', listOpportunities);
router.get('/:id', getOpportunity);

export default router;
