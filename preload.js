const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("freewrite", {
  // entries
  listEntries: () => ipcRenderer.invoke("entries:list"),
  readEntry: (filename) => ipcRenderer.invoke("entries:read", filename),
  createEntry: (welcome) => ipcRenderer.invoke("entries:create", { welcome }),
  saveEntry: (filename, content) => ipcRenderer.invoke("entries:save", { filename, content }),
  deleteEntry: (filename) => ipcRenderer.invoke("entries:delete", filename),

  // video
  prepareVideoDir: (entryBase) => ipcRenderer.invoke("video:prepareDir", entryBase),
  saveVideoFromBuffer: (dir, ext, buffer) => ipcRenderer.invoke("video:saveFromBuffer", { dir, ext, buffer }),
  saveThumbnail: (dir, dataUrl) => ipcRenderer.invoke("video:saveThumbnail", { dir, dataUrl }),
  saveTranscript: (dir, transcript) => ipcRenderer.invoke("video:saveTranscript", { dir, transcript }),
  loadTranscript: (videoPath) => ipcRenderer.invoke("video:loadTranscript", videoPath),
  getThumbnail: (videoPath) => ipcRenderer.invoke("video:thumbnail", videoPath),

  // transcription (windows built-in dictation)
  startTranscription: (sessionId) => ipcRenderer.invoke("transcription:start", sessionId),
  stopTranscription: (sessionId) => ipcRenderer.invoke("transcription:stop", sessionId),
  onTranscriptionPartial: (cb) => ipcRenderer.on("transcription:partial", (_e, payload) => cb(payload)),
  onTranscriptionFinal: (cb) => ipcRenderer.on("transcription:final", (_e, payload) => cb(payload)),

  // misc
  exportPDF: (filename, title) => ipcRenderer.invoke("pdf:export", { filename, title }),
  openExternal: (url) => ipcRenderer.invoke("app:openExternal", url),
  openDataFolder: () => ipcRenderer.invoke("app:openDataFolder"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  writeClipboard: (text) => ipcRenderer.invoke("clipboard:write", text),
});
