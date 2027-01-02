import {
  ClefType,
  DynamicMarking,
  Measure,
  NoteDuration,
  NoteEvent,
  ScoreDocument,
  TimeSignature,
} from "../types/music";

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

/**
 * Staff position in half-spaces for treble (E4 = 0), bass (G2 = 0),
 * alto (C4 = 4, middle line), or tenor (C4 = 6, 4th line) clef.
 */
export function getStaffPosition(diatonicStep: number, clef: ClefType = "treble"): number {
  if (clef === "bass") {
    return diatonicStep + 10; // G2 is diatonicStep -10 -> staff pos 0; C4 = 10
  }
  if (clef === "alto") {
    return diatonicStep + 4; // C4 (step 0) sits on middle line (pos 4)
  }
  if (clef === "tenor") {
    return diatonicStep + 6; // C4 (step 0) sits on 4th line (pos 6)
  }
  return diatonicStep - 2; // E4 (step 2) sits on bottom line (pos 0)
}

export function diatonicStepToTreblePos(letter: string, octave: number): number {
  const idx = DIATONIC_ORDER.indexOf(letter);
  const step = (octave - 4) * 7 + idx;
  return step - 2;
}

export function diatonicStepToStaffPos(
  letter: string,
  octave: number,
  clef: ClefType = "treble"
): number {
  const idx = DIATONIC_ORDER.indexOf(letter);
  const step = (octave - 4) * 7 + idx;
  return getStaffPosition(step, clef);
}

/** Duration in quarter-note beats (supports dotted, double-dotted, 32nd, and triplet) */
export function getDurationBeats(
  duration: NoteDuration,
  dotted?: boolean,
  doubleDotted?: boolean,
  tuplet?: 3
): number {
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
    case "thirty-second":
      base = 0.125;
      break;
  }
  if (doubleDotted) {
    base *= 1.75;
  } else if (dotted) {
    base *= 1.5;
  }
  if (tuplet === 3) {
    base *= 2 / 3;
  }
  return base;
}

export function getEventBeats(
  ev: Pick<NoteEvent, "duration" | "dotted" | "doubleDotted" | "tuplet">
): number {
  return getDurationBeats(ev.duration, ev.dotted, ev.doubleDotted, ev.tuplet);
}

/** Compute upper or lower diatonic scale neighbor MIDI pitch for trills, mordents, and turns */
export function getDiatonicNeighbor(
  midi: number,
  keyFifths: number,
  direction: 1 | -1
): number {
  const keyInfo = getKeySignatureInfo(keyFifths);
  const sp = spellMidiNote(midi, keyFifths);
  const idx = DIATONIC_ORDER.indexOf(sp.letter);
  let targetIdx = idx + direction;
  let targetOct = sp.octave;
  if (targetIdx >= 7) {
    targetIdx -= 7;
    targetOct += 1;
  } else if (targetIdx < 0) {
    targetIdx += 7;
    targetOct -= 1;
  }
  const targetLetter = DIATONIC_ORDER[targetIdx];
  const basePcMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pc = basePcMap[targetLetter] ?? 0;
  const acc = keyInfo.accidentals.find((a) => a.letter === targetLetter);
  if (acc?.type === "sharp") pc += 1;
  if (acc?.type === "flat") pc -= 1;
  const res = (targetOct + 1) * 12 + pc;
  return Math.max(36, Math.min(108, res));
}

export function getDynamicVelocity(dynamic?: DynamicMarking): number {
  switch (dynamic) {
    case "pp":
      return 0.44;
    case "p":
      return 0.60;
    case "mp":
      return 0.76;
    case "mf":
      return 0.92;
    case "f":
      return 1.08;
    case "ff":
      return 1.24;
    default:
      return 1.0;
  }
}

/**
 * Unroll repeats (|: :|), 1st/2nd volta endings, D.C., D.S., Segno, Coda, and Fine
 * into an ordered sequence of measure indices for playback and practice evaluation.
 */
