// Unit tests for the mail filter and the extraction rules.
// They use real subjects from the 24bit list and need no database, no internet and no AI key.
// Run with: npm test

import test from "node:test";
import assert from "node:assert";
import { classifySubject } from "../src/utils/mailFilter.js";
import { extractWithRules } from "../src/utils/fieldExtractors.js";
import { buildExtraction, makeRelatedKey } from "../src/services/extraction.service.js";

// ---------- helpers ----------

// "2026-08-04 22:37" (India time) -> Date
function ist(text) {
  const parts = text.split(/[- :]/);
  const asUtc = Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), Number(parts[3]), Number(parts[4]));
  return new Date(asUtc - 330 * 60 * 1000);
}

// Date -> "2026-08-05 11:00" (India time), or "-" if empty
function showIst(date) {
  if (!date) {
    return "-";
  }
  const shifted = new Date(date.getTime() + 330 * 60 * 1000);
  return shifted.toISOString().slice(0, 16).replace("T", " ");
}

// ---------- 1. the filter ----------

const FILTER_CASES = [
  ["Winter Semester 2026-27 - Course Modify OTP", "private"],
  ["Security alert", "private"],
  ["Final year students: SAP Project Registration on VTOP", "other"],
  ["Fwd: DroneThon 2026: registrations open till 15 Dec", "other"],
  ["Blood Donation Camp Registration – In Memory of (Late) Smt. Rajeswari Viswanathan | 14 December 2026", "other"],
  ["Win Paid Internships & Certificates: Godrej Hackathon @ graVITas’2026 (Register Now!)", "other"],
  ["Weekly Coding Challenge - Identifying the Top Coders for Placements", "other"],
  ["NPTEL Newsletter: November 2026: Vol 8: Week 4!", "other"],
  ["Marvell Summer Internship Registration- 202​8 Batch", "internship"],
  ["Re: Cummins - 2028- Internship", "internship"],
  ["Futures First Online test is scheduled on 25-11-2026 by 2:30 pm @ PRP 717", "test"],
  ["KLA Next round of selection process is scheduled on 07th December 2026 at 8:30 am - (KLA) Chennai office", "test"],
  ["American Express - VIT || Pre-Placement Talk - 20th August,2026 | 05:00 PM to 06:00 PM", "test"],
  ["Congratulations!! Futures First Summer Internship Selection List - 2028 Batch.", "result"],
  ["Update : Kind Attention!! Motorq Test shortlisted candidates!!", "result"],
];

test("filter puts every mail in the right category", function () {
  for (let i = 0; i < FILTER_CASES.length; i++) {
    const subject = FILTER_CASES[i][0];
    const expected = FILTER_CASES[i][1];
    assert.strictEqual(classifySubject(subject), expected, subject);
  }
});

// ---------- 2. test and interview mails: company, date and time, venue ----------

// [subject, mail received (IST), company, event time (IST), venue]
const TEST_CASES = [
  ["Futures First Online test is scheduled on 25-11-2026 by 2:30 pm @ PRP 717", "2026-11-24 16:56", "Futures First", "2026-11-25 14:30", "PRP 717"],
  ["Update : Motorq online test is scheduled on 05th August 2026 by 11.00 am - Virtual @Own Location", "2026-08-04 22:37", "Motorq", "2026-08-05 11:00", "Virtual @Own Location"],
  ["Reminder: UPL PPT & Online test is scheduled on 5th October by 3.30 pm @ Anna auditorium", "2026-10-05 14:19", "UPL", "2026-10-05 15:30", "Anna auditorium"],
  ["Phonepe next round of selection process is scheduled on 20th August 2026 at SJT 717 by 8.30 am", "2026-08-19 21:15", "Phonepe", "2026-08-20 08:30", "SJT 717"],
  ["KLA Next round of selection process is scheduled on 07th December 2026 at 8:30 am - (KLA) Chennai office", "2026-12-01 10:38", "KLA", "2026-12-07 08:30", "Chennai office"],
  ["Cisco next round of selection process is scheduled on 18-08-2026 by 8:30am @SJT 717 CDC Office Vellore by 8:30 am", "2026-08-13 10:17", "Cisco", "2026-08-18 08:30", "SJT 717 CDC Office Vellore"],
  ["Fidelity PPT & Online test is scheduled on 21-09-2026 by 09:00 am @ Anna auditorium", "2026-09-19 11:39", "Fidelity", "2026-09-21 09:00", "Anna auditorium"],
  ["Phonepe pre placement talk and online test is scheduled on 19th August 2026 by 3.30 pm at Dr. Channa Reddy auditorium", "2026-08-17 15:14", "Phonepe", "2026-08-19 15:30", "Dr. Channa Reddy auditorium"],
];

