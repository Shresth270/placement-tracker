import RawMail from "../models/RawMail.js";
import Opportunity from "../models/Opportunity.js";
import { classifySubject } from "../utils/mailFilter.js";
import { extractWithRules } from "../utils/fieldExtractors.js";
import { askLlmForFields } from "./llm.service.js";

// Flag so two extraction runs never overlap
let isExtracting = false;

// At most this many mails per run, so one run never uses too much AI quota
const BATCH_SIZE = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

// Fields that MUST be present for each kind of mail. If one is missing, the AI is asked.
const REQUIRED = {
  // role is not required: CDC mails often put it only in an attached PDF
  registration: ["company", "deadline", "applyLink"],
  test: ["company", "eventDate"],
  result: ["company"],
  info: ["company"],
};

// How much each field adds to the confidence score (each kind adds up to 1.0)
const WEIGHTS = {
  registration: { company: 0.25, deadline: 0.25, applyLink: 0.2, eligibility: 0.15, pay: 0.05, role: 0.05, location: 0.05 },
  test: { company: 0.4, eventDate: 0.4, location: 0.2 },
  result: { company: 1.0 },
  info: { company: 1.0 },
};

// The fields the AI is allowed to fill
const AI_FIELDS = ["company", "role", "deadline", "eventDate", "applyLink"];

// ---------- helpers ----------

// A VIT register number, e.g. 24BCE0152
const REG_NO = /\b\d{2}[A-Z]{3}\d{4}\b/;

// Test and result mails often contain a list of students (register number + name).
// We keep only the text BEFORE the first register number, so no student data is
// stored in an Opportunity or sent to the AI.
function cutBeforeStudentList(text) {
  const lines = String(text || "").split("\n");
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    if (REG_NO.test(lines[i])) {
      break;
    }
    kept.push(lines[i]);
  }
  return kept.join("\n");
}

