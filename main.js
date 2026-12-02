// freewrite for Windows — Electron main process
// Faithful port of the macOS SwiftUI app (farzaa/freewrite).
// All data stays local: %USERPROFILE%\Documents\Freewrite\

const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");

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
function makeEntryFilenames() {
  const uuid = crypto.randomUUID().toUpperCase();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(
    now.getHours()
  )}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const base = `[${uuid}]-[${ts}]`;
  return base;
}

// Derive display date "MMM d" from the timestamp in a filename.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function displayDateFromTs(ts) {
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  return `${MONTHS[parseInt(m[2], 10) - 1]} ${parseInt(m[3], 10)}`;
}

function dateFromTs(ts) {
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})$/);
  if (!m) return new Date(0);
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

// Video extensions we recognise (mac stores .mov; we record .mp4/.webm on win)
const VIDEO_EXTS = new Set([".mov", ".mp4", ".webm"]);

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
    const preview = content.replace(/\n/g, " ").trim();
    const previewText = videoAbs ? "Video Entry" : preview.slice(0, 30);

    entries.push({
      id: entryBase,
      uuid: uuidMatch[1],
      ts: tsMatch[1],
      date: displayDateFromTs(tsMatch[1]),
      filename: file,
      previewText,
      entryType: videoAbs ? "video" : "text",
      videoFilename: videoAbs ? path.basename(videoAbs) : null,
      videoPath: videoAbs,
      content,
      isWelcome: content.includes("Welcome to Freewrite"),
    });
  }

  entries.sort((a, b) => dateFromTs(b.ts) - dateFromTs(a.ts)); // newest first
  return { entries, documentsDir, videosDir };
}

// ---------------------------------------------------------------- transcription (Windows built-in)

// A tiny C# helper compiled with the .NET Framework's csc.exe (built into Windows).
// Uses System.Speech dictation — the classic built-in Windows speech recognition,
// no extra dependencies. Reads live from the default mic and writes transcript
// lines to stdout. On stdin "STOP" it finalises and exits.

const TRANSCRIBER_CS = path.join(__dirname, "transcription", "Transcriber.cs");

