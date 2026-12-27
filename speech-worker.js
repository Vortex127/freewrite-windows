// Runs in its own process. While someone is speaking it keeps re-reading the current
// phrase, so words show up straight away; at each pause the phrase is settled.

const path = require("path");

const RATE = 16000;
const WINDOW = 512;
const LEAD = RATE / 2; // audio kept from just before speech is noticed, so first words aren't clipped
const EVERY = RATE * 0.5; // how much new speech before the words on screen are refreshed
let recognizer;
let vad;
let pending = new Float32Array(0);
let phrase = []; // windows of the phrase being spoken
let length = 0;
let readAt = 0; // phrase length at the last refresh
let wait = EVERY;
let showing = false; // unsettled words are on screen

function init(dir) {
  const sherpa = require("sherpa-onnx-node");
  const file = (name) => path.join(dir, name);
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      nemoCtc: { model: file("model.int8.onnx") },
      tokens: file("tokens.txt"),
      numThreads: 2,
      provider: "cpu",
    },
  });
  vad = new sherpa.Vad(
    {
      sileroVad: { model: file("silero_vad.onnx"), threshold: 0.5, minSilenceDuration: 0.45, minSpeechDuration: 0.25, windowSize: WINDOW, maxSpeechDuration: 20 },
      sampleRate: RATE,
      numThreads: 1,
    },
    60
  );
}

function read(samples) {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate: RATE, samples });
  recognizer.decode(stream);
  const text = recognizer.getResult(stream).text.trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

function clearPhrase() {
  phrase = [];
  length = 0;
  readAt = 0;
}

function settle() {
  while (!vad.isEmpty()) {
    const { samples } = vad.front(false); // Electron doesn't allow external buffers
    vad.pop();
    const text = read(samples);
    if (text || showing) process.parentPort.postMessage({ type: "text", text });
    showing = false;
    clearPhrase();
  }
}

function refresh() {
  if (length - readAt < wait) return;
  readAt = length;
  const samples = new Float32Array(length);
  let at = 0;
  for (const w of phrase) {
    samples.set(w, at);
    at += w.length;
  }
  const started = Date.now();
  // no closing punctuation yet: the sentence is still going
  const text = read(samples).replace(/[.,!?]+$/, "");
  // on a slow computer refresh less often, so it never falls behind
  wait = Math.max(EVERY, ((Date.now() - started) / 1000) * RATE * 3);
  if (!text) return;
  process.parentPort.postMessage({ type: "partial", text });
  showing = true;
}

function accept(samples) {
  const all = new Float32Array(pending.length + samples.length);
  all.set(pending);
  all.set(samples, pending.length);
  let i = 0;
  for (; i + WINDOW <= all.length; i += WINDOW) {
    const piece = all.slice(i, i + WINDOW);
    vad.acceptWaveform(piece);
    phrase.push(piece);
    length += WINDOW;
    if (!vad.isDetected()) {
      while (length > LEAD) length -= phrase.shift().length;
      readAt = 0;
    }
    settle();
  }
  pending = all.slice(i);
  if (vad.isDetected()) refresh();
}

process.parentPort.on("message", ({ data }) => {
  try {
    if (data.type === "init") {
      init(data.dir);
      process.parentPort.postMessage({ type: "ready" });
    } else if (data.type === "audio") {
      accept(data.samples);
    } else if (data.type === "stop") {
      vad.flush();
      settle();
      process.parentPort.postMessage({ type: "done" });
    }
  } catch (err) {
    process.parentPort.postMessage({ type: "error", error: String(err.message || err) });
  }
});
