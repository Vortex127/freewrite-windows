// The research pane: one sandboxed web page beside the writing, no tabs.
// Articles are reduced to plain text with Mozilla's Readability.

const { WebContentsView, session } = require("electron");
const fs = require("fs");

const ISOLATED_WORLD = 1001;
// same scrollbar as the rest of the app (renderer/styles.css)
const SCROLLBAR_CSS =
  "::-webkit-scrollbar{width:12px;height:12px}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}" +
  "::-webkit-scrollbar-button{display:none}::-webkit-scrollbar-thumb{min-height:48px;border:4px solid transparent;border-radius:6px;background:rgba(128,128,128,.35) content-box}";
let win = null;
let view = null;
let reader = true;

const readability = () => fs.readFileSync(require.resolve("@mozilla/readability/Readability.js"), "utf8");

function toUrl(input) {
  const text = String(input).trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(text) || /^localhost(:\d+)?/.test(text)) return "https://" + text;
  return "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(text);
}
const isWeb = (url) => /^https?:\/\//i.test(url);

function send(error) {
  if (!win || win.isDestroyed() || !view) return;
  const wc = view.webContents;
  const url = wc.getURL();
  win.webContents.send("research:state", {
    url: url.startsWith("https://html.duckduckgo.com/html/") ? "" : url,
    canGoBack: wc.navigationHistory.canGoBack(),
    error,
  });
}

// Runs inside the web page: swap an article for its text; leave other pages
// (search results, apps) as they are, without pictures or video.
function simplify() {
  const style = document.createElement("style");
  const calm = "img,video,iframe,picture,svg,canvas,[class*='advert']{display:none !important}";
  let article = null;
  const isSearch = location.hostname === "html.duckduckgo.com";
  if (!isSearch && document.body.innerText.length > 1500) {
    article = new Readability(document.cloneNode(true)).parse();
  }
  if (article && article.textContent.trim().length > 800) {
    document.head.querySelectorAll("style,link[rel=stylesheet]").forEach((n) => n.remove());
    const title = document.createElement("h1");
    title.textContent = article.title || document.title;
    const body = document.createElement("div");
    body.innerHTML = article.content;
    body.querySelectorAll("[style]").forEach((n) => n.removeAttribute("style"));
    document.body.replaceChildren(title, body);
    document.body.removeAttribute("style");
    document.body.removeAttribute("class");
    document.documentElement.removeAttribute("class");
    style.textContent =
      calm +
      "html{background:#fff}body{margin:0;padding:20px 24px 40px;font:15px/1.7 Georgia,serif;color:#333;overflow-wrap:break-word}" +
      "h1{font:700 20px/1.3 system-ui,sans-serif}h2,h3{font-family:system-ui,sans-serif;font-size:16px}a{color:#2f5f8f}pre,table{max-width:100%;overflow:auto}";
  } else {
    style.textContent = calm;
  }
  document.head.append(style);
}

async function applyReader() {
  if (!reader || !view) return;
  const code = `${readability()}\n;(${simplify.toString()})(); undefined`;
  try {
    await view.webContents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }]);
  } catch (err) {
    console.error("reader view failed:", err);
  }
}

function createView() {
  const ses = session.fromPartition("research"); // in memory only: nothing kept after quit
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  ses.removeAllListeners("will-download");
  ses.on("will-download", (e) => e.preventDefault());

  view = new WebContentsView({
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  view.setBackgroundColor("#ffffff");
  view.setVisible(false);
  win.contentView.addChildView(view);

  const wc = view.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(({ url }) => {
    if (isWeb(url)) wc.loadURL(url).catch(() => {});
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => !isWeb(url) && e.preventDefault());
  wc.on("dom-ready", () => {
    wc.insertCSS(SCROLLBAR_CSS).catch(() => {});
    applyReader();
  });
  wc.on("did-navigate", () => send());
  wc.on("did-navigate-in-page", () => send());
  wc.on("did-fail-load", (_e, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) send("Couldn't open that page (" + description + ").");
  });
}

function close() {
  if (!view) return;
  if (win && !win.isDestroyed()) win.contentView.removeChildView(view);
  view.webContents.close();
  view = null;
}

exports.attach = (window) => {
  win = window;
  view = null;
};

exports.register = (ipcMain) => {
  ipcMain.handle("research:open", (_e, query) => {
    if (!view) createView();
    view.webContents.loadURL(toUrl(query)).catch(() => {}); // failures are reported by did-fail-load
  });
  ipcMain.handle("research:place", (_e, bounds) => {
    if (!view) {
      if (!bounds) return;
      createView();
    }
    if (bounds) {
      view.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      });
    }
    view.setVisible(!!bounds);
  });
  ipcMain.handle("research:back", () => view?.webContents.navigationHistory.goBack());
  ipcMain.handle("research:reader", (_e, on) => {
    reader = !!on;
    view?.webContents.reload();
  });
  ipcMain.handle("research:selection", async () => {
    if (!view) return "";
    return view.webContents.executeJavaScript("String(window.getSelection())");
  });
  ipcMain.handle("research:close", close);
};
