# freewrite for Windows

A faithful Windows port of [farzaa/freewrite](https://github.com/farzaa/freewrite) — the open-source
distraction-free macOS writing app — rebuilt with Electron.

![license MIT](https://img.shields.io/badge/license-MIT-blue)

## What it is

A minimalist writing environment:

- **One page a day.** Open the app and type. Everything saves by itself to plain markdown files in `Documents\Freewrite\`. Need another? **New page** is inside Past pages.
- **Tags and sticky notes** on any page. Drag notes anywhere.
- **Past pages** with search and tag filters. Delete moves a page to `.trash` and can be undone.
- **Timed sessions** of 5 to 45 minutes, with an optional "Turn off delete".
- **Looks**: Clean, Book or Typewriter (paper, roller and typing sounds), three sizes, light and dark.
- **Research pane**: one page beside your writing, articles shown as text only. Nothing is remembered after you quit.
- **Find in my writing**: the circle in the corner searches pages, notes and tags on your computer.
- **Shortcuts**: Ctrl+F find, Ctrl+O past pages, Ctrl+N new page, Ctrl+E research, Ctrl+P save as PDF, F11 full screen.
- **Talk to write**: the microphone button turns your voice into text on this computer (English, one-time 100 MB download).
- **PDF export**. Video entries made with earlier versions still play.

## Running it

```
npm install
npm start
```

Requires Node 18+. On first run the app creates `Documents\Freewrite\`.

## Talk to write

Speech is recognised on your computer with NVIDIA's
[Parakeet TDT-CTC 110M](https://huggingface.co/nvidia/parakeet-tdt_ctc-110m) (CC BY 4.0) running on
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). The model (about 100 MB) is downloaded from the
sherpa-onnx releases the first time you press the microphone, into the app's data folder. After that it
works offline and no audio leaves the machine.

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
