import { NoteDuration, TimeSignature } from "../types/music";

export interface KeySignatureInfo {
  fifths: number;
  name: string;
  minorName: string;
  preferFlats: boolean;
  /** Pitch classes (0-11) affected as sharp or flat in key */
  accidentals: { letter: string; octave: number; type: "sharp" | "flat" }[];
}

export const KEY_SIGNATURES: KeySignatureInfo[] = [
  {
    fifths: -5,
    name: "Db Major",
    minorName: "Bb minor",
    preferFlats: true,
    accidentals: [
      { letter: "B", octave: 4, type: "flat" },
      { letter: "E", octave: 5, type: "flat" },
      { letter: "A", octave: 4, type: "flat" },
      { letter: "D", octave: 5, type: "flat" },
      { letter: "G", octave: 4, type: "flat" },
    ],
  },
  {
    fifths: -4,
    name: "Ab Major",
    minorName: "F minor",
    preferFlats: true,
    accidentals: [
      { letter: "B", octave: 4, type: "flat" },
      { letter: "E", octave: 5, type: "flat" },
      { letter: "A", octave: 4, type: "flat" },
      { letter: "D", octave: 5, type: "flat" },
    ],
  },
  {
    fifths: -3,
    name: "Eb Major",
    minorName: "C minor",
    preferFlats: true,
    accidentals: [
      { letter: "B", octave: 4, type: "flat" },
      { letter: "E", octave: 5, type: "flat" },
      { letter: "A", octave: 4, type: "flat" },
    ],
  },
  {
    fifths: -2,
    name: "Bb Major",
    minorName: "G minor",
    preferFlats: true,
    accidentals: [
      { letter: "B", octave: 4, type: "flat" },
      { letter: "E", octave: 5, type: "flat" },
    ],
  },
  {
    fifths: -1,
    name: "F Major",
    minorName: "D minor",
    preferFlats: true,
    accidentals: [{ letter: "B", octave: 4, type: "flat" }],
  },
  {
    fifths: 0,
    name: "C Major",
    minorName: "A minor",
    preferFlats: false,
    accidentals: [],
  },
  {
    fifths: 1,
    name: "G Major",
    minorName: "E minor",
    preferFlats: false,
    accidentals: [{ letter: "F", octave: 5, type: "sharp" }],
  },
  {
    fifths: 2,
    name: "D Major",
    minorName: "B minor",
    preferFlats: false,
    accidentals: [
      { letter: "F", octave: 5, type: "sharp" },
      { letter: "C", octave: 5, type: "sharp" },
    ],
  },
  {
    fifths: 3,
    name: "A Major",
    minorName: "F# minor",
    preferFlats: false,
    accidentals: [
      { letter: "F", octave: 5, type: "sharp" },
      { letter: "C", octave: 5, type: "sharp" },
      { letter: "G", octave: 5, type: "sharp" },
    ],
  },
  {
    fifths: 4,
    name: "E Major",
    minorName: "C# minor",
    preferFlats: false,
    accidentals: [
      { letter: "F", octave: 5, type: "sharp" },
      { letter: "C", octave: 5, type: "sharp" },
      { letter: "G", octave: 5, type: "sharp" },
      { letter: "D", octave: 5, type: "sharp" },
    ],
  },
  {
    fifths: 5,
    name: "B Major",
    minorName: "G# minor",
    preferFlats: false,
    accidentals: [
      { letter: "F", octave: 5, type: "sharp" },
      { letter: "C", octave: 5, type: "sharp" },
      { letter: "G", octave: 5, type: "sharp" },
      { letter: "D", octave: 5, type: "sharp" },
      { letter: "A", octave: 4, type: "sharp" },
    ],
  },
];

export function getKeySignatureInfo(fifths: number): KeySignatureInfo {
  return (
    KEY_SIGNATURES.find((k) => k.fifths === fifths) ??
    KEY_SIGNATURES.find((k) => k.fifths === 0)!
  );
}

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const DIATONIC_ORDER = ["C", "D", "E", "F", "G", "A", "B"];

