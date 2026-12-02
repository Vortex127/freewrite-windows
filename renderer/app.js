// freewrite for Windows — renderer logic
// Faithful port of ContentView.swift from farzaa/freewrite (macOS/SwiftUI).

// ---------------------------------------------------------------- constants

const AI_CHAT_PROMPT = `below is my journal entry. wyt? talk through it with me like a friend. don't therpaize me and give me a whole breakdown, don't repeat my thoughts with headings. really take all of this, and tell me back stuff truly as if you're an old homie.

Keep it casual, dont say yo, help me make new connections i don't see, comfort, validate, challenge, all of it. dont be afraid to say a lot. format with markdown headings if needed.

do not just go through every single thing i say, and say it back to me. you need to proccess everythikng is say, make connections i don't see it, and deliver it all back to me as a story that makes me feel what you think i wanna feel. thats what the best therapists do.

ideally, you're style/tone should sound like the user themselves. it's as if the user is hearing their own tone but it should still feel different, because you have different things to say and don't just repeat back they say.

else, start by saying, "hey, thanks for showing me this. my thoughts:"

my entry:`;

const CLAUDE_PROMPT = `Take a look at my journal entry below. I'd like you to analyze it and respond with deep insight that feels personal, not clinical.
Imagine you're not just a friend, but a mentor who truly gets both my tech background and my psychological patterns. I want you to uncover the deeper meaning and emotional undercurrents behind my scattered thoughts.
Keep it casual, dont say yo, help me make new connections i don't see, comfort, validate, challenge, all of it. dont be afraid to say a lot. format with markdown headings if needed.
Use vivid metaphors and powerful imagery to help me see what I'm really building. Organize your thoughts with meaningful headings that create a narrative journey through my ideas.
Don't just validate my thoughts - reframe them in a way that shows me what I'm really seeking beneath the surface. Go beyond the product concepts to the emotional core of what I'm trying to solve.
Be willing to be profound and philosophical without sounding like you're giving therapy. I want someone who can see the patterns I can't see myself and articulate them in a way that feels like an epiphany.
Start with 'hey, thanks for showing me this. my thoughts:' and then use markdown headings to structure your response.

Here's my journal entry:`;

const PLACEHOLDER_OPTIONS = [
  "Begin writing",
  "Pick a thought and go",
  "Start typing",
  "What's on your mind",
  "Just start",
  "Type your first thought",
  "Start with one sentence",
  "Just say it",
];

const FONT_SIZES = [16, 18, 20, 22, 24, 26];
const DEFAULT_TIMER_SECONDS = 900; // 15 minutes
const MAX_TIMER_SECONDS = 2700;    // 45 minutes

const FONT_FAMILIES = {
  Lato: '"Lato", sans-serif',
  Arial: '"Arial", sans-serif',
  System: '"Segoe UI", system-ui, sans-serif',
  Serif: '"Times New Roman", serif',
};

const RANDOM_FONT_FALLBACKS = [
  "Calibri", "Cambria", "Consolas", "Corbel", "Candara", "Georgia", "Verdana",
  "Tahoma", "Trebuchet MS", "Comic Sans MS", "Palatino Linotype", "Century Gothic",
];

// ---------------------------------------------------------------- state

let entries = [];                 // [{id, uuid, ts, date, filename, previewText, entryType, videoFilename, videoPath, content, isWelcome}]
let text = "";
let selectedEntryId = null;       // entry id = entryBase "[uuid]-[ts]"
let currentVideoPath = null;      // absolute path when viewing a video entry
let showingSidebar = false;
let colorScheme = "light";
let fontSize = 16;
let selectedFont = "Lato";        // key: Lato | Arial | System | Serif | random:<Family>
let randomFontFamily = null;
let timerIsRunning = false;
let timeRemaining = DEFAULT_TIMER_SECONDS;
let backspaceDisabled = false;
let lastClickTime = null;
let isHoveringTimer = false;

// video recorder state
let recorderStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let recordingExt = ".webm";
let recordingTimerInterval = null;
let recordingTime = 0;
let isRecording = false;
let isPreparingVideoRecording = false;
let activeTranscriptionSession = null;
let committedTranscriptText = "";
let transcriptFinalResolve = null;
let recordedBlob = null;

// ---------------------------------------------------------------- dom

