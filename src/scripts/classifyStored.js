import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import RawMail from '../models/RawMail.js';
import { classifySubject } from '../utils/mailFilter.js';

async function run() {
  try {
    await connectDB();

    const mails = await RawMail.find({}).select('subject extractionStatus');
    const counts = {};
    const relevantLines = [];

    for (let i = 0; i < mails.length; i++) {
      const mail = mails[i];
      const category = classifySubject(mail.subject);

      if (counts[category] === undefined) {
        counts[category] = 0;
      }
      counts[category] = counts[category] + 1;

      // private mails were already cleaned by npm run clean
      if (category === 'private') {
        continue;
      }
      // never touch mails that were already extracted
      if (mail.extractionStatus === 'extracted' || mail.extractionStatus === 'needs_review') {
        continue;
      }

      let status = 'new';
      let reason = '';
      if (category === 'other') {
        status = 'ignored';
        reason = 'Not a placement or internship mail';
      } else {
        relevantLines.push(category + ' | ' + mail.subject);
      }

      await RawMail.updateOne(
        { _id: mail._id },
        { $set: { category: category, extractionStatus: status, ignoreReason: reason } }
      );
    }

    console.log('Category counts:', counts);
    console.log('Mails kept for extraction:');
    for (let j = 0; j < relevantLines.length; j++) {
      console.log((j + 1) + ' | ' + relevantLines[j]);
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.log('classifyStored failed:', err.message);
    process.exit(1);
  }
}

run();