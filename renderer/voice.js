// Talk to write: the microphone button. Words appear where the cursor is while you
// speak, and are tidied up at each pause. Uses the helpers in app.js.

let voiceState = "idle"; // idle | downloading | starting | listening | finishing
let voicePage = null; // the page being dictated to
let micStream = null;
let micContext = null;
let finishTimer;
let attempt = 0; // so a cancelled start can't carry on after a newer one

const micButtons = () => document.querySelectorAll(".mic");

function setVoice(state, label = "") {
  voiceState = state;
  const busy = state !== "idle";
  micButtons().forEach((b) => {
    b.classList.toggle("on", state === "listening");
    b.classList.toggle("busy", busy && state !== "listening");
    b.setAttribute("aria-pressed", busy);
    b.title = busy ? "Stop talking" : "Talk to write";
    b.setAttribute("aria-label", b.title);
    if (!busy) b.style.removeProperty("--level");
  });
  $("voiceStatus").textContent = label;
}

async function startVoice() {
  setPanel(null);
  if (current.entryType === "video") await openToday();
  if (!(await api.speechInstalled())) return $("voiceSetup").classList.remove("hidden");
  const mine = ++attempt;
  keepSpoken();
  setVoice("starting", "Getting ready…");
  voicePage = current;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true } });
  } catch (err) {
    if (mine !== attempt) return;
    setVoice("idle");
    return toast(
      err.name === "NotAllowedError"
        ? "Microphone access was denied. Allow it in Windows Settings > Privacy & security > Microphone, then try again."
        : err.name === "NotFoundError"
          ? "No microphone was found."
          : "Could not open the microphone: " + err.message
    );
  }
  if (mine !== attempt || voiceState !== "starting") return mine === attempt && releaseMic();
  // record straight away: what is said while the engine loads is kept and read once it's ready
  const started = api.speechStart();
  try {
    micContext = new AudioContext({ sampleRate: 16000 });
    await micContext.audioWorklet.addModule("mic-worklet.js");
    if (mine !== attempt || voiceState !== "starting") return;
    const node = new AudioWorkletNode(micContext, "mic");
    node.port.onmessage = ({ data }) => {
      if (mine !== attempt || voiceState !== "listening") return;
      api.speechAudio(data);
      const loudness = Math.sqrt(data.reduce((sum, s) => sum + s * s, 0) / data.length);
      micButtons().forEach((b) => b.style.setProperty("--level", Math.min(1, loudness * 8).toFixed(2)));
    };
    micContext.createMediaStreamSource(micStream).connect(node);
    // an unplugged microphone ends the track: keep what was said
    micStream.getAudioTracks()[0].onended = stopVoice;
  } catch (err) {
    if (mine === attempt) failVoice(err.message);
    return;
  }
  setVoice("listening", "Listening…");
  const res = await started;
  if (mine === attempt && !res.ok && voiceState !== "idle") failVoice(res.error);
}

function releaseMic() {
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  micContext?.close();
  micContext = null;
}

function failVoice(error) {
  releaseMic();
  endVoice();
  toast("Talk to write stopped: " + error);
}

// stop listening, then wait for the last phrase
function stopVoice() {
  if (voiceState === "downloading") return api.speechCancelInstall();
  if (voiceState === "starting") {
    releaseMic();
    api.speechStop(); // shuts the engine down if it was already loading
    return endVoice();
  }
  if (voiceState !== "listening") return;
  releaseMic();
  setVoice("finishing", "Finishing…");
  api.speechStop();
  finishTimer = setTimeout(endVoice, 30000);
}

function endVoice() {
  clearTimeout(finishTimer);
  keepSpoken();
  setVoice("idle");
}

// Puts the phrase being spoken on the page, replacing its earlier, rougher version.
let live = null; // {at, piece} of the unsettled words
function addSpoken(text, settled) {
  const page = voicePage;
  if (!page) return;
  const onScreen = page === current;
  const value = onScreen ? editor.value : page.content;
  // if the unsettled words were edited or moved, leave them and start again at the cursor
  const found = live && value.substr(live.at, live.piece.length) === live.piece;
  // never over a selection, so "Turn off delete" holds
  const at = found ? live.at : onScreen ? editor.selectionEnd : value.length;
  const end = found ? at + live.piece.length : at;
  const before = value.slice(0, at);
  const after = value.slice(end);
  const space = before && !/\s$/.test(before) ? " " : "";
  const piece = text ? space + text + (after && !/^\s/.test(after) ? " " : "") : "";
  live = settled || !piece ? null : { at, piece };
  if (onScreen) {
    // keep the cursor where the writer put it, unless it was at the end of these words
    const follow = editor.selectionStart === end && editor.selectionEnd === end;
    editor.setRangeText(piece, at, end, follow ? "end" : "preserve");
    page.content = editor.value;
    markWriting();
    followPaper({ glide: true });
    if (document.activeElement !== editor) editor.scrollTop = editor.scrollHeight;
  } else {
    page.content = before + piece + after;
  }
  if (settled) save(page);
}

// anything still unsettled when listening ends is kept
function keepSpoken() {
  if (live && voicePage) save(voicePage);
  live = null;
}

api.onSpeechEvent((event) => {
  if (event.type === "progress" && voiceState === "downloading") $("voiceStatus").textContent = event.percent < 100 ? `Downloading speech model… ${event.percent}%` : "Unpacking speech model…";
  if (event.type === "partial") addSpoken(event.text, false);
  if (event.type === "text") addSpoken(event.text, true);
  if (event.type === "done") endVoice();
  if (event.type === "error" && voiceState !== "idle") failVoice(event.error);
});

$("voiceDownloadBtn").onclick = async () => {
  $("voiceSetup").classList.add("hidden");
  setVoice("downloading", "Downloading speech model… 0%");
  const res = await api.speechInstall();
  setVoice("idle");
  if (res.ok) return startVoice();
  if (!res.canceled) toast("Couldn't download the speech model: " + res.error);
};
$("voiceCancelBtn").onclick = () => $("voiceSetup").classList.add("hidden");
micButtons().forEach((b) => {
  // don't take the cursor away from the page
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = () => (voiceState === "idle" ? startVoice() : stopVoice());
});
document.addEventListener("keydown", (e) => e.key === "Escape" && voiceState === "listening" && stopVoice());
setVoice("idle");