const $ = (id) => document.getElementById(id);
const editorEl = $("editor");
const videoPlayerEl = $("videoPlayer");
const bottomNavEl = $("bottomNav");
const sidebarEl = $("sidebar");
const entryListEl = $("entryList");
const timerBtn = $("timerBtn");
const chatMenuEl = $("chatMenu");
const permPopoverEl = $("videoPermissionPopover");

// ---------------------------------------------------------------- utils

const pad2 = (n) => String(n).padStart(2, "0");

function formatTimer(seconds) {
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}:${pad2(secs)}`;
}

function formatRecordingTime(seconds) {
  return formatTimer(seconds);
}

function todayString() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function isFromToday(entry) {
  return entry.ts.startsWith(todayString());
}

function trimNewlines(s) {
  return s.replace(/^[\r\n]+/, "").replace(/[\r\n]+$/, "");
}

// Port of TextEditor binding: every entry starts with "\n\n" for breathing room.
function withLeadingNewlines(v) {
  if (!v.startsWith("\n\n")) {
    return "\n\n" + trimNewlines(v);
  }
  return v;
}

// Port of extractTitleFromContent
function extractTitleFromContent(content, date) {
  const trimmed = (content || "").trim();
  if (!trimmed) return `Entry ${date}`;
  const words = trimmed
    .replace(/\n/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/[.,!?;:"'()\[\]{}<>]/g, "").toLowerCase())
    .filter(Boolean);
  if (words.length >= 4) return `${words[0]}-${words[1]}-${words[2]}-${words[3]}`;
  if (words.length > 0) return words.join("-");
  return `Entry ${date}`;
}

// Port of finalizedTranscriptText: capitalize sentence starts, ensure terminal
// punctuation, split into paragraphs on double newlines.
function finalizeTranscript(raw) {
  if (!raw) return "";
  const capitalizeSentenceStart = (t) => {
    const idx = t.search(/[A-Za-z]/);
    if (idx === -1) return t;
    return t.slice(0, idx) + t[idx].toUpperCase() + t.slice(idx + 1);
  };
  const endsWithTerminalPunctuation = (t) => /[.!?…]$/.test(t.trim());

  const paragraphs = raw
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((p) => {
      let normalized = capitalizeSentenceStart(p);
      if (!endsWithTerminalPunctuation(normalized)) normalized += ".";
      return normalized;
    });

  return paragraphs.join("\n\n");
}

// ---------------------------------------------------------------- entries

function findEntry(id) {
  return entries.find((e) => e.id === id) || null;
}

async function saveEntry(entry, contentOverride) {
  const content = contentOverride !== undefined ? contentOverride : text;
  await window.freewrite.saveEntry(entry.filename, content);
}

async function loadExistingEntries() {
  const { entries: loaded } = await window.freewrite.listEntries();
  entries = loaded;
  renderSidebar();
}

function updatePreviewText(entry) {
  const preview = text.replace(/\n/g, " ").trim();
  entry.previewText = entry.entryType === "video" ? "Video Entry" : preview.slice(0, 30);
  entry.content = text;
}

// Port of the launch-selection decision tree.
async function selectEntryOnLaunch() {
  if (entries.length === 0) {
    await createNewEntry(true); // first time user → welcome entry
    return;
  }
  const newest = entries[0];
  if (newest.entryType === "video") {
    await createNewEntry(false); // never open directly into video on launch
    return;
  }
  const hasEmptyEntryToday = entries.some((e) => e.entryType === "text" && isFromToday(e) && !e.content.replace(/\n/g, " ").trim());
  const hasOnlyWelcomeEntry = entries.length === 1 && newest.isWelcome;

  if (!hasEmptyEntryToday && !hasOnlyWelcomeEntry) {
    await createNewEntry(false);
    return;
  }
  const todayEmpty = entries.find((e) => e.entryType === "text" && isFromToday(e) && !e.content.replace(/\n/g, " ").trim());
  if (todayEmpty) {
    selectEntry(todayEmpty);
  } else if (hasOnlyWelcomeEntry) {
    selectEntry(entries[0]);
  } else if (entries.length > 0) {
    selectEntry(entries[0]);
  }
}

async function createNewEntry(welcome) {
  const res = await window.freewrite.createEntry(welcome);
  if (!res.ok) {
    console.error("Error creating entry:", res.error);
    return;
  }
  const newEntry = {
    id: res.entryBase,
    uuid: res.entryBase.match(/\[(.*?)\]/)[1],
    ts: res.entryBase.match(/\[(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})\]/)[1],
    date: displayDateFromTs(res.entryBase.match(/\[(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})\]/)[1]),
    filename: res.filename,
    previewText: "",
    entryType: "text",
    videoFilename: null,
    videoPath: null,
    content: res.content,
    isWelcome: res.content.includes("Welcome to Freewrite"),
  };
  entries.unshift(newEntry);
  selectedEntryId = newEntry.id;
  currentVideoPath = null;

  if (welcome) {
    text = res.content; // welcome keeps its own layout
    $("copyTranscriptBtn").classList.add("hidden");
  } else {
    text = withLeadingNewlines("");
    editorEl.placeholder = PLACEHOLDER_OPTIONS[Math.floor(Math.random() * PLACEHOLDER_OPTIONS.length)];
  }
  renderEditor();
  await saveEntry(newEntry, text);
  renderSidebar();
}

function displayDateFromTs(ts) {
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[parseInt(m[2], 10) - 1]} ${parseInt(m[3], 10)}`;
}

