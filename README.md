# freewrite for Windows

A faithful Windows port of [farzaa/freewrite](https://github.com/farzaa/freewrite) — the open-source
distraction-free macOS writing app — rebuilt with Electron.

![license MIT](https://img.shields.io/badge/license-MIT-blue)

## What it is

A minimalist writing environment:

- **One page a day.** Open the app and type. Everything saves by itself to plain markdown files in `Documents\Freewrite\`.
- **Tags and sticky notes** on any page. Drag notes anywhere.
- **Past pages** with search and tag filters. Delete moves a page to `.trash` and can be undone.
- **Timed sessions** of 5 to 45 minutes, with an optional "Turn off delete".
- **Looks**: Clean, Book or Typewriter (paper, roller and typing sounds), three sizes, light and dark.
- **Research pane**: one page beside your writing, articles shown as text only. Nothing is remembered after you quit.
- **Find in my writing**: the circle in the corner searches pages, notes and tags on your computer.
- **Video entries**, transcripts and PDF export.

## Running it

```
npm install
npm start
```

Requires Node 18+. On first run the app creates `Documents\Freewrite\`.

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
videos in `Documents\Freewrite\Videos\[UUID]-[timestamp]\` with `transcript.md`.
Tags and notes are kept separately in `Documents\Freewrite\.meta\`. You can point a sync tool at the folder and move between a Mac and a
Windows machine freely. One difference: video recordings are stored as `.mp4` (or `.webm`)
instead of QuickTime `.mov`, and the loader understands both.

## Why not a direct conversion?

The original is SwiftUI + AVFoundation, which only runs on macOS. There is no Swift-to-Windows
compiler path, so this port re-implements the documented behavior (the repo's `CLAUDE.md` spec)
on Electron: MediaRecorder for capture, canvas for thumbnails, and the local dictation helper
for transcripts.

## Credits

Original app and idea by Farza ([@farzatv](https://x.com/farzatv)) —
https://github.com/farzaa/freewrite · https://www.freewrite.io/
Lato font by Łukasz Dziedzic (SIL OFL license, bundled).
