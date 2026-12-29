// freewrite — renderer logic. A page for each day (and extra ones), tags, sticky notes, past pages,
// timed sessions, typewriter mode, research pane and a find-in-my-writing circle.

const FONTS = { Clean: '"Lato", sans-serif', Book: '"Lora", serif', Typewriter: '"Special Elite", "Courier New", monospace' };
const SIZES = { Small: ["17px", "540px"], Medium: ["20px", "600px"], Large: ["24px", "660px"] };
const TINTS = [ // name, light, dark
  ["Plain", "#ffffff", "#262626"],
  ["Yellow", "#fbefae", "#4a4320"],
  ["Pink", "#f9d9de", "#4a2c33"],
  ["Green", "#d8edd0", "#2c402a"],
  ["Lilac", "#e6ddf6", "#383049"],
];
const NOTE_W = 156;
const NOTE_H = 142;

const $ = (id) => document.getElementById(id);
const api = window.freewrite;
const editor = $("editor");

const settings = { colorScheme: "light", font: "Clean", size: "Medium", minutes: 10, sound: true, findSeen: false };
let pages = []; // [{id, ts, content, tags, notes, entryType, videoPath}] newest first
let current = null;
let todayPage = null;
let screen = "write"; // write | session | done
let panel = null; // look | more | find
let researching = false;
let browsing = false; // the past pages list is open
let session = null; // {total, left, startWords, keep}
let lastNote = null; // removed note, for undo
let lastPage = null; // {page, wasOpen}: deleted page, for undo
let tagFilter = null;

// ---------------------------------------------------------------- helpers

const pad2 = (n) => String(n).padStart(2, "0");
const clock = (s) => `${Math.floor(s / 60)}:${pad2(s % 60)}`;
const countWords = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const oneLine = (t) => t.replace(/\s+/g, " ").trim();

function tsToDate(ts) {
  const [y, mo, d, h, mi, s] = ts.split("-").map(Number);
  return new Date(y, mo - 1, d, h, mi, s);
}
const isToday = (p) => tsToDate(p.ts).toDateString() === new Date().toDateString();
const longDate = (d) =>
  `${d.toLocaleDateString("en-GB", { weekday: "long" })}, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`;
function shortWhen(p) {
  if (isToday(p)) return "Today";
  const d = tsToDate(p.ts);
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.getFullYear() === new Date().getFullYear() ? longDate(d) : `${longDate(d)} ${d.getFullYear()}`;
}
// "Today, 9:05 AM": the page's day, with the time it was last changed (at first, when it was made).
// Changed on a later day, that day is named too, so the time isn't read as belonging to the first.
function whenEdited(p) {
  const made = tsToDate(p.ts);
  const edited = new Date(Math.max(made, p.edited || 0));
  const time = edited.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (edited.toDateString() === made.toDateString()) return `${shortWhen(p)}, ${time}`;
  const now = new Date();
  const day =
    edited.toDateString() === now.toDateString()
      ? "today"
      : edited.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(edited.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
  return `${shortWhen(p)} · edited ${day}, ${time}`;
}
const hasSomething = (p) => p.entryType === "video" || p.content.trim() || p.title || p.tags.length || p.notes.length;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.add("hidden"), 6000);
}

// ---------------------------------------------------------------- pages

// Files keep the mac app's two leading blank lines; the editor doesn't show them.
const fromFile = (c) => c.replace(/^\n+/, "");

const markWriting = () => document.body.classList.toggle("writing", !!current?.content.trim());

async function save(page = current) {
  if (!page || !pages.includes(page)) return; // a deleted page must not come back as a file
  markWriting();
  if (browsing) listSoon();
  const content = page.entryType === "video" ? "Video Entry" : page.content ? "\n\n" + page.content : "";
  const res = await api.saveEntry(page.id, content, { title: page.title, tags: page.tags, notes: page.notes });
  if (res.ok) page.edited = Date.now();
  if (page === current) $("saved").textContent = res.ok ? "Saved" : "Not saved";
  if (!res.ok) toast("Couldn't save: " + res.error);
}

// A new page only becomes a file once something is put on it.
async function blankPage() {
  const id = await api.newEntry();
  const ts = id.match(/\[(\d{4}(?:-\d{2}){5})\]/)[1];
  const page = { id, ts, content: "", title: "", tags: [], notes: [], entryType: "text", videoPath: null };
  pages.unshift(page);
  return page;
}

// The day's own page is its first; pages added with "New page" come after it.
const dailyPage = () => pages.findLast((p) => p.entryType === "text" && isToday(p));

async function openToday() {
  todayPage = dailyPage() || (await blankPage());
  openPage(todayPage);
}

// An untouched page is used before another is made.
async function newPage() {
  const unused = pages.find((p) => p.entryType === "text" && isToday(p) && !hasSomething(p));
  pickPage(unused || (await blankPage()));
}

// left open overnight: start the new day's page when the app is next picked up
window.addEventListener("focus", () => {
  if (screen === "write" && current && current === todayPage && !isToday(current)) openToday();
});

