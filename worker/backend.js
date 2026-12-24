// Food log backend: a Cloudflare Worker with a D1 database.
// Step 1: it only stores your log entries and hands them back. Nothing else.
//
// Settings (see worker/README.md):
//   DB               D1 database binding
//   ACCESS_CODE      (secret) the code the page sends; only you know it
//   ALLOWED_ORIGINS  (text)   sites allowed to call this, comma separated, e.g. https://yourname.github.io

const MAX_TEXT = 500;
const AT_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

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

// Create the table the first time anything runs
let tableReady;
function ready(env) {
  if (!tableReady) {
    tableReady = env.DB.prepare("CREATE TABLE IF NOT EXISTS entries (at TEXT PRIMARY KEY, text TEXT NOT NULL)").run();
  }
  return tableReady;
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

    if (new URL(request.url).pathname !== "/entries") return reply(404, { error: "not found" }, origin);
    await ready(env);

    // Read the whole log
    if (request.method === "GET") {
      const rows = await env.DB.prepare("SELECT at, text FROM entries ORDER BY at").all();
      return reply(200, { entries: rows.results }, origin);
    }

    // Add one entry. Sending the same entry twice is harmless: the second is ignored.
    if (request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch (e) {
        return reply(400, { error: "bad json" }, origin);
      }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > MAX_TEXT) return reply(400, { error: "text must be 1-" + MAX_TEXT + " characters" }, origin);
      const at = typeof body.at === "string" && AT_FORMAT.test(body.at) ? body.at : new Date().toISOString();
      await env.DB.prepare("INSERT OR IGNORE INTO entries (at, text) VALUES (?, ?)").bind(at, text).run();
      return reply(201, { at: at }, origin);
    }

    return reply(405, { error: "method not allowed" }, origin);
  },
};