test("test mails: company, event time in IST and venue", function () {
  for (let i = 0; i < TEST_CASES.length; i++) {
    const c = TEST_CASES[i];
    const result = extractWithRules(c[0], "", "test", ist(c[1]));
    const f = result.fields;
    assert.strictEqual(f.kind, "test", c[0]);
    assert.strictEqual(f.company, c[2], "company of: " + c[0]);
    assert.strictEqual(showIst(f.eventDate), c[3], "event time of: " + c[0]);
    assert.strictEqual(f.location, c[4], "venue of: " + c[0]);
  }
});

// ---------- 3. company names from subjects (prefixes must be removed) ----------

// [subject, category, expected company, expected relatedKey]
const COMPANY_CASES = [
  ["Congratulations !! Microsoft Summer Internship Selection list 2028 Batch !!", "result", "Microsoft", "microsoft"],
  ["Update : Congratulations!! Optum Summer Internship Selection List 2028 Batch", "result", "Optum", "optum"],
  ["Congratulations !! Marvell (M-STEM Scholar) Summer Internship Selection list 2028 Batch !!", "result", "Marvell", "marvell"],
  ["Shortlist : Motorq next round of selection process is scheduled on 10th August 2026 by 3.00 pm - Pearl Research Park (PRP 717) @ VIT Vellore campus", "result", "Motorq", "motorq"],
  ["Urgent : Amazon Summer Internship Registration- 2028 Batch!", "internship", "Amazon", "amazon"],
  ["American Express - VIT || Internship - Applications Lines - Deadline : Friday, 21st Aug, 2:00pm", "internship", "American Express", "american express"],
  ["PhonePe Limited Summer internship Registration 2028 Batch", "internship", "PhonePe Limited", "phonepe"],
  ["Fwd: Internship Opportunity at XIBOTIX Pvt Ltd", "internship", "XIBOTIX Pvt Ltd", "xibotix"],
];

test("company names come out clean and repeat mails share one key", function () {
  for (let i = 0; i < COMPANY_CASES.length; i++) {
    const c = COMPANY_CASES[i];
    const f = extractWithRules(c[0], "", c[1], ist("2026-09-01 10:00")).fields;
    assert.strictEqual(f.company, c[2], "company of: " + c[0]);
    assert.strictEqual(makeRelatedKey(f.company), c[3], "key of: " + c[0]);
  }
});

// ---------- 4. a full CDC registration mail (the real Marvell mail, shortened) ----------

const MARVELL_SUBJECT = "Marvell Summer Internship Registration- 202​8 Batch";
const MARVELL_BODY = [
  "*Marvell Summer Internship Registration- 2028 Batch*",
  "",
  "*Name of the Company*",
  "",
  "Marvell",
  "",
  "*Category*",
  "",
  "*Summer Internship*",
  "",
  "*Date of Visit:                    *",
  "",
  "*PPT & Online Test : 9th December 2026 (9 AM) @ VIT Vellore campus & others",
  "in respective campus venuesInterviews : 11th December 2026 (9 AM) - VIT",
  "Vellore.*",
  "",
  "*Eligible Branches          *",
  "",
  "   - All B.Tech (CSE/IT/ECE/EEE) related branches",
  "",
  "*Eligibility Criteria          *",
  "",
  "*% in X and XII – 70% or 7.0 CGPA*",
  "*in Pursuing Degree – 70% or 7.0 CGPA*",
  "*No Standing Arrears*",
  "",
  "*CTC*",
  "",
  "Base Salary: INR 13,00,000",
  "Retirals - 78,600 INR (PF) + 31506 INR (Gratuity)",
  "",
  "*Stipend*",
  "",
  "*40000*",
  "",
  "*Last date for Registration*",
  "",
  "*30th November 2026 (10 AM)*",
  "",
  "*Website*",
  "",
  "*www.marvell.com <http://www.marvell.com/>*",
  "",
  "*Job Profile**: *Below attachment",
  "",
  "*Job Location**:* Hyderabad, Bangalore, Pune (based on the business",
  "requirement)",
  "",
  "*Registration:*",
  "",
  "Link : https://forms.gle/kJHHC9FkYXZn5YnW6",
  "",
  "*Mandatory Note:*",
  "1. Branches, eligibility and date for the selection process are tentative",
].join("\n");