function openPage(page) {
  if (page !== current) stopVoice();
  addTag($("tagInput").value);
  current = page;
  lastNote = null;
  const video = page.entryType === "video";
  document.body.classList.toggle("viewing-video", video);
  $("sheet").classList.toggle("hidden", video);
  $("videoPlayer").classList.toggle("hidden", !video);
  if (video) {
    $("videoPlayer").src = encodeURI("file:///" + page.videoPath.replace(/\\/g, "/"));
  } else {
    $("videoPlayer").removeAttribute("src");
  }
  editor.value = page.content;
  $("titleInput").value = page.title;
  markWriting();
  $("saved").textContent = page.content ? "Saved" : "";
  $("todayBtn").classList.toggle("hidden", page === dailyPage());
  showScreen("write");
  renderTags();
  renderNotes();
  renderTranscriptButton();
  if (!video) {
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    followPaper();
  }
}

async function renderTranscriptButton() {
  const page = current;
  let transcript = null;
  if (page.entryType === "video") ({ transcript } = await api.loadTranscript(page.videoPath));
  if (page !== current) return;
  const btn = $("copyTranscriptBtn");
  btn.classList.toggle("hidden", !transcript);
  btn.onclick = () => {
    api.writeClipboard(transcript);
    toast("Transcript copied.");
  };
}

// ---------------------------------------------------------------- screens and panels

function showScreen(next) {
  screen = next;
  if (next === "done") stopVoice();
  if (next !== "write") setBrowsing(false);
  if (next !== "session") session = next === "done" ? session : null;
  document.body.classList.remove("quiet");
  setPanel(null);
  $("writeBar").classList.toggle("hidden", next === "done");
  document.body.classList.toggle("timing", next === "session");
  // the words in the pill become the countdown, and back
  if ($("startBtn").disabled !== (next === "session")) $("startBtn").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease" });
  $("startBtn").disabled = next === "session";
  if (next === "write") renderMinutes();
  $("doneBar").classList.toggle("hidden", next !== "done");
  $("progress").classList.toggle("hidden", next !== "session");
  $("halo").classList.toggle("hidden", next !== "write");
  // faded, not removed, so the writing doesn't jump
  $("tagLine").classList.toggle("away", next === "session");
  $("titleInput").classList.toggle("away", next === "session");
  renderResearch();
  renderDate();
  if (current) renderNotes();
}

function setPanel(next) {
  if (panel && !next) setTimeout(() => !panel && !document.activeElement.matches("input, textarea:not(#editor)") && editor.focus());
  panel = next;
  $("look").classList.toggle("hidden", panel !== "look");
  $("more").classList.toggle("hidden", panel !== "more");
  $("finder").classList.toggle("hidden", panel !== "find");
  $("halo").setAttribute("aria-expanded", panel === "find");
  renderHint();
}
const togglePanel = (name) => setPanel(panel === name ? null : name);

function renderDate() {
  if (current) $("date").textContent = longDate(tsToDate(current.ts));
  $("clock").textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// ---------------------------------------------------------------- writing

editor.addEventListener("input", () => {
  current.content = editor.value;
  setPanel(null);
  document.body.classList.add("quiet");
  save();
  followPaper({ glide: true });
});

const markClipped = () => $("sheetArea").classList.toggle("clipped", settings.font === "Typewriter" && $("sheetArea").scrollTop > 0);
$("sheetArea").addEventListener("scroll", markClipped);

// typewriter mode: the paper glides up one line at a time and the knobs click round with it
let paperHeight = 0;
let knobTurn = 0;
const calmMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function followPaper({ glide = false } = {}) {
  if (settings.font !== "Typewriter") return markClipped();
  const area = $("sheetArea");
  const atEnd = editor.selectionStart === editor.value.length;
  // measured from the paper itself, so a glide still in progress can't skew it
  if (atEnd) area.scrollTop = $("sheet").offsetHeight - area.clientHeight;
  markClipped();
  const editingAbove = !atEnd && $("sheet").offsetHeight > area.clientHeight;
  const height = editor.offsetHeight;
  const grew = height - paperHeight;
  paperHeight = height;
  if (!glide || !grew) return;
  // The knob ridges repeat every 5px: a step under half of that reads as turning, not flickering.
  knobTurn -= 2 * Math.sign(grew);
  document.querySelectorAll(".knob").forEach((k) => (k.style.backgroundPosition = `0 ${knobTurn}px`));
  if (calmMotion.matches || editingAbove) return; // don't slide the page under someone editing higher up
  // a large paste or deletion moves no further than a few lines
  const from = Math.max(-96, Math.min(96, grew));
  $("sheet").animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], {
    duration: 450,
    easing: "cubic-bezier(0.33, 1, 0.68, 1)",
    composite: "add", // a new line during a glide adds to it instead of restarting it
  });
}

let audio;
// opened ahead of the first key, so that key isn't silent or late
function readySound() {
  audio = audio || new AudioContext();
  audio.resume();
}