function selectEntry(entry) {
  if (selectedEntryId === entry.id) return;
  if (selectedEntryId) {
    // Save current entry BEFORE switching — no data loss on rapid switching.
    const current = findEntry(selectedEntryId);
    if (current && current.entryType === "text") {
      updatePreviewText(current);
      saveEntry(current, text);
    }
  }
  selectedEntryId = entry.id;
  loadEntry(entry);
  renderSidebar();
}

function fileUrlForPath(p) {
  // [uuid]-[ts] filenames contain brackets — encode the URL properly
  return encodeURI("file:///" + p.replace(/\\/g, "/"));
}

async function loadEntry(entry) {
  if (entry.entryType === "video") {
    currentVideoPath = entry.videoPath;
    text = "";
    videoPlayerEl.src = fileUrlForPath(entry.videoPath);
    videoPlayerEl.classList.remove("hidden");
    editorEl.classList.add("hidden");
    videoPlayerEl.play().catch(() => {});
    await updateCopyTranscriptVisibility(entry);
  } else {
    currentVideoPath = null;
    videoPlayerEl.removeAttribute("src");
    videoPlayerEl.classList.add("hidden");
    editorEl.classList.remove("hidden");
    const { content } = await window.freewrite.readEntry(entry.filename);
    text = withLeadingNewlines(content ?? "");
    entry.content = text;
    renderEditor();
    $("copyTranscriptBtn").classList.add("hidden");
  }
}

async function updateCopyTranscriptVisibility(entry) {
  const btn = $("copyTranscriptBtn");
  const { transcript } = await window.freewrite.loadTranscript(entry.videoPath);
  const hasTranscript = transcript != null && transcript.trim().length > 0;
  btn.classList.toggle("hidden", !(entry.entryType === "video" && hasTranscript));
  btn.dataset.transcript = hasTranscript ? transcript : "";
}

// ---------------------------------------------------------------- rendering

function renderEditor() {
  editorEl.value = text;
  editorEl.focus();
}

function currentFontFamilyCss() {
  if (selectedFont.startsWith("random:")) {
    return `"${selectedFont.slice("random:".length)}", sans-serif`;
  }
  return FONT_FAMILIES[selectedFont] || FONT_FAMILIES.Lato;
}

function applyEditorStyle() {
  editorEl.style.fontFamily = currentFontFamilyCss();
  editorEl.style.fontSize = fontSize + "px";
  editorEl.style.lineHeight = "1.5";
  $("fontSizeBtn").textContent = fontSize + "px";
  document.querySelectorAll(".font-btn").forEach((b) => {
    const key = b.dataset.font;
    const isActive =
      (key === "random" && selectedFont.startsWith("random:")) || key === selectedFont;
    b.classList.toggle("active", isActive);
  });
  const rf = $("randomFontBtn");
  if (selectedFont.startsWith("random:")) {
    const fam = selectedFont.slice("random:".length);
    rf.textContent = "Random · " + fam;
    rf.title = fam;
  } else {
    rf.textContent = "Random";
    rf.title = "Pick a random installed font";
  }
}

