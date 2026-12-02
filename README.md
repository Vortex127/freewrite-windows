# freewrite for Windows

A faithful Windows port of [farzaa/freewrite](https://github.com/farzaa/freewrite) — the open-source
distraction-free macOS writing app — rebuilt with Electron.

![license MIT](https://img.shields.io/badge/license-MIT-blue)

## What it is

A minimalist freewriting environment:

- **Just write** — no "New Document" dialogs. A new entry is created automatically each day.
- **Auto-save everything** to plain markdown files you own, in `Documents\Freewrite\`.
- **Timed sessions** — a 15-minute timer that fades the UI away so only your words remain.
- **No-backspace mode** — lock the delete key and keep forward momentum.
- **Video journaling** — record video entries with your camera + mic; each gets a thumbnail and,
  on machines with Windows speech recognition, a transcript.
- **AI reflection** — the "Chat" button sends an entry to ChatGPT or Claude with a baked-in
  reflection prompt.
- **PDF export**, font/size pickers (including a random-font slot), and dark/light themes.

## Running it

```
npm install
npm start
```

Requires Node 18+. On first run the app creates `Documents\Freewrite\` and a welcome entry.

## Transcription

Video entries are transcribed using the **Windows built-in speech recognition engine**
(`System.Speech` dictation from the .NET Framework). A tiny helper (`transcription/Transcriber.cs`)
is compiled on demand with `csc.exe` — which is already on every Windows 10/11 machine — and cached
under your app-data folder. Nothing is uploaded anywhere; recognition runs locally. Make sure the
language you speak matches your Windows display language, and that "Online speech recognition" or
the legacy speech recognizer is available for it.

Note: transcription quality is that of the classic Windows dictation engine. If you want
higher accuracy later, the same pipeline can be pointed at `whisper.cpp`.

## Data compatibility with the mac app

Files use the exact same format as the macOS version — `[UUID]-[YYYY-MM-DD-HH-mm-ss].md`,
videos in `Documents\Freewrite\Videos\[UUID]-[timestamp]\` with `thumbnail.jpg` and
`transcript.md`. You can point a sync tool at the folder and move between a Mac and a
Windows machine freely. One difference: video recordings are stored as `.mp4` (or `.webm`)
instead of QuickTime `.mov`, and the loader understands both.

## Keyboard / mouse reference

| Action | Input |
| --- | --- |
| Start/pause timer | click the timer |
| Reset timer to 15:00 | double-click the timer |
| Adjust timer (±5 min) | scroll wheel over the timer |
| Lock backspace | the `⌫` button in the bottom nav |
| Fullscreen | the `⛶` button (or F11) |
| New entry | the `✎` button |
| History | the `🕐` button |
| Export entry as PDF | hover an entry in History → `PDF` |
| Delete entry | hover an entry in History → `✕` |

## Why not a direct conversion?

The original is SwiftUI + AVFoundation, which only runs on macOS. There is no Swift-to-Windows
compiler path, so this port re-implements the documented behavior (the repo's `CLAUDE.md` spec)
on Electron: MediaRecorder for capture, canvas for thumbnails, and the local dictation helper
for transcripts.

## Credits

Original app and idea by Farza ([@farzatv](https://x.com/farzatv)) —
https://github.com/farzaa/freewrite · https://www.freewrite.io/
Lato font by Łukasz Dziedzic (SIL OFL license, bundled).