// the dull tap of a key that won't move
function thud() {
  readySound();
  const t = audio.currentTime;
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  tone.frequency.value = 110;
  gain.gain.setValueAtTime(0.25, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  tone.connect(gain).connect(audio.destination);
  tone.start(t);
  tone.stop(t + 0.09);
}

function clack(key, lineHasText) {
  readySound();
  const loud = 0.85 + Math.random() * 0.3; // no two strikes alike
  const t = audio.currentTime;
  const burst = (freq, len, vol) => {
    const buf = audio.createBuffer(1, Math.ceil(audio.sampleRate * len), audio.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 6);
    const src = audio.createBufferSource();
    const band = audio.createBiquadFilter();
    const gain = audio.createGain();
    src.buffer = buf;
    band.type = "bandpass";
    band.frequency.value = freq;
    band.Q.value = 0.8;
    gain.gain.value = vol * loud;
    src.connect(band).connect(gain).connect(audio.destination);
    src.start(t);
  };
  if (key === " ") return burst(500, 0.09, 0.7);
  burst(2400 + Math.random() * 1200, 0.045, 0.6);
  burst(180, 0.06, 0.8);
  if (key === "Enter" && lineHasText) {
    const bell = audio.createOscillator();
    const gain = audio.createGain();
    bell.frequency.value = 2100;
    gain.gain.setValueAtTime(0.12, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    bell.connect(gain).connect(audio.destination);
    bell.start(t);
    bell.stop(t + 0.7);
  }
}

editor.addEventListener("keydown", (e) => {
  if (settings.font !== "Typewriter" || !settings.sound || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.repeat && e.key !== "Backspace") return; // a held key strikes once
  if (deleteOff() && (e.key === "Backspace" || e.key === "Delete")) return; // the blocked tap has its own sound
  const line = editor.value.slice(0, editor.selectionStart).split("\n").pop();
  if (e.key.length === 1 || e.key === "Enter" || e.key === "Backspace") clack(e.key, !!line.trim());
});

// "Turn off delete": during a session nothing already written can be removed or replaced
const deleteOff = () => screen === "session" && session.keep;
editor.addEventListener("beforeinput", (e) => {
  if (!deleteOff()) return;
  const replacing = editor.selectionStart !== editor.selectionEnd;
  if (e.inputType.startsWith("delete") || e.inputType.startsWith("history") || replacing) {
    e.preventDefault();
    refuse();
  }
});

// show why nothing happened: the button that turned deleting off gives one small pulse
let pulse;
function refuse() {
  if (pulse?.playState === "running") return;
  document.body.classList.remove("quiet");
  pulse = $("keepBtn").animate(calmMotion.matches ? [{ borderColor: "var(--ink)" }, { borderColor: "var(--line)" }] : [{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }], { duration: 200, easing: "ease-out" });
  if (settings.font === "Typewriter" && settings.sound) thud();
}
editor.addEventListener("dragstart", (e) => deleteOff() && e.preventDefault());

// The controls come back for a deliberate move, not a nudge of the desk or touchpad.
let moveFrom = null; // {x, y, last}
document.addEventListener("mousemove", (e) => {
  if (!document.body.classList.contains("quiet")) return (moveFrom = null);
  const now = performance.now();
  if (!moveFrom || now - moveFrom.last > 400) moveFrom = { x: e.clientX, y: e.clientY };
  moveFrom.last = now;
  if (Math.hypot(e.clientX - moveFrom.x, e.clientY - moveFrom.y) < 6) return;
  moveFrom = null;
  document.body.classList.remove("quiet");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Tab") document.body.classList.remove("quiet");
  if (e.key === "Escape") {
    document.body.classList.remove("quiet");
    // close one thing at a time and hand the cursor back to the page
    if (panel) setPanel(null);
    else if (browsing) setBrowsing(false);
    else return;
    editor.focus();
  }
});

// The app's own shortcuts. They're also in each button's tooltip.
const SHORTCUTS = {
  f: ["halo", "Find in my writing"],
  o: ["pagesBtn", "Past pages"],
  n: ["newPageBtn", "New page"],
  e: ["researchBtn", "Research"],
  p: ["pdfBtn", "Save as PDF"],
};
for (const [key, [id, name]] of Object.entries(SHORTCUTS)) {
  $(id).title = `${name} (Ctrl+${key.toUpperCase()})`;
  $(id).setAttribute("aria-keyshortcuts", "Control+" + key.toUpperCase());
}
$("fullscreenBtn").title = "Full screen (F11)";
document.addEventListener("keydown", (e) => {
  if (e.key === "F11") {
    e.preventDefault();
    return $("fullscreenBtn").onclick();
  }
  const shortcut = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && SHORTCUTS[e.key.toLowerCase()];
  if (!shortcut) return;
  e.preventDefault();
  if (e.repeat || screen !== "write") return; // a timed session stays undisturbed
  document.body.classList.remove("quiet");
  if (shortcut[0] !== "pagesBtn") setBrowsing(false);
  $(shortcut[0]).onclick();
});
document.addEventListener("focusin", (e) => {
  if (e.target.closest(".chrome")) document.body.classList.remove("quiet");
});

// ---------------------------------------------------------------- title

$("titleInput").addEventListener("input", (e) => {
  current.title = e.target.value;
  save();
});
$("titleInput").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === "ArrowDown") && !e.isComposing) {
    e.preventDefault();
    editor.focus();
  }
});