function renderSidebar() {
  entryListEl.innerHTML = "";
  if (entries.length === 0) {
    const li = document.createElement("li");
    li.className = "sidebar-empty";
    li.textContent = "No entries yet.";
    entryListEl.appendChild(li);
    return;
  }
  for (const entry of entries) {
    const li = document.createElement("li");
    li.className = "entry-row" + (entry.id === selectedEntryId ? " selected" : "");
    li.title = entry.entryType === "video" ? "Video Entry" : entry.previewText;

    if (entry.entryType === "video") {
      const img = document.createElement("img");
      img.className = "entry-thumb";
      img.alt = "";
      if (entry.videoPath) {
        window.freewrite.getThumbnail(entry.videoPath).then((dataUrl) => {
          if (dataUrl) img.src = dataUrl;
        });
      }
      li.appendChild(img);
    }

    const textWrap = document.createElement("div");
    textWrap.className = "entry-row-text";

    const preview = document.createElement("div");
    preview.className = "entry-preview";
    preview.textContent =
      entry.entryType === "video" ? "📹 Video Entry" : entry.previewText || " ";

    const dateEl = document.createElement("div");
    dateEl.className = "entry-date";
    dateEl.textContent = entry.date;

    textWrap.appendChild(preview);
    textWrap.appendChild(dateEl);
    li.appendChild(textWrap);

    const actions = document.createElement("div");
    actions.className = "entry-actions";

    const exportBtn = document.createElement("button");
    exportBtn.className = "entry-action-btn";
    exportBtn.textContent = "PDF";
    exportBtn.title = "Export as PDF";
    exportBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      exportEntryAsPDF(entry);
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.className = "entry-action-btn";
    deleteBtn.textContent = "✕";
    deleteBtn.title = "Delete entry";
    deleteBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm("Delete this entry? This cannot be undone.")) return;
      await deleteEntry(entry);
    });

    actions.appendChild(exportBtn);
    actions.appendChild(deleteBtn);
    li.appendChild(actions);

    li.addEventListener("click", () => selectEntry(entry));
    entryListEl.appendChild(li);
  }
}

// ---------------------------------------------------------------- actions

async function deleteEntry(entry) {
  await window.freewrite.deleteEntry(entry.filename);
  entries = entries.filter((e) => e.id !== entry.id);
  if (selectedEntryId === entry.id) {
    if (entries.length > 0) {
      selectEntry(entries[0]);
    } else {
      await createNewEntry(false);
    }
  } else {
    renderSidebar();
  }
}

async function exportEntryAsPDF(entry) {
  if (selectedEntryId === entry.id && entry.entryType === "text") {
    updatePreviewText(entry);
    await saveEntry(entry, text);
  }
  const { content } = await window.freewrite.readEntry(entry.filename);
  const title = extractTitleFromContent(content, entry.date);
  await window.freewrite.exportPDF(entry.filename, title);
}

// ---------------------------------------------------------------- timer

timerBtn.addEventListener("click", () => {
  const now = Date.now();
  if (lastClickTime && now - lastClickTime < 300) {
    // double click → reset
    timeRemaining = DEFAULT_TIMER_SECONDS;
    timerIsRunning = false;
    lastClickTime = null;
    updateTimerUI();
    updateNavFade();
  } else {
    timerIsRunning = !timerIsRunning;
    lastClickTime = now;
    updateTimerUI();
    updateNavFade();
  }
});

timerBtn.addEventListener("dblclick", (e) => e.preventDefault());

timerBtn.addEventListener("mouseenter", () => (isHoveringTimer = true));
timerBtn.addEventListener("mouseleave", () => (isHoveringTimer = false));

// scroll wheel over timer: adjust in 5-minute increments (clamped 0..45min)
timerBtn.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (Math.abs(e.deltaY) < 0.1) return;
  const currentMinutes = Math.round(timeRemaining / 60);
  const direction = e.deltaY < 0 ? 5 : -5;
  const newMinutes = currentMinutes + direction;
  const roundedMinutes = Math.round(newMinutes / 5) * 5;
  timeRemaining = Math.min(Math.max(roundedMinutes * 60, 0), MAX_TIMER_SECONDS);
  updateTimerUI();
  if (navigator.vibrate) navigator.vibrate(10); // haptic-ish feedback
});

function updateTimerUI() {
  timerBtn.textContent = formatTimer(timeRemaining);
  timerBtn.classList.toggle("running", timerIsRunning);
}

// nav fade behavior: while running, nav fades out after 1s (hover reveals)
let navFadeTimeout = null;
function updateNavFade() {
  clearTimeout(navFadeTimeout);
  if (timerIsRunning && timeRemaining > 0) {
    navFadeTimeout = setTimeout(() => bottomNavEl.classList.add("faded"), 1000);
  } else {
    bottomNavEl.classList.remove("faded");
  }
}