export interface SpelledNote {
  letter: string; // C..B
  accidental: "" | "#" | "b";
  octave: number;
  label: string; // e.g. "F#5"
  /** Diatonic step index where C4 = 0, D4 = 1, E4 = 2, F4 = 3, ..., E5 = 9 */
  diatonicStep: number;
}

export function spellMidiNote(
  midi: number,
  keyFifths: number = 0,
  accidentalPref?: "sharp" | "flat"
): SpelledNote {
  const keyInfo = getKeySignatureInfo(keyFifths);
  const preferFlats =
    accidentalPref === "flat"
      ? true
      : accidentalPref === "sharp"
      ? false
      : keyInfo.preferFlats;

  const octave = Math.floor(midi / 12) - 1;
  const pc = ((midi % 12) + 12) % 12;
  const raw = preferFlats ? FLAT_NAMES[pc] : SHARP_NAMES[pc];
  const letter = raw[0];
  const accidental = (raw.length > 1 ? raw[1] : "") as "" | "#" | "b";
  const letterIndex = DIATONIC_ORDER.indexOf(letter);
  const diatonicStep = (octave - 4) * 7 + letterIndex;

  return {
    letter,
    accidental,
    octave,
    label: `${letter}${accidental}${octave}`,
    diatonicStep,
  };
}

/**
 * Determine whether an accidental symbol (#, b, or ♮) needs to be drawn
 * given the active key signature.
 */
export function getDisplayedAccidental(
  midi: number,
  keyFifths: number,
  accidentalPref?: "sharp" | "flat"
): "" | "#" | "b" | "n" {
  const spelled = spellMidiNote(midi, keyFifths, accidentalPref);
  const keyInfo = getKeySignatureInfo(keyFifths);
  const inKey = keyInfo.accidentals.find((a) => a.letter === spelled.letter);

  if (spelled.accidental === "#") {
    return inKey?.type === "sharp" ? "" : "#";
  }
  if (spelled.accidental === "b") {
    return inKey?.type === "flat" ? "" : "b";
  }
  // Natural note
  if (inKey) {
    return "n"; // needs courtesy/cancel natural sign
  }
  return "";
}

/**
 * Treble clef staff position in half-spaces relative to bottom line E4 (step 2 = 0).
 * Bottom line E4 = 0, F4 = 1, G4 = 2, A4 = 3, B4 = 4 (middle line),
 * C5 = 5, D5 = 6, E5 = 7, F5 = 8 (top line).
 */
export function getTrebleStaffPosition(diatonicStep: number): number {
  return diatonicStep - 2; // E4 is diatonicStep 2 -> staff pos 0
}

export function diatonicStepToTreblePos(letter: string, octave: number): number {
  const idx = DIATONIC_ORDER.indexOf(letter);
  const step = (octave - 4) * 7 + idx;
  return step - 2;
}

/** Duration in quarter-note beats */
export function getDurationBeats(duration: NoteDuration, dotted?: boolean): number {
  let base = 1;
  switch (duration) {
    case "whole":
      base = 4;
      break;
    case "half":
      base = 2;
      break;
    case "quarter":
      base = 1;
      break;
    case "eighth":
      base = 0.5;
      break;
    case "sixteenth":
      base = 0.25;
      break;
  }
  return dotted ? base * 1.5 : base;
}

export function getMeasureCapacityBeats(ts: TimeSignature): number {
  return ts.beats * (4 / ts.beatValue);
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function formatDurationLabel(duration: NoteDuration): string {
  switch (duration) {
    case "whole":
      return "Whole (1)";
    case "half":
      return "Half (1/2)";
    case "quarter":
      return "Quarter (1/4)";
    case "eighth":
      return "Eighth (1/8)";
    case "sixteenth":
      return "16th (1/16)";
  }
}

export function createId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