test("Marvell registration mail: every template field", function () {
  const f = extractWithRules(MARVELL_SUBJECT, MARVELL_BODY, "internship", ist("2026-11-27 16:12")).fields;
  assert.strictEqual(f.type, "internship");
  assert.strictEqual(f.kind, "registration");
  assert.strictEqual(f.company, "Marvell");
  assert.strictEqual(showIst(f.deadline), "2026-11-30 10:00");
  assert.strictEqual(showIst(f.eventDate), "2026-12-09 09:00");
  assert.strictEqual(f.eligibility.minCgpa, 7);
  assert.strictEqual(f.eligibility.maxBacklogs, 0);
  assert.deepStrictEqual(f.eligibility.branches, ["CSE", "IT", "ECE", "EEE"]);
  assert.deepStrictEqual(f.eligibility.batches, [2028]);
  assert.strictEqual(f.stipend, "40000");
  assert.strictEqual(f.ctc, "INR 13,00,000");
  assert.strictEqual(f.location, "Hyderabad, Bangalore, Pune");
  assert.strictEqual(f.applyLink, "https://forms.gle/kJHHC9FkYXZn5YnW6");
  assert.strictEqual(f.role, "", "role is only in an attachment, so it must stay empty");
});

test("Marvell without AI is published with high confidence", async function () {
  const mail = { subject: MARVELL_SUBJECT, textBody: MARVELL_BODY, category: "internship", date: ist("2026-11-27 16:12") };
  const built = await buildExtraction(mail, null);
  assert.strictEqual(built.status, "published");
  assert.ok(built.confidence >= 0.85, "confidence was " + built.confidence);
  assert.strictEqual(built.method, "rules");
});

// ---------- 5. "Re:" reminder mails quote the original with ">" ----------

test("reminder mail: fields are read from the quoted original", function () {
  const body = [
    "*Kind attention!!*",
    "A gentle reminder...",
    "On Fri, Nov 20, 2026 at 3:30 PM No Reply CDC Info wrote:",
    "> *Futures first Summer Internship Registration- 2028 Batch*",
    ">  Name of the Company",
    "> *Futures first*",
    "> Eligible Branches",
    "> Ø  All B.Tech ( CSE / IT / EEE / ECE ) related branches)",
    "> Eligibility Criteria",
    "> *in Pursuing Degree – 60% or 6.0 CGPA*",
    "> *No Standing Arrears*",
  ].join("\n");
  const f = extractWithRules("Re: Futures first Summer Internship Registration- 2028 Batch", body, "internship", ist("2026-11-22 09:58")).fields;
  assert.strictEqual(f.company, "Futures first");
  assert.strictEqual(f.eligibility.minCgpa, 6);
  assert.strictEqual(f.eligibility.maxBacklogs, 0);
  assert.deepStrictEqual(f.eligibility.branches, ["CSE", "IT", "ECE", "EEE"]);
});

// ---------- 6. AI safety: invented values must be thrown away ----------

test("values the AI invents are rejected", async function () {
  const mail = {
    subject: "Fwd: Internship Opportunities at Project Samsara",
    textBody: "Project Samsara is hiring interns. Apply here: https://forms.gle/realLink123",
    category: "internship",
    date: ist("2026-12-03 17:02"),
  };
  async function inventingAi() {
    return {
      values: { company: "Google", role: "Quantum Astronaut", deadline: "2026-12-20T10:00:00+05:30", applyLink: "https://evil.example/apply" },
      error: "",
    };
  }
  const built = await buildExtraction(mail, inventingAi);
  assert.strictEqual(built.fields.company, "Project Samsara");
  assert.strictEqual(built.fields.deadline, null, "a date that is not in the mail must be rejected");
  assert.strictEqual(built.fields.role, "");
  assert.strictEqual(built.fields.applyLink, "https://forms.gle/realLink123");
  assert.strictEqual(built.status, "review");
});

