import * as chrono from "chrono-node";
import { cleanMailText } from "./textCleaner.js";

// India Standard Time is UTC+05:30 = 330 minutes.
// The server (Render) runs in UTC, so we must tell chrono the timezone ourselves.
const IST_MINUTES = 330;

// Branch short names we look for inside the "Eligible Branches" section
const BRANCH_CODES = [
  "CSE", "IT", "ECE", "EEE", "EIE", "ICE", "MECH", "CIVIL",
  "CHEM", "BIO", "AIML", "CCE", "AI", "DS",
];

// The CDC mails follow one template. Each row is [label as written in the mail, section name].
// Different mails write the same label in different ways, so several labels share one section.
// Longer labels come first, so "eligibility criteria" is found before "eligibility".
const LABELS = [
  ["name of the company", "name of the company"],
  ["company name", "name of the company"],
  ["category", "category"],
  ["date of visit", "date of visit"],
  ["eligible branches", "eligible branches"],
  ["eligible streams", "eligible branches"],
  ["eligible batch", "eligible batch"],
  ["eligibility criteria", "eligibility criteria"],
  ["eligibility", "eligibility criteria"],
  ["ctc", "ctc"],
  ["monthly stipend", "stipend"],
  ["stipend", "stipend"],
  ["last date for registration", "last date for registration"],
  ["last date to register", "last date for registration"],
  ["website", "website"],
  ["job profile", "job profile"],
  ["job designation offered", "job profile"],
  ["job designation", "job profile"],
  ["designation", "job profile"],
  ["job role", "job profile"],
  ["role", "job profile"],
  ["position", "job profile"],
  ["job location", "job location"],
  ["location", "job location"],
  ["note", "note"],
  ["registration:", "registration:"],
  ["link", "link"],
];

// ---------- small helpers ----------

// Words the CDC puts in front of a subject, e.g. "Update :", "Reminder:", "Urgent :", "Shortlist :"
const SUBJECT_PREFIX = /^(?:re|fwd|fw|reg|update|updated shortlist|updated|ads shortlist|shortlist|reminder|urgent|kind attention|important)\s*!*\s*[:\-–]\s*/i;

// Removes those words, "Congratulations!!", "!!" and "Slot 1 -" from the start of a subject
function cleanSubjectText(subject) {
  let s = String(subject || "");
  s = s.replace(/[\u200B\u200C\u200D\uFEFF]/g, "");
  s = s.trim();

  let changed = true;
  while (changed === true) {
    const before = s;
    s = s.replace(SUBJECT_PREFIX, "");
    s = s.replace(/^kind attention\s*!*\s*/i, "");
    s = s.replace(/^congratulations\s*!*\s*[-–:]?\s*/i, "");
    s = s.replace(/^slot\s*\d+\s*[-–:]\s*/i, "");
    s = s.replace(/^[!\s\-–:]+/, "");
    s = s.trim();
    changed = s !== before;
  }
  return s;
}

// Cleans a company name: removes trailing "-", ":", "(", years like "- 2028",
// a trailing "(M-STEM Scholar)" and " - VIT"
function tidyCompany(name) {
  let s = String(name || "").trim();

  let changed = true;
  while (changed === true) {
    const before = s;
    s = s.replace(/[\s\-–—:|,&(]+$/, "");
    s = s.replace(/\s*[-–—]\s*20\d\d$/, "");
    s = s.replace(/\s+20\d\d$/, "");
    s = s.replace(/\s*\([^)]*\)$/, "");
    s = s.replace(/\s*[-–—]\s*vit$/i, "");
    changed = s !== before;
  }
  s = s.replace(/^[\s\-–—:|,!]+/, "");

  if (s.length < 2 || s.length > 50) {
    return "";
  }
  return s;
}