// "Futures First Pvt Ltd" and "futures first" must give the same key
function makeRelatedKey(company) {
  let s = String(company || "").toLowerCase();
  s = s.replace(/[^a-z0-9 ]/g, " ");
  s = s.replace(/\b(pvt|private|ltd|limited|inc|llp|technologies|technology)\b/g, " ");
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

// lowercase letters and digits only, used to compare texts
function squash(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// true if the field has a real value
function hasValue(fields, name) {
  if (name === "eligibility") {
    const e = fields.eligibility;
    return e.minCgpa !== null || e.maxBacklogs !== null || e.branches.length > 0;
  }
  if (name === "pay") {
    return fields.ctc !== "" || fields.stipend !== "";
  }
  const value = fields[name];
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === "string") {
    return value !== "";
  }
  return true;
}

function isGoodDate(d, mailDate, daysBefore) {
  if (!(d instanceof Date) || isNaN(d.getTime())) {
    return false;
  }
  const earliest = mailDate.getTime() - daysBefore * DAY_MS;
  const latest = mailDate.getTime() + 400 * DAY_MS;
  return d.getTime() >= earliest && d.getTime() <= latest;
}

// Checks every value and throws away the ones that look wrong.
// Returns a list of problems (for logging).
function validateFields(fields, mailDate) {
  const problems = [];

  if (fields.company.length > 60) {
    problems.push("company too long");
    fields.company = "";
  }
  if (fields.role.length > 200) {
    problems.push("role too long");
    fields.role = "";
  }
  if (fields.deadline !== null && !isGoodDate(fields.deadline, mailDate, 1)) {
    problems.push("deadline is not a sensible date");
    fields.deadline = null;
  }
  if (fields.eventDate !== null && !isGoodDate(fields.eventDate, mailDate, 3)) {
    problems.push("eventDate is not a sensible date");
    fields.eventDate = null;
  }
  const e = fields.eligibility;
  if (e.minCgpa !== null && (e.minCgpa < 0 || e.minCgpa > 10)) {
    problems.push("minCgpa out of range");
    e.minCgpa = null;
  }
  if (e.maxBacklogs !== null && (e.maxBacklogs < 0 || e.maxBacklogs > 10)) {
    problems.push("maxBacklogs out of range");
    e.maxBacklogs = null;
  }
  const goodBatches = [];
  for (let i = 0; i < e.batches.length; i++) {
    if (e.batches[i] >= 2024 && e.batches[i] <= 2032) {
      goodBatches.push(e.batches[i]);
    }
  }
  e.batches = goodBatches;
  if (fields.applyLink !== "" && !/^https?:\/\//i.test(fields.applyLink)) {
    problems.push("applyLink is not a URL");
    fields.applyLink = "";
  }
  return problems;
}

// Checks one value from the AI. Returns the value (text or Date) or null if we do not trust it.
// "mailText" is the text the AI saw: a value that is not in the mail is a made-up value.
function acceptAiValue(name, value, mailText) {
  const lowerText = mailText.toLowerCase();

  if (name === "company") {
    const v = squash(value);
    if (v.length >= 2 && squash(mailText).indexOf(v) !== -1) {
      return value;
    }
    return null;
  }

  if (name === "role") {
    const words = value.toLowerCase().split(/[^a-z0-9]+/);
    let total = 0;
    let found = 0;
    for (let i = 0; i < words.length; i++) {
      if (words[i].length > 2) {
        total = total + 1;
        if (lowerText.indexOf(words[i]) !== -1) {
          found = found + 1;
        }
      }
    }
    if (total > 0 && found / total >= 0.6) {
      return value;
    }
    return null;
  }

  if (name === "applyLink") {
    if (/^https?:\/\//i.test(value) && mailText.indexOf(value) !== -1) {
      return value;
    }
    return null;
  }

  if (name === "deadline" || name === "eventDate") {
    const d = new Date(value);
    if (isNaN(d.getTime())) {
      return null;
    }
    // The day and the month of the date must really be written in the mail
    if (dateIsInText(d, lowerText) === false) {
      return null;
    }
    return d;
  }

  return null;
}

// true if the mail text contains this date's day number and its month (as a name or a number)
function dateIsInText(date, lowerText) {
  // move to India time so the day is the one the mail talks about
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const day = ist.getUTCDate();
  const month = ist.getUTCMonth() + 1;

  const longNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const longName = longNames[month - 1];
  const shortName = longName.slice(0, 3);

  const dayPattern = new RegExp("(^|[^0-9])0?" + day + "([^0-9]|$)");
  if (dayPattern.test(lowerText) === false) {
    return false;
  }
  if (lowerText.indexOf(shortName) !== -1) {
    return true;
  }
  // numeric form such as 30-11-2026 or 30/11/2026
  const numeric = new RegExp("0?" + day + "[-/.]0?" + month + "[-/.]");
  return numeric.test(lowerText);
}

// Adds up the weights of the fields we have. A field filled by the AI counts half.
function scoreFields(fields, sources) {
  const weights = WEIGHTS[fields.kind];
  let score = 0;

  for (const name in weights) {
    if (hasValue(fields, name)) {
      let w = weights[name];
      if (sources[name] === "llm") {
        w = w / 2;
      }
      score = score + w;
    }
  }
  return Math.round(score * 100) / 100;
}

// ---------- the main logic for one mail (no database here) ----------

// Turns one RawMail into the fields of an Opportunity.
// askAi is the function that calls the AI (passing a fake one makes testing easy).
async function buildExtraction(mail, askAi) {
  let category = mail.category;
  if (!category) {
    category = classifySubject(mail.subject);
  }
  const mailDate = mail.date ? new Date(mail.date) : new Date();

  let rawText = mail.textBody || "";
  if (rawText === "" && mail.htmlBody) {
    rawText = String(mail.htmlBody).replace(/<[^>]*>/g, " ");
  }

  // Step 1: rules
  const rules = extractWithRules(mail.subject, rawText, category, mailDate);
  const fields = rules.fields;
  validateFields(fields, mailDate);

  const sources = {};
  for (let i = 0; i < AI_FIELDS.length; i++) {
    if (hasValue(fields, AI_FIELDS[i])) {
      sources[AI_FIELDS[i]] = "rules";
    }
  }

  // Step 2: which required fields are still missing?
  const required = REQUIRED[fields.kind];
  const missing = [];
  for (let j = 0; j < required.length; j++) {
    if (!hasValue(fields, required[j])) {
      missing.push(required[j]);
    }
  }

  // Step 3: ask the AI, only for the missing fields.
  // If we call it anyway, also ask for the role when it is missing (role is optional).
  const askList = missing.slice();
  if (missing.length > 0 && fields.kind === "registration" && !hasValue(fields, "role")) {
    askList.push("role");
  }
  let llmUsed = false;
  let llmError = "";
  if (missing.length > 0 && askAi) {
    // Selection lists hold students' names and register numbers: send only the subject
    let aiText = cutBeforeStudentList(rules.cleanText).slice(0, 6000);
    if (fields.kind === "result") {
      aiText = "";
    }

    const answer = await askAi(mail.subject || "", aiText, askList, mailDate);
    llmUsed = true;
    llmError = answer.error;

    const groundText = aiText + "\n" + (mail.subject || "");
    for (let k = 0; k < askList.length; k++) {
      const name = askList[k];
      if (answer.values[name] !== undefined) {
        const accepted = acceptAiValue(name, answer.values[name], groundText);
        if (accepted !== null) {
          fields[name] = accepted;
          sources[name] = "llm";
        }
      }
    }

    // check the AI values with the same rules as the rule-based values
    validateFields(fields, mailDate);
    for (let m = 0; m < AI_FIELDS.length; m++) {
      if (!hasValue(fields, AI_FIELDS[m])) {
        delete sources[AI_FIELDS[m]];
      }
    }
  }

  // Step 4: confidence and status
  const missingAfter = [];
  for (let n = 0; n < required.length; n++) {
    if (!hasValue(fields, required[n])) {
      missingAfter.push(required[n]);
    }
  }

  let aiFilledSomething = false;
  for (const name in sources) {
    if (sources[name] === "llm") {
      aiFilledSomething = true;
    }
  }

  const confidence = scoreFields(fields, sources);

  // "published" only if the score is high, nothing is missing and the AI did not help
  let status = "review";
  if (confidence >= 0.85 && missingAfter.length === 0 && aiFilledSomething === false) {
    status = "published";
  }

  let description = "";
  if (fields.kind !== "result") {
    description = cutBeforeStudentList(rules.cleanText).slice(0, 600);
  }

  let method = "rules";
  if (aiFilledSomething === true) {
    method = "llm";
  }

  return {
    fields: fields,
    sources: sources,
    confidence: confidence,
    status: status,
    method: method,
    description: description,
    missingAfter: missingAfter,
    llmUsed: llmUsed,
    llmError: llmError,
  };
}

// ---------- database part ----------

// Looks for an Opportunity that is the same drive (reminder mails repeat the same drive)
async function findExisting(fields, relatedKey) {
  if (relatedKey === "") {
    return null;
  }
  const query = { relatedKey: relatedKey, kind: fields.kind };
  if (fields.type !== "other") {
    query.type = fields.type;
  }
  const candidates = await Opportunity.find(query).sort({ createdAt: -1 }).limit(10);

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];

    // two dates that are far apart mean it is a different drive or a different round
    const closeDeadline = datesAreClose(c.deadline, fields.deadline, 3);
    const closeEvent = datesAreClose(c.eventDate, fields.eventDate, 1);
    // two different batches (for example 2027 and 2028) are different drives too
    const sameBatch = batchesOverlap(c.eligibility.batches, fields.eligibility.batches);

    if (closeDeadline && closeEvent && sameBatch) {
      return c;
    }
  }
  return null;
}

