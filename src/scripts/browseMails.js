import mongoose from "mongoose";
import fs from "fs";
import { connectDB } from "../config/db.js";
import { classifySubject } from "../utils/mailFilter.js";

async function run() {
  try {
    await connectDB();

    var collection = mongoose.connection.db.collection("rawmails");
    var mails = await collection.find({}).sort({ _id: 1 }).toArray();

    console.log("Total mails:", mails.length);

    var counts = {};
    var lines = [];
    var samples = [];

    for (var i = 0; i < mails.length; i++) {
      var category = classifySubject(mails[i].subject);

      if (counts[category] === undefined) {
        counts[category] = 0;
      }
      counts[category] = counts[category] + 1;

      lines.push((i + 1) + " | " + category + " | " + mails[i].subject);

      // only real placement/internship mails go into the samples
      if (category !== "private" && category !== "other") {
        var body = mails[i].textBody || mails[i].htmlBody || "";
        body = String(body).substring(0, 3500);

        var fromText = "";
        if (mails[i].from && mails[i].from.address) {
          fromText = mails[i].from.address;
        }

        samples.push(
          "===== MAIL " + (i + 1) + " | " + category + " =====\n" +
          "SUBJECT: " + mails[i].subject + "\n" +
          "FROM: " + fromText + "\n" +
          "DATE: " + mails[i].date + "\n\n" +
          body
        );
      }
    }

    console.log("Category counts:", counts);
    fs.writeFileSync("subjects.txt", lines.join("\n"));
    console.log("Wrote subjects.txt");
    fs.writeFileSync("samples.txt", samples.join("\n\n"));
    console.log("Wrote samples.txt (" + samples.length + " mails)");

    process.exit(0);
  } catch (err) {
    console.log("browseMails failed:", err.message);
    process.exit(1);
  }
}

run();