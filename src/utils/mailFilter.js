// Words that mean the mail is NOT a placement or internship mail
var NOT_RELEVANT_WORDS = [
  "newsletter",
  "webinar",
  "scholarship",
  "admission",
  "final assessment",
  "blood donation",
  "hackathon",
  "coding challenge",
];

// Mails announcing who got selected
var RESULT_WORDS = [
  "selection list",
  "shortlisted",
  "shortlist",
  "final list",
  "offer letter",
];

// Mails announcing a test, interview or next round
var TEST_WORDS = [
  "online test",
  "online assessment",
  "aptitude test",
  "coding test",
  "next round",
  "selection process",
  "interview",
  "pre-placement talk",
  "pre placement talk",
];

var INTERNSHIP_WORDS = ["internship"];

var PLACEMENT_WORDS = [
  "placement",
  "campus drive",
  "recruitment",
  "hiring",
  "full time",
  "full-time",
];

// Removes "Re:", "Fwd:" and "Fw:" from the start and lowercases the subject
function cleanSubject(subject) {
  var s = String(subject || "").toLowerCase().trim();
  var changed = true;

  while (changed === true) {
    changed = false;
    if (s.startsWith("re:")) {
      s = s.slice(3).trim();
      changed = true;
    } else if (s.startsWith("fwd:")) {
      s = s.slice(4).trim();
      changed = true;
    } else if (s.startsWith("fw:")) {
      s = s.slice(3).trim();
      changed = true;
    }
  }
  return s;
}

// true if the text contains at least one word from the list
function containsAny(text, words) {
  for (var i = 0; i < words.length; i++) {
    if (text.indexOf(words[i]) !== -1) {
      return true;
    }
  }
  return false;
}

// Returns true for private mails (OTP codes, security alerts)
function isPrivateMail(subject) {
  var s = String(subject || "").toLowerCase();

  // /\botp\b/ matches the standalone word "otp"
  if (/\botp\b/.test(s)) {
    return true;
  }
  if (s.indexOf("security alert") !== -1) {
    return true;
  }
  return false;
}

// Returns one of: private, result, test, internship, placement, other
function classifySubject(subject) {
  var s = cleanSubject(subject);

  if (isPrivateMail(s)) {
    return "private";
  }
  if (containsAny(s, NOT_RELEVANT_WORDS)) {
    return "other";
  }
  if (containsAny(s, RESULT_WORDS)) {
    return "result";
  }
  if (containsAny(s, TEST_WORDS)) {
    return "test";
  }
  if (containsAny(s, INTERNSHIP_WORDS)) {
    return "internship";
  }
  if (containsAny(s, PLACEMENT_WORDS) || /\bjobs?\b/.test(s)) {
    return "placement";
  }
  return "other";
}

export { isPrivateMail, classifySubject };