// true if one of the dates is missing, or they are at most "days" days apart
function datesAreClose(a, b, days) {
  if (!a || !b) {
    return true;
  }
  return Math.abs(a.getTime() - b.getTime()) <= days * DAY_MS;
}

// true if one list is empty, or both lists share a year
function batchesOverlap(a, b) {
  if (a.length === 0 || b.length === 0) {
    return true;
  }
  for (let i = 0; i < a.length; i++) {
    if (b.indexOf(a[i]) !== -1) {
      return true;
    }
  }
  return false;
}

// Copies values into the existing Opportunity only where it is still empty.
// Returns true if something changed.
function fillBlanks(existing, fields) {
  let changed = false;

  const textNames = ["role", "ctc", "stipend", "location", "applyLink"];
  for (let i = 0; i < textNames.length; i++) {
    const name = textNames[i];
    if (!existing[name] && fields[name]) {
      existing[name] = fields[name];
      changed = true;
    }
  }
  if (!existing.deadline && fields.deadline) {
    existing.deadline = fields.deadline;
    changed = true;
  }
  if (!existing.eventDate && fields.eventDate) {
    existing.eventDate = fields.eventDate;
    changed = true;
  }

  const e = existing.eligibility;
  const f = fields.eligibility;
  if ((e.minCgpa === null || e.minCgpa === undefined) && f.minCgpa !== null) {
    existing.eligibility.minCgpa = f.minCgpa;
    changed = true;
  }
  if ((e.maxBacklogs === null || e.maxBacklogs === undefined) && f.maxBacklogs !== null) {
    existing.eligibility.maxBacklogs = f.maxBacklogs;
    changed = true;
  }
  if (e.branches.length === 0 && f.branches.length > 0) {
    existing.eligibility.branches = f.branches;
    changed = true;
  }
  if (e.batches.length === 0 && f.batches.length > 0) {
    existing.eligibility.batches = f.batches;
    changed = true;
  }
  return changed;
}

