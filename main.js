// freewrite for Windows — Electron main process
// Faithful port of the macOS SwiftUI app (farzaa/freewrite).
// All data stays local: %USERPROFILE%\Documents\Freewrite\

const { app, BrowserWindow, Menu, ipcMain, dialog, shell, nativeTheme } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const research = require("./research");
const speech = require("./speech");

research.register(ipcMain);
speech.register(ipcMain);

// ---------------------------------------------------------------- directories

const documentsDir = path.join(os.homedir(), "Documents", "Freewrite");
const videosDir = path.join(documentsDir, "Videos");

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

ensureDir(documentsDir);
ensureDir(videosDir);

// ---------------------------------------------------------------- settings

const settingsPath = () => path.join(app.getPath("userData"), "settings.json");

function loadSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
  } catch {
    return {};
  }
}

function saveSettings(patch) {
  const next = Object.assign(loadSettings(), patch);
  try {
    fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), "utf8");
  } catch (err) {
    console.error("Error saving settings:", err);
  }
  return next;
}

// ---------------------------------------------------------------- helpers

function isValidDateString(s) {
  return /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}$/.test(s);
}

// Filename format: [UUID]-[YYYY-MM-DD-HH-mm-ss].md — identical to the mac app,
// so a Freewrite folder is interchangeable between mac and windows.
function makeEntryBase() {
  const uuid = crypto.randomUUID().toUpperCase();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(
    now.getHours()
  )}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  return `[${uuid}]-[${ts}]`;
}

const ENTRY_BASE = /^\[[0-9A-Fa-f-]+\]-\[\d{4}(-\d{2}){5}\]$/;

// Tags and sticky notes live beside the page, so the .md files stay plain text.
const metaDir = path.join(documentsDir, ".meta");
const trashDir = path.join(documentsDir, ".trash");
const metaPath = (base) => path.join(metaDir, base + ".json");

function readMeta(base) {
  try {
    const m = JSON.parse(fs.readFileSync(metaPath(base), "utf8"));
    return {
      title: typeof m.title === "string" ? m.title : "",
      tags: Array.isArray(m.tags) ? m.tags : [],
      notes: Array.isArray(m.notes) ? m.notes : [],
    };
  } catch {
    return { title: "", tags: [], notes: [] };
  }
}

// write to a temp file first, so a crash mid-save can't leave a half-written page
function writeFileSafe(p, content) {
  fs.writeFileSync(p + ".tmp", content, "utf8");
  fs.renameSync(p + ".tmp", p);
}

function dateFromTs(ts) {
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})$/);
  if (!m) return new Date(0);
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

// Video files we recognise (mac stores .mov; we record .mp4/.webm on win)

function videoPathCandidates(entryBase) {
  // entryBase = "[uuid]-[ts]" without extension
  const exts = [".mov", ".mp4", ".webm"];
  const candidates = [];
  for (const ext of exts) {
    candidates.push(path.join(videosDir, entryBase, entryBase + ext)); // current layout
  }
  for (const ext of exts) {
    candidates.push(path.join(videosDir, entryBase + ext)); // legacy flat layout
  }
  for (const ext of exts) {
    candidates.push(path.join(documentsDir, entryBase + ext)); // oldest legacy layout
  }
  return candidates;
}

