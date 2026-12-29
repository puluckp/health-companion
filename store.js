// All reading and writing of the food log lives here, so storage can be swapped later.
//
// The backend (see worker/README.md) keeps the master copy of your log. This browser also keeps
// a copy in localStorage, so the page opens instantly and still works offline. Entries are
// uploaded to the backend in the background.
const KEY = "foodLog";
const CODE_KEY = "foodLogAccessCode";
const API_URL = "https://food-log-backend.puluckprakash.workers.dev";   // paste your backend address here; leave empty to keep everything in this browser only

const DAILY_TARGET = 1900;   // kcal per day, shown on the home page

// ----- this browser's copy -----

function loadEntries() {
  const raw = localStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : [];
}

function saveEntries(entries) {
  localStorage.setItem(KEY, JSON.stringify(entries));
}

function addEntry(text, at, items) {
  const entries = loadEntries();
  const entry = { text: text, at: at || new Date().toISOString() };   // no "sent" flag yet: not uploaded
  if (items && items.length) entry.items = items;   // calories already worked out by "Check calories"
  entries.push(entry);
  entries.sort(byTime);   // a backfilled entry goes where its time says
  saveEntries(entries);
}

// ----- backend sync -----

let askedForCode = false;

// The access code is asked once per device and remembered
function accessCode() {
  let code = localStorage.getItem(CODE_KEY);
  if (!code && !askedForCode) {
    askedForCode = true;   // ask once per page visit, not on every request
    code = (window.prompt("Access code for your food log backend") || "").trim();
    if (code) localStorage.setItem(CODE_KEY, code);
  }
  return code;
}

async function api(path, options) {
  const code = accessCode();
  if (!code) throw new Error("no access code");
  const response = await fetch(API_URL + path, Object.assign({}, options, {
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + code },
  }));
  if (response.status === 401) {
    localStorage.removeItem(CODE_KEY);   // wrong code: ask again next visit
    askedForCode = false;
    throw new Error("wrong access code");
  }
  if (!response.ok) {
    const failure = new Error("backend " + response.status);
    failure.status = response.status;
    throw failure;
  }
  return response.json();
}

// Upload entries typed on this device that the backend has not seen yet
async function pushUnsent() {
  for (const entry of loadEntries().filter(function (e) { return !e.sent; })) {
    await api("/entries", { method: "POST", body: JSON.stringify({ text: entry.text, at: entry.at, items: entry.items }) });
    const entries = loadEntries();
    const current = entries.find(function (e) { return e.at === entry.at; });
    if (current) {
      current.sent = true;
      saveEntries(entries);
    }
  }
}

// Replace this browser's copy with the backend's, keeping anything not uploaded yet
async function pullAll() {
  const server = (await api("/entries")).entries;
  const unsent = loadEntries().filter(function (e) { return !e.sent; });
  const known = server.map(function (e) { return { text: e.text, at: e.at, items: e.items || undefined, sent: true }; });
  saveEntries(known.concat(unsent).sort(byTime));
}

function byTime(a, b) {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
}

// ----- calories and editing an entry's time -----

// Ask the backend to estimate calories for one entry, and keep the answer with it
async function estimateEntry(at) {
  await pushUnsent();   // the backend must have the entry before it can estimate it
  const result = await api("/estimate", { method: "POST", body: JSON.stringify({ at: at }) });
  const entries = loadEntries();
  const entry = entries.find(function (e) { return e.at === at; });
  if (entry) {
    entry.items = result.items;
    saveEntries(entries);
  }
}

// Estimate calories for some text before eating it. Nothing is saved, here or on the backend.
async function checkCalories(text) {
  return (await api("/check", { method: "POST", body: JSON.stringify({ text: text }) })).items;
}

// Move an entry to another time. "picked" is a date and time as the phone's picker gives it.
// The entry's time is also its identity, so the backend renames it first; only then does this browser.
async function changeTime(at, picked) {
  const when = new Date(picked);
  if (isNaN(when.getTime())) throw new Error("bad time");
  const old = new Date(at);
  when.setSeconds(old.getSeconds(), old.getMilliseconds());   // keep the old seconds so two entries never share a time
  if (when > new Date()) throw new Error("future");
  let newAt = when.toISOString();
  if (newAt === at) return;

  const entry = loadEntries().find(function (e) { return e.at === at; });
  if (!entry) throw new Error("gone");

  for (let tries = 0; ; tries++) {
    const taken = loadEntries().some(function (e) { return e.at === newAt; });
    if (!taken) {
      if (!entry.sent) break;
      try {
        await api("/entries/time", { method: "POST", body: JSON.stringify({ at: at, newAt: newAt }) });
        break;
      } catch (e) {
        if (e.status !== 409) throw e;
      }
    }
    if (tries >= 5) throw new Error("time taken");
    newAt = new Date(new Date(newAt).getTime() + 1000).toISOString();   // another entry has this exact second
  }

  const entries = loadEntries();
  const current = entries.find(function (e) { return e.at === at; });
  if (current) {
    current.at = newAt;
    entries.sort(byTime);
    saveEntries(entries);
  }
}

// Change the words of one entry. Its old calorie estimate is dropped, because it no longer fits.
async function changeText(at, newText) {
  const text = String(newText || "").trim();
  if (!text) throw new Error("empty");
  if (text.length > 500) throw new Error("too long");
  const entries = loadEntries();
  const current = entries.find(function (e) { return e.at === at; });
  if (!current) throw new Error("gone");
  if (current.text === text) return;
  if (current.sent) await api("/entries/text", { method: "POST", body: JSON.stringify({ at: at, text: text }) });
  current.text = text;
  delete current.items;
  saveEntries(entries);
}

let syncing = null;
let syncAgain = false;

// Upload, then download. Safe to call often: overlapping calls are merged into one more round.
function sync(onUpdate) {
  if (!API_URL) return Promise.resolve();
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async function () {
    try {
      do {
        syncAgain = false;
        await pushUnsent();
        await pullAll();
        onUpdate();
      } while (syncAgain);
    } catch (e) {
      // offline or wrong code: keep showing this browser's copy and try again next time
    }
    syncing = null;
  })();
  return syncing;
}