setInterval(() => {
  if (timerIsRunning && timeRemaining > 0) {
    timeRemaining -= 1;
    updateTimerUI();
  } else if (timeRemaining === 0 && timerIsRunning) {
    timerIsRunning = false;
    updateTimerUI();
    updateNavFade(); // nav fades back in when timer expires
  }
}, 1000);

// ---------------------------------------------------------------- editor events

editorEl.addEventListener("input", () => {
  let v = editorEl.value;
  if (!v.startsWith("\n\n")) {
    const fixed = withLeadingNewlines(v);
    if (fixed !== v) {
      const caret = editorEl.selectionStart + fixed.length - v.length;
      v = fixed;
      editorEl.value = fixed;
      try { editorEl.setSelectionRange(caret, caret); } catch {}
    }
  }
  text = v;

  // auto-save on every change
  const current = findEntry(selectedEntryId);
  if (current && current.entryType === "text") {
    updatePreviewText(current);
    saveEntry(current, text);
    const row = entryListEl.querySelector(".entry-row.selected .entry-preview");
    if (row) row.textContent = current.previewText || " ";
  }
});

// backspace disable mechanism — swallow the event, keep forward momentum
window.addEventListener("keydown", (e) => {
  if (!backspaceDisabled) return;
  if (e.key === "Backspace" || e.key === "Delete") {
    e.preventDefault();
    e.stopPropagation();
  }
});
editorEl.addEventListener("beforeinput", (e) => {
  if (!backspaceDisabled) return;
  if (e.inputType === "deleteContentBackward" || e.inputType === "deleteContentForward") {
    e.preventDefault();
  }
});
editorEl.addEventListener("paste", (e) => {
  if (!backspaceDisabled) return;
  // pasting then deleting is bypassed anyway; block paste to keep the lock honest
  e.preventDefault();
});

// ---------------------------------------------------------------- fonts

$("fontSizeBtn").addEventListener("click", () => {
  const idx = FONT_SIZES.indexOf(fontSize);
  fontSize = FONT_SIZES[(idx + 1) % FONT_SIZES.length];
  applyEditorStyle();
});

document.querySelectorAll(".font-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.font;
    if (key === "random") {
      pickRandomFont();
    } else {
      selectedFont = key;
    }
    applyEditorStyle();
  });
});

let installedFontFamilies = null;

async function enumerateInstalledFonts() {
  if (installedFontFamilies) return installedFontFamilies;
  try {
    // Local Font Access API (Chromium) — prompts once for permission
    const handles = await window.queryLocalFonts();
    const fams = new Set();
    for (const h of handles) fams.add(h.family);
    const standard = new Set(["Lato", "Arial", "Segoe UI", "Times New Roman"]);
    installedFontFamilies = [...fams].filter((f) => !standard.has(f));
  } catch {
    installedFontFamilies = RANDOM_FONT_FALLBACKS;
  }
  if (!installedFontFamilies.length) installedFontFamilies = RANDOM_FONT_FALLBACKS;
  return installedFontFamilies;
}

async function pickRandomFont() {
  const fonts = await enumerateInstalledFonts();
  const fam = fonts[Math.floor(Math.random() * fonts.length)];
  randomFontFamily = fam;
  selectedFont = "random:" + fam;
}

// ---------------------------------------------------------------- theme

$("themeBtn").addEventListener("click", async () => {
  colorScheme = colorScheme === "light" ? "dark" : "light";
  applyTheme();
  await window.freewrite.setSettings({ colorScheme });
});

function applyTheme() {
  document.body.classList.toggle("dark", colorScheme === "dark");
  $("themeBtn").textContent = colorScheme === "dark" ? "☀️" : "🌙";
}

// ---------------------------------------------------------------- chat

let chatMenuOpen = false;

$("chatBtn").addEventListener("click", async () => {
  chatMenuOpen = !chatMenuOpen;
  if (chatMenuOpen) {
    // position above the chat button
    const rect = $("chatBtn").getBoundingClientRect();
    chatMenuEl.style.left = Math.min(rect.left, window.innerWidth - 200) + "px";
    const tooLong = currentChatSourceText().length > 5000; // URLs >6000 chars fail in some browsers
    $("copyPromptBtn").classList.toggle("hidden", !tooLong);
    chatMenuEl.classList.remove("hidden");
  } else {
    chatMenuEl.classList.add("hidden");
  }
});

