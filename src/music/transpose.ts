import {
  InstrumentKey,
  InstrumentType,
  Measure,
  NoteDuration,
  NoteEvent,
  ScoreDocument,
} from "../types/music";
import { getPlayableRange } from "./fingerings";
import { createId, getKeySignatureInfo, getMeasureCapacityBeats, getDurationBeats } from "./theory";
import { transposeChordString } from "./chords";

/**
 * Shift key signature fifths by semitones along the circle of fifths,
 * wrapping into [-5, +5] for readable keys.
 */
export function shiftKeyFifths(fifths: number, semitones: number): number {
  const deltaFifths = ((semitones * 7) % 12 + 12) % 12;
  let next = (fifths + deltaFifths) % 12;
  if (next > 6) next -= 12;
  if (next < -5) next += 12;
  if (next > 5) next -= 12;
  return next;
}

export function transposeScore(
  score: ScoreDocument,
  semitones: number,
  updateKeySignature: boolean = true
): ScoreDocument {
  if (semitones === 0) return score;
  const nextFifths = updateKeySignature
    ? shiftKeyFifths(score.keyFifths, semitones)
    : score.keyFifths;
  const preferFlats = getKeySignatureInfo(nextFifths).preferFlats;

  return {
    ...score,
    keyFifths: nextFifths,
    measures: score.measures.map((m) => ({
      ...m,
      ...(m.keyFifths !== undefined && updateKeySignature
        ? { keyFifths: shiftKeyFifths(m.keyFifths, semitones) }
        : {}),
      chord: transposeChordString(m.chord, semitones, preferFlats),
      notes: m.notes.map((n) =>
        n.isRest || n.midi === null
          ? n
          : {
              ...n,
              midi: Math.max(36, Math.min(108, n.midi + semitones)),
              ...(n.graceNotes?.length
                ? {
                    graceNotes: n.graceNotes.map((g) =>
                      Math.max(36, Math.min(108, g + semitones))
                    ),
                  }
                : {}),
              ...(n.harmonyMidis?.length
                ? {
                    harmonyMidis: n.harmonyMidis.map((h) =>
                      Math.max(36, Math.min(108, h + semitones))
                    ),
                  }
                : {}),
            }
      ),
      backingNotes: m.backingNotes?.map((n) =>
        n.isRest || n.midi === null
          ? n
          : {
              ...n,
              midi: Math.max(36, Math.min(108, n.midi + semitones)),
              ...(n.graceNotes?.length
                ? {
                    graceNotes: n.graceNotes.map((g) =>
                      Math.max(36, Math.min(108, g + semitones))
                    ),
                  }
                : {}),
              ...(n.harmonyMidis?.length
                ? {
                    harmonyMidis: n.harmonyMidis.map((h) =>
                      Math.max(36, Math.min(108, h + semitones))
                    ),
                  }
                : {}),
            }
      ),
    })),
  };
}

/**
 * Finds the semitone shift (-24..+24) that fits the maximum number of LEAD notes
 * inside the target instrument & key's playable range, preferring octave shifts
 * and smaller shifts on ties.
 */
export function findBestAutoFitShift(
  score: ScoreDocument,
  instrument: InstrumentType = score.instrument,
  key: InstrumentKey = score.instrumentKey
): { shift: number; inRangeCount: number; totalNotes: number } {
  const { minMidi, maxMidi } = getPlayableRange(
    instrument,
    key,
    score.notationMode ?? "transposing"
  );
  const pitches: number[] = [];
  for (const m of score.measures) {
    if (m.isBackingOnly) continue;
    for (const n of m.notes) {
      if (!n.isRest && !n.isCue && n.midi !== null) pitches.push(n.midi);
    }
  }
  if (pitches.length === 0) {
    return { shift: 0, inRangeCount: 0, totalNotes: 0 };
  }

  let bestShift = 0;
  let bestCount = -1;
  let bestPenalty = Infinity;

  for (let shift = -24; shift <= 24; shift++) {
    let count = 0;
    for (const p of pitches) {
      const shifted = p + shift;
      if (shifted >= minMidi && shifted <= maxMidi) count++;
    }
    const isOctave = shift % 12 === 0;
    // Prefer preserving key (pure octave shifts) before changing key signature
    const penalty = (isOctave ? 0 : 100) + Math.abs(shift);
    if (count > bestCount || (count === bestCount && penalty < bestPenalty)) {
      bestCount = count;
      bestShift = shift;
      bestPenalty = penalty;
    }
  }

  return { shift: bestShift, inRangeCount: bestCount, totalNotes: pitches.length };
}

