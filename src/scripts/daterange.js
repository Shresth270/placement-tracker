import mongoose from "mongoose";
import { connectDB } from "../config/db.js";

async function run() {
  try {
    await connectDB();

    var collection = mongoose.connection.db.collection("rawmails");
    var mails = await collection.find({}).toArray();

    var oldest = null;
    var newest = null;
    var perMonth = {};
    var missing = 0;

    for (var i = 0; i < mails.length; i++) {
      var d = mails[i].date;

      if (!d) {
        missing = missing + 1;
        continue;
      }

      var dateObj = new Date(d);

      if (oldest === null || dateObj < oldest) {
        oldest = dateObj;
      }
      if (newest === null || dateObj > newest) {
        newest = dateObj;
      }

      var key = dateObj.getFullYear() + "-" + String(dateObj.getMonth() + 1).padStart(2, "0");
      if (perMonth[key] === undefined) {
        perMonth[key] = 0;
      }
      perMonth[key] = perMonth[key] + 1;
    }

    console.log("Total mails:", mails.length);
    console.log("Mails with no date:", missing);
    console.log("Oldest mail:", oldest);
    console.log("Newest mail:", newest);
    console.log("Mails per month:", perMonth);

    process.exit(0);
  } catch (err) {
    console.log("dateRange failed:", err.message);
    process.exit(1);
  }
}

run();