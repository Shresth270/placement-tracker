// textCleaner.js
// Cleans raw mail text and subjects so the extractors see plain, tidy lines.

// Invisible characters that sneak into subjects like "202<zero-width>8 Batch"
var ZERO_WIDTH = /[\u200B\u200C\u200D\u2060\uFEFF\u00AD]/g;

// A line starting with one of these words marks the start of the footer
var FOOTER_START = /^\W*(warm regards|best regards|mandatory note|disclaimer|dr\.?\s*v\.?\s*samuel|dr\.?\s*samuel)/i;

// Words the CDC puts in front of a subject (Re:, Update:, Urgent: ...)
var SUBJECT_PREFIX = /^(re|fwd|fw|reg|urgent|update|updated|reminder|ads|shortlist|eligibility criteria|congratulations|kind attention|slot\s*\d+)\b[\s!:|\-–]*/i;

export function cleanSubject(subject) {
  var s = String(subject || '');
  s = s.replace(ZERO_WIDTH, '');
  s = s.replace(/\s+/g, ' ');
  return s.trim();
}

// Removes "Re:", "Fwd:", "Urgent :", "Update :", "Congratulations!!" ... from the front
export function removeSubjectPrefixes(subject) {
  var s = cleanSubject(subject);
  var changed = true;
  while (changed) {
    changed = false;
    var next = s.replace(SUBJECT_PREFIX, '');
    if (next !== s) {
      s = next.trim();
      changed = true;
    }
  }
  return s;
}

export function cleanMailText(rawText) {
  var text = String(rawText || '');
  text = text.replace(ZERO_WIDTH, '');
  text = text.replace(/\r\n/g, '\n');
  text = text.replace(/\u00A0/g, ' ');

  var lines = text.split('\n');

  // "Re:" mails: the useful details are inside the quoted original (lines starting with >).
  // If there are enough quoted lines, keep only those and remove the > markers.
  var quoted = [];
  for (var i = 0; i < lines.length; i++) {
    if (/^\s*>/.test(lines[i])) {
      quoted.push(lines[i].replace(/^(\s*>)+\s?/, ''));
    }
  }
  if (quoted.length > 5) {
    lines = quoted;
  }

  var kept = [];
  for (var j = 0; j < lines.length; j++) {
    var line = lines[j];

    // Stop at the footer (regards, signature, disclaimer)
    if (FOOTER_START.test(line) || /^--\s*$/.test(line)) {
      break;
    }

    line = line.replace(/\*/g, '');          // bold markers
    line = line.replace(/Ø/g, ' ');          // Word bullet
    line = line.replace(/•/g, ' ');
    line = line.replace(/^\s*[-–]\s+/, '');   // "- item" bullets
    line = line.replace(/\s+/g, ' ').trim();

    if (line !== '') {
      kept.push(line);
    }
  }

  return kept.join('\n');
}

