# FNote — Ocarina & Tin Whistle Notation Studio

A native Tauri + React desktop application for composing, transposing, playing back, and engraving sheet music with synchronized fingering diagrams for ocarinas and tin whistles.

## Supported Instruments & Keys

- **12-Hole Ocarina** (Alto C, Soprano C, Bass C, Alto G, Alto F) — A4 to F6 with subhole fingerings
- **6-Hole Pendant Ocarina** (English Pendant system) — C5 to D6 with half-hole accidentals
- **4-Hole Pendant Ocarina** (John Taylor / English 4-hole system) — C5 to C6 chromatic
- **Double Ocarina** (Two-chamber transverse) — A4 to C7 with `CH1` / `CH2` badges
- **Triple Ocarina** (Three-chamber transverse) — A4 to G7 with `CH1` / `CH2` / `CH3` badges
- **Tin Whistle (6-Hole Pennywhistle)** (High D, High C, Key of G, Key of Bb, Low D) — 2 full octaves with cross-fingering, half-holing, and `+` / `++` overblow marks

## Key Features

- **Synced Engraving**: Standard 5-line treble staff (with key signatures, time signatures, ledger lines, accidentals, stems, flags, dots, ties, breath marks, rests, and rehearsal marks) automatically synced above live fingering diagrams, note letter labels, and lyrics.
- **Multiple Input Methods**:
  - Click directly on any measure's staff lines/spaces to insert notes at that pitch
  - Click the bottom **Interactive Fingering & Note Pad**
  - Play directly on your computer keyboard (`A S D F G H J K L` + `W E T Y U O` sharps)
  - Bulk-enter notes via **Quick Text Entry** (`C5 D5 E5 G5 | A5:2 G5:2`)
  - Import existing **MusicXML** (`.musicxml` / `.xml`) or **FNote JSON** files
- **Transposition & Auto-Fit**: Shift semitones/octaves or click **Auto-Fit** to automatically transpose a piece into the optimal playable range for your chosen instrument.
- **Built-in Audio Playback & Metronome**: Web Audio synthesized ocarina & tin whistle voices with tied-note sustain, loop mode, and accented metronome clicks.
- **Export & Print**: Native Save dialogs (in Tauri) for **PDF**, **High-Res PNG**, **MusicXML 3.1**, and **FNote JSON**, plus clean `@media print` sheet output.

## Keyboard Shortcuts

- `Space` — Play / Stop
- `1`–`5` — Whole, Half, Quarter, Eighth, Sixteenth duration
- `.` — Toggle dotted note
- `R` — Insert rest
- `A–L` / `W E T Y U O` — Play & insert notes
- `↑` / `↓` — Nudge selected note ±1 semitone (`Shift` = ±1 octave)
- `←` / `→` — Navigate notes
- `Del` / `Backspace` — Delete selected note
- `Ctrl+Z` / `Ctrl+Y` — Undo / Redo

## Running & Building

### Frontend Dev / Web Preview
```bash
pnpm install
pnpm dev
```

### Native Windows Desktop App (Tauri)
Requires **Rust** (`rustup`) and **Visual Studio C++ Build Tools** (WebView2 is already installed on Windows 11/10):
```bash
# Install prerequisites via winget (if not installed):
winget install Rustlang.Rustup
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"

# Run native desktop app in dev mode:
pnpm tauri dev

# Build native Windows installer / .exe:
pnpm tauri build
```