// ---------------------------------------------------------------- tags

function renderTags() {
  $("tags").replaceChildren(
    ...current.tags.map((name) => {
      const x = el("span", { className: "x", textContent: "×" });
      x.setAttribute("aria-hidden", "true");
      const b = el("button", { className: "tag", onclick: () => removeTag(name) }, "#" + name, x);
      b.setAttribute("aria-label", "Remove tag " + name);
      return b;
    })
  );
  $("tagInput").placeholder = current.tags.length ? "Add tag" : "Add tags";
}

function addTag(word) {
  const name = word.replace(/^#+/, "").trim().toLowerCase();
  $("tagInput").value = "";
  if (!current || !name || current.tags.includes(name)) return;
  current.tags.push(name);
  renderTags();
  save();
}

function removeTag(name) {
  current.tags = current.tags.filter((t) => t !== name);
  renderTags();
  save();
}

$("tagInput").addEventListener("input", (e) => {
  if (e.isComposing) return;
  const parts = e.target.value.split(/[\s,]+/);
  const rest = parts.pop();
  if (!parts.length) return;
  parts.forEach(addTag);
  e.target.value = rest;
});
$("tagInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    addTag(e.target.value);
  }
  if (e.key === "Backspace" && !e.target.value && current.tags.length) removeTag(current.tags[current.tags.length - 1]);
});
$("tagInput").addEventListener("blur", (e) => addTag(e.target.value));

// ---------------------------------------------------------------- sticky notes

const clamp = (v, max) => Math.min(Math.max(v, 0), Math.max(max, 0));
const maxX = () => window.innerWidth - (researchShown() ? $("research").offsetWidth : 0) - NOTE_W;
// a note is as tall as its writing, so it is measured rather than assumed
const maxY = (node) => window.innerHeight - (node.offsetHeight || NOTE_H);

function place(node, note) {
  node.style.left = clamp(note.x, maxX()) + "px";
  node.style.top = clamp(note.y, maxY(node)) + "px";
}

let forgetNoteTimer;
function forgetNoteSoon() {
  clearTimeout(forgetNoteTimer);
  forgetNoteTimer = setTimeout(() => {
    // stay while the pointer or the keyboard is on it
    if ($("noteGone").matches(":hover, :focus-within")) return forgetNoteSoon();
    lastNote = null;
    $("noteGone").classList.add("hidden");
  }, 6000);
}

// Where the writing is (or is about to be), so a new note can stay off it.
function writingBoxes() {
  const boxes = [];
  const add = (left, top, right, bottom) => boxes.push({ left, top, right, bottom });
  if (current.entryType === "video" || settings.font === "Typewriter") {
    const r = $("sheetArea").getBoundingClientRect();
    const sheet = current.entryType === "video" ? r : $("sheet").getBoundingClientRect();
    add(sheet.left, Math.max(sheet.top, r.top), sheet.right, r.bottom);
  } else {
    const r = editor.getBoundingClientRect();
    const style = getComputedStyle(editor);
    const left = r.left + parseFloat(style.paddingLeft);
    const width = editor.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const copy = el("div", { textContent: (editor.value || editor.placeholder) + "\n\n" });
    copy.style.cssText = `position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;width:${width}px;font:${style.font};line-height:${style.lineHeight}`;
    document.body.append(copy);
    add(left, r.top, left + width, Math.min(r.bottom, r.top + copy.offsetHeight));
    copy.remove();
  }
  for (const node of [$("titleInput"), $("tagLine")]) {
    const r = node.getBoundingClientRect();
    if (r.height) add(r.left, r.top, r.right, r.bottom);
  }
  return boxes;
}

// The emptiest place for a new note: beside the writing if there's room, else below it.
function emptySpot() {
  const taken = writingBoxes();
  for (const node of $("notes").children) {
    taken.push({ left: node.offsetLeft, top: node.offsetTop, right: node.offsetLeft + node.offsetWidth, bottom: node.offsetTop + node.offsetHeight });
  }
  const covered = (x, y) =>
    taken.reduce((sum, b) => sum + Math.max(0, Math.min(x + NOTE_W, b.right) - Math.max(x, b.left)) * Math.max(0, Math.min(y + NOTE_H, b.bottom) - Math.max(y, b.top)), 0);
  const right = maxX() - 12;
  const floor = window.innerHeight - NOTE_H - 80;
  let best = { x: right, y: floor, score: Infinity };
  const columns = [right];
  for (let x = right - NOTE_W - 12; x > 12; x -= NOTE_W + 12) columns.push(x);
  columns.push(12);
  // right edge first, then left edge, then anywhere between
  for (const x of [right, 12, ...columns]) {
    for (let y = 72; y <= Math.max(72, floor); y += 24) {
      const score = covered(x, y);
      if (score < best.score) best = { x, y, score };
      if (!score) return best;
    }
  }
  return best;
}

