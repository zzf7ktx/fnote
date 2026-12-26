import { BackingConfig } from "../types/music";

export const DEFAULT_BACKING_CONFIG: BackingConfig = {
  instrument: "piano",
  style: "arpeggio",
  volume: 0.65,
  leadVolume: 0.85,
  muteLead: false,
  muteBacking: false,
};

const ROOT_PC: Record<string, number> = {
  C: 0,
  "C#": 1,
  Db: 1,
  D: 2,
  "D#": 3,
  Eb: 3,
  E: 4,
  F: 5,
  "F#": 6,
  Gb: 6,
  G: 7,
  "G#": 8,
  Ab: 8,
  A: 9,
  "A#": 10,
  Bb: 10,
  B: 11,
};

const SHARP_ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export interface ParsedChord {
  symbol: string;
  rootPc: number;
  bassPc: number;
  /** Voicing as MIDI notes centered in accompaniment register (C3..G4) */
  midiNotes: number[];
}

/**
 * Parse a single chord symbol like "Am", "F", "C/G", "Dm7", "G7", "Asus2", "Bb", "Em7"
 * into playable accompaniment MIDI notes.
 */
export function parseChordSymbol(raw: string): ParsedChord | null {
  const symbol = raw.trim();
  if (!symbol) return null;

  const match = symbol.match(/^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/);
  if (!match) return null;

  const rootStr = match[1];
  const quality = (match[2] || "").toLowerCase();
  const slashBass = match[3];

  const rootPc = ROOT_PC[rootStr];
  if (rootPc === undefined) return null;
  const bassPc = slashBass && ROOT_PC[slashBass] !== undefined ? ROOT_PC[slashBass] : rootPc;

  // Determine intervals from root
  let intervals: number[] = [0, 4, 7]; // major triad
  if (quality.startsWith("dim") || quality.startsWith("o")) {
    intervals = [0, 3, 6];
  } else if (quality.startsWith("aug") || quality.startsWith("+")) {
    intervals = [0, 4, 8];
  } else if (quality.startsWith("sus2")) {
    intervals = [0, 2, 7];
  } else if (quality.startsWith("sus4") || quality === "sus") {
    intervals = [0, 5, 7];
  } else if (quality.startsWith("m") && !quality.startsWith("maj")) {
    intervals = [0, 3, 7];
  } else if (quality === "5") {
    intervals = [0, 7];
  }

  // Extensions
  if (quality.includes("maj7")) {
    intervals.push(11);
  } else if (quality.includes("7")) {
    intervals.push(10);
  } else if (quality.includes("6")) {
    intervals.push(9);
  }
  if (quality.includes("add9") || quality.includes("9")) {
    intervals.push(14);
  }

  // Build clean accompaniment voicing:
  // Bass root in octave 3 (MIDI 45..56), upper triad/voicing in octave 4 (MIDI 57..71)
  const bassMidi = 48 + bassPc - (bassPc >= 9 ? 12 : 0); // A2..G#3
  const baseUpper = 60 + rootPc - (rootPc >= 8 ? 12 : 0); // G#3..G4

  const midiNotes: number[] = [bassMidi];
  for (const iv of intervals) {
    midiNotes.push(baseUpper + iv);
  }
  // Ensure at least 4 notes for smooth arpeggios/strums
  if (midiNotes.length < 4) {
    midiNotes.push(baseUpper + 12);
  }

  return { symbol, rootPc, bassPc, midiNotes };
}

/**
 * Parse a measure's chord string (e.g. "Dm" or "F C") into 1 or more timed chords.
 */
export function parseMeasureChords(chordStr?: string): ParsedChord[] {
  if (!chordStr || !chordStr.trim()) return [];
  const parts = chordStr
    .trim()
    .split(/[\s,|]+/)
    .filter(Boolean);
  const parsed: ParsedChord[] = [];
  for (const p of parts) {
    const c = parseChordSymbol(p);
    if (c) parsed.push(c);
  }
  return parsed;
}

/**
 * Transpose a chord string (e.g. "Dm  Bb") by a number of semitones.
 */
export function transposeChordString(
  chordStr: string | undefined,
  semitones: number,
  preferFlats: boolean = false
): string | undefined {
  if (!chordStr || !chordStr.trim() || semitones === 0) return chordStr;
  const names = preferFlats ? FLAT_ROOTS : SHARP_ROOTS;

  return chordStr.replace(/([A-G][#b]?)([^/\s,|]*)(?:\/([A-G][#b]?))?/g, (full, root, qual, bass) => {
    const rpc = ROOT_PC[root];
    if (rpc === undefined) return full;
    const nextRoot = names[((rpc + semitones) % 12 + 12) % 12];
    if (bass && ROOT_PC[bass] !== undefined) {
      const nextBass = names[((ROOT_PC[bass] + semitones) % 12 + 12) % 12];
      return `${nextRoot}${qual}/${nextBass}`;
    }
    return `${nextRoot}${qual}`;
  });
}