export function expandPlaybackOrder(
  measures: Measure[],
  startMeasureIndex: number = 0
): number[] {
  const n = measures.length;
  if (n === 0) return [];
  const clampedStart = Math.max(0, Math.min(n - 1, startMeasureIndex));

  const segnoIndex = measures.findIndex((m) => m.marker === "segno");
  const codaIndex = measures.findIndex((m) => m.marker === "coda");

  const order: number[] = [];
  const repeatPassCount = new Map<number, number>();
  const voltaGroupPassCount = new Map<number, number>();
  const jumpDone = new Set<number>();
  let inJumpReturn = false;
  let i = clampedStart;
  const maxSteps = Math.max(256, n * 8);

  while (i >= 0 && i < n && order.length < maxSteps) {
    const m = measures[i];

    // Contiguous volta group dispatch (1., 2., 3. endings)
    if (m.ending === 1 && (i === 0 || measures[i - 1].ending !== 1)) {
      const endingStart = new Map<number, number>();
      let g = i;
      while (
        g < n &&
        (measures[g].ending === 1 || measures[g].ending === 2 || measures[g].ending === 3)
      ) {
        const eNum = measures[g].ending!;
        if (!endingStart.has(eNum)) {
          endingStart.set(eNum, g);
        }
        g++;
      }
      const groupEnd = g;
      const pass = voltaGroupPassCount.get(i) ?? 0;
      voltaGroupPassCount.set(i, pass + 1);
      const targetEnding = pass + 1;
      if (targetEnding > 1) {
        i = endingStart.get(targetEnding) ?? groupEnd;
        continue;
      }
    }

    order.push(i);

    // Handle Fine on D.C./D.S. return
    if (inJumpReturn && m.jump === "fine") {
      break;
    }

    // Handle To Coda on D.S./D.C. return
    if (inJumpReturn && m.jump === "to-coda" && codaIndex >= 0) {
      i = codaIndex;
      continue;
    }

    // Handle volta repeat-to-Segno (e.g. 2. ending with :| and D.S.)
    if (m.repeatEnd && m.jump === "ds" && segnoIndex >= 0 && !jumpDone.has(i)) {
      jumpDone.add(i);
      inJumpReturn = true;
      i = segnoIndex;
      continue;
    }

    // Handle Repeat End (:|)
    if (m.repeatEnd && !inJumpReturn) {
      const targetPasses = Math.max(2, m.repeatCount ?? 2);
      const donePasses = (repeatPassCount.get(i) ?? 0) + 1;
      repeatPassCount.set(i, donePasses);
      if (donePasses < targetPasses) {
        // Jump back to nearest preceding repeatStart (or bar 0);
        // inside a multi-ending volta (e.g. 2. :|), skip earlier volta repeatEnds
        let targetStart = 0;
        for (let k = i; k >= 0; k--) {
          if (measures[k].repeatStart) {
            targetStart = k;
            break;
          }
          if (k < i && measures[k].repeatEnd && !(m.ending && measures[k].ending)) {
            targetStart = k + 1;
            break;
          }
        }
        i = targetStart;
        continue;
      }
    }

    // Handle D.C. / D.S. jumps (execute once)
    if (!jumpDone.has(i)) {
      if (m.jump === "dc" || m.jump === "dc-fine") {
        jumpDone.add(i);
        inJumpReturn = true;
        i = 0;
        continue;
      }
      if ((m.jump === "ds" || m.jump === "ds-coda") && segnoIndex >= 0) {
        jumpDone.add(i);
        inJumpReturn = true;
        i = segnoIndex;
        continue;
      }
    }

    i++;
  }

  return order;
}

export function getMeasureCapacityBeats(ts: TimeSignature): number {
  return ts.beats * (4 / ts.beatValue);
}

export function estimateTextWidthPx(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x2e80) {
      width += fontSize * 0.96;
    } else if (/[iljt1.,'`!|I]/.test(ch)) {
      width += fontSize * 0.34;
    } else if (/[mwMW]/.test(ch)) {
      width += fontSize * 0.78;
    } else {
      width += fontSize * 0.56;
    }
  }
  return width;
}

export function estimateNoteSlotPx(
  ev: NoteEvent,
  score: ScoreDocument,
  isBackingBar: boolean
): number {
  const isCue = isBackingBar || Boolean(ev.isCue);
  const isTallWind =
    score.instrument === "sao-truc-6" ||
    score.instrument === "sao-truc-10" ||
    score.instrument === "tin-whistle" ||
    score.instrument === "recorder" ||
    score.instrument === "hulusi";

  const isMultiChamber =
    score.instrument === "ocarina-double" || score.instrument === "ocarina-triple";

  const basePx =
    score.showFingeringTabs && !isCue && !ev.isRest
      ? isMultiChamber
        ? 32
        : isTallWind
        ? 30
        : 28
      : 18;

  const labelMode =
    score.noteLabelMode ??
    (score.showJianpu ? "jianpu" : score.showNoteNames === false ? "off" : "abc");
  const labelPx =
    labelMode === "solfege"
      ? 30
      : labelMode === "abc"
      ? 25
      : labelMode === "jianpu"
      ? 21
      : 0;

  const lyricPx =
    score.showLyrics && ev.lyric ? estimateTextWidthPx(ev.lyric.trim(), 13.5) + 8 : 0;
  const gracePx = (ev.graceNotes?.length ?? 0) * 12;

  return Math.max(basePx, labelPx, lyricPx) + gracePx;
}