function renderNotes() {
  const page = current;
  $("noteGone").classList.toggle("hidden", !(lastNote && screen === "write"));
  $("notes").replaceChildren(...page.notes.map((note) => noteElement(page, note)));
  [...$("notes").children].forEach((node) => node.fit());
}

function noteElement(page, note) {
  const node = el("div", { className: "note", tabIndex: 0 });
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", "Note. Drag it, or use the arrow keys");
  const tint = () => (node.style.background = TINTS[note.color || 0][settings.colorScheme === "dark" ? 2 : 1]);

  const area = el("textarea", { value: note.text, placeholder: "Jot it down", spellcheck: false });
  area.setAttribute("aria-label", "Note text");
  // past about 8 lines the text scrolls, fading at whichever edge has more
  const fades = () => {
    area.classList.toggle("more-above", area.scrollTop > 1);
    area.classList.toggle("more-below", area.scrollHeight - area.clientHeight - area.scrollTop > 4);
  };
  // call once the note is on screen, and whenever its height may have changed
  node.fit = () => {
    fades();
    place(node, note);
  };
  area.addEventListener("scroll", fades);
  area.addEventListener("input", () => {
    note.text = area.value;
    node.fit(); // a growing note near the bottom edge moves up to stay whole
    save(page);
  });

  const close = el("button", {
    className: "tool close",
    textContent: "×",
    onclick: () => {
      page.notes = page.notes.filter((n) => n !== note);
      lastNote = note;
      node.classList.add("leaving");
      setTimeout(renderNotes, 160);
      forgetNoteSoon();
      save(page);
    },
  });
  close.setAttribute("aria-label", "Remove note");

  const swatches = el("div", { className: "tool swatches" });
  TINTS.forEach(([name, light, dark], i) => {
    const dot = el("span");
    dot.style.background = settings.colorScheme === "dark" ? dark : light;
    const b = el("button", {}, dot);
    b.setAttribute("aria-label", name + " note");
    b.setAttribute("aria-pressed", i === (note.color || 0));
    b.onclick = () => {
      note.color = i;
      tint();
      [...swatches.children].forEach((c, j) => c.setAttribute("aria-pressed", i === j));
      save(page);
    };
    swatches.append(b);
  });

  // the whole note is the handle: a press becomes a drag only after 4px, so a click still types
  let drag = null;
  node.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    if (e.target === area && e.offsetX >= area.clientWidth) return; // that's the scrollbar
    drag = { sx: e.clientX, sy: e.clientY, x: node.offsetLeft, y: node.offsetTop, moved: false };
  });
  node.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!e.buttons) return drop();
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      node.setPointerCapture(e.pointerId);
      area.blur();
      node.classList.add("held");
    }
    note.x = clamp(drag.x + dx, maxX());
    note.y = clamp(drag.y + dy, maxY(node));
    place(node, note);
  });
  const drop = () => {
    if (drag && drag.moved) save(page);
    drag = null;
    node.classList.remove("held");
  };
  node.addEventListener("pointerup", drop);
  node.addEventListener("pointercancel", drop);
  node.addEventListener("keydown", (e) => {
    if (e.target !== node) return;
    const step = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[e.key];
    if (!step) return;
    e.preventDefault();
    note.x = clamp(node.offsetLeft + step[0], maxX());
    note.y = clamp(node.offsetTop + step[1], maxY(node));
    place(node, note);
    save(page);
  });

  node.append(area, close, swatches);
  tint();
  place(node, note);
  return node;
}

$("noteBtn").onclick = () => {
  setPanel(null);
  lastNote = null;
  renderNotes();
  const { x, y } = emptySpot();
  current.notes.push({ text: "", color: 0, x, y });
  renderNotes();
  $("notes").lastChild.classList.add("arriving");
  $("notes").lastChild.querySelector("textarea").focus();
  save();
};
$("undoNoteBtn").onclick = () => {
  const back = lastNote;
  if (back) current.notes.push(back);
  lastNote = null;
  renderNotes();
  if (back) $("notes").lastChild.classList.add("arriving");
  save();
};
window.addEventListener("resize", () => {
  if (!current) return;
  renderNotes();
  followPaper(); // lines re-wrap at the new width
});

// ---------------------------------------------------------------- past pages

const searchText = (p) => [p.title, p.content, ...p.notes.map((n) => n.text), ...p.tags.map((t) => "#" + t)].join(" ");
const titleOf = (p) =>
  p.title ? p.title : p.entryType === "video" ? "Video entry" : oneLine(p.content).slice(0, 80) || oneLine(p.notes.map((n) => n.text).join(" ")).slice(0, 80) || "A new page";

let listTimer;
function listSoon() {
  clearTimeout(listTimer);
  listTimer = setTimeout(renderPages, 400);
}

