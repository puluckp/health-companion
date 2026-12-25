// All reading and writing of the food log lives here, so storage can be swapped later.
//
// The backend (see worker/README.md) keeps the master copy of your log. This browser also keeps
// a copy in localStorage, so the page opens instantly and still works offline. Entries are
// uploaded to the backend in the background.
const KEY = "foodLog";
const CODE_KEY = "foodLogAccessCode";
const API_URL = "https://food-log-backend.puluckprakash.workers.dev";   // paste your backend address here; leave empty to keep everything in this browser only

// ----- this browser's copy -----

function loadEntries() {
  const raw = localStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : [];
}

function saveEntries(entries) {
  localStorage.setItem(KEY, JSON.stringify(entries));
}

function addEntry(text, at) {
  const entries = loadEntries();
  entries.push({ text: text, at: at || new Date().toISOString() });   // no "sent" flag yet: not uploaded
  entries.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });   // a backfilled entry goes where its time says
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
  if (!response.ok) throw new Error("backend " + response.status);
  return response.json();
}

// Upload entries typed on this device that the backend has not seen yet
async function pushUnsent() {
  for (const entry of loadEntries().filter(function (e) { return !e.sent; })) {
    await api("/entries", { method: "POST", body: JSON.stringify({ text: entry.text, at: entry.at }) });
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
  const known = server.map(function (e) { return { text: e.text, at: e.at, sent: true }; });
  saveEntries(known.concat(unsent));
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
