// Food log backend: a Cloudflare Worker with a D1 database.
// It stores your log entries, estimates calories on request (also before you eat, without saving),
// and lets you change an entry's time.
//
// Settings (see worker/README.md):
//   DB                 D1 database binding
//   ACCESS_CODE        (secret) the code the page sends; only you know it
//   ALLOWED_ORIGINS    (text)   sites allowed to call this, comma separated, e.g. https://yourname.github.io
//   ANTHROPIC_API_KEY  (secret) only needed for "Estimate calories"
//   MODEL              (text, optional) which Claude model estimates calories; default below

const MAX_TEXT = 500;
const AT_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const DEFAULT_MODEL = "claude-haiku-5-5";

const PROMPT = [
  "You estimate calories for a personal food log, mostly Indian home and restaurant food.",
  "Input: one log entry in plain text.",
  'Output: JSON only, nothing else: {"items":[{"food":"short name","kcal":123,"note":"..."}]}',
  "",
  "Rules:",
  "- One item per distinct food or drink in the entry.",
  "- kcal is the total for the amount eaten, a whole number.",
  '- If the entry gives calories for an item (for example "around 300 kcal"), use that number exactly',
  '  and set note to "as entered". Never recalculate it.',
  "- Otherwise estimate from the quantity given. No quantity means one normal serving.",
  "- Weights and volumes are of the cooked or served food unless stated otherwise.",
  "- note is the assumptions that matter, max 50 characters. Cut filler words, never the key",
  "  assumption (portion size, kcal per 100 g, cooked or raw, oil, milk, sugar).",
  "  For plain standard items, leave note empty.",
  "- Restaurant food gets more oil and butter than home food.",
  '- Indian egg wording: "half fry" or "half-fried egg" means a WHOLE egg fried with a runny yolk',
  '  (sunny side up). "Full fry" is a whole egg fried hard. "Half boil" is a whole soft-boiled egg.',
  '  Treat "half" as an amount only when it clearly is one, like "half a plate" or "1/2 cup".',
  "- If a phrase could mean two things, pick the usual Indian-English meaning and say so in the note.",
].join("\n");

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
}

function reply(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: Object.assign({ "Content-Type": "application/json" }, origin ? cors(origin) : {}),
  });
}

// Compare two strings without stopping at the first difference
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Create the table the first time anything runs, and add the calories column to older tables
let tableReady;
function ready(env) {
  if (!tableReady) {
    tableReady = (async function () {
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS entries (at TEXT PRIMARY KEY, text TEXT NOT NULL, items TEXT)").run();
      try {
        await env.DB.prepare("ALTER TABLE entries ADD COLUMN items TEXT").run();
      } catch (e) {
        // the column is already there
      }
    })().catch(function (e) {
      tableReady = null;
      throw e;
    });
  }
  return tableReady;
}

async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : null;
  } catch (e) {
    return null;
  }
}

function parseItems(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

// Keep only well-formed calorie lines, with notes cut to 50 characters
function cleanItems(parsed) {
  if (!parsed || !Array.isArray(parsed.items)) return null;
  const items = parsed.items.slice(0, 12).map(function (item) {
    return {
      food: String((item && item.food) || "").trim().slice(0, 60),
      kcal: Math.round(Number(item && item.kcal)),
      note: String((item && item.note) || "").trim().slice(0, 50),
    };
  }).filter(function (item) {
    return item.food && isFinite(item.kcal) && item.kcal >= 0 && item.kcal <= 6000;
  });
  return items.length ? items : null;
}

async function askModel(env, text) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: env.MODEL || DEFAULT_MODEL,
      max_tokens: 2000,
      system: PROMPT,
      messages: [{ role: "user", content: text }],
    }),
  });
  if (!response.ok) throw new Error("model " + response.status);
  const data = await response.json();
  const block = (data.content || []).find(function (b) { return b.type === "text"; });
  const answer = block ? block.text : "";
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("model gave no JSON" + (data.stop_reason === "max_tokens" ? " (cut off)" : ""));
  let parsed;
  try { parsed = JSON.parse(answer.slice(start, end + 1)); } catch (e) { throw new Error("model gave broken JSON"); }
  const items = cleanItems(parsed);
  if (!items) throw new Error("model gave no usable items");
  return items;
}

// Ask once more if the first answer is unusable (a model hiccup, not a bad key)
async function estimate(env, text) {
  try {
    return await askModel(env, text);
  } catch (e) {
    if (/^model [0-9]/.test(e.message) && !/^model (429|5)/.test(e.message)) throw e;
    return await askModel(env, text);
  }
}