function renderPages() {
  const kept = pages.filter(hasSomething);
  const used = [...new Set(kept.flatMap((p) => p.tags))];
  if (!used.includes(tagFilter)) tagFilter = null;
  $("filters").replaceChildren(
    ...used.map((name) => {
      const b = el("button", { textContent: "#" + name });
      b.setAttribute("aria-pressed", name === tagFilter);
      b.onclick = () => {
        tagFilter = name === tagFilter ? null : name;
        renderPages();
      };
      return b;
    })
  );
  const q = $("search").value.toLowerCase();
  const shown = kept.filter((p) => (!tagFilter || p.tags.includes(tagFilter)) && searchText(p).toLowerCase().includes(q));
  $("pageList").replaceChildren(
    ...shown.map((p) => {
      const tags = p.tags.map((t) => "#" + t).join(" ");
      const open = el(
        "button",
        { className: "open", onclick: () => pickPage(p) },
        el("span", { className: "sub", textContent: whenEdited(p) + (tags ? " · " + tags : "") }),
        el("span", { className: "title", textContent: titleOf(p) })
      );
      if (p === current) open.setAttribute("aria-current", "page");
      const del = el("button", { className: "del", textContent: "Delete", onclick: (e) => deletePage(p, e.target.closest(".row")) });
      del.setAttribute("aria-label", "Delete page from " + shortWhen(p));
      return el("div", { className: "row" }, open, del);
    })
  );
  if (!shown.length) {
    $("pageList").append(el("p", { className: "empty", textContent: kept.length ? "No pages match your search." : "Your pages will show up here." }));
  }
  $("pageGone").classList.toggle("hidden", !lastPage);
}

function pickPage(page) {
  setBrowsing(false);
  openPage(page);
}

// Deleted pages are moved to a .trash folder, never erased.
async function deletePage(page, row) {
  const res = await api.trashEntry(page.id);
  if (!res.ok) return toast("Couldn't delete: " + res.error);
  const wasOpen = page === current;
  if (wasOpen) {
    stopVoice();
    $("tagInput").value = "";
  }
  pages = pages.filter((p) => p !== page);
  lastPage = { page, wasOpen };
  row.classList.add("leaving");
  await new Promise((done) => setTimeout(done, 150));
  if (wasOpen) await openToday();
  renderPages();
}
$("undoPageBtn").onclick = async () => {
  const { page, wasOpen } = lastPage;
  const res = await api.restoreEntry(page.id);
  if (!res.ok) return toast("Couldn't undo: " + res.error);
  lastPage = null;
  pages = [...pages, page].sort((a, b) => b.ts.localeCompare(a.ts));
  if (wasOpen) openPage(page);
  renderPages();
};
$("search").addEventListener("input", renderPages);
// The list lies over the page and goes away once it has done its job.
function setBrowsing(open) {
  if (browsing === open) return;
  browsing = open;
  $("pages").classList.toggle("hidden", !open);
  $("pagesBtn").setAttribute("aria-expanded", open);
  if (!open) return (lastPage = null);
  setPanel(null);
  addTag($("tagInput").value);
  $("search").value = "";
  renderPages();
  $("search").focus();
}
$("pagesBtn").onclick = () => {
  setBrowsing(!browsing);
  if (!browsing) editor.focus();
};
$("closePagesBtn").onclick = $("pagesBtn").onclick;
$("newPageBtn").onclick = newPage;
$("todayBtn").onclick = () => openToday();

// ---------------------------------------------------------------- timed session

function renderMinutes() {
  $("startBtn").textContent = `Write for ${settings.minutes} minutes`;
  $("shorterBtn").disabled = settings.minutes <= 5;
  $("longerBtn").disabled = settings.minutes >= 45;
}
function setMinutes(m) {
  settings.minutes = Math.min(45, Math.max(5, m));
  renderMinutes();
  api.setSettings({ minutes: settings.minutes });
}
$("shorterBtn").onclick = () => setMinutes(settings.minutes - 5);
$("longerBtn").onclick = () => setMinutes(settings.minutes + 5);

$("startBtn").onclick = async () => {
  if (current.entryType === "video") await openToday();
  const total = settings.minutes * 60;
  session = { total, endsAt: Date.now() + total * 1000, startWords: countWords(current.content), keep: false };
  showScreen("session");
  renderSession();
  editor.focus();
};

function renderSession() {
  const left = Math.max(0, Math.round((session.endsAt - Date.now()) / 1000));
  $("startBtn").textContent = clock(left) + " left";
  $("progress").style.width = 100 * (1 - left / session.total) + "%";
  $("keepBtn").textContent = session.keep ? "Delete is off" : "Turn off delete";
  $("keepBtn").setAttribute("aria-pressed", session.keep);
  if (!left) finishSession();
}

function finishSession() {
  const n = Math.max(0, countWords(current.content) - session.startWords);
  const ended = Date.now() >= session.endsAt - 500 ? "Time’s up." : "Session finished.";
  $("doneText").textContent = n ? `${ended} You wrote ${n === 1 ? "1 word." : n + " words."}` : ended;
  showScreen("done");
}
$("keepBtn").onclick = () => {
  session.keep = !session.keep;
  renderSession();
  editor.focus();
};
$("finishBtn").onclick = finishSession;
$("keepWritingBtn").onclick = () => {
  showScreen("write");
  editor.focus();
};
$("doneBtn").onclick = () => {
  showScreen("write");
  setBrowsing(true);
};

