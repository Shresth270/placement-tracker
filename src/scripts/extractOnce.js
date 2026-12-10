import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import RawMail from '../models/RawMail.js';
import Opportunity from '../models/Opportunity.js';
import extractPendingMails from '../services/extraction.service.js';
import { classifySubject } from '../utils/mailFilter.js';

// Usage:
//   npm run extract              extracts mails that are still "new"
//   npm run extract -- --redo    deletes all Opportunities, classifies every mail again
//                                and extracts everything again (use it after you change the rules)
async function main() {
  try {
    await connectDB();

    const redo = process.argv.indexOf('--redo') !== -1;

    if (redo === true) {
      // 1. delete every Opportunity (they are all rebuilt below)
      const deleted = await Opportunity.deleteMany({});

      // 2. classify every non-private mail again with the CURRENT filter rules,
      //    so a change in mailFilter.js is applied to old mails too
      const mails = await RawMail.find({ category: { $ne: 'private' } }).select('subject');
      let kept = 0;

      for (let i = 0; i < mails.length; i++) {
        const category = classifySubject(mails[i].subject);
        let status = 'new';
        let reason = '';

        if (category === 'private') {
          // newly recognised private mail: keep it out and wipe its content
          await RawMail.updateOne(
            { _id: mails[i]._id },
            { $set: { category: 'private', extractionStatus: 'ignored', ignoreReason: 'OTP or security alert mail', textBody: '', htmlBody: '' } }
          );
          continue;
        }
        if (category === 'other') {
          status = 'ignored';
          reason = 'Not a placement or internship mail';
        } else {
          kept = kept + 1;
        }

        await RawMail.updateOne(
          { _id: mails[i]._id },
          { $set: { category: category, extractionStatus: status, ignoreReason: reason, extractionError: '' } }
        );
      }
      console.log('Redo: deleted ' + deleted.deletedCount + ' opportunities, ' + kept + ' mails will be extracted again');
    }

    const waiting = await RawMail.countDocuments({ extractionStatus: 'new' });
    console.log('Mails to extract: ' + waiting + ' (about 1 second each, do not stop it)');

    // prints one line per mail, so you can see it is still working
    function showProgress(number, total, subject) {
      console.log('  ' + number + '/' + total + '  ' + String(subject || '').slice(0, 80));
    }

    // one run handles 50 mails, so keep going until nothing is left
    let rounds = 0;
    let pending = 1;
    while (pending > 0 && rounds < 20) {
      const stats = await extractPendingMails(showProgress);
      console.log('Round ' + (rounds + 1) + ':', stats);
      pending = stats.pending;
      rounds = rounds + 1;
    }

    // print what was saved, so you can check it by eye
    const opps = await Opportunity.find({}).sort({ createdAt: 1 });
    console.log('Opportunities in database: ' + opps.length);
    for (let j = 0; j < opps.length; j++) {
      const o = opps[j];
      console.log(
        (j + 1) + ' | ' + o.kind + ' | ' + o.type + ' | ' + o.company + ' | role: ' + o.role +
        ' | deadline: ' + (o.deadline ? o.deadline.toISOString() : '-') +
        ' | confidence: ' + o.confidence + ' | ' + o.extractionMethod + ' | ' + o.status
      );
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.log('extractOnce failed:', err.message);
    process.exit(1);
  }
}

main();