export default {
  async fetch(request, env) {
    // Only your own site may call this
    const origin = request.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map(function (s) { return s.trim(); });
    if (!origin || allowed.indexOf(origin) === -1) return reply(403, { error: "forbidden" }, null);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });

    // And only with the access code
    const sent = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!env.ACCESS_CODE || !sameText(sent, String(env.ACCESS_CODE))) return reply(401, { error: "wrong access code" }, origin);

    const path = new URL(request.url).pathname;
    await ready(env);

    // Read the whole log
    if (path === "/entries" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT at, text, items FROM entries ORDER BY at").all();
      const entries = rows.results.map(function (row) {
        return { at: row.at, text: row.text, items: parseItems(row.items) };
      });
      return reply(200, { entries: entries }, origin);
    }

    // Add one entry. Sending the same entry twice is harmless: the second is ignored.
    if (path === "/entries" && request.method === "POST") {
      const body = await readJson(request);
      if (!body) return reply(400, { error: "bad json" }, origin);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > MAX_TEXT) return reply(400, { error: "text must be 1-" + MAX_TEXT + " characters" }, origin);
      const at = typeof body.at === "string" && AT_FORMAT.test(body.at) ? body.at : new Date().toISOString();
      // Calories may come along when they were already worked out by "Check calories"
      const checked = cleanItems({ items: body.items });
      await env.DB.prepare("INSERT OR IGNORE INTO entries (at, text, items) VALUES (?, ?, ?)").bind(at, text, checked ? JSON.stringify(checked) : null).run();
      return reply(201, { at: at }, origin);
    }

    // Change the time of one entry (its time is its identity, so this renames it)
    if (path === "/entries/time" && request.method === "POST") {
      const body = await readJson(request);
      if (!body || typeof body.at !== "string" || typeof body.newAt !== "string" || !AT_FORMAT.test(body.newAt)) {
        return reply(400, { error: "need at and newAt" }, origin);
      }
      if (Date.parse(body.newAt) > Date.now() + 5 * 60 * 1000) return reply(400, { error: "time is in the future" }, origin);
      if (body.newAt === body.at) return reply(200, { at: body.at }, origin);
      const taken = await env.DB.prepare("SELECT 1 AS found FROM entries WHERE at = ?").bind(body.newAt).first();
      if (taken) return reply(409, { error: "another entry has that exact time" }, origin);
      let result;
      try {
        result = await env.DB.prepare("UPDATE entries SET at = ? WHERE at = ?").bind(body.newAt, body.at).run();
      } catch (e) {
        return reply(409, { error: "another entry has that exact time" }, origin);
      }
      if (!result.meta || result.meta.changes === 0) return reply(404, { error: "no such entry" }, origin);
      return reply(200, { at: body.newAt }, origin);
    }

    // Change what one entry says. The old calorie estimate no longer fits, so it is cleared.
    if (path === "/entries/text" && request.method === "POST") {
      const body = await readJson(request);
      const text = body && typeof body.text === "string" ? body.text.trim() : "";
      if (!body || typeof body.at !== "string" || !text || text.length > MAX_TEXT) {
        return reply(400, { error: "need at and text of 1-" + MAX_TEXT + " characters" }, origin);
      }
      const result = await env.DB.prepare("UPDATE entries SET text = ?, items = NULL WHERE at = ? AND text <> ?").bind(text, body.at, text).run();
      if (!result.meta || result.meta.changes === 0) {
        const same = await env.DB.prepare("SELECT 1 AS found FROM entries WHERE at = ?").bind(body.at).first();
        if (!same) return reply(404, { error: "no such entry" }, origin);
      }
      return reply(200, { at: body.at }, origin);
    }

    // Estimate calories for one entry, and keep the answer with it
    if (path === "/estimate" && request.method === "POST") {
      if (!env.ANTHROPIC_API_KEY) return reply(501, { error: "calorie estimates are not set up on the backend" }, origin);
      const body = await readJson(request);
      if (!body || typeof body.at !== "string") return reply(400, { error: "need at" }, origin);
      const row = await env.DB.prepare("SELECT text FROM entries WHERE at = ?").bind(body.at).first();
      if (!row) return reply(404, { error: "no such entry" }, origin);
      let items;
      try {
        items = await estimate(env, row.text);
      } catch (e) {
        return reply(502, { error: "could not estimate: " + e.message }, origin);
      }
      await env.DB.prepare("UPDATE entries SET items = ? WHERE at = ?").bind(JSON.stringify(items), body.at).run();
      return reply(200, { items: items }, origin);
    }

    // Estimate calories for some text, without saving anything (check before you eat)
    if (path === "/check" && request.method === "POST") {
      if (!env.ANTHROPIC_API_KEY) return reply(501, { error: "calorie estimates are not set up on the backend" }, origin);
      const body = await readJson(request);
      const text = body && typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > MAX_TEXT) return reply(400, { error: "text must be 1-" + MAX_TEXT + " characters" }, origin);
      try {
        return reply(200, { items: await estimate(env, text) }, origin);
      } catch (e) {
        return reply(502, { error: "could not estimate: " + e.message }, origin);
      }
    }

    if (["/entries", "/entries/time", "/entries/text", "/estimate", "/check"].indexOf(path) === -1) return reply(404, { error: "not found" }, origin);
    return reply(405, { error: "method not allowed" }, origin);
  },
};