setInterval(() => {
  renderDate();
  if (screen === "session") renderSession();
}, 1000);

// ---------------------------------------------------------------- look

function applyLook() {
  const [size, measure] = SIZES[settings.size];
  const root = document.body.style;
  root.setProperty("--font", FONTS[settings.font]);
  root.setProperty("--size", size);
  root.setProperty("--measure", measure);
  document.body.classList.toggle("dark", settings.colorScheme === "dark");
  document.body.classList.toggle("typer", settings.font === "Typewriter");
  editor.placeholder = settings.font === "Typewriter" ? "Start typing…" : "What’s on your mind? Just start typing.";

  const option = (row, key, name, css) => {
    const b = el("button", { textContent: name });
    b.style.fontFamily = css || "";
    b.setAttribute("aria-pressed", settings[key] === name);
    b.onclick = () => changeLook(key, name);
    row.append(b);
  };
  $("fontRow").replaceChildren();
  $("sizeRow").replaceChildren();
  Object.entries(FONTS).forEach(([name, css]) => option($("fontRow"), "font", name, css));
  Object.keys(SIZES).forEach((name) => option($("sizeRow"), "size", name));
  $("soundBtn").classList.toggle("hidden", settings.font !== "Typewriter");
  $("soundBtn").textContent = settings.sound ? "Typing sounds: on" : "Typing sounds: off";
  $("themeBtn").textContent = settings.colorScheme === "dark" ? "Use light theme" : "Use dark theme";
  if (settings.font === "Typewriter" && settings.sound) readySound();
}

function changeLook(key, value) {
  settings[key] = value;
  api.setSettings({ [key]: value });
  applyLook();
  if (current) renderNotes();
  followPaper();
}

$("lookBtn").onclick = () => togglePanel("look");
$("moreBtn").onclick = () => togglePanel("more");
$("soundBtn").onclick = () => changeLook("sound", !settings.sound);
$("themeBtn").onclick = () => changeLook("colorScheme", settings.colorScheme === "dark" ? "light" : "dark");

$("fullscreenBtn").onclick = () => {
  setPanel(null);
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
};
$("filesBtn").onclick = () => {
  setPanel(null);
  api.openDataFolder();
};
$("pdfBtn").onclick = async () => {
  setPanel(null);
  if (!hasSomething(current)) return toast("Write something first, then save it as PDF.");
  await save();
  const words = oneLine(current.title || current.content).toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
  const res = await api.exportPDF(current.id, words.slice(0, 4).join("-") || "freewrite");
  if (!res.ok && !res.canceled) toast("Couldn't save the PDF: " + res.error);
};

// ---------------------------------------------------------------- find in my writing
// Matches words on this computer. Meaning-based (AI) search needs a service to be chosen.

const SKIP = ["what", "about", "that", "this", "have", "with", "when", "where", "said", "write", "wrote", "did"];

function findMatches(query) {
  const words = (query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !SKIP.includes(w));
  const hit = (t) => words.some((w) => t.toLowerCase().includes(w));
  const found = [];
  for (const p of pages) {
    const line = p.content.split("\n").find(hit);
    const noteHit = p.notes.find((n) => hit(n.text));
    const tagHit = p.tags.find(hit);
    const titleHit = p.title && hit(p.title);
    if (line) found.push({ page: p, where: shortWhen(p), text: oneLine(line).slice(0, 90) });
    else if (noteHit) found.push({ page: p, where: shortWhen(p) + " · note", text: oneLine(noteHit.text).slice(0, 90) });
    else if (tagHit) found.push({ page: p, where: shortWhen(p) + " · #" + tagHit, text: titleOf(p) });
    else if (titleHit) found.push({ page: p, where: shortWhen(p), text: p.title });
  }
  return found;
}

function renderHint() {
  $("haloHint").textContent = "Find in my writing";
  $("haloHint").classList.toggle("show", !panel && !settings.findSeen);
  // the label steps aside while a menu is open
  document.body.classList.toggle("popping", !!panel);
}

$("halo").onclick = () => {
  if (!settings.findSeen) {
    settings.findSeen = true;
    api.setSettings({ findSeen: true });
  }
  togglePanel("find");
  if (panel === "find") $("findInput").focus();
};
$("findInput").addEventListener("input", () => $("findResults").replaceChildren());
$("findInput").addEventListener("keydown", (e) => {
  const query = e.target.value.trim();
  if (e.key !== "Enter" || !query) return;
  e.preventDefault();
  const found = findMatches(query);
  $("findResults").replaceChildren(
    ...found.map((r) =>
      el("button", { onclick: () => openPage(r.page) }, el("span", { className: "sub", textContent: r.where }), el("span", { textContent: r.text }))
    )
  );
  if (!found.length) $("findResults").append(el("p", { textContent: "Nothing found. Try another word." }));
});

// ---------------------------------------------------------------- research pane