// If the line starts with a template label, return [label, section name], else null
function getLabel(line) {
  const low = line.toLowerCase();

  for (let i = 0; i < LABELS.length; i++) {
    const label = LABELS[i][0];
    if (low.startsWith(label)) {
      // labels ending in ":" are already exact
      if (label.endsWith(":")) {
        return LABELS[i];
      }
      // the label must end at a ":" or "-" or the end of the line, so a normal
      // sentence like "Role of the intern is ..." is not taken as a label
      const rest = low.slice(label.length).trim();
      if (rest === "" || rest.charAt(0) === ":" || rest.charAt(0) === "-" || rest.charAt(0) === "–") {
        return LABELS[i];
      }
    }
  }
  return null;
}

// Splits the mail into sections: { "ctc": [lines...], "stipend": [lines...] }
function getSections(lines) {
  const sections = {};
  let current = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const found = getLabel(line);

    if (found !== null) {
      const label = found[0];
      const key = found[1];
      if (sections[key] === undefined) {
        sections[key] = [];
        current = key;
        // text written on the same line after the label, e.g. "Link : https://..."
        const rest = line.slice(label.length).replace(/^[\s:\-–]+/, "").trim();
        if (rest !== "") {
          sections[key].push(rest);
        }
      } else {
        // the same label again (usually in quoted text): ignore it
        current = "";
      }
    } else if (current !== "") {
      sections[current].push(line);
    }
  }
  return sections;
}

function sectionText(sections, label) {
  if (sections[label] === undefined) {
    return "";
  }
  return sections[label].join(" ").trim();
}

