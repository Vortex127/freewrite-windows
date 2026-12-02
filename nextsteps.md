# freewrite for Windows — next steps

## Idea under consideration: integrating a browser

A browser is the single biggest threat to freewrite's whole thesis (the app exists to stop
you from rabbit-holing), so the design question is really: **how do you get research *into*
your writing session without letting the internet *out* of the box.**

## Option 1 — Full embedded browser (WebContentsView / `<webview>`)

Electron lets you embed real Chromium:

- **`WebContentsView`** (main-process API, the modern recommended path) — a real browser
  surface attached to your window, isolated from the editor's process. You position it with
  pixel coordinates, swap it in/out like the video recorder overlay does today.
- **`<webview>` tag** (renderer-side, needs `webviewTag: true`) — behaves like a DOM element,
  so it animates/slides with CSS naturally and inherits your theme, but it's the legacy path.

**You get:** URL bar, real rendering, JS/cookies, works with everything.
**You pay:** chrome, tabs temptation, clutter — it will fight the aesthetic unless heavily
constrained.

## Option 2 — A "Research Pane" (recommended)

Reuse the exact pattern the app already has: the **history sidebar slides in from the left;
the browser slides in from the right** (or the same side, replacing it). One nav button, same
`.nav-btn` styling, no visible chrome except a single URL field. Key flow-preserving rules:

- **The timer is the master.** If a session is running, the pane auto-closes (or dims to
  grayscale) — exactly like the bottom nav currently fades out.
- **No tabs, no history, no bookmarks bar.** One page at a time. Close the pane = end of
  browsing.
- Auto-collapse on Escape or when you click back into the editor.

Technically this is Option 1 with hard constraints — `WebContentsView` positioned to the
right ~40% of the window.

## Option 3 — Reader-mode browsing (best aesthetic fit)

Don't render the web at all. When you open a URL (or hover-select a word → "peek"), fetch the
page and run **readability extraction** (Mozilla's Readability library, tiny and local), then
render the result as *plain text in the editor's own Lato font and theme*. Wikipedia,
articles, docs — everything becomes part of the page's typographic world.

**Pros:** zero visual disruption — the "browser" looks like nothing, it's just more paper;
kills ad/tracking clutter by construction; supports offline highlighting into your entry.
**Cons:** fails on JS-heavy apps (can't use Google Docs this way), needs an external fallback
for those cases.

## Option 4 — Peek-to-text (most minimal, no browser engine surface)

No embedded browsing at all. Select a word in your entry → a small popover fetches a
definition/Wikipedia summary (local API call) and shows it as a plain-text card. It's a
lookup, not a browser. Could ship alongside Option 2 as the low-friction path for small
curiosities that don't deserve a full page.

## What already works in our favor

- The **overlay pattern** (video recorder) and **slide-in sidebar** (history) are proven in
  the codebase — a browser pane is a third instance of the same idea.
- The **timer state machine** already governs UI visibility — the browser pane can just
  subscribe to it.
- Bottom nav has room, and the theming system (light/dark) is centralized in CSS variables.

## Recommendation

**Option 2 + a bit of Option 3**: slide-in research pane via `WebContentsView`,
timer-aware auto-collapse, no chrome beyond a URL field — plus a "reader mode" toggle that
strips the page down to text when you want pure quiet. It respects the philosophy while
still being genuinely useful for "wait, let me check that real quick" moments mid-session.

## Open questions (to decide before building)

1. Should the pane be allowed **during a running timer**, or strictly outside sessions
   (hard line) — or allowed but auto-closing when the timer expires?
2. Do we want **login/persistent sessions** (cookies persist between uses) or an
   ephemeral, incognito-style pane every time?
3. Is the AI Chat button in scope too — i.e., should ChatGPT/Claude open *inside* this
   pane instead of bouncing to the external browser?
