const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("freewrite", {
  // entries
  listEntries: () => ipcRenderer.invoke("entries:list"),
  newEntry: () => ipcRenderer.invoke("entries:new"),
  saveEntry: (base, content, meta) => ipcRenderer.invoke("entries:save", { base, content, meta }),
  trashEntry: (base) => ipcRenderer.invoke("entries:trash", base),
  restoreEntry: (base) => ipcRenderer.invoke("entries:restore", base),

  // research pane
  researchOpen: (query) => ipcRenderer.invoke("research:open", query),
  researchPlace: (bounds) => ipcRenderer.invoke("research:place", bounds),
  researchBack: () => ipcRenderer.invoke("research:back"),
  researchReader: (on) => ipcRenderer.invoke("research:reader", on),
  researchSelection: () => ipcRenderer.invoke("research:selection"),
  researchClose: () => ipcRenderer.invoke("research:close"),
  onResearchState: (cb) => ipcRenderer.on("research:state", (_e, payload) => cb(payload)),

  // video
  prepareVideoDir: (entryBase) => ipcRenderer.invoke("video:prepareDir", entryBase),
  saveVideoFromBuffer: (dir, ext, buffer) => ipcRenderer.invoke("video:saveFromBuffer", { dir, ext, buffer }),
  saveThumbnail: (dir, dataUrl) => ipcRenderer.invoke("video:saveThumbnail", { dir, dataUrl }),
  saveTranscript: (dir, transcript) => ipcRenderer.invoke("video:saveTranscript", { dir, transcript }),
  loadTranscript: (videoPath) => ipcRenderer.invoke("video:loadTranscript", videoPath),

  // transcription (windows built-in dictation)
  startTranscription: (sessionId) => ipcRenderer.invoke("transcription:start", sessionId),
  stopTranscription: (sessionId) => ipcRenderer.invoke("transcription:stop", sessionId),
  onTranscriptionPartial: (cb) => ipcRenderer.on("transcription:partial", (_e, payload) => cb(payload)),
  onTranscriptionFinal: (cb) => ipcRenderer.on("transcription:final", (_e, payload) => cb(payload)),

  // misc
  exportPDF: (base, title) => ipcRenderer.invoke("pdf:export", { base, title }),
  openDataFolder: () => ipcRenderer.invoke("app:openDataFolder"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  writeClipboard: (text) => ipcRenderer.invoke("clipboard:write", text),
});