async function processOneMail(mail, stats) {
  try {
    const built = await buildExtraction(mail, askLlmForFields);
    const fields = built.fields;
    const relatedKey = makeRelatedKey(fields.company);

    if (built.llmUsed === true) {
      stats.llmCalls = stats.llmCalls + 1;
      if (built.llmError !== "") {
        console.error("[extract] AI problem on mail " + mail._id + ": " + built.llmError);
      }
    }

    // Test and result mails do not say internship or placement: copy it from the earlier mail
    if (fields.type === "") {
      fields.type = "other";
      if (relatedKey !== "") {
        const earlier = await Opportunity.findOne({
          relatedKey: relatedKey,
          type: { $in: ["internship", "placement"] },
        }).sort({ createdAt: -1 });
        if (earlier) {
          fields.type = earlier.type;
        }
      }
    }

    let oppStatus = built.status;
    const existing = await findExisting(fields, relatedKey);

    if (existing) {
      // same drive again (for example a reminder): only fill what was empty
      if (fillBlanks(existing, fields)) {
        await existing.save();
      }
      oppStatus = existing.status;
      stats.merged = stats.merged + 1;
    } else {
      await Opportunity.create({
        rawMail: mail._id,
        type: fields.type,
        kind: fields.kind,
        relatedKey: relatedKey,
        company: fields.company,
        role: fields.role,
        ctc: fields.ctc,
        stipend: fields.stipend,
        location: fields.location,
        deadline: fields.deadline,
        eventDate: fields.eventDate,
        eligibility: fields.eligibility,
        applyLink: fields.applyLink,
        description: built.description,
        extractionMethod: built.method,
        confidence: built.confidence,
        status: built.status,
      });
    }

    let mailStatus = "extracted";
    if (oppStatus === "review") {
      mailStatus = "needs_review";
      stats.needsReview = stats.needsReview + 1;
    } else {
      stats.extracted = stats.extracted + 1;
    }
    await RawMail.updateOne(
      { _id: mail._id },
      { $set: { extractionStatus: mailStatus, extractionError: "" } }
    );
  } catch (err) {
    stats.failed = stats.failed + 1;
    console.error("[extract] failed on mail " + mail._id + ": " + err.message);
    await RawMail.updateOne(
      { _id: mail._id },
      { $set: { extractionStatus: "failed", extractionError: err.message } }
    );
  }
}

// Called after every ingestion run: extracts all mails that are still "new"
// onProgress is optional: a function(number, total, subject) called before each mail.
// npm run extract passes one so you can see it working; the cron job does not.
async function extractPendingMails(onProgress) {
  if (isExtracting === true) {
    return { skipped: true };
  }
  isExtracting = true;

  const stats = {
    pending: 0,
    extracted: 0,
    needsReview: 0,
    merged: 0,
    llmCalls: 0,
    failed: 0,
  };

  try {
    // oldest first, so a registration mail is saved before its test and result mails
    const pending = await RawMail.find({ extractionStatus: "new" })
      .sort({ date: 1 })
      .limit(BATCH_SIZE);
    stats.pending = pending.length;

    for (let i = 0; i < pending.length; i++) {
      if (onProgress) {
        onProgress(i + 1, pending.length, pending[i].subject);
      }
      await processOneMail(pending[i], stats);
    }
  } finally {
    isExtracting = false;
  }

  return stats;
}

export default extractPendingMails;
export { buildExtraction, makeRelatedKey, cutBeforeStudentList };