export function estimateMeasureMinWidthPx(
  measure: Measure,
  score: ScoreDocument,
  isFirstInRow: boolean = false
): number {
  if (measure.multiRest && measure.multiRest > 1) return 116;

  const padL =
    (measure.notes[0]?.graceNotes?.length ? 26 : 16) +
    (measure.repeatStart ? 12 : 0) +
    (!isFirstInRow && score.showStaff && measure.keyFifths !== undefined
      ? Math.abs(measure.keyFifths) * 9 + 6
      : 0) +
    (score.showStaff && measure.timeSignature ? 20 : 0);
  const padR = 14 + (measure.repeatEnd ? 12 : 0);

  const leadNeed = measure.notes.reduce(
    (sum, ev) => sum + estimateNoteSlotPx(ev, score, Boolean(measure.isBackingOnly)),
    0
  );
  const track2Need =
    score.showBackingTrack && !score.hideBackingOnSheet && measure.backingNotes?.length
      ? measure.backingNotes.reduce(
          (sum, ev) =>
            sum + Math.max(20, estimateNoteSlotPx(ev, { ...score, showLyrics: false }, false)),
          0
        )
      : 0;
  const chordNeed =
    score.showChords !== false && !score.hideBackingOnSheet && measure.chord?.trim()
      ? estimateTextWidthPx(measure.chord.trim(), 12.5) + 28
      : 0;

  return Math.max(
    measure.isPickup ? 84 : 104,
    Math.ceil(padL + padR + Math.max(leadNeed, track2Need, chordNeed))
  );
}

export function packMeasuresIntoRows<T extends { measure: Measure; barNumber: number }>(
  items: T[],
  score: ScoreDocument,
  maxPerRow: number,
  firstRowUsableW: number,
  otherRowUsableW: number
): { items: T[]; minWidths: number[]; widths: number[] }[] {
  if (items.length === 0) return [];
  const cap = Math.max(1, maxPerRow);
  const rows: { items: T[]; minWidths: number[]; widths: number[] }[] = [];

  let cursor = 0;
  let rowIdx = 0;
  while (cursor < items.length) {
    const rowUsableW = Math.max(120, rowIdx === 0 ? firstRowUsableW : otherRowUsableW);
    const rowItems: T[] = [];
    const minWidths: number[] = [];
    let sumMinW = 0;

    while (cursor < items.length && rowItems.length < cap) {
      const next = items[cursor];
      const nextMinW = estimateMeasureMinWidthPx(next.measure, score, rowItems.length === 0);
      if (rowItems.length > 0 && sumMinW + nextMinW > rowUsableW) {
        break;
      }
      rowItems.push(next);
      minWidths.push(nextMinW);
      sumMinW += nextMinW;
      cursor++;
    }

    rows.push({ items: rowItems, minWidths, widths: [] });
    rowIdx++;
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const rowUsableW = Math.max(120, r === 0 ? firstRowUsableW : otherRowUsableW);
    const sumMin = row.minWidths.reduce((a, b) => a + b, 0) || 1;
    const isFinal = r === rows.length - 1;
    const isSparseFinal =
      isFinal && row.items.length < cap && sumMin < rowUsableW * 0.72;
    const targetTotal = isSparseFinal
      ? Math.min(rowUsableW, Math.max(sumMin * 1.35, (rowUsableW / cap) * row.items.length))
      : rowUsableW;
    row.widths = row.minWidths.map((mw) => (mw / sumMin) * targetTotal);
  }

  return rows;
}

/**
 * Compute the maximum non-overlapping measures per row for the given score and available width.
 * Uses the 75th-percentile measure minimum width so one dense lyric bar wraps dynamically
 * without forcing every sparse bar in the score down to 1–2 bars per row.
 */
export function getMaxBarsPerRow(score: ScoreDocument, availableWidthPx: number): number {
  const visible = score.measures.filter(
    (m) => !(score.hideBackingOnSheet && m.isBackingOnly)
  );
  const totalVisible = Math.max(1, visible.length);

  // Match SheetCanvas's SVG usable width per layout breakpoint
  const usableW = availableWidthPx < 600 ? 405 : availableWidthPx < 860 ? 585 : 780;
  const minWidths = visible
    .map((m) => estimateMeasureMinWidthPx(m, score, false))
    .sort((a, b) => a - b);
  const p75Idx = minWidths.length > 0 ? Math.min(minWidths.length - 1, Math.floor((minWidths.length - 1) * 0.75)) : 0;
  const refMeasureW = Math.max(118, minWidths[p75Idx] ?? 118);

  const fitMax = Math.max(1, Math.floor(usableW / refMeasureW));
  const screenMax =
    availableWidthPx < 600 ? 2 : availableWidthPx < 860 ? 3 : availableWidthPx < 1180 ? 4 : 6;

  return Math.max(1, Math.min(screenMax, fitMax, totalVisible));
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
    case "thirty-second":
      return "32nd (1/32)";
  }
}

export function createId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