// Finds the first date in the text. Returns a JS Date in the correct IST moment, or null.
// noTimeMode: what time to use if the text has no time ("endOfDay" or "startOfDay")
function parseDateText(text, mailDate, noTimeMode) {
  if (!text) {
    return null;
  }
  // dates are near the start of a section; a short text also keeps chrono fast
  const source = String(text).slice(0, 500);
  const ref = { instant: mailDate || new Date(), timezone: IST_MINUTES };
  const results = chrono.en.GB.parse(source, ref, { forwardDate: true });
  if (results.length === 0) {
    return null;
  }

  const found = results[0];
  const year = found.start.get("year");
  const month = found.start.get("month");
  const day = found.start.get("day");
  if (year === null || month === null || day === null) {
    return null;
  }

  let hour = null;
  let minute = 0;

  if (found.start.isCertain("hour")) {
    hour = found.start.get("hour");
    minute = found.start.get("minute");
    if (minute === null) {
      minute = 0;
    }
  } else {
    // chrono ignores times like "(10 AM)" or "by 3 pm", so we look for them ourselves
    const after = source.slice(found.index + found.text.length, found.index + found.text.length + 40);
    // the time can be written "2:30 pm", "10.30 am" or "9am"
    let m = after.match(/^[^0-9]{0,8}(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i);
    // the time can also come after the venue: "on 20th August 2026 at SJT 717 by 8.30 am"
    if (!m) {
      m = after.match(/\bby\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i);
    }
    if (m) {
      hour = Number(m[1]);
      if (m[2]) {
        minute = Number(m[2]);
      }
      const ampm = m[3].toLowerCase();
      if (ampm === "pm" && hour < 12) {
        hour = hour + 12;
      }
      if (ampm === "am" && hour === 12) {
        hour = 0;
      }
    }
  }

  if (hour === null) {
    if (noTimeMode === "endOfDay") {
      hour = 23;
      minute = 59;
    } else {
      hour = 0;
      minute = 0;
    }
  }

  // Build the moment as if it were UTC, then subtract the IST offset
  let asUtc = Date.UTC(year, month - 1, day, hour, minute);
  let result = new Date(asUtc - IST_MINUTES * 60 * 1000);

  // "5th October" has no year. If chrono pushed it into next year although the mail
  // is from the same days, move it back one year.
  if (!found.start.isCertain("year") && mailDate) {
    const daysAhead = (result.getTime() - mailDate.getTime()) / (24 * 60 * 60 * 1000);
    if (daysAhead > 300) {
      asUtc = Date.UTC(year - 1, month - 1, day, hour, minute);
      result = new Date(asUtc - IST_MINUTES * 60 * 1000);
    }
  }
  return result;
}

// Finds where the date (and time) ends inside a text, so we can read what comes after it
function endOfFirstDate(text, mailDate) {
  const ref = { instant: mailDate || new Date(), timezone: IST_MINUTES };
  const results = chrono.en.GB.parse(text, ref, { forwardDate: true });
  if (results.length === 0) {
    return -1;
  }
  return results[0].index + results[0].text.length;
}

// ---------- one function per field ----------

function getKind(category) {
  if (category === "result") {
    return "result";
  }
  if (category === "test") {
    return "test";
  }
  if (category === "internship" || category === "placement") {
    return "registration";
  }
  return "info";
}

function getType(category, subject, sections) {
  if (category === "internship") {
    return "internship";
  }
  if (category === "placement") {
    return "placement";
  }
  // test and result mails: look for hints in the subject or the Category section
  let hint = (subject + " " + sectionText(sections, "category")).toLowerCase();
  // a "Pre-Placement Talk" is held for internships too, so it says nothing about the type
  hint = hint.replace(/pre[\s-]*placement/g, "");
  if (hint.indexOf("internship") !== -1) {
    return "internship";
  }
  if (/placement|full time|full-time/.test(hint)) {
    return "placement";
  }
  // unknown: the extraction service copies it from an earlier mail of the same company
  return "";
}

function companyFromSubject(subject) {
  const s = cleanSubjectText(subject);

  // "Internship Opportunity at XIBOTIX Pvt Ltd"
  let m = s.match(/internship\s+(?:opportunity|opportunities)\s+at\s+(.+)$/i);
  if (m) {
    return tidyCompany(m[1]);
  }

  // "Marvell Summer Internship Registration", "KLA Next round ...", "Futures First Online test ...",
  // "Phonepe pre placement talk ...", "Fidelity PPT & Online test ...", "Motorq Test shortlisted ..."
  m = s.match(
    /^(.+?)\s*(?:\(?\s*summer\s+internship|\(?\s*super\s+dream|\binternship|\bonline\s+test|\bonline\s+assessment|\baptitude\s+test|\bcoding\s+test|\btest\s+shortlist|\bnext\s+round|\bselection\s+process|\binterview|\bpre[\s-]*placement\s+talk|\bppt\b|\bcampus\s+drive|\bplacement\s+drive|\brecruitment|\bhiring|\|\|)/i
  );
  if (m) {
    return tidyCompany(m[1]);
  }
  return "";
}

function extractCompany(sections, subject) {
  const lines = sections["name of the company"];
  if (lines !== undefined && lines.length > 0) {
    const fromBody = tidyCompany(lines[0]);
    if (fromBody !== "") {
      return fromBody;
    }
  }
  return companyFromSubject(subject);
}

function extractRole(sections, subject) {
  const lines = sections["job profile"];
  if (lines !== undefined && lines.length > 0) {
    // only the first line: the lines after it are usually the job description
    let text = lines[0].replace(/job description\s*:?.*$/i, "").trim();
    if (text.length > 2 && !/attach|below|as per|will be|to be announced|tbd|refer/i.test(text)) {
      return text.slice(0, 150);
    }
  }
  const m = cleanSubjectText(subject).match(/for the role of\s+(.+)$/i);
  if (m) {
    return m[1].trim().slice(0, 150);
  }
  return "";
}

function extractDeadline(sections, text, mailDate) {
  const sec = sectionText(sections, "last date for registration");
  if (sec !== "") {
    const d = parseDateText(sec, mailDate, "endOfDay");
    if (d !== null) {
      return d;
    }
  }
  const m = text.match(
    /(?:last date|deadline|register before|on or before|registrations? (?:are )?(?:open )?(?:till|until)|closes? on)[^\n]{0,80}/i
  );
  if (m) {
    return parseDateText(m[0], mailDate, "endOfDay");
  }
  return null;
}

function extractEventDate(kind, subject, sections, text, mailDate) {
  if (kind === "test") {
    const fromSubject = parseDateText(cleanSubjectText(subject), mailDate, "startOfDay");
    if (fromSubject !== null) {
      return fromSubject;
    }
    return parseDateText(text.slice(0, 300), mailDate, "startOfDay");
  }
  const visit = sectionText(sections, "date of visit");
  if (visit !== "") {
    return parseDateText(visit, mailDate, "startOfDay");
  }
  return null;
}

// Reads the venue of a test from its subject: everything written after the date and time.
// "... on 18-08-2026 by 8:30am @SJT 717 CDC Office Vellore" gives "SJT 717 CDC Office Vellore"
function venueFromSubject(subject, mailDate) {
  const s = cleanSubjectText(subject);
  const end = endOfFirstDate(s, mailDate);
  if (end === -1) {
    return "";
  }
  let rest = s.slice(end);

  // remove words and times that come between the date and the venue
  const leading = /^\s*(?:onwards|by|at|to|@|-|–|,|\([^)]*\)|\(|\)|\||from|\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm))\s*/i;
  let changed = true;
  while (changed === true) {
    const before = rest;
    rest = rest.replace(leading, "");
    changed = rest !== before;
  }

  // remove a repeated time or a batch at the end
  rest = rest.replace(/\s*(?:by\s+)?\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\s*$/i, "");
  rest = rest.replace(/\s*[-–]\s*20\d\d\s*batch\s*$/i, "");
  rest = rest.replace(/[\s.,\-–]+$/, "").trim();

  if (rest.length < 2) {
    return "";
  }
  return rest.slice(0, 100);
}

function extractLocation(kind, subject, sections, mailDate) {
  // for a test, the venue in the subject is the place to go, so it comes first
  if (kind === "test") {
    const venue = venueFromSubject(subject, mailDate);
    if (venue !== "") {
      return venue;
    }
  }
  const lines = sections["job location"];
  if (lines !== undefined && lines.length > 0) {
    // only the first line: the next lines are often other details
    // remove "(...)" notes, also one whose ")" is on the next line
    let loc = lines[0].replace(/\([^)]*\)/g, "").replace(/\([^)]*$/, "").replace(/\s+/g, " ").trim();
    // "Refer Attachment" or "Below" is not a location
    if (/attach|refer|below|tbd|to be announced|will be/i.test(loc)) {
      loc = "";
    }
    // a test mail shows the job location, not where to go, so do not use it as the venue
    if (loc !== "" && kind !== "test") {
      return loc.slice(0, 100);
    }
  }
  return "";
}

