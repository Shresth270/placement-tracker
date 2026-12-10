// dateParser.js
// Finds a date in a piece of text using chrono-node and returns a real Date.
// VIT mails are written in Indian time (IST = UTC+5:30) but Render runs in UTC,
// so we read the day, month, hour and minute ourselves and build the UTC time by hand.

import * as chrono from 'chrono-node';

var IST_OFFSET_MINUTES = 330;

// Makes the text easier for chrono to understand
function normalizeForChrono(text) {
  var s = String(text || '');
  s = s.replace(/(\d{1,2})\.(\d{2})\s*(am|pm)/gi, '$1:$2 $3');          // 6.00 pm -> 6:00 pm
  s = s.replace(/(\d{1,2})\.(\d{1,2})\.(\d{4})/g, '$1-$2-$3');          // 27.09.2026 -> 27-09-2026
  // "(06:00 pm)" or "(25-09-2026)" -> remove the brackets so chrono joins date and time
  s = s.replace(/\(\s*([^()]*?(?:\d{1,2}:\d{2}\s*(?:am|pm)|\d\s*(?:am|pm)|\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4})[^()]*?)\s*\)/gi, ' $1 ');
  s = s.replace(/\bby\b/gi, ' ');
  s = s.replace(/\bonwards\b/gi, ' ');
  s = s.replace(/\s+/g, ' ');
  return s;
}

// Returns null if no date is found, otherwise:
// { date: Date, matched: 'text chrono used', rest: 'text after the date' }
// defaultHour/defaultMinute are used when the text has a date but no time.
export function findDateIST(text, referenceDate, defaultHour, defaultMinute) {
  var normalized = normalizeForChrono(text);
  if (normalized.trim() === '') {
    return null;
  }

  var reference = referenceDate ? new Date(referenceDate) : new Date();
  var results = chrono.en.GB.parse(normalized, reference, { forwardDate: true });
  if (results.length === 0) {
    return null;
  }

  var found = results[0];
  var year = found.start.get('year');
  var month = found.start.get('month');
  var day = found.start.get('day');
  if (!year || !month || !day) {
    return null;
  }

  var hour = defaultHour;
  var minute = defaultMinute;
  if (found.start.isCertain('hour')) {
    hour = found.start.get('hour');
    minute = found.start.get('minute');
    if (minute === null || minute === undefined) {
      minute = 0;
    }
  }

  var utcMillis = Date.UTC(year, month - 1, day, hour, minute) - IST_OFFSET_MINUTES * 60 * 1000;
  var endIndex = found.index + found.text.length;

  return {
    date: new Date(utcMillis),
    hasTime: found.start.isCertain('hour'),
    matched: found.text,
    rest: normalized.slice(endIndex)
  };
}

// Shows a Date in IST as "2026-11-22 18:00" (used by the test script)
export function formatIST(date) {
  if (!date) {
    return '-';
  }
  var shifted = new Date(new Date(date).getTime() + IST_OFFSET_MINUTES * 60 * 1000);
  return shifted.toISOString().slice(0, 16).replace('T', ' ');
}
