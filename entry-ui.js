// Shared by both pages: what sits under each log entry (calories) and the time editor.
// Needs store.js loaded first.

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function localValue(date) {
  const p = function (n) { return String(n).padStart(2, "0"); };
  return date.getFullYear() + "-" + p(date.getMonth() + 1) + "-" + p(date.getDate()) + "T" + p(date.getHours()) + ":" + p(date.getMinutes());
}

function friendlyError(error) {
  const m = String(error && error.message);
  if (m === "backend 501") return "Calories are not set up on the backend yet.";
  if (m === "backend 404") return "The backend has not been updated yet.";
  if (m === "backend 502") return "Could not estimate. Try again.";
  if (m === "wrong access code" || m === "no access code") return "Access code needed. Reload and enter it.";
  if (m === "empty") return "Write something first.";
  if (m === "too long") return "Keep it under 500 characters.";
  if (m === "gone") return "That entry is no longer here. Reload.";
  if (m === "future") return "Pick a time that has already passed.";
  if (m === "bad time") return "Pick a date and time first.";
  if (m === "time taken") return "Another entry has that exact time. Try a minute earlier.";
  return "No connection. Try again.";
}

// Which entries have their calorie details open (kept across redraws)
const openEntries = new Set();

// The total (always visible, tap for the breakdown), or the button to get calories.
// Its parts sit directly in the entry's grid: the total or button in the right column, the breakdown full width.
function calorieBlock(entry, rerender) {
  const box = el("div", "", "cal");
  const hasItems = entry.items && entry.items.length;
  const detail = el("div", "", "caldetail");

  if (hasItems) {
    let total = 0;
    entry.items.forEach(function (item) {
      total += item.kcal;
      const line = el("div", "", "calline");
      line.append(el("span", item.food, "food"), el("span", item.kcal + " kcal", "kcal"));
      detail.append(line);
      if (item.note) detail.append(el("div", item.note, "note"));
    });

    const head = el("button", "", "calsum");
    head.type = "button";
    const more = el("span", "", "more");
    head.append(el("span", numberText(total) + " kcal", "kcal"), more);
    const show = function (open) {
      detail.hidden = !open;
      head.setAttribute("aria-expanded", String(open));
      head.setAttribute("aria-label", numberText(total) + " kcal, " + (open ? "hide details" : "show details"));
      more.textContent = open ? "\u25B4" : "\u25BE";
    };
    show(openEntries.has(entry.at));
    head.addEventListener("click", function () {
      const open = detail.hidden;
      if (open) openEntries.add(entry.at); else openEntries.delete(entry.at);
      show(open);
    });
    box.append(head, detail);
  }

  const label = hasItems ? "Estimate again" : "Estimate";
  const button = el("button", label, hasItems ? "small again" : "small estimate");
  button.type = "button";
  const message = el("span", "", "calmsg");
  button.addEventListener("click", function () {
    button.disabled = true;
    button.textContent = "Estimating...";
    message.textContent = "";
    estimateEntry(entry.at).then(rerender).catch(function (error) {
      button.disabled = false;
      button.textContent = label;
      message.textContent = friendlyError(error);
    });
  });
  if (hasItems) {
    detail.append(button, message);
  } else {
    box.append(button, message);
  }
  return box;
}

// Small editor to move an entry to another date and time
function timeEditor(entry, rerender, close) {
  const box = el("div", "", "editor");
  const input = document.createElement("input");
  input.type = "datetime-local";
  input.max = localValue(new Date());
  input.value = localValue(new Date(entry.at));
  input.setAttribute("aria-label", "New time for this entry");
  const save = el("button", "Save", "small primary");
  save.type = "button";
  const cancel = el("button", "Cancel", "small");
  cancel.type = "button";
  const message = el("span", "", "calmsg");
  cancel.addEventListener("click", close);
  save.addEventListener("click", function () {
    save.disabled = true;
    message.textContent = "";
    changeTime(entry.at, input.value).then(function () {
      close();
      rerender();
    }).catch(function (error) {
      save.disabled = false;
      message.textContent = friendlyError(error);
    });
  });
  box.append(input, save, cancel, message);
  return box;
}

// Small editor to change what an entry says
function textEditor(entry, rerender, close) {
  const box = el("div", "", "editor");
  const input = document.createElement("textarea");
  input.rows = 3;
  input.maxLength = 500;
  input.value = entry.text;
  input.setAttribute("aria-label", "What this entry says");
  const save = el("button", "Save", "small primary");
  save.type = "button";
  const cancel = el("button", "Cancel", "small");
  cancel.type = "button";
  const message = el("span", "", "calmsg");
  if (entry.items && entry.items.length) message.textContent = "Saving a change clears the calorie estimate.";
  cancel.addEventListener("click", close);
  save.addEventListener("click", function () {
    save.disabled = true;
    message.textContent = "";
    changeText(entry.at, input.value).then(function () {
      close();
      rerender();
    }).catch(function (error) {
      save.disabled = false;
      message.textContent = friendlyError(error);
    });
  });
  box.append(input, save, cancel, message);
  setTimeout(function () { input.focus(); }, 0);
  return box;
}

// Fill one list item: time (tap to edit), words (tap to edit), calories
function fillEntry(li, entry, rerender, timeText) {
  li.classList.add("entry");
  const slot = el("div", "", "slot");
  const when = el("button", "", "tbtn");
  when.type = "button";
  when.setAttribute("aria-label", "Change the time of this entry");
  when.append(el("time", timeText));
  when.addEventListener("click", function () {
    if (slot.firstChild) {
      slot.textContent = "";
    } else {
      slot.append(timeEditor(entry, rerender, function () { slot.textContent = ""; }));
    }
  });
  const textSlot = el("div", "", "slot");
  const text = el("button", "", "txtbtn");
  text.type = "button";
  text.setAttribute("aria-label", "Edit this entry");
  text.append(el("span", entry.text));
  text.addEventListener("click", function () {
    if (textSlot.firstChild) {
      textSlot.textContent = "";
    } else {
      textSlot.append(textEditor(entry, rerender, function () { textSlot.textContent = ""; }));
    }
  });
  // A self-contained card; the dot and line on its left make the list a timeline
  const card = el("div", "", "card");
  card.append(when, text, calorieBlock(entry, rerender), slot, textSlot);
  li.classList.toggle("est", !!(entry.items && entry.items.length));
  li.append(card);
}

// Calories eaten on one day (a Date's calendar day), and how many entries have no estimate yet
function daySummary(entries, day) {
  const key = day.toDateString();
  let kcal = 0, estimated = 0, missing = 0;
  entries.forEach(function (entry) {
    if (new Date(entry.at).toDateString() !== key) return;
    if (entry.items && entry.items.length) {
      estimated++;
      entry.items.forEach(function (item) { kcal += item.kcal; });
    } else {
      missing++;
    }
  });
  return { kcal: kcal, estimated: estimated, missing: missing };
}

function numberText(n) {
  return Math.round(n).toLocaleString("en-IN");
}
