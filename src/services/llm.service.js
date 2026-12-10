import Anthropic from "@anthropic-ai/sdk";
import { env } from "../config/env.js";

// The client is created only once, the first time it is needed
let client = null;

function getClient() {
  if (!env.ANTHROPIC_API_KEY) {
    return null;
  }
  if (client === null) {
    client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
  }
  return client;
}

// Builds the instruction we send to the model
function buildPrompt(subject, text, missingFields, mailDate) {
  let prompt = "";
  prompt += "You read one college placement or internship mail and fill in missing fields.\n";
  prompt += "Reply with ONE JSON object and nothing else (no explanation, no code fences).\n";
  prompt += "Use only these keys: " + missingFields.join(", ") + "\n\n";
  prompt += "Rules:\n";
  prompt += "- Copy values from the mail. Never invent anything.\n";
  prompt += "- If the mail does not say it, use null for that key.\n";
  prompt += "- company: the name of the hiring company.\n";
  prompt += "- role: the job or internship roles on offer, as one short string.\n";
  prompt += "- deadline: the last date to register, as ISO 8601 with +05:30 (India time).\n";
  prompt += "- eventDate: date and time of the test or interview, as ISO 8601 with +05:30.\n";
  prompt += "- applyLink: the registration or application URL, copied exactly.\n\n";
  prompt += "Mail received on: " + mailDate.toISOString() + "\n";
  prompt += "Subject: " + subject + "\n\n";
  prompt += "Mail text:\n" + text;
  return prompt;
}

// Takes the model reply and returns the JSON object inside it, or null
function parseJsonReply(replyText) {
  const t = String(replyText || "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    return null;
  }
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch (err) {
    return null;
  }
}

// Asks the model for the missing fields only.
// Returns { values: { role: "...", ... }, error: "" }. It never throws.
async function askLlmForFields(subject, text, missingFields, mailDate) {
  const result = { values: {}, error: "" };

  const ai = getClient();
  if (ai === null) {
    result.error = "ANTHROPIC_API_KEY is not set";
    return result;
  }

  try {
    const response = await ai.messages.create({
      model: env.ANTHROPIC_MODEL,
      max_tokens: 400,
      messages: [
        { role: "user", content: buildPrompt(subject, text, missingFields, mailDate) },
      ],
    });

    let replyText = "";
    for (let i = 0; i < response.content.length; i++) {
      if (response.content[i].type === "text") {
        replyText = replyText + response.content[i].text;
      }
    }

    const parsed = parseJsonReply(replyText);
    if (parsed === null) {
      result.error = "LLM reply was not valid JSON";
      return result;
    }

    // keep only the keys we asked for, and only non-empty text values
    for (let j = 0; j < missingFields.length; j++) {
      const name = missingFields[j];
      const value = parsed[name];
      if (typeof value === "string" && value.trim() !== "") {
        result.values[name] = value.trim();
      }
    }
  } catch (err) {
    result.error = err.message;
  }

  return result;
}

export { askLlmForFields, parseJsonReply };
