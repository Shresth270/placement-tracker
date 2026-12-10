// testExtract.js
// Runs the rule extractor on a samples.txt file (made by npm run browse) - no database needed.
// Usage: node src/scripts/testExtract.js samples.txt

import fs from 'fs';
import { extractFields } from '../services/ruleExtractor.js';
import { formatIST } from '../utils/dateParser.js';

var file = process.argv[2] || 'samples.txt';
var raw = fs.readFileSync(file, 'utf8');
var parts = raw.split(/^===== MAIL (\d+) \| (\w+) =====\n/m);

function short(value, max) {
  var s = String(value === null || value === undefined ? '-' : value);
  if (s.length > max) {
    s = s.slice(0, max - 1) + '~';
  }
  return s;
}

var count = 0;
for (var i = 1; i < parts.length; i += 3) {
  var number = parts[i];
  var body = parts[i + 2];

  var subjectMatch = body.match(/^SUBJECT: (.*)$/m);
  var dateMatch = body.match(/^DATE: (.*)$/m);
  var splitAt = body.indexOf('\n\n');
  var textBody = body.slice(splitAt + 2);

  var mail = {
    subject: subjectMatch ? subjectMatch[1] : '',
    date: dateMatch ? new Date(dateMatch[1]) : new Date(),
    textBody: textBody
  };

  var r = extractFields(mail);
  count++;

  if (r.ignore) {
    console.log('#' + number + ' IGNORED: ' + r.ignoreReason + ' | ' + short(mail.subject, 50));
    continue;
  }

  console.log(
    '#' + number + ' ' + r.kind + ' | ' + short(r.company, 22) + ' | role=' + short(r.role, 28) +
    ' | deadline=' + formatIST(r.deadline) + ' | event=' + formatIST(r.eventDate) +
    ' | cgpa=' + r.minCgpa + ' arrears=' + r.maxBacklogs + ' | br=' + r.branches.join('/') +
    ' | batch=' + r.batches.join(',') + ' | stip=' + r.stipend + ' ctc=' + r.ctc +
    ' | loc=' + short(r.location, 30) + ' | link=' + short(r.applyLink, 28) +
    ' | type=' + r.type + ' | missing=' + r.missing.join(',')
  );
}
console.log('Total mails: ' + count);