function extractCtc(sections) {
  const text = sectionText(sections, "ctc");
  if (text === "") {
    return "";
  }
  let m = text.match(/(?:INR|Rs\.?|₹)\s*[\d,]+(?:\.\d+)?(?:\s*(?:LPA|lakhs?|lacs?))?/i);
  if (m) {
    return m[0].trim();
  }
  m = text.match(/\d+(?:\.\d+)?\s*(?:LPA|lakhs?|lacs?)/i);
  if (m) {
    return m[0].trim();
  }
  return "";
}

function extractStipend(sections) {
  const lines = sections["stipend"];
  if (lines === undefined || lines.length === 0) {
    return "";
  }
  if (/\d/.test(lines[0])) {
    return lines[0].slice(0, 60);
  }
  return "";
}

function extractMinCgpa(text) {
  let m = text.match(/(\d+(?:\.\d+)?)\s*CGPA/i);
  if (m) {
    return Number(m[1]);
  }
  m = text.match(/CGPA[^0-9]{0,20}(\d+(?:\.\d+)?)/i);
  if (m) {
    return Number(m[1]);
  }
  return null;
}

function extractMaxBacklogs(text) {
  if (/no\s+(?:standing\s+|active\s+|current\s+)?(?:arrears?|backlogs?)/i.test(text)) {
    return 0;
  }
  const m = text.match(/(?:up\s*to|maximum|max\.?)\s*(\d+)\s*(?:standing\s+)?(?:arrears?|backlogs?)/i);
  if (m) {
    return Number(m[1]);
  }
  return null;
}

