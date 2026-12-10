// templateParser.js
// CDC registration mails follow a fixed template: a label on its own line,
// then the value on the next line(s). This splits a cleaned mail into label -> value.

var LABELS = {
  'name of the company': 'company',
  'category': 'category',
  'date of visit': 'dateOfVisit',
  'eligible branches': 'branches',
  'eligibility criteria': 'eligibility',
  'ctc': 'ctc',
  'stipend': 'stipend',
  'last date for registration': 'lastDate',
  'website': 'website'
};

// How many lines after a label belong to its value
var MAX_LINES = {
  company: 1,
  category: 1,
  dateOfVisit: 4,
  branches: 8,
  eligibility: 8,
  ctc: 8,
  stipend: 1,
  lastDate: 1,
  website: 1
};

function normalizeLabel(line) {
  return line.toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
}

// Input: cleaned text (one non-empty line per row). Output: object like { company: 'Marvell', ... }
export function splitTemplate(cleanText) {
  var lines = String(cleanText || '').split('\n');
  var result = {};
  var currentKey = null;
  var linesTaken = 0;

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var labelKey = LABELS[normalizeLabel(line)];

    if (labelKey) {
      currentKey = labelKey;
      linesTaken = 0;
      continue;
    }

    if (currentKey !== null) {
      if (linesTaken < MAX_LINES[currentKey]) {
        if (result[currentKey]) {
          result[currentKey] = result[currentKey] + '\n' + line;
        } else {
          result[currentKey] = line;
        }
        linesTaken++;
      } else {
        currentKey = null;
      }
    }
  }

  return result;
}
