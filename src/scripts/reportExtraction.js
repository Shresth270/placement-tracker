import mongoose from 'mongoose';
import fs from 'fs';
import { connectDB } from '../config/db.js';
import RawMail from '../models/RawMail.js';
import Opportunity from '../models/Opportunity.js';

// Writes extraction-report.txt: every Opportunity with ALL its fields next to the
// subject of the mail it came from, so each field can be checked by hand (Phase 3d).
// Usage: npm run report

// Shows a date in India time, e.g. "30-11-2026 10:00 IST", or "-" if empty
function showDate(d) {
  if (!d) {
    return '-';
  }
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const hour = String(ist.getUTCHours()).padStart(2, '0');
  const minute = String(ist.getUTCMinutes()).padStart(2, '0');
  return day + '-' + month + '-' + ist.getUTCFullYear() + ' ' + hour + ':' + minute + ' IST';
}

function showText(value) {
  if (value === null || value === undefined || value === '') {
    return '-';
  }
  return String(value);
}

async function main() {
  try {
    await connectDB();

    const opps = await Opportunity.find({}).sort({ createdAt: 1 });
    const lines = [];
    const counts = { published: 0, review: 0, rejected: 0, expired: 0 };
    const missing = { company: 0, role: 0, deadline: 0, applyLink: 0, minCgpa: 0 };
    let registrations = 0;

    for (let i = 0; i < opps.length; i++) {
      const o = opps[i];
      const mail = await RawMail.findById(o.rawMail).select('subject date');

      let subject = '(mail not found)';
      let mailDate = null;
      if (mail) {
        subject = mail.subject;
        mailDate = mail.date;
      }

      if (counts[o.status] !== undefined) {
        counts[o.status] = counts[o.status] + 1;
      }

      // count missing fields only for registration mails (they should have them all)
      if (o.kind === 'registration') {
        registrations = registrations + 1;
        if (!o.company) { missing.company = missing.company + 1; }
        if (!o.role) { missing.role = missing.role + 1; }
        if (!o.deadline) { missing.deadline = missing.deadline + 1; }
        if (!o.applyLink) { missing.applyLink = missing.applyLink + 1; }
        if (o.eligibility.minCgpa === null || o.eligibility.minCgpa === undefined) {
          missing.minCgpa = missing.minCgpa + 1;
        }
      }

      lines.push('===== ' + (i + 1) + ' | ' + o.kind + ' | ' + o.status + ' | confidence ' + o.confidence + ' | ' + o.extractionMethod + ' =====');
      lines.push('MAIL SUBJECT : ' + subject);
      lines.push('MAIL DATE    : ' + showDate(mailDate));
      lines.push('type         : ' + showText(o.type));
      lines.push('company      : ' + showText(o.company) + '   (key: ' + showText(o.relatedKey) + ')');
      lines.push('role         : ' + showText(o.role));
      lines.push('deadline     : ' + showDate(o.deadline));
      lines.push('eventDate    : ' + showDate(o.eventDate));
      lines.push('location     : ' + showText(o.location));
      lines.push('ctc          : ' + showText(o.ctc));
      lines.push('stipend      : ' + showText(o.stipend));
      lines.push('minCgpa      : ' + showText(o.eligibility.minCgpa));
      lines.push('maxBacklogs  : ' + showText(o.eligibility.maxBacklogs));
      lines.push('branches     : ' + showText(o.eligibility.branches.join(', ')));
      lines.push('batches      : ' + showText(o.eligibility.batches.join(', ')));
      lines.push('applyLink    : ' + showText(o.applyLink));
      lines.push('');
    }

    // summary at the top of the file
    const summary = [];
    summary.push('EXTRACTION REPORT');
    summary.push('Opportunities: ' + opps.length);
    summary.push('By status: ' + JSON.stringify(counts));
    summary.push('Registration mails: ' + registrations + ', missing fields among them: ' + JSON.stringify(missing));
    summary.push('');

    const pending = await RawMail.countDocuments({ extractionStatus: 'new' });
    const failed = await RawMail.countDocuments({ extractionStatus: 'failed' });
    summary.push('Mails still waiting (new): ' + pending + ', failed: ' + failed);
    summary.push('');

    fs.writeFileSync('extraction-report.txt', summary.concat(lines).join('\n'));

    console.log(summary.join('\n'));
    console.log('Wrote extraction-report.txt');

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.log('report failed:', err.message);
    process.exit(1);
  }
}

main();