document.addEventListener("click", (e) => {
  if (chatMenuOpen && !chatMenuEl.contains(e.target) && e.target !== $("chatBtn")) {
    chatMenuOpen = false;
    chatMenuEl.classList.add("hidden");
  }
});

function currentChatSourceText() {
  if (currentVideoPath) {
    const t = $("copyTranscriptBtn").dataset.transcript;
    if (t) return t.trim();
    return "";
  }
  return text.trim();
}

function encodedChatUrl(base, prompt, source) {
  const fullText = prompt + "\n\n" + source;
  return base + encodeURIComponent(fullText);
}

$("chatGPTBtn").addEventListener("click", async () => {
  const url = encodedChatUrl("https://chat.openai.com/?prompt=", AI_CHAT_PROMPT, currentChatSourceText());
  await window.freewrite.openExternal(url);
  closeChatMenu();
});

$("claudeBtn").addEventListener("click", async () => {
  const url = encodedChatUrl("https://claude.ai/new?q=", CLAUDE_PROMPT, currentChatSourceText());
  await window.freewrite.openExternal(url);
  closeChatMenu();
});

$("copyPromptBtn").addEventListener("click", async () => {
  await window.freewrite.writeClipboard(AI_CHAT_PROMPT + "\n\n" + currentChatSourceText());
  closeChatMenu();
});

function closeChatMenu() {
  chatMenuOpen = false;
  chatMenuEl.classList.add("hidden");
}

$("copyTranscriptBtn").addEventListener("click", () => {
  const t = $("copyTranscriptBtn").dataset.transcript;
  if (t) window.freewrite.writeClipboard(t);
});

// ---------------------------------------------------------------- backspace / fullscreen / new entry / history

$("backspaceBtn").addEventListener("click", () => {
  backspaceDisabled = !backspaceDisabled;
  $("backspaceBtn").classList.toggle("active", backspaceDisabled);
  $("backspaceBtn").title = backspaceDisabled ? "Backspace locked" : "Toggle backspace lock";
});

$("fullscreenBtn").addEventListener("click", () => {
  if (document.fullscreenElement) {
    document.exitFullscreen();
  } else {
    document.documentElement.requestFullscreen();
  }
});

$("newEntryBtn").addEventListener("click", () => createNewEntry(false));

$("historyBtn").addEventListener("click", () => {
  showingSidebar = !showingSidebar;
  sidebarEl.classList.toggle("hidden", !showingSidebar);
});

$("dataFolderLink").addEventListener("click", () => window.freewrite.openDataFolder());

// ---------------------------------------------------------------- video recording

const VIDEO_MIME_CANDIDATES = [
  ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", ".mp4"],
  ["video/mp4", ".mp4"],
  ["video/webm;codecs=vp9,opus", ".webm"],
  ["video/webm;codecs=vp8,opus", ".webm"],
  ["video/webm", ".webm"],
];

function pickRecorderMime() {
  for (const [mime, ext] of VIDEO_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
    } catch {}
  }
  return { mime: "", ext: ".webm" };
}

$("videoBtn").addEventListener("click", () => {
  if (isPreparingVideoRecording) return;
  startVideoRecordingPreflight();
});

async function startVideoRecordingPreflight() {
  isPreparingVideoRecording = true;
  $("videoBtn").textContent = "⏳";
  hidePermPopover();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showPermPopover(["Camera capture is not available on this machine."]);
    finishPreflight(false);
    return;
  }

  try {
    recorderStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  } catch (err) {
    const missing = [];
    if (err.name === "NotAllowedError") {
      missing.push("Camera/microphone access was denied. Allow it in Windows Settings > Privacy > Camera and Microphone, then try again.");
    } else {
      missing.push("Could not open the camera: " + err.message);
    }
    showPermPopover(missing);
    finishPreflight(false);
    return;
  }

  // camera session fully ready → present recorder (plain swap, no transition)
  $("cameraPreview").srcObject = recorderStream;
  $("recorderOverlay").classList.remove("hidden");
  bottomNavEl.style.visibility = "hidden";
  finishPreflight(true);
}

function finishPreflight(ok) {
  isPreparingVideoRecording = false;
  $("videoBtn").textContent = ok ? "🎥" : "🎥";
}

$("recorderClose").addEventListener("click", () => dismissRecorder({ discard: true }));

$("recorderToggle").addEventListener("click", () => {
  if (!isRecording) startRecording();
  else stopRecording();
});