let hasWebPage = false;
let readerOn = true;
const researchShown = () => researching && screen === "write";

// The web page is a separate native view; tell the main process where it goes.
function placeView() {
  // while the pane is sliding the page view waits, then lands in its final place
  if (!researchShown() || !hasWebPage || $("research").getAnimations().length) return api.researchPlace(null);
  const r = $("researchBody").getBoundingClientRect();
  api.researchPlace({ x: r.left + 1, y: r.top, width: r.width - 1, height: r.height });
}

// The page takes its new width at once, so lines re-break a single time, and then glides
// from where it was in step with the pane.
let slides = [];
function slidePage(change) {
  const typer = settings.font === "Typewriter";
  const parts = [$("metaLeft"), $("clock"), $("titleInput"), $("tagLine"), $("sheetArea"), $("roller"), document.querySelector("#writeBar .right")];
  const spot = (part) => {
    const box = (part === $("sheetArea") ? (typer ? $("sheet") : editor) : part).getBoundingClientRect();
    if (typer && (part === $("sheetArea") || part === $("roller"))) return box.left + box.width / 2;
    return part === $("sheetArea") ? box.left + parseFloat(getComputedStyle(editor).paddingLeft) : box.left;
  };
  const before = parts.map(spot);
  slides.forEach((s) => s.cancel());
  change();
  if (calmMotion.matches) return;
  slides = parts.flatMap((part, i) => {
    const by = before[i] - spot(part);
    if (Math.abs(by) < 1) return [];
    return part.animate([{ transform: `translateX(${by}px)` }, { transform: "none" }], { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
  });
  // the timer comes back once the buttons have cleared its place
  if (!researchShown()) slides.push($("timerPill").animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], 300));
}

function renderResearch() {
  const shown = researchShown();
  const moving = document.body.classList.contains("researching") !== shown;
  $("researchHint").classList.toggle("hidden", hasWebPage);
  if (!moving) return requestAnimationFrame(placeView);
  slidePage(() => {
    document.body.classList.toggle("researching", shown);
    $("research").classList.toggle("hidden", !shown);
    $("researchBtn").setAttribute("aria-expanded", shown);
    followPaper();
  });
  for (const node of $("notes").children) {
    node.classList.add("sliding");
    node.fit();
    setTimeout(() => node.classList.remove("sliding"), 260);
  }
  requestAnimationFrame(placeView);
}

function toggleResearch() {
  researching = !researching;
  setPanel(null);
  renderResearch();
  (researching ? $("address") : editor).focus();
}
$("researchBtn").onclick = toggleResearch;
$("closeResearchBtn").onclick = () => {
  toggleResearch();
  api.researchClose();
  hasWebPage = false;
  $("address").value = "";
  $("backBtn").disabled = true;
};
$("research").addEventListener("transitionend", (e) => {
  if (e.target !== $("research") || e.propertyName !== "transform") return;
  placeView();
});
window.addEventListener("resize", placeView);
$("researchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const query = $("address").value.trim();
  if (!query) return;
  hasWebPage = true;
  $("researchHint").classList.add("hidden");
  placeView();
  api.researchOpen(query);
});
$("backBtn").onclick = () => api.researchBack();
$("readerBtn").onclick = () => {
  readerOn = !readerOn;
  $("readerBtn").textContent = readerOn ? "Show full page" : "Show text only";
  api.researchReader(readerOn);
};
$("quoteBtn").onclick = async () => {
  const picked = (await api.researchSelection()).trim();
  if (!picked) return toast("Select some words on the page first.");
  if (current.entryType === "video") return toast("Open a written page first.");
  const quote = `“${picked}”`;
  current.content = current.content ? `${current.content.replace(/\n+$/, "")}\n\n${quote}\n` : quote + "\n";
  editor.value = current.content;
  save();
  followPaper();
};
api.onResearchState(({ url, canGoBack, error }) => {
  if (url && document.activeElement !== $("address")) $("address").value = url;
  $("backBtn").disabled = !canGoBack;
  if (error) toast(error);
});

// ---------------------------------------------------------------- init

document.addEventListener("pointerdown", (e) => {
  if (panel && !e.target.closest(".pop, #halo, #lookBtn, #moreBtn")) setPanel(null);
  if (browsing && !e.target.closest("#pages, #pagesBtn, #toast")) setBrowsing(false);
});

async function loadPages() {
  const { entries } = await api.listEntries();
  pages = entries.map((e) => ({
    id: e.id,
    ts: e.ts,
    content: e.entryType === "video" ? "" : fromFile(e.content),
    title: e.title,
    tags: e.tags,
    notes: e.notes,
    entryType: e.entryType,
    videoPath: e.videoPath,
    edited: e.edited,
  }));
}

// wait for voice.js too: opening a page uses it
document.addEventListener("DOMContentLoaded", async () => {
  Object.assign(settings, await api.getSettings());
  if (!FONTS[settings.font]) settings.font = "Clean";
  if (!SIZES[settings.size]) settings.size = "Medium";
  applyLook();
  renderMinutes();
  await loadPages();
  await openToday();
});
