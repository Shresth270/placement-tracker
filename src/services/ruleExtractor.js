// ruleExtractor.js
// Rule-based extraction (Phase 3b): regex + chrono-node, no LLM.
// extractFields(rawMail) takes a RawMail-like object { subject, date, textBody }
// and returns the fields we could find. It never touches the database.

import { cleanSubject, removeSubjectPrefixes, cleanMailText } from '../utils/textCleaner.js';
import { splitTemplate } from '../utils/templateParser.js';
import { findDateIST } from '../utils/dateParser.js';

// ---------- small helpers ----------

function firstMatch(text, regex) {
  var m = text.match(regex);
  if (m && m[1]) {
    return m[1].trim();
  }
  return null;
}

function tidyCompany(name) {
  var s = String(name || '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/[\-–\/:,.!|\s]+$/, '');
  return s;
}

// Used to match the same company across mails: "PhonePe Limited" and "Phonepe" -> "phonepe"
export function makeRelatedKey(company) {
  var s = String(company || '').toLowerCase();
  s = s.replace(/\b(limited|ltd|pvt|private|inc|llp)\b/g, '');
  s = s.replace(/[^a-z0-9]/g, '');
  return s;
}

// ---------- is this mail an opportunity at all? ----------

function checkNotOpportunity(subject, text) {
  if (/coding challenge|hackathon|webinar|workshop|blood donation/i.test(subject)) {
    return 'not an opportunity (event or challenge)';
  }
  if (/on (her|his|their) selection/i.test(text)) {
    return 'not an opportunity (congratulation note)';
  }
  return null;
}

// ---------- kind ----------

function detectKind(subject) {
  var s = removeSubjectPrefixes(subject).toLowerCase();
  if (/selection list|selected students/.test(s)) {
    return 'result';
  }
  if (/shortlist/.test(s)) {
    return 'shortlist';
  }
  if (/online test|online assessment|next round|ppt|pre[- ]?placement|interview process|test is scheduled|test scheduled|scheduled on/.test(s)) {
    return 'test';
  }
  if (/registration|regisration|register|apply|application|internship|opportunit/.test(s)) {
    return 'registration';
  }
  return 'info';
}

// ---------- company ----------

var COMPANY_STOP = /\s*(?:\(|\|\||\s-\s|\s–\s|:\s|\b(?:summer|super dream|online|next round|pre[- ]?placement|ppt|interview|test|internship|selection|shortlist\w*|registration|regisration|slot)\b)/i;

function companyFromSubject(subject) {
  var s = removeSubjectPrefixes(subject);

  var at = s.match(/internship opportunit(?:y|ies)\s+at\s+(.+)$/i);
  if (at) {
    return tidyCompany(at[1]);
  }

  var cut = s.search(COMPANY_STOP);
  if (cut === 0) {
    return '';
  }
  if (cut > 0) {
    s = s.slice(0, cut);
  }
  return tidyCompany(s);
}

function getCompany(subject, template) {
  if (template.company) {
    var fromTemplate = tidyCompany(template.company);
    if (fromTemplate !== '') {
      return fromTemplate;
    }
  }
  return companyFromSubject(subject);
}

// ---------- type ----------

function getType(template, subject, firstLine) {
  var combined = (template.category || '') + ' ' + subject + ' ' + firstLine;
  if (/internship/i.test(combined)) {
    return 'internship';
  }
  if (/full[- ]?time|\bjob\b|placement drive|campus placement/i.test(combined)) {
    return 'placement';
  }
  return null; // unknown: the service copies the type from an earlier mail of the same company
}

// ---------- dates ----------

function getDeadline(template, subject, text, referenceDate) {
  var found = null;
  if (template.lastDate) {
    found = findDateIST(template.lastDate, referenceDate, 23, 59);
    if (found) {
      return found.date;
    }
  }

  var searchable = subject + '\n' + text;
  var patterns = [
    /(?:last date|deadline)[^:\n]{0,30}[:\-]\s*([^\n]{3,60})/i,
    /on or before\s+([^\n]{3,60})/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var piece = firstMatch(searchable, patterns[i]);
    if (piece) {
      found = findDateIST(piece, referenceDate, 23, 59);
      if (found) {
        return found.date;
      }
    }
  }
  return null;
}

// Returns { date, venue } - the date from the subject of test/shortlist mails
function getEventFromSubject(subject, firstLine, referenceDate) {
  var cleaned = removeSubjectPrefixes(subject);
  var portion = cleaned;
  var idx = cleaned.search(/scheduled/i);
  if (idx >= 0) {
    portion = cleaned.slice(idx);
  }

  var found = findDateIST(portion, referenceDate, 0, 0);
  if (!found && firstLine) {
    found = findDateIST(firstLine, referenceDate, 0, 0);
  }
  if (!found) {
    return { date: null, venue: null };
  }

  var date = found.date;
  var venue = found.rest;

  // The time can come after the venue: "20th August 2026 at SJT 717 by 8.30 am"
  var timeRegex = /\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i;
  if (!found.hasTime) {
    var timeMatch = venue.match(timeRegex);
    if (timeMatch) {
      var withTime = findDateIST(found.matched + ' ' + timeMatch[0], referenceDate, 0, 0);
      if (withTime) {
        date = withTime.date;
      }
    }
  }

  // Remove any times, "to", "- 2028 Batch" and stray symbols from the venue text
  venue = venue.replace(/\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, ' ');
  venue = venue.replace(/[-–]\s*20\d\d\s*batch\.?\s*$/i, ' ');
  venue = venue.replace(/^[\s,|\-–@:]*/, '');
  venue = venue.replace(/^(onwards|at)\b[\s,|\-–@:]*/i, '');
  venue = venue.replace(/\s+to\s*$/i, '');
  venue = venue.replace(/[\s,|.\-–]+$/, '');
  if (venue.slice(-1) === ')' && venue.indexOf('(') === -1) {
    venue = venue.slice(0, -1);
  }
  venue = venue.replace(/\s+/g, ' ').trim();
  if (venue === '' || /^to$/i.test(venue)) {
    venue = null;
  }
  return { date: date, venue: venue };
}

function getEventFromTemplate(template, referenceDate) {
  if (!template.dateOfVisit) {
    return null;
  }
  var found = findDateIST(template.dateOfVisit, referenceDate, 0, 0);
  if (found) {
    return found.date;
  }
  return null;
}

// ---------- eligibility ----------

function validCgpa(value) {
  var n = parseFloat(value);
  if (isNaN(n) || n <= 0 || n > 10) {
    return null;
  }
  return n;
}

function getMinCgpa(text) {
  var lines = text.split('\n');
  var cgpaRegex = /(\d+(?:\.\d+)?)\s*cgpa/i;

  // 1) the "Pursuing Degree" line is the one that matters
  for (var i = 0; i < lines.length; i++) {
    if (/pursuing degree|current degree/i.test(lines[i])) {
      var m = lines[i].match(cgpaRegex);
      if (m && validCgpa(m[1]) !== null) {
        return validCgpa(m[1]);
      }
    }
  }

  // 2) "Minimum CGPA - 7" or "CGPA: 6.5 & above"
  var patterns = [
    /(?:minimum|min\.?)\s*cgpa\s*[:\-–]?\s*(\d+(?:\.\d+)?)/i,
    /cgpa\s*[:\-–]\s*(\d+(?:\.\d+)?)/i,
    cgpaRegex
  ];
  for (var j = 0; j < patterns.length; j++) {
    var v = firstMatch(text, patterns[j]);
    if (v && validCgpa(v) !== null) {
      return validCgpa(v);
    }
  }
  return null;
}

function getMaxBacklogs(text) {
  if (/\bno\s+(?:(?:standing|active|current)\s+)*(?:arrears|backlogs)/i.test(text)) {
    return 0;
  }
  return null;
}

function getBranches(template, text) {
  var source = template.branches;
  if (!source) {
    source = firstMatch(text, /^branches?\s*:\s*(.+)$/im);
  }
  if (!source) {
    return [];
  }

  var branches = [];
  if (/\b(?:CSE|CS)\b/.test(source) || /computer science/i.test(source)) {
    branches.push('CSE');
  }
  if (/\bIT\b/.test(source) || /information technology/i.test(source)) {
    branches.push('IT');
  }
  if (/\bECE\b/.test(source) || /circuital|electronics\s*(?:and|&)\s*communication/i.test(source)) {
    branches.push('ECE');
  }
  if (/\bEEE\b/.test(source) || /\belectrical\b/i.test(source)) {
    branches.push('EEE');
  }
  if (/mechanical/i.test(source)) {
    branches.push('MECH');
  }
  return branches;
}

function getBatches(text, subject) {
  var patterns = [
    /target batch[^\n]{0,60}?(20\d\d)/i,
    /batch of (20\d\d)/i,
    /(20\d\d)\s*(?:batch|grads?)\b/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var v = firstMatch(text, patterns[i]);
    if (v) {
      return [parseInt(v, 10)];
    }
  }
  var fromSubject = firstMatch(subject, /(20\d\d)\s*batch/i);
  if (fromSubject) {
    return [parseInt(fromSubject, 10)];
  }
  return [];
}

// ---------- money ----------

function getStipend(template, text) {
  var raw = null;
  if (template.stipend && !/announced|later|tbd|will be informed/i.test(template.stipend)) {
    raw = template.stipend;
  }
  if (!raw) {
    raw = firstMatch(text, /stipend[^\d\n]{0,25}(?:₹|rs\.?|inr)?\s*([\d,]{4,})/i);
  }
  if (!raw) {
    raw = firstMatch(text, /stipend[^\n]{0,60}?(?:₹|rs\.?|inr)\s*([\d,]{4,})/i);
  }
  if (!raw) {
    return null;
  }
  var digits = raw.replace(/,/g, '').match(/\d{4,}/);
  if (!digits) {
    return null;
  }
  return parseInt(digits[0], 10);
}

// CTC is stored as a number in LPA (lakhs per annum): "24 lpa" -> 24, "Base Salary INR 13,00,000" -> 13
function getCtcLpa(template, text) {
  var source = template.ctc || '';
  if (/announced|later|tbd/i.test(source) && !/\d/.test(source)) {
    return null;
  }
  if (source === '') {
    // no CTC label: only look at lines that talk about CTC/package, never stipend lines
    var lines = text.split('\n');
    var useful = [];
    for (var i = 0; i < lines.length; i++) {
      if (/ctc|package|lpa|base salary/i.test(lines[i]) && !/stipend/i.test(lines[i])) {
        useful.push(lines[i]);
      }
    }
    source = useful.join('\n');
  }

  var lpa = firstMatch(source, /(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?|lacs?)\b/i);
  if (lpa) {
    return validCtc(parseFloat(lpa));
  }

  var rupees = firstMatch(source, /base salary\s*[:\-]?\s*(?:inr|rs\.?|₹)?\s*([\d,]{6,})/i);
  if (!rupees) {
    rupees = firstMatch(source, /(?:inr|rs\.?|₹)\s*([\d,]{6,})/i);
  }
  if (rupees) {
    return validCtc(parseInt(rupees.replace(/,/g, ''), 10) / 100000);
  }
  return null;
}

function validCtc(value) {
  if (isNaN(value) || value < 1 || value > 200) {
    return null;
  }
  return Math.round(value * 100) / 100;
}

// ---------- role, location, link ----------

function getRole(text) {
  var patterns = [
    /(?:job\s+)?designation(?:\s+offered)?\s*[:\-]\s*([^\n]{2,80})/i,
    /job\s+(?:title|role)\s*[:\-]\s*([^\n]{2,80})/i,
    /\brole\s*[:\-]\s*([^\n]{2,80})/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var v = firstMatch(text, patterns[i]);
    if (v && !/attach|refer/i.test(v)) {
      return v;
    }
  }

  // "Job Title" on its own line, value on the next line
  var lines = text.split('\n');
  for (var j = 0; j < lines.length - 1; j++) {
    if (/^(job title|job role|designation)\s*:?$/i.test(lines[j])) {
      var next = lines[j + 1];
      if (next.length >= 2 && next.length <= 80 && !/attach|refer/i.test(next)) {
        return next;
      }
    }
  }
  return null;
}

function getLocation(text) {
  var v = firstMatch(text, /location\s*[:\-]\s*([^\n]{2,100})/i);
  if (v && !/attach|refer/i.test(v)) {
    return v;
  }
  return null;
}

function getApplyLink(template, text) {
  var urls = text.match(/https?:\/\/[^\s<>"')\]]+/g);
  if (!urls) {
    return null;
  }

  var website = template.website || '';
  var cleanedUrls = [];
  for (var i = 0; i < urls.length; i++) {
    var u = urls[i].replace(/[.,;*]+$/, '');
    if (website !== '' && website.indexOf(u) !== -1) {
      continue; // the company website, not an apply link
    }
    if (/^https?:\/\/[^\/]+\/?$/.test(u)) {
      continue; // a bare homepage like https://www.visa.co.in/
    }
    cleanedUrls.push(u);
  }

  // 1) registration forms first
  for (var j = 0; j < cleanedUrls.length; j++) {
    if (/forms\.gle|docs\.google\.com\/forms|forms\.office\.com|forms\.cloud\.microsoft|bit\.ly|tinyurl/i.test(cleanedUrls[j])) {
      return cleanedUrls[j];
    }
  }
  // 2) otherwise the first link
  if (cleanedUrls.length > 0) {
    return cleanedUrls[0];
  }
  return null;
}

// ---------- main ----------

export function extractFields(rawMail) {
  var subject = cleanSubject(rawMail.subject);
  var text = cleanMailText(rawMail.textBody);
  var referenceDate = rawMail.date ? new Date(rawMail.date) : new Date();
  var firstLine = text.split('\n')[0] || '';

  var ignoreReason = checkNotOpportunity(subject, text);
  if (ignoreReason) {
    return { ignore: true, ignoreReason: ignoreReason, missing: [] };
  }

  // "Re: ... Gentle reminder" mails with no quoted original carry no new details
  if (/^re\s*:/i.test(subject) && text.split('\n').length < 6) {
    return { ignore: true, ignoreReason: 'reminder with no new details', missing: [] };
  }

  var template = splitTemplate(text);
  var kind = detectKind(subject);

  var out = {
    ignore: false,
    kind: kind,
    type: getType(template, subject, firstLine),
    company: getCompany(subject, template),
    role: null,
    deadline: null,
    eventDate: null,
    location: null,
    stipend: null,
    ctc: null,
    minCgpa: null,
    maxBacklogs: null,
    branches: [],
    batches: getBatches(text, subject),
    applyLink: null,
    method: 'rules'
  };

  if (kind === 'test' || kind === 'shortlist') {
    // Date and venue are in the subject. Never read names/register numbers from the body.
    var event = getEventFromSubject(subject, firstLine, referenceDate);
    out.eventDate = event.date;
    out.location = event.venue;
  } else if (kind === 'result') {
    // Result mails hold names and register numbers: we read nothing from the body.
  } else {
    // registration / info mails
    out.role = getRole(text);
    out.deadline = getDeadline(template, subject, text, referenceDate);
    out.eventDate = getEventFromTemplate(template, referenceDate);
    out.location = getLocation(text);
    out.stipend = getStipend(template, text);
    out.ctc = getCtcLpa(template, text);
    out.minCgpa = getMinCgpa(text);
    out.maxBacklogs = getMaxBacklogs(text);
    out.branches = getBranches(template, text);
    out.applyLink = getApplyLink(template, text);
  }

  // Required fields per kind: anything missing goes to the LLM fallback in Phase 3c
  var missing = [];
  if (out.company === '') {
    missing.push('company');
  }
  if (kind === 'registration') {
    if (!out.role) {
      missing.push('role');
    }
    if (!out.deadline) {
      missing.push('deadline');
    }
    if (!out.applyLink) {
      missing.push('applyLink');
    }
  } else if (kind === 'test' || kind === 'shortlist') {
    if (!out.eventDate) {
      missing.push('eventDate');
    }
  }
  out.missing = missing;

  return out;
}