async function startRecording() {
  const { mime, ext } = pickRecorderMime();
  recordingExt = ext;
  recordedChunks = [];
  try {
    mediaRecorder = mime
      ? new MediaRecorder(recorderStream, { mimeType: mime })
      : new MediaRecorder(recorderStream);
  } catch (err) {
    console.error("MediaRecorder failed:", err);
    $("recorderStatus").textContent = "Recorder failed";
    return;
  }

  mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) recordedChunks.push(e.data);
  };
  mediaRecorder.onstop = () => {
    recordedBlob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || "video/webm" });
  };
  mediaRecorder.start();

  isRecording = true;
  recordingTime = 0;
  $("recorderToggle").textContent = "Stop Recording";
  $("recorderToggle").classList.add("recording");
  $("recorderStatus").textContent = "Recording";
  $("recorderTimer").textContent = "0:00";

  // speech transcription runs in the background during recording
  committedTranscriptText = "";
  activeTranscriptionSession = crypto.randomUUID();
  const res = await window.freewrite.startTranscription(activeTranscriptionSession);
  if (!res.ok) {
    activeTranscriptionSession = null;
    $("recorderStatus").textContent = "Recording (transcription unavailable)";
  }

  recordingTimerInterval = setInterval(() => {
    recordingTime += 1;
    $("recorderTimer").textContent = formatRecordingTime(recordingTime);
  }, 1000);
}

async function stopRecording() {
  clearInterval(recordingTimerInterval);
  recordingTimerInterval = null;
  isRecording = false;
  $("recorderToggle").textContent = "Start Recording";
  $("recorderToggle").classList.remove("recording");
  $("recorderStatus").textContent = "Finishing…";

  // stop recorder, wait for blob
  const blobReady = new Promise((resolve) => {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.addEventListener("stop", resolve, { once: true });
    } else resolve();
  });
  if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
  await blobReady;

  // stop transcription and wait for the final transcript (with timeout)
  let transcriptText = committedTranscriptText;
  if (activeTranscriptionSession) {
    const sessionId = activeTranscriptionSession;
    const finalPromise = new Promise((resolve) => (transcriptFinalResolve = resolve));
    await window.freewrite.stopTranscription(sessionId);
    const timeout = new Promise((r) => setTimeout(r, 5000));
    await Promise.race([finalPromise, timeout]);
    transcriptText = committedTranscriptText || transcriptText;
    activeTranscriptionSession = null;
  }

  dismissRecorder({ discard: false });
  await saveVideoEntry({ blob: recordedBlob, transcript: transcriptText });
  recordedBlob = null;
}

function dismissRecorder({ discard }) {
  if (discard && mediaRecorder && mediaRecorder.state === "recording") {
    try { mediaRecorder.stop(); } catch {}
  }
  if (activeTranscriptionSession) {
    window.freewrite.stopTranscription(activeTranscriptionSession);
    activeTranscriptionSession = null;
  }
  clearInterval(recordingTimerInterval);
  recordingTimerInterval = null;
  isRecording = false;
  $("recorderOverlay").classList.add("hidden");
  bottomNavEl.style.visibility = "visible";
  $("recorderToggle").textContent = "Start Recording";
  $("recorderToggle").classList.remove("recording");
  $("recorderStatus").textContent = "Camera ready";
  if (recorderStream) {
    recorderStream.getTracks().forEach((t) => t.stop());
    recorderStream = null;
  }
}

