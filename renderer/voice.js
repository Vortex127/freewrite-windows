// Talk to write: the microphone button. Words are added where the cursor is,
// a phrase at a time, after each pause. Uses the helpers in app.js.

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
  const res = await api.speechStart();
  if (mine !== attempt) return;
  if (voiceState !== "starting") return releaseMic(); // stopped while loading
  if (!res.ok) return failVoice(res.error);
  try {
    micContext = new AudioContext({ sampleRate: 16000 });
    await micContext.audioWorklet.addModule("mic-worklet.js");
    const node = new AudioWorkletNode(micContext, "mic");
    node.port.onmessage = ({ data }) => {
      if (voiceState !== "listening") return;
      api.speechAudio(data);
      const loudness = Math.sqrt(data.reduce((sum, s) => sum + s * s, 0) / data.length);
      micButtons().forEach((b) => b.style.setProperty("--level", Math.min(1, loudness * 8).toFixed(2)));
    };
    micContext.createMediaStreamSource(micStream).connect(node);
    // an unplugged microphone ends the track: keep what was said
    micStream.getAudioTracks()[0].onended = stopVoice;
  } catch (err) {
    return failVoice(err.message);
  }
  setVoice("listening", "Listening… words appear when you pause");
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
  setVoice("idle");
}

function addSpoken(text) {
  const page = voicePage;
  if (!page) return;
  const onScreen = page === current;
  const value = onScreen ? editor.value : page.content;
  // at the cursor, never over a selection (so "Turn off delete" holds)
  const at = onScreen ? editor.selectionEnd : value.length;
  const before = value.slice(0, at);
  const space = before && !/\s$/.test(before) ? " " : "";
  const after = value.slice(at);
  const piece = space + text + (after && !/^\s/.test(after) ? " " : "");
  if (onScreen) {
    editor.setRangeText(piece, at, at, "end");
    page.content = editor.value;
    followPaper({ glide: true });
    if (document.activeElement !== editor) editor.scrollTop = editor.scrollHeight;
  } else {
    page.content = before + piece + after;
  }
  save(page);
}

api.onSpeechEvent((event) => {
  if (event.type === "progress" && voiceState === "downloading") $("voiceStatus").textContent = event.percent < 100 ? `Downloading speech model… ${event.percent}%` : "Unpacking speech model…";
  if (event.type === "text") addSpoken(event.text);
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
