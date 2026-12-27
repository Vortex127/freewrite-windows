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

  // video entries made with earlier versions can still be played
  loadTranscript: (videoPath) => ipcRenderer.invoke("video:loadTranscript", videoPath),

  // talk to write
  speechInstalled: () => ipcRenderer.invoke("speech:installed"),
  speechInstall: () => ipcRenderer.invoke("speech:install"),
  speechCancelInstall: () => ipcRenderer.invoke("speech:cancelInstall"),
  speechStart: () => ipcRenderer.invoke("speech:start"),
  speechAudio: (samples) => ipcRenderer.send("speech:audio", samples),
  speechStop: () => ipcRenderer.invoke("speech:stop"),
  onSpeechEvent: (cb) => ipcRenderer.on("speech:event", (_e, payload) => cb(payload)),

  // misc
  exportPDF: (base, title) => ipcRenderer.invoke("pdf:export", { base, title }),
  openDataFolder: () => ipcRenderer.invoke("app:openDataFolder"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  writeClipboard: (text) => ipcRenderer.invoke("clipboard:write", text),
});
