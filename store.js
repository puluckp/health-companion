// All reading and writing of the food log lives here, so storage can be swapped later.
const KEY = "foodLog";

function loadEntries() {
  const raw = localStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : [];
}

function addEntry(text) {
  const entries = loadEntries();
  entries.push({ text: text, at: new Date().toISOString() });
  localStorage.setItem(KEY, JSON.stringify(entries));
}