function extractBranches(text) {
  const result = [];
  for (let i = 0; i < BRANCH_CODES.length; i++) {
    // case sensitive on purpose: "IT" must be capital, so the word "it" is not a branch
    const pattern = new RegExp("\\b" + BRANCH_CODES[i] + "\\b");
    if (pattern.test(text)) {
      result.push(BRANCH_CODES[i]);
    }
  }
  if (result.length === 0 && /all\s+(?:b\.?\s?tech\s+)?branches/i.test(text)) {
    result.push("All");
  }
  return result;
}

function extractBatches(subject, text) {
  const all = cleanSubjectText(subject) + " " + text;
  const result = [];
  const patterns = [
    /(20\d\d)\s*batch/i,
    /batch\s*[:\-]?\s*(20\d\d)/i,
    /-\s*(20\d\d)\s*-?\s*internship/i,
  ];
  for (let i = 0; i < patterns.length; i++) {
    const m = all.match(patterns[i]);
    if (m) {
      const year = Number(m[1]);
      if (result.indexOf(year) === -1) {
        result.push(year);
      }
    }
  }
  return result;
}

function extractApplyLink(sections, text) {
  // 1. the "Link : ..." line of the template
  const linkText = sectionText(sections, "link");
  const direct = linkText.match(/https?:\/\/[^\s<>"')\]]+/i);
  if (direct) {
    return direct[0].replace(/[.,;:!?]+$/, "");
  }

  // 2. otherwise look at every URL in the mail
  const urls = text.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  const website = sectionText(sections, "website");
  const candidates = [];

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i].replace(/[.,;:!?]+$/, "");
    // skip the company website and VIT's own addresses
    if (website !== "" && website.indexOf(url) !== -1) {
      continue;
    }
    if (/vit\.ac\.in|vitstudent|vittbi/i.test(url)) {
      continue;
    }
    // skip footer links (privacy pages, social media) and meeting links
    if (/privacy|unsubscribe|terms|policy|linkedin|facebook|instagram|twitter|youtube|webex|zoom\.us|teams\.microsoft|meet\.google/i.test(url)) {
      continue;
    }
    candidates.push(url);
  }

  // prefer links that look like registration forms
  for (let j = 0; j < candidates.length; j++) {
    if (/forms\.gle|docs\.google\.com\/forms|bit\.ly|forms\.office|apply|register/i.test(candidates[j])) {
      return candidates[j];
    }
  }
  if (candidates.length > 0) {
    return candidates[0];
  }
  return "";
}

// ---------- main function ----------

// Reads one mail with rules only (no AI).
// category: the value stored by the filter (internship, placement, test, result)
// Returns { fields, cleanText }. A field that was not found is "" or null or [].
function extractWithRules(subject, rawText, category, mailDate) {
  const text = cleanMailText(rawText);
  let lines = [];
  if (text !== "") {
    lines = text.split("\n");
  }
  const sections = getSections(lines);
  const kind = getKind(category);

  const eligibilityText = sectionText(sections, "eligibility criteria");
  const branchText = sectionText(sections, "eligible branches");

  const fields = {
    type: getType(category, cleanSubjectText(subject), sections),
    kind: kind,
    company: extractCompany(sections, subject),
    role: "",
    ctc: "",
    stipend: "",
    location: extractLocation(kind, subject, sections, mailDate),
    deadline: null,
    eventDate: extractEventDate(kind, subject, sections, text, mailDate),
    eligibility: {
      minCgpa: null,
      maxBacklogs: null,
      branches: [],
      batches: extractBatches(subject, text),
    },
    applyLink: "",
  };

  // Registration mails carry the full template. Test and result mails do not.
  if (kind === "registration" || kind === "info") {
    fields.role = extractRole(sections, subject);
    fields.ctc = extractCtc(sections);
    fields.stipend = extractStipend(sections);
    fields.deadline = extractDeadline(sections, text, mailDate);
    fields.applyLink = extractApplyLink(sections, text);
    fields.eligibility.minCgpa = extractMinCgpa(eligibilityText);
    fields.eligibility.maxBacklogs = extractMaxBacklogs(eligibilityText);
    fields.eligibility.branches = extractBranches(branchText);
  }

  return { fields: fields, cleanText: text };
}

export { extractWithRules, cleanSubjectText, parseDateText };
