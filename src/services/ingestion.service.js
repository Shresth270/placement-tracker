import crypto from "crypto";
import imapflow from "imapflow";
import mailparser from "mailparser";
import { classifySubject } from "../utils/mailFilter.js";
import RawMail from "../models/RawMail.js";
import { env } from "../config/env.js";

// Take the two things we need out of the packages
const ImapFlow = imapflow.ImapFlow;
const simpleParser = mailparser.simpleParser;

// Flag so two ingestion runs never overlap
let isRunning = false;

// Message-ID looks like "<abc123@mail.gmail.com>".
// This function removes the < > and makes it lowercase,
// so the same ID always looks identical.
function cleanMessageId(id) {
  let result = id.trim().toLowerCase();
  if (result.startsWith("<")) {
    result = result.slice(1);
  }
  if (result.endsWith(">")) {
    result = result.slice(0, result.length - 1);
  }
  return result;
}

// Some mails have no Message-ID. We build our own ID from
// sender + date + subject using a hash.
function makeFallbackId(parsed) {
  let fromText = "";
  if (parsed.from) {
    fromText = parsed.from.text;
  }

  let dateText = "";
  if (parsed.date) {
    dateText = parsed.date.toISOString();
  }

  let subject = "";
  if (parsed.subject) {
    subject = parsed.subject;
  }

  const combined = fromText + "|" + dateText + "|" + subject;
  const hash = crypto.createHash("sha1").update(combined).digest("hex");
  return "fallback-" + hash;
}

// Downloads ONE mail, parses it, and saves it if it is new.
async function saveOneMail(client, uid, stats) {
  try {
    // Download the full raw mail
    const message = await client.fetchOne(uid, { source: true }, { uid: true });

    // Convert the raw mail into a readable object
    const parsed = await simpleParser(message.source);

    // Decide the unique ID for this mail
    let messageId;
    if (parsed.messageId) {
      messageId = cleanMessageId(parsed.messageId);
    } else {
      messageId = makeFallbackId(parsed);
    }

    // Safety check: is it already in the database?
    const already = await RawMail.findOne({ messageId: messageId });
    if (already) {
      stats.duplicates = stats.duplicates + 1;
      return;
    }

    // Sender name and address
    let fromName = "";
    let fromAddress = "";
    if (parsed.from && parsed.from.value && parsed.from.value.length > 0) {
      fromName = parsed.from.value[0].name;
      fromAddress = parsed.from.value[0].address;
    }

    // List of receiver addresses
    const toList = [];
    if (parsed.to && parsed.to.value) {
      for (let i = 0; i < parsed.to.value.length; i++) {
        toList.push(parsed.to.value[i].address);
      }
    }

    // List of attachment details (we store only info, not the file)
    const attachmentList = [];
    if (parsed.attachments) {
      for (let i = 0; i < parsed.attachments.length; i++) {
        const a = parsed.attachments[i];
        attachmentList.push({
          filename: a.filename,
          contentType: a.contentType,
          size: a.size,
        });
      }
    }

    // Mail date, or today's date if the mail has none
    let mailDate = new Date();
    if (parsed.date) {
      mailDate = parsed.date;
    }

    // Plain text and HTML bodies (may be missing)
    let textBody = "";
    if (parsed.text) {
      textBody = parsed.text;
    }
    let htmlBody = "";
    if (parsed.html) {
      htmlBody = parsed.html;
    }

    // Decide the category from the subject
    let category = classifySubject(parsed.subject);
    let extractionStatus = "new";
    let ignoreReason = "";

    if (category === "private") {
      // OTP or security alert: do not keep the content
      extractionStatus = "ignored";
      ignoreReason = "OTP or security alert mail";
      textBody = "";
      htmlBody = "";
    } else if (category === "other") {
      extractionStatus = "ignored";
      ignoreReason = "Not a placement or internship mail";
    }
    // Build the document and save it
    const doc = {
      messageId: messageId,
      imapUid: uid,
      from: { name: fromName, address: fromAddress },
      to: toList,
      subject: parsed.subject,
      date: mailDate,
      textBody: textBody,
      htmlBody: htmlBody,
      attachments: attachmentList,
      extractionStatus: extractionStatus,
      category: category,
      ignoreReason: ignoreReason,
    };

    await RawMail.create(doc);
    stats.inserted = stats.inserted + 1;
  } catch (err) {
    stats.failed = stats.failed + 1;
    console.error("[ingest] failed on uid " + uid + ": " + err.message);
  }
}

// Main function: connect to the mailbox and save all new mails.
async function ingestMails() {
  // If a run is already going, do nothing
  if (isRunning === true) {
    return { skipped: true };
  }
  isRunning = true;

  // Counters so we can see what happened
  const stats = {
    found: 0,
    alreadyKnown: 0,
    inserted: 0,
    duplicates: 0,
    failed: 0,
  };

  // Create the connection object (not connected yet)
  const client = new ImapFlow({
    host: env.IMAP_HOST,
    port: env.IMAP_PORT,
    secure: true,
    auth: {
      user: env.IMAP_USER,
      pass: env.IMAP_PASS,
    },
    logger: false,
  });

  // Without this, a network error would crash the whole server
  client.on("error", function (err) {
    console.error("[ingest] IMAP error: " + err.message);
  });

  try {
    await client.connect();

    // Open the mailbox (INBOX). Must release the lock when done.
    const lock = await client.getMailboxLock(env.IMAP_MAILBOX);

    try {
      // Compute the date from which we search (today minus N days)
      const since = new Date();
      since.setDate(since.getDate() - env.INGEST_SINCE_DAYS);

      // Get the UIDs (unique numbers) of mails since that date
      const uids = await client.search({ since: since }, { uid: true });

      if (uids && uids.length > 0) {
        stats.found = uids.length;

        // Pass 1: download only the small header info (cheap)
        const headers = await client.fetchAll(
          uids,
          { envelope: true },
          { uid: true },
        );

        // Pass 2: for each mail, skip it if known, else download and save
        for (let i = 0; i < headers.length; i++) {
          const header = headers[i];

          let messageId = null;
          if (header.envelope && header.envelope.messageId) {
            messageId = cleanMessageId(header.envelope.messageId);
          }

          if (messageId !== null) {
            const existing = await RawMail.findOne({ messageId: messageId });
            if (existing) {
              stats.alreadyKnown = stats.alreadyKnown + 1;
              continue; // skip to the next mail
            }
          }

          await saveOneMail(client, header.uid, stats);
        }
      }
    } finally {
      // Always runs, even if an error happened above
      lock.release();
    }
  } catch (err) {
    console.error("[ingest] run failed:", err);
    console.error("[ingest] server said:", err.responseText);
  } finally {
    // Always log out and unlock, even after errors
    try {
      await client.logout();
    } catch (err) {
      // ignore logout errors
    }
    isRunning = false;
  }

  return stats;
}

export default ingestMails;
