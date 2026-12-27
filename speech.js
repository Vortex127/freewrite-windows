// Talk to write: speech is turned into text on this computer with Whisper (via sherpa-onnx).
// The model is downloaded once; the recognizer runs in its own process, which exits
// when you stop talking so its memory is given back.

const { app, net, utilityProcess } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const RELEASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/";
const MODEL = "sherpa-onnx-whisper-base.en";
const DOWNLOADS = [
  { file: "silero_vad.onnx", size: 643854, sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6" },
  { file: MODEL + ".tar.bz2", size: 208576005, sha256: "475bc7052ce299c007f6d5d5407ba8601f819a2867f6eecee510ed17df581542" },
];
const KEEP = ["base.en-encoder.int8.onnx", "base.en-decoder.int8.onnx", "base.en-tokens.txt"];

const dir = () => path.join(app.getPath("userData"), "speech");
const installed = () => ["silero_vad.onnx", ...KEEP].every((f) => fs.existsSync(path.join(dir(), f)));

let downloading = null; // AbortController while a download is running
let worker = null;

async function fetchFile({ file, sha256 }, signal, onBytes) {
  const res = await net.fetch(RELEASE + file, { signal });
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const out = path.join(dir(), file + ".part");
  const hash = crypto.createHash("sha256");
  const handle = await fs.promises.open(out, "w");
  try {
    for await (const chunk of res.body) {
      hash.update(chunk);
      await handle.write(chunk);
      onBytes(chunk.length);
    }
  } finally {
    await handle.close();
  }
  if (hash.digest("hex") !== sha256) throw new Error("the downloaded file was damaged");
  fs.renameSync(out, path.join(dir(), file));
}

function unpack(archive) {
  // Windows ships its own tar; name it so another tar on PATH isn't picked up
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  const members = KEEP.map((f) => `${MODEL}/${f}`);
  return new Promise((resolve, reject) => {
    execFile(tar, ["-xjf", archive, ...members], { cwd: dir(), windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

async function install(onProgress) {
  fs.mkdirSync(dir(), { recursive: true });
  const total = DOWNLOADS.reduce((sum, d) => sum + d.size, 0);
  let done = 0;
  let shown = -1;
  for (const item of DOWNLOADS) {
    await fetchFile(item, downloading.signal, (n) => {
      done += n;
      const percent = Math.min(99, Math.floor((100 * done) / total));
      if (percent !== shown) onProgress((shown = percent));
    });
  }
  onProgress(100); // unpacking takes a little while
  const archive = DOWNLOADS[1].file;
  await unpack(archive);
  for (const f of KEEP) fs.renameSync(path.join(dir(), MODEL, f), path.join(dir(), f));
  fs.rmSync(path.join(dir(), MODEL), { recursive: true, force: true });
  fs.rmSync(path.join(dir(), archive), { force: true });
}

function stopWorker() {
  worker?.kill();
  worker = null;
}

function start(sender) {
  stopWorker();
  const platform = process.platform === "win32" ? "win" : process.platform;
  const libs = path.dirname(require.resolve(`sherpa-onnx-${platform}-${process.arch}/package.json`));
  const child = utilityProcess.fork(path.join(__dirname, "speech-worker.js"), [], {
    serviceName: "freewrite speech",
    env: { ...process.env, LD_LIBRARY_PATH: libs, DYLD_LIBRARY_PATH: libs },
  });
  worker = child;
  return new Promise((resolve) => {
    child.on("message", (msg) => {
      if (msg.type === "ready") resolve({ ok: true });
      else if (msg.type === "error") resolve({ ok: false, error: msg.error });
      if (msg.type !== "ready" && !sender.isDestroyed()) sender.send("speech:event", msg);
      if (msg.type === "done" && worker === child) stopWorker(); // gives the memory back
    });
    child.on("exit", (code) => {
      resolve({ ok: false, error: "the speech engine closed" });
      if (worker === child) {
        worker = null;
        if (!sender.isDestroyed()) sender.send("speech:event", { type: "error", error: `the speech engine closed (${code})` });
      }
    });
    child.postMessage({ type: "init", dir: dir() });
  });
}

exports.register = (ipcMain) => {
  ipcMain.handle("speech:installed", () => installed());
  ipcMain.handle("speech:install", async (e) => {
    if (downloading) return { ok: false, error: "already downloading" };
    downloading = new AbortController();
    try {
      await install((percent) => !e.sender.isDestroyed() && e.sender.send("speech:event", { type: "progress", percent }));
      return { ok: true };
    } catch (err) {
      if (downloading.signal.aborted) return { ok: false, canceled: true };
      console.error("speech model install failed:", err);
      return { ok: false, error: String(err.message || err) };
    } finally {
      downloading = null;
    }
  });
  ipcMain.handle("speech:cancelInstall", () => downloading?.abort());
  ipcMain.handle("speech:start", (e) => start(e.sender));
  ipcMain.on("speech:audio", (_e, samples) => worker?.postMessage({ type: "audio", samples }));
  ipcMain.handle("speech:stop", () => worker?.postMessage({ type: "stop" }));
  app.on("before-quit", stopWorker);
};
