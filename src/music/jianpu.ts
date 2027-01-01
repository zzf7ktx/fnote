import { NoteDuration, NoteLabelMode } from "../types/music";

const SOLFEGE_MAP: Record<string, string> = {
  C: "Do",
  D: "Re",
  E: "Mi",
  F: "Fa",
  G: "Sol",
  A: "La",
  B: "Si",
};

/**
 * Resolve the effective mutually exclusive note label mode for legacy and new scores.
 */
export function resolveNoteLabelMode(score: {
  noteLabelMode?: NoteLabelMode;
  showNoteNames?: boolean;
  showJianpu?: boolean;
}): NoteLabelMode {
  if (score.noteLabelMode) return score.noteLabelMode;
  if (score.showJianpu) return "jianpu";
  if (score.showNoteNames === false) return "off";
  return "abc";
}

/**
 * Format a spelled pitch letter + accidental as a fixed-Do solfège syllable (Do, Re, Mi, ...).
 */
export function formatSolfegeLabel(
  letter: string,
  accidental: "" | "#" | "b"
): string {
  const base = SOLFEGE_MAP[letter.toUpperCase()] ?? letter;
  const acc = accidental === "#" ? "♯" : accidental === "b" ? "♭" : "";
  return `${base}${acc}`;
}

export interface JianpuGlyphData {
  /** Numbered degree "1".."7", or "0" for rest */
  digit: string;
  /** Leading chromatic accidental */
  accidental: "" | "#" | "b";
  /** Octave dots: positive = above, negative = below, 0 = middle */
  octaveOffset: number;
}

export interface JianpuDurationDecor {
  /** Number of horizontal rhythm underlines beneath the digit (8th=1, 16th=2, 32nd=3) */
  underlines: number;
  /** Number of trailing "-" hold dashes (half=1, whole=3) */
  dashes: number;
  /** Number of trailing rhythm dots */
  dots: number;
}

const MAJOR_DEGREE_BY_SEMITONE_SHARP: Array<{ digit: string; acc: "" | "#" | "b" }> = [
  { digit: "1", acc: "" },
  { digit: "1", acc: "#" },
  { digit: "2", acc: "" },
  { digit: "2", acc: "#" },
  { digit: "3", acc: "" },
  { digit: "4", acc: "" },
  { digit: "4", acc: "#" },
  { digit: "5", acc: "" },
  { digit: "5", acc: "#" },
  { digit: "6", acc: "" },
  { digit: "6", acc: "#" },
  { digit: "7", acc: "" },
];

const MAJOR_DEGREE_BY_SEMITONE_FLAT: Array<{ digit: string; acc: "" | "#" | "b" }> = [
  { digit: "1", acc: "" },
  { digit: "2", acc: "b" },
  { digit: "2", acc: "" },
  { digit: "3", acc: "b" },
  { digit: "3", acc: "" },
  { digit: "4", acc: "" },
  { digit: "5", acc: "b" },
  { digit: "5", acc: "" },
  { digit: "6", acc: "b" },
  { digit: "6", acc: "" },
  { digit: "7", acc: "b" },
  { digit: "7", acc: "" },
];

/**
 * Convert a MIDI pitch to movable-Do Jianpu (numbered musical notation) relative to keyFifths.
 * Middle octave (octaveOffset === 0) starts at the major tonic closest to C4 (MIDI 60).
 */
export function midiToJianpu(
  midi: number | null,
  keyFifths: number,
  accidentalPref?: "sharp" | "flat"
): JianpuGlyphData {
  if (midi === null || !Number.isFinite(midi)) {
    return { digit: "0", accidental: "", octaveOffset: 0 };
  }

  const tonicPc = ((keyFifths * 7) % 12 + 12) % 12;
  const baseTonicMidi = 60 + (tonicPc <= 6 ? tonicPc : tonicPc - 12);
  const diff = Math.round(midi) - baseTonicMidi;
  const octaveOffset = Math.floor(diff / 12);
  const rel = ((diff % 12) + 12) % 12;

  const preferFlat =
    accidentalPref === "flat" || (accidentalPref !== "sharp" && keyFifths < 0);
  const entry = preferFlat
    ? MAJOR_DEGREE_BY_SEMITONE_FLAT[rel]
    : MAJOR_DEGREE_BY_SEMITONE_SHARP[rel];

  return {
    digit: entry.digit,
    accidental: entry.acc,
    octaveOffset,
  };
}

/**
 * Get Jianpu rhythmic decorations (underlines, hold dashes, dots) for a note or rest.
 */
export function getJianpuDurationDecor(
  duration: NoteDuration,
  dotted?: boolean,
  doubleDotted?: boolean
): JianpuDurationDecor {
  const dots = doubleDotted ? 2 : dotted ? 1 : 0;
  switch (duration) {
    case "whole":
      return { underlines: 0, dashes: 3, dots };
    case "half":
      return { underlines: 0, dashes: 1, dots };
    case "quarter":
      return { underlines: 0, dashes: 0, dots };
    case "eighth":
      return { underlines: 1, dashes: 0, dots };
    case "sixteenth":
      return { underlines: 2, dashes: 0, dots };
    case "thirty-second":
      return { underlines: 3, dashes: 0, dots };
  }
}