// Port of saveVideoEntry(from:transcript:)
async function saveVideoEntry({ blob, transcript }) {
  if (!blob) return;

  // If current selection is an empty text entry, replace it (mac behavior).
  const current = findEntry(selectedEntryId);
  let replacementEntry = null;
  if (current && current.entryType === "text" && !current.content.replace(/\n/g, " ").trim()) {
    replacementEntry = current;
  }

  let entryBase, filename, date, ts, uuid;
  if (replacementEntry) {
    entryBase = replacementEntry.id;
    filename = replacementEntry.filename;
    date = replacementEntry.date;
    ts = replacementEntry.ts;
    uuid = replacementEntry.uuid;
  } else {
    // create a fresh base via entries:create with empty content
    const res = await window.freewrite.createEntry(false);
    if (!res.ok) return;
    entryBase = res.entryBase;
    filename = res.filename;
    const m = entryBase.match(/\[(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})\]/);
    ts = m[1];
    uuid = entryBase.match(/\[(.*?)\]/)[1];
    date = displayDateFromTs(ts);
  }

  const dirRes = await window.freewrite.prepareVideoDir(entryBase);
  if (!dirRes.ok) return;
  const dir = dirRes.dir;

  // write video file
  const buffer = new Uint8Array(await blob.arrayBuffer());
  const saveRes = await window.freewrite.saveVideoFromBuffer(dir, recordingExt, buffer);
  if (!saveRes.ok) {
    console.error("Error saving video entry:", saveRes.error);
    return;
  }
  const videoPath = saveRes.videoPath;

  // thumbnail: first frame of the recording
  const dataUrl = await generateVideoThumbnail(blob);
  if (dataUrl) await window.freewrite.saveThumbnail(dir, dataUrl);

  // transcript
  const finalized = finalizeTranscript(transcript);
  if (finalized) await window.freewrite.saveTranscript(dir, finalized);

  // metadata .md — "Video Entry"
  await window.freewrite.saveEntry(filename, "Video Entry");

  const previewText = previewTextFromTranscript(finalized);
  const videoEntry = {
    id: entryBase,
    uuid,
    ts,
    date,
    filename,
    previewText,
    entryType: "video",
    videoFilename: videoPath.split(/[\\/]/).pop(),
    videoPath,
    content: "Video Entry",
    isWelcome: false,
  };

  if (replacementEntry) {
    entries = entries.map((e) => (e.id === entryBase ? videoEntry : e));
  } else {
    entries.unshift(videoEntry);
  }

  // select immediately and play (auto-play muted)
  selectedEntryId = videoEntry.id;
  currentVideoPath = videoPath;
  editorEl.classList.add("hidden");
  videoPlayerEl.classList.remove("hidden");
  videoPlayerEl.src = fileUrlForPath(videoPath);
  videoPlayerEl.play().catch(() => {});
  await updateCopyTranscriptVisibility(videoEntry);
  renderSidebar();
}

function previewTextFromTranscript(transcript) {
  if (transcript && transcript.trim()) return transcript.replace(/\n/g, " ").trim().slice(0, 30);
  return "Video Entry";
}

async function generateVideoThumbnail(blob) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = URL.createObjectURL(blob);
    const cleanup = (result) => {
      URL.revokeObjectURL(video.src);
      resolve(result);
    };
    video.addEventListener("loadeddata", () => {
      try {
        video.currentTime = Math.min(0.1, video.duration || 0.1);
      } catch {
        cleanup(null);
      }
    });
    video.addEventListener("seeked", () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext("2d").drawImage(video, 0, 0);
        cleanup(canvas.toDataURL("image/jpeg", 0.85));
      } catch {
        cleanup(null);
      }
    });
    video.addEventListener("error", () => cleanup(null));
    setTimeout(() => cleanup(null), 4000);
  });
}

// transcription events from main
window.freewrite.onTranscriptionPartial(({ text: t }) => {
  committedTranscriptText = t;
});
window.freewrite.onTranscriptionFinal(({ text: t }) => {
  if (t) committedTranscriptText = t;
  if (transcriptFinalResolve) {
    transcriptFinalResolve();
    transcriptFinalResolve = null;
  }
});

// permission popover helpers
function showPermPopover(items) {
  permPopoverEl.innerHTML = "";
  for (const item of items) {
    const div = document.createElement("div");
    div.style.marginBottom = "6px";
    div.textContent = item;
    permPopoverEl.appendChild(div);
  }
  // position above the video button
  const rect = $("videoBtn").getBoundingClientRect();
  permPopoverEl.style.left = Math.min(rect.left, window.innerWidth - 300) + "px";
  permPopoverEl.classList.remove("hidden");
}

function hidePermPopover() {
  permPopoverEl.classList.add("hidden");
}

document.addEventListener("click", (e) => {
  if (!permPopoverEl.classList.contains("hidden") && !permPopoverEl.contains(e.target) && e.target !== $("videoBtn")) {
    hidePermPopover();
  }
});

// ---------------------------------------------------------------- init

(async function init() {
  const settings = await window.freewrite.getSettings();
  colorScheme = settings.colorScheme === "dark" ? "dark" : "light";
  applyTheme();

  await loadExistingEntries();
  applyEditorStyle();
  updateTimerUI();
  editorEl.placeholder = PLACEHOLDER_OPTIONS[Math.floor(Math.random() * PLACEHOLDER_OPTIONS.length)];
  await selectEntryOnLaunch();
})();