test("values the AI copies from the mail are accepted, and the mail goes to review", async function () {
  // no deadline in the mail, so the AI is called; it also gets asked for the role
  const mail = {
    subject: "Fwd: Internship Opportunities at Project Samsara",
    textBody: "Project Samsara is hiring a Backend Developer Intern. Apply: https://forms.gle/realLink123",
    category: "internship",
    date: ist("2026-12-03 17:02"),
  };
  async function honestAi() {
    return { values: { role: "Backend Developer Intern" }, error: "" };
  }
  const built = await buildExtraction(mail, honestAi);
  assert.strictEqual(built.fields.role, "Backend Developer Intern");
  assert.strictEqual(built.sources.role, "llm");
  assert.strictEqual(built.method, "llm");
  assert.strictEqual(built.status, "review", "anything the AI filled must be checked by an admin");
});

// ---------- 7. privacy: selection lists never leave the server ----------

test("selection list: names are not stored and not sent to the AI", async function () {
  const mail = {
    subject: "Congratulations!! Futures First Summer Internship Selection List - 2028 Batch.",
    textBody: "Register number Name\n24BCE0001 Student One\n24BCE0002 Student Two",
    category: "result",
    date: ist("2026-11-27 19:53"),
  };
  let textSentToAi = null;
  async function spyAi(subject, text) {
    textSentToAi = text;
    return { values: {}, error: "" };
  }
  const built = await buildExtraction(mail, spyAi);
  assert.strictEqual(built.description, "", "the description must not contain the list");
  assert.strictEqual(built.fields.company, "Futures First");
  // the company is found by rules, so the AI is not called at all
  assert.strictEqual(textSentToAi, null);
});

// ---------- 8. fixes found by npm run verify on real data ----------

test("test mail with a shortlist: no register numbers or names in the description", async function () {
  const mail = {
    subject: "Futures First Online test is scheduled on 25-11-2026 by 2:30 pm @ PRP 717",
    textBody: [
      "Futures First Online test is scheduled on 25-11-2026 by 2:30 pm @ PRP 717",
      "Please find the list of shortlisted candidates.",
      "Register number Name",
      "24BCE0001 Student One",
      "24BCE0002 Student Two",
    ].join("\n"),
    category: "test",
    date: ist("2026-11-24 16:56"),
  };
  const built = await buildExtraction(mail, null);
  assert.ok(built.description.indexOf("Please find the list") !== -1, "text before the list is kept");
  assert.strictEqual(/\d{2}[A-Z]{3}\d{4}/.test(built.description), false, "no register number");
  assert.strictEqual(built.description.indexOf("Student One"), -1, "no student name");
});

test("a Pre-Placement Talk does not make an internship a placement", function () {
  const f = extractWithRules("American Express - VIT || Pre-Placement Talk - 20th August,2026 | 05:00 PM to 06:00 PM", "", "test", ist("2026-08-20 13:13")).fields;
  assert.strictEqual(f.company, "American Express");
  assert.notStrictEqual(f.type, "placement");
  assert.strictEqual(showIst(f.eventDate), "2026-08-20 17:00");
});

test("'Refer Attachment' is not a location, and a test never uses the job location as its venue", function () {
  const sail = extractWithRules("SAIL Summer Internship Registration- 2028 Batch", "Job Location: Refer Attachment\nStipend\n50,000", "internship", ist("2026-09-09 10:19")).fields;
  assert.strictEqual(sail.location, "");
  const cat = extractWithRules("Caterpillar online test is scheduled on 27.09.2026 by 1:30 Pm", "Job Location: Chennai / Bengaluru", "test", ist("2026-09-26 15:15")).fields;
  assert.strictEqual(cat.location, "");
  assert.strictEqual(showIst(cat.eventDate), "2026-09-27 13:30");
});
