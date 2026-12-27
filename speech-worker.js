// Runs in its own process. Splits the microphone audio at pauses and turns each
// piece into text.

const path = require("path");

const RATE = 16000;
const WINDOW = 512;
let recognizer;
let vad;
let pending = new Float32Array(0);

function init(dir) {
  const sherpa = require("sherpa-onnx-node");
  const file = (name) => path.join(dir, name);
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: file("base.en-encoder.int8.onnx"), decoder: file("base.en-decoder.int8.onnx"), language: "en", task: "transcribe" },
      tokens: file("base.en-tokens.txt"),
      numThreads: 2,
      provider: "cpu",
    },
  });
  vad = new sherpa.Vad(
    {
      sileroVad: { model: file("silero_vad.onnx"), threshold: 0.5, minSilenceDuration: 0.6, minSpeechDuration: 0.25, windowSize: WINDOW, maxSpeechDuration: 20 },
      sampleRate: RATE,
      numThreads: 1,
    },
    60
  );
}

function transcribeFinished() {
  while (!vad.isEmpty()) {
    const { samples } = vad.front(false); // Electron doesn't allow external buffers
    vad.pop();
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: RATE, samples });
    recognizer.decode(stream);
    // Whisper labels noises like [BLANK_AUDIO] or (music); those aren't words
    const text = recognizer.getResult(stream).text.replace(/\[[^\]]*\]|\([^)]*\)/g, "").trim();
    if (/[\p{L}\p{N}]/u.test(text)) process.parentPort.postMessage({ type: "text", text });
  }
}

function accept(samples) {
  const all = new Float32Array(pending.length + samples.length);
  all.set(pending);
  all.set(samples, pending.length);
  let i = 0;
  for (; i + WINDOW <= all.length; i += WINDOW) vad.acceptWaveform(all.slice(i, i + WINDOW));
  pending = all.slice(i);
  transcribeFinished();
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
      transcribeFinished();
      process.parentPort.postMessage({ type: "done" });
    }
  } catch (err) {
    process.parentPort.postMessage({ type: "error", error: String(err.message || err) });
  }
});