export function countOutOfRangeNotes(score: ScoreDocument): number {
  const { minMidi, maxMidi } = getPlayableRange(
    score.instrument,
    score.instrumentKey,
    score.notationMode ?? "transposing"
  );
  let count = 0;
  for (const m of score.measures) {
    if (m.isBackingOnly) continue;
    for (const n of m.notes) {
      if (!n.isRest && !n.isCue && n.midi !== null && (n.midi < minMidi || n.midi > maxMidi)) {
        count++;
      }
    }
  }
  return count;
}

const NOTE_BASE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const DUR_MAP: Record<string, { duration: NoteDuration; dotted?: boolean }> = {
  "1": { duration: "whole" },
  w: { duration: "whole" },
  "2": { duration: "half" },
  h: { duration: "half" },
  "2.": { duration: "half", dotted: true },
  "h.": { duration: "half", dotted: true },
  "4": { duration: "quarter" },
  q: { duration: "quarter" },
  "4.": { duration: "quarter", dotted: true },
  "q.": { duration: "quarter", dotted: true },
  "8": { duration: "eighth" },
  e: { duration: "eighth" },
  "8.": { duration: "eighth", dotted: true },
  "16": { duration: "sixteenth" },
  s: { duration: "sixteenth" },
};

/**
 * Parse quick text notation like:
 * "C5 D5 E5 G5 | A5:2 G5:2 | E5:4. D5:8 C5:2 | R:1"
 */
export function parseQuickNotation(
  input: string,
  timeSignature = { beats: 4, beatValue: 4 }
): Measure[] {
  const tokens = input
    .replace(/\n/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const capacity = getMeasureCapacityBeats(timeSignature);
  const measures: Measure[] = [];
  let currentNotes: NoteEvent[] = [];
  let currentBeats = 0;

  const flushMeasure = () => {
    if (currentNotes.length > 0) {
      measures.push({ id: createId(), notes: currentNotes });
      currentNotes = [];
      currentBeats = 0;
    }
  };

  for (const tok of tokens) {
    if (tok === "|") {
      flushMeasure();
      continue;
    }
    const [pitchPart, durPart] = tok.split(":");
    const durSpec = durPart ? DUR_MAP[durPart.toLowerCase()] ?? { duration: "quarter" } : { duration: "quarter" as NoteDuration };

    let ev: NoteEvent | null = null;
    if (/^(r|rest|-)$/i.test(pitchPart)) {
      ev = {
        id: createId(),
        midi: null,
        isRest: true,
        duration: durSpec.duration,
        dotted: durSpec.dotted,
      };
    } else {
      const m = pitchPart.match(/^([A-Ga-g])([#b]?)(\d)?$/);
      if (m) {
        const letter = m[1].toUpperCase();
        const acc = m[2];
        const oct = m[3] ? parseInt(m[3], 10) : 5;
        let midi = (oct + 1) * 12 + NOTE_BASE[letter];
        if (acc === "#") midi += 1;
        if (acc === "b") midi -= 1;
        ev = {
          id: createId(),
          midi: Math.max(48, Math.min(108, midi)),
          isRest: false,
          duration: durSpec.duration,
          dotted: durSpec.dotted,
          accidentalPref: acc === "b" ? "flat" : acc === "#" ? "sharp" : undefined,
        };
      }
    }

    if (ev) {
      const beats = getDurationBeats(ev.duration, ev.dotted);
      if (currentNotes.length > 0 && currentBeats + beats > capacity + 0.001) {
        flushMeasure();
      }
      currentNotes.push(ev);
      currentBeats += beats;
    }
  }

  flushMeasure();
  return measures;
}