function findCsc() {
  const windir = process.env.WINDIR || "C:\\Windows";
  const candidates = [
    path.join(windir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    path.join(windir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

function compileTranscriber() {
  const csc = findCsc();
  if (!csc) throw new Error("csc.exe not found — .NET Framework 4.x is required for transcription.");
  const outDir = path.join(app.getPath("userData"), "bin");
  ensureDir(outDir);
  const outExe = path.join(outDir, "freewrite-transcriber.exe");

  if (!fs.existsSync(outExe) || fs.statSync(outExe).mtimeMs < fs.statSync(TRANSCRIBER_CS).mtimeMs) {
    // System.Speech.dll ships with the .NET Framework in the WPF subfolder
    const speechLib = path.dirname(csc);
    const { status, error } = require("child_process").spawnSync(csc, [
      "/nologo",
      "/target:exe",
      "/platform:anycpu",
      `/out:${outExe}`,
      "/r:System.Speech.dll",
      `/lib:${speechLib}\\WPF`,
      TRANSCRIBER_CS,
    ]);
    if (status !== 0) {
      throw new Error("Failed to compile transcriber: " + (error ? error.message : "csc returned " + status));
    }
  }
  return outExe;
}

// Active transcription sessions: id -> child process
const transcriptionSessions = new Map();

function startTranscription(sessionId) {
  try {
    const exe = compileTranscriber();
    const child = spawn(exe, [], { windowsHide: true });
    let partial = "";
    let final = "";

    child.stdout.on("data", (buf) => {
      partial += buf.toString("utf8");
      const win = BrowserWindow.getAllWindows()[0];
      if (win) {
        win.webContents.send("transcription:partial", { sessionId, text: partial });
      }
    });
    child.stderr.on("data", (buf) => {
      console.error("transcriber:", buf.toString("utf8"));
    });
    child.on("exit", (code) => {
      final = partial;
      partial = "";
      transcriptionSessions.delete(sessionId);
      const win = BrowserWindow.getAllWindows()[0];
      if (win) {
        win.webContents.send("transcription:final", { sessionId, text: final, code });
      }
    });

    transcriptionSessions.set(sessionId, child);
    return { ok: true, sessionId };
  } catch (err) {
    console.error("transcription start failed:", err);
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

function stopTranscription(sessionId) {
  const child = transcriptionSessions.get(sessionId);
  if (!child) return { ok: false, error: "no session" };
  try {
    child.stdin.write("STOP\n");
  } catch {
    child.kill();
  }
  // hard-stop safety net — dictation should end promptly after STOP
  setTimeout(() => {
    if (transcriptionSessions.has(sessionId)) {
      try {
        child.kill();
      } catch {}
    }
  }, 3000);
  return { ok: true };
}

// ---------------------------------------------------------------- PDF export

async function exportEntryAsPDF(filename, suggestedTitle) {
  const content = readTextFile(path.join(documentsDir, filename));
  if (content == null) {
    return { ok: false, error: "entry not found" };
  }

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
  const escaped = content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
    minWidth: 560,
    minHeight: 420,
    title: "freewrite",
    icon: path.join(__dirname, "assets", "icon.ico"),
    backgroundColor: settings.colorScheme === "dark" ? "#141414" : "#f7f7f7",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false, // "There is no spellcheck... This is on purpose."
    },
  });

  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  // forward renderer errors to the terminal for debugging
  win.webContents.on("console-message", (_e, level, message, line, sourceId) => {
    if (level >= 2) console.error(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });
  return win;
}

// ---------------------------------------------------------------- IPC

ipcMain.handle("entries:list", () => listEntries());

ipcMain.handle("entries:read", (_e, filename) => {
  // basic path safety: filename must not traverse
  const safe = path.basename(filename);
  return { content: readTextFile(path.join(documentsDir, safe)) ?? "" };
});

ipcMain.handle("entries:create", (_e, { welcome }) => {
  ensureDir(documentsDir);
  const base = makeEntryFilenames();
  const filename = base + ".md";
  const content = welcome ? readTextFile(path.join(__dirname, "renderer", "welcome.md")) ?? "" : "";
  try {
    fs.writeFileSync(path.join(documentsDir, filename), content, "utf8");
    return { ok: true, filename, content, entryBase: base };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

ipcMain.handle("entries:save", (_e, { filename, content }) => {
  const safe = path.basename(filename);
  try {
    fs.writeFileSync(path.join(documentsDir, safe), content, "utf8");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

ipcMain.handle("entries:delete", (_e, filename) => {
  const safe = path.basename(filename);
  const entryBase = safe.slice(0, -3);
  const results = { deleted: [] };
  // delete the .md
  try {
    fs.rmSync(path.join(documentsDir, safe), { force: true });
    results.deleted.push(safe);
  } catch {}
  // delete video dir / flat files across layouts
  for (const p of videoPathCandidates(entryBase)) {
    try {
      if (VIDEO_EXTS.has(path.extname(p)) && fs.existsSync(p)) {
        fs.rmSync(p, { force: true });
        results.deleted.push(path.basename(p));
      }
    } catch {}
  }
  try {
    const perEntryDir = path.join(videosDir, entryBase);
    if (fs.existsSync(perEntryDir)) {
      fs.rmSync(perEntryDir, { recursive: true, force: true });
      results.deleted.push(entryBase + "/");
    }
  } catch {}
  return results;
});

ipcMain.handle("video:prepareDir", (_e, entryBase) => {
  // entryBase like "[uuid]-[ts]" (no ext). returns dir to write video+thumbnail+transcript
  const safe = path.basename(entryBase);
  const dir = path.join(videosDir, safe);
  ensureDir(dir);
  return { ok: true, dir };
});

ipcMain.handle("video:saveFromBuffer", (_e, { dir, ext, buffer }) => {
  try {
    const base = path.basename(dir);
    const finalPath = path.join(dir, base + ext);
    fs.writeFileSync(finalPath, Buffer.from(buffer));
    return { ok: true, videoPath: finalPath };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

ipcMain.handle("video:saveThumbnail", (_e, { dir, dataUrl }) => {
  try {
    const b64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");
    fs.writeFileSync(path.join(dir, "thumbnail.jpg"), Buffer.from(b64, "base64"));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

ipcMain.handle("video:saveTranscript", (_e, { dir, transcript }) => {
  try {
    fs.writeFileSync(path.join(dir, "transcript.md"), transcript, "utf8");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

ipcMain.handle("video:loadTranscript", (_e, videoPath) => {
  try {
    const dir = path.dirname(videoPath);
    return { transcript: readTextFile(path.join(dir, "transcript.md")) };
  } catch {
    return { transcript: null };
  }
});

ipcMain.handle("video:thumbnail", (_e, videoPath) => {
  // returns data-url of thumbnail.jpg if it exists
  try {
    const p = path.join(path.dirname(videoPath), "thumbnail.jpg");
    if (fs.existsSync(p)) {
      return "data:image/jpeg;base64," + fs.readFileSync(p).toString("base64");
    }
  } catch {}
  return null;
});

ipcMain.handle("transcription:start", (_e, sessionId) => startTranscription(sessionId));
ipcMain.handle("transcription:stop", (_e, sessionId) => stopTranscription(sessionId));

ipcMain.handle("pdf:export", async (_e, { filename, title }) => {
  return exportEntryAsPDF(filename, title);
});

ipcMain.handle("app:openExternal", (_e, url) => {
  if (/^https:\/\/(chat\.openai\.com|chatgpt\.com|claude\.ai)/.test(url)) {
    shell.openExternal(url);
    return { ok: true };
  }
  return { ok: false, error: "blocked" };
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
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  for (const child of transcriptionSessions.values()) {
    try {
      child.kill();
    } catch {}
  }
});
