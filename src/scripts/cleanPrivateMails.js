import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import RawMail from '../models/RawMail.js';
import { isPrivateMail } from '../utils/mailFilter.js';

async function run() {
  try {
    await connectDB();

    const mails = await RawMail.find({}).select('subject');
    let cleaned = 0;

    for (let i = 0; i < mails.length; i++) {
      const mail = mails[i];

      if (isPrivateMail(mail.subject)) {
        await RawMail.updateOne(
          { _id: mail._id },
          {
            $set: {
              extractionStatus: 'ignored',
              category: 'private',
              ignoreReason: 'OTP or security alert mail',
              textBody: '',
              htmlBody: '',
            },
          }
        );
        cleaned = cleaned + 1;
      }
    }

    console.log('Total mails checked:', mails.length);
    console.log('Private mails cleaned:', cleaned);

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.log('cleanPrivateMails failed:', err.message);
    process.exit(1);
  }
}

run();