function findVideoAsset(entryBase) {
  for (const p of videoPathCandidates(entryBase)) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function readTextFile(p) {
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- entries

function listEntries() {
  ensureDir(documentsDir);
  let files;
  try {
    files = fs.readdirSync(documentsDir);
  } catch (err) {
    console.error("Error listing entries:", err);
    return { entries: [], documentsDir, error: String(err) };
  }

  const entries = [];
  for (const file of files) {
    if (!file.toLowerCase().endsWith(".md")) continue;
    const uuidMatch = file.match(/\[(.*?)\]/);
    const tsMatch = file.match(/\[(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})\]/);
    if (!uuidMatch || !tsMatch || !isValidDateString(tsMatch[1])) continue;

    const entryBase = file.slice(0, -3); // strip .md
    const videoAbs = findVideoAsset(entryBase);
    const content = readTextFile(path.join(documentsDir, file)) ?? "";

    entries.push({
      id: entryBase,
      ts: tsMatch[1],
      entryType: videoAbs ? "video" : "text",
      videoPath: videoAbs,
      content,
      edited: fs.statSync(path.join(documentsDir, file)).mtimeMs, // every save rewrites the file
      ...readMeta(entryBase),
    });
  }

  entries.sort((a, b) => dateFromTs(b.ts) - dateFromTs(a.ts)); // newest first
  return { entries, documentsDir, videosDir };
}

// ---------------------------------------------------------------- PDF export

async function exportEntryAsPDF(base, suggestedTitle) {
  let content = readTextFile(path.join(documentsDir, path.basename(base) + ".md"))?.replace(/^\n+/, "");
  if (content == null) {
    return { ok: false, error: "entry not found" };
  }
  const { title } = readMeta(path.basename(base));
  if (title) content = title + "\n\n" + content;

  const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.getAllWindows()[0], {
    title: "Export as PDF",
    defaultPath: path.join(os.homedir(), "Documents", `${suggestedTitle || "Entry"}.pdf`),
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };

  const pdfWin = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true },
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin: 72px; }
    body { font-family: Arial, sans-serif; font-size: 12pt; line-height: 1.5; color: #333; white-space: pre-wrap; }
  </style></head><body></body></html>`;
  await pdfWin.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  await pdfWin.webContents.executeJavaScript(
    `document.body.textContent = ${JSON.stringify(content)}; undefined`
  );
  const pdfData = await pdfWin.webContents.printToPDF({ printBackground: false, pageSize: "A4" });
  pdfWin.destroy();
  fs.writeFileSync(filePath, pdfData);
  return { ok: true, filePath };
}

// ---------------------------------------------------------------- window

function createWindow() {
  const settings = loadSettings();
  nativeTheme.themeSource = settings.colorScheme === "dark" ? "dark" : "light";

  const win = new BrowserWindow({
    width: 940,
    height: 720,
    minWidth: 720,
    minHeight: 480,
    title: "freewrite",
    icon: path.join(__dirname, "assets", "icon.ico"),
    backgroundColor: settings.colorScheme === "dark" ? "#161616" : "#f7f7f7",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false, // "There is no spellcheck... This is on purpose."
    },
  });

  win.setMenuBarVisibility(false);
  research.attach(win);
  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  // forward renderer errors to the terminal for debugging
  win.webContents.on("console-message", (_e, level, message, line, sourceId) => {
    if (level >= 2) console.error(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });
  return win;
}

// ---------------------------------------------------------------- IPC

ipcMain.handle("entries:list", () => listEntries());

ipcMain.handle("entries:new", () => makeEntryBase());

ipcMain.handle("entries:save", (_e, { base, content, meta }) => {
  if (!ENTRY_BASE.test(base)) return { ok: false, error: "bad entry name" };
  try {
    ensureDir(documentsDir);
    writeFileSafe(path.join(documentsDir, base + ".md"), content);
    if (meta.title || meta.tags.length || meta.notes.length) {
      ensureDir(metaDir);
      writeFileSafe(metaPath(base), JSON.stringify(meta, null, 2));
    } else {
      fs.rmSync(metaPath(base), { force: true });
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

// Everything belonging to an entry, as paths relative to the data folder.
function entryPaths(base) {
  const flat = videoPathCandidates(base).filter((p) => path.dirname(p) !== path.join(videosDir, base));
  return [path.join(documentsDir, base + ".md"), metaPath(base), path.join(videosDir, base), ...flat].map((p) =>
    path.relative(documentsDir, p)
  );
}

function moveEntry(base, from, to) {
  if (!ENTRY_BASE.test(base)) return { ok: false, error: "bad entry name" };
  try {
    for (const rel of entryPaths(base)) {
      if (!fs.existsSync(path.join(from, rel))) continue;
      ensureDir(path.dirname(path.join(to, rel)));
      fs.renameSync(path.join(from, rel), path.join(to, rel));
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

// Delete moves to .trash (never erases), which is what makes Undo possible.
ipcMain.handle("entries:trash", (_e, base) => moveEntry(base, documentsDir, trashDir));
ipcMain.handle("entries:restore", (_e, base) => moveEntry(base, trashDir, documentsDir));

ipcMain.handle("video:loadTranscript", (_e, videoPath) => {
  try {
    const dir = path.dirname(videoPath);
    return { transcript: readTextFile(path.join(dir, "transcript.md")) };
  } catch {
    return { transcript: null };
  }
});

ipcMain.handle("pdf:export", async (_e, { base, title }) => {
  return exportEntryAsPDF(base, title);
});

ipcMain.handle("app:openDataFolder", () => {
  shell.openPath(documentsDir);
  return { ok: true };
});

ipcMain.handle("settings:get", () => loadSettings());
ipcMain.handle("settings:set", (_e, patch) => {
  const next = saveSettings(patch);
  if (patch.colorScheme) nativeTheme.themeSource = patch.colorScheme === "dark" ? "dark" : "light";
  return next;
});

ipcMain.handle("clipboard:write", (_e, text) => {
  require("electron").clipboard.writeText(text);
  return { ok: true };
});

// ---------------------------------------------------------------- lifecycle

app.whenReady().then(() => {
  // Never shown, but it carries the standard keys. Electron's default one also has reload and developer tools.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      { role: "editMenu" },
      { label: "View", submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }] },
      { label: "Window", submenu: [{ role: "close" }] },
    ])
  );
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
