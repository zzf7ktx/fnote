import { Measure, NoteDuration, NoteEvent, ScoreDocument } from "../types/music";
import { createId } from "./theory";

const LETTER_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"];
const FLAT_ORDER = ["B", "E", "A", "D", "G", "C", "F"];

const MAJOR_KEY_FIFTHS: Record<string, number> = {
  C: 0,
  G: 1,
  D: 2,
  A: 3,
  E: 4,
  B: 5,
  "F#": 6,
  "C#": 7,
  F: -1,
  BB: -2,
  EB: -3,
  AB: -4,
  DB: -5,
  GB: -6,
  CB: -7,
};

function parseAbcKeyFifths(raw: string): number {
  const cleaned = raw.trim().split(/\s+/)[0] ?? "C";
  const m = cleaned.match(/^([A-Ga-g])([#b]?)(.*)$/);
  if (!m) return 0;
  const letter = m[1].toUpperCase();
  const acc = m[2] === "b" ? "B" : m[2];
  const modeRaw = m[3].toLowerCase();
  let fifths = MAJOR_KEY_FIFTHS[letter + acc] ?? 0;

  if (modeRaw.startsWith("min") || modeRaw === "m" || modeRaw.startsWith("aeo")) {
    fifths += 3;
  } else if (modeRaw.startsWith("dor")) {
    fifths += 2;
  } else if (modeRaw.startsWith("mix")) {
    fifths += 1;
  } else if (modeRaw.startsWith("phr")) {
    fifths += 4;
  } else if (modeRaw.startsWith("lyd")) {
    fifths -= 1;
  } else if (modeRaw.startsWith("loc")) {
    fifths += 5;
  }

  return Math.max(-5, Math.min(5, fifths));
}

function getKeyAccidentals(keyFifths: number): Record<string, number> {
  const map: Record<string, number> = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  if (keyFifths > 0) {
    for (let i = 0; i < Math.min(7, keyFifths); i++) map[SHARP_ORDER[i]] = 1;
  } else if (keyFifths < 0) {
    for (let i = 0; i < Math.min(7, -keyFifths); i++) map[FLAT_ORDER[i]] = -1;
  }
  return map;
}

function parseMeter(raw: string): { beats: number; beatValue: number } {
  const trimmed = raw.trim();
  if (trimmed === "C") return { beats: 4, beatValue: 4 };
  if (trimmed === "C|") return { beats: 2, beatValue: 2 };
  const m = trimmed.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!m) return { beats: 4, beatValue: 4 };
  const beats = Math.max(1, Math.min(16, parseInt(m[1], 10)));
  const beatValue = [1, 2, 4, 8, 16].includes(parseInt(m[2], 10))
    ? parseInt(m[2], 10)
    : 4;
  return { beats, beatValue };
}

function parseFraction(raw: string): number {
  const trimmed = raw.trim();
  const m = trimmed.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (m) {
    const num = parseInt(m[1], 10);
    const den = parseInt(m[2], 10);
    if (den > 0) return num / den;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : 1 / 8;
}

function parseTempo(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  const eq = trimmed.match(/=\s*(\d+)/);
  if (eq) {
    const bpm = parseInt(eq[1], 10);
    if (bpm >= 30 && bpm <= 260) return bpm;
  }
  const plain = trimmed.match(/^(\d+)/);
  if (plain) {
    const bpm = parseInt(plain[1], 10);
    if (bpm >= 30 && bpm <= 260) return bpm;
  }
  return fallback;
}

function parseDurationSuffix(raw: string): number {
  if (!raw) return 1;
  if (raw === "/") return 0.5;
  if (raw.startsWith("/")) {
    const den = parseInt(raw.slice(1), 10);
    return Number.isFinite(den) && den > 0 ? 1 / den : 0.5;
  }
  const slashIdx = raw.indexOf("/");
  if (slashIdx >= 0) {
    const numStr = raw.slice(0, slashIdx);
    const denStr = raw.slice(slashIdx + 1);
    const num = numStr ? parseInt(numStr, 10) : 1;
    const den = denStr ? parseInt(denStr, 10) : 2;
    if (num > 0 && den > 0) return num / den;
  }
  const num = parseInt(raw, 10);
  return Number.isFinite(num) && num > 0 ? num : 1;
}

function quarterBeatsToDuration(qb: number): {
  duration: NoteDuration;
  dotted?: boolean;
  doubleDotted?: boolean;
} {
  const candidates: Array<{
    beats: number;
    duration: NoteDuration;
    dotted?: boolean;
    doubleDotted?: boolean;
  }> = [
    { beats: 4, duration: "whole" },
    { beats: 3.5, duration: "half", doubleDotted: true },
    { beats: 3, duration: "half", dotted: true },
    { beats: 2, duration: "half" },
    { beats: 1.75, duration: "quarter", doubleDotted: true },
    { beats: 1.5, duration: "quarter", dotted: true },
    { beats: 1, duration: "quarter" },
    { beats: 0.875, duration: "eighth", doubleDotted: true },
    { beats: 0.75, duration: "eighth", dotted: true },
    { beats: 0.5, duration: "eighth" },
    { beats: 0.375, duration: "sixteenth", dotted: true },
    { beats: 0.25, duration: "sixteenth" },
    { beats: 0.125, duration: "thirty-second" },
  ];
  let best = candidates[6];
  let bestDiff = Infinity;
  for (const c of candidates) {
    const diff = Math.abs(c.beats - qb);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return {
    duration: best.duration,
    ...(best.dotted ? { dotted: true } : {}),
    ...(best.doubleDotted ? { doubleDotted: true } : {}),
  };
}

function splitAbcLyrics(rawLine: string): string[] {
  const tokens: string[] = [];
  const rawTokens = rawLine.trim().split(/\s+/).filter(Boolean);
  for (const tok of rawTokens) {
    if (tok === "|" || tok === "\\") continue;
    // Split hyphenated words into syllables, keeping trailing hyphens visible or clean
    const parts = tok.split("-").filter((p) => p.length > 0);
    if (parts.length === 0) {
      tokens.push("");
    } else {
      for (let i = 0; i < parts.length; i++) {
        tokens.push(parts[i] === "*" || parts[i] === "_" ? "" : parts[i].replace(/~/g, " "));
      }
    }
  }
  return tokens;
}

/**
 * Returns true if the text looks like ABC music notation (contains a `K:` header
 * alongside at least one of `X:`, `T:`, `M:`, or `L:`).
 */
export function looksLikeAbcNotation(text: string): boolean {
  if (!text || text.trim().length < 6) return false;
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const hasK = lines.some((l) => /^K\s*:/i.test(l));
  const hasOther = lines.some((l) => /^[XTML]\s*:/i.test(l));
  return hasK && hasOther;
}

/**
 * Parse standard ABC notation (`.abc`) into an FNote ScoreDocument.
 * Supports headers (`T:`, `C:`, `M:`, `L:`, `Q:`, `K:`), repeats (`|:`, `:|`, `::`),
 * 1st/2nd volta endings (`[1`/`|1`, `[2`/`|2`), quoted chords (`"Am"`),
 * bar-scoped accidentals, broken rhythms (`>`, `<`), ties (`-`), rests (`z`/`x`),
 * and `w:` lyric alignment.
 */
export function parseAbcToScore(
  abcText: string,
  baseScore: ScoreDocument
): ScoreDocument {
  let title = baseScore.title || "Imported ABC Score";
  let composer = baseScore.composer || "";
  let meter = { beats: baseScore.timeSignature.beats, beatValue: baseScore.timeSignature.beatValue };
  let hasExplicitUnit = false;
  let unitLength = 1 / 8;
  let tempo = baseScore.tempo || 100;
  let keyFifths = baseScore.keyFifths;
  let inBody = false;

  const measures: Measure[] = [];
  let currentMeasure: Measure = { id: createId(), notes: [] };
  let barAccMap: Record<string, number> = {};
  let pendingChord: string | null = null;
  let lastLineNotes: NoteEvent[] = [];
  let lyricCursor = 0;

  const keyAccMap = () => getKeyAccidentals(keyFifths);

  const flushMeasure = (finalizeOpts?: {
    repeatEnd?: boolean;
    barline?: "double" | "final";
  }) => {
    if (finalizeOpts?.repeatEnd) currentMeasure.repeatEnd = true;
    if (finalizeOpts?.barline) currentMeasure.barline = finalizeOpts.barline;
    if (
      currentMeasure.notes.length > 0 ||
      currentMeasure.repeatStart ||
      currentMeasure.repeatEnd ||
      currentMeasure.ending
    ) {
      measures.push(currentMeasure);
      currentMeasure = { id: createId(), notes: [] };
    }
    barAccMap = {};
    pendingChord = null;
  };

  const lines = abcText.split(/\r?\n/);

  for (const rawLine of lines) {
    // Strip inline % comments (ignoring %% directives)
    const commentIdx = rawLine.startsWith("%%") ? 0 : rawLine.indexOf("%");
    const line = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
    if (!line) continue;

    // Lyric line aligned to preceding music line
    if (/^w\s*:/i.test(line)) {
      const syllables = splitAbcLyrics(line.slice(line.indexOf(":") + 1));
      let noteIdx = lyricCursor;
      for (const syl of syllables) {
        while (noteIdx < lastLineNotes.length && lastLineNotes[noteIdx].isRest) {
          noteIdx++;
        }
        if (noteIdx >= lastLineNotes.length) break;
        if (syl) lastLineNotes[noteIdx].lyric = syl;
        noteIdx++;
      }
      lyricCursor = noteIdx;
      continue;
    }

    // Header field line (e.g., X:1, T:Title, M:6/8, L:1/8, Q:120, K:D)
    const hdrMatch = line.match(/^([A-Za-z])\s*:\s*(.*)$/);
    if (hdrMatch && (!inBody || /^[KMQTLV]$/i.test(hdrMatch[1]))) {
      const field = hdrMatch[1].toUpperCase();
      const val = hdrMatch[2].trim();
      if (field === "T" && !inBody) {
        title = val || title;
      } else if (field === "C" && !inBody) {
        composer = val;
      } else if (field === "M") {
        meter = parseMeter(val);
        if (!hasExplicitUnit) {
          unitLength = meter.beats / meter.beatValue < 0.75 ? 1 / 16 : 1 / 8;
        }
      } else if (field === "L") {
        unitLength = parseFraction(val);
        hasExplicitUnit = true;
      } else if (field === "Q") {
        tempo = parseTempo(val, tempo);
      } else if (field === "K") {
        keyFifths = parseAbcKeyFifths(val);
        if (!hasExplicitUnit) {
          unitLength = meter.beats / meter.beatValue < 0.75 ? 1 / 16 : 1 / 8;
        }
        inBody = true;
      }
      continue;
    }

    if (!inBody) continue;

    // Parse music body line
    const lineNotes: NoteEvent[] = [];
    let pendingBrokenFactor = 1; // applied to next note from '>' or '<'
    const baseKeyAcc = keyAccMap();

    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }

      // Skip inline field brackets [K:G], [M:3/4], etc.
      if (ch === "[" && /^\[[A-Za-z]:/.test(line.slice(i))) {
        const end = line.indexOf("]", i);
        if (end > i) {
          const inline = line.slice(i + 1, end);
          const fm = inline.match(/^([A-Za-z])\s*:\s*(.*)$/);
          if (fm) {
            const f = fm[1].toUpperCase();
            const v = fm[2].trim();
            if (f === "K") keyFifths = parseAbcKeyFifths(v);
            else if (f === "M") meter = parseMeter(v);
            else if (f === "L") unitLength = parseFraction(v);
            else if (f === "Q") tempo = parseTempo(v, tempo);
          }
          i = end + 1;
          continue;
        }
      }

      // Skip decorations !trill! or +fermata+
      if (ch === "!" || ch === "+") {
        const end = line.indexOf(ch, i + 1);
        if (end > i) {
          i = end + 1;
          continue;
        }
      }

      // Skip grace note groups {ABC}
      if (ch === "{") {
        const end = line.indexOf("}", i + 1);
        if (end > i) {
          i = end + 1;
          continue;
        }
      }

      // Quoted chord symbol "Am", "G7"
      if (ch === '"') {
        const end = line.indexOf('"', i + 1);
        if (end > i) {
          const chordRaw = line.slice(i + 1, end).trim();
          if (chordRaw && !/^[_^<>@]/.test(chordRaw)) {
            pendingChord = chordRaw;
            currentMeasure.chord = currentMeasure.chord
              ? `${currentMeasure.chord} ${chordRaw}`
              : chordRaw;
          }
          i = end + 1;
          continue;
        }
      }

      // Barlines & repeats & volta endings
      if (ch === "|" || ch === ":" || (ch === "[" && (line[i + 1] === "|" || line[i + 1] === "1" || line[i + 1] === "2" || line[i + 1] === "3"))) {
        const rest = line.slice(i);
        const bm = rest.match(/^(:\|1|:\|2|:\|3|\[1|\[2|\[3|\|1|\|2|\|3|:\|\|:|::|\|:|:\||\|\]|\|\||\|\[|\|)/);
        if (bm) {
          const tok = bm[1];
          i += tok.length;

          if (tok === ":") {
            // stray colon, ignore
            continue;
          } else if (tok === ":|1") {
            flushMeasure({ repeatEnd: true });
            currentMeasure.ending = 1;
          } else if (tok === ":|2") {
            flushMeasure({ repeatEnd: true });
            currentMeasure.ending = 2;
          } else if (tok === ":|3") {
            flushMeasure({ repeatEnd: true });
            currentMeasure.ending = 3;
          } else if (tok === "::" || tok === ":||:") {
            flushMeasure({ repeatEnd: true });
            currentMeasure.repeatStart = true;
          } else if (tok === ":|") {
            flushMeasure({ repeatEnd: true });
          } else if (tok === "|:") {
            flushMeasure();
            currentMeasure.repeatStart = true;
          } else if (tok === "|]") {
            flushMeasure({ barline: "final" });
          } else if (tok === "||") {
            flushMeasure({ barline: "double" });
          } else if (tok === "|1" || tok === "[1") {
            if (currentMeasure.notes.length > 0) flushMeasure();
            currentMeasure.ending = 1;
          } else if (tok === "|2" || tok === "[2") {
            if (currentMeasure.notes.length > 0) flushMeasure();
            currentMeasure.ending = 2;
          } else if (tok === "|3" || tok === "[3") {
            if (currentMeasure.notes.length > 0) flushMeasure();
            currentMeasure.ending = 3;
          } else if (tok === "|" || tok === "|[") {
            flushMeasure();
          }
          continue;
        }
      }

      // Tie '-' applies to previous note
      if (ch === "-") {
        if (lineNotes.length > 0) {
          lineNotes[lineNotes.length - 1].tied = true;
        }
        i++;
        continue;
      }

      // Broken rhythm '>' (dot prev, halve next) or '<' (halve prev, dot next)
      if (ch === ">" || ch === "<") {
        if (lineNotes.length > 0) {
          const prev = lineNotes[lineNotes.length - 1];
          if (ch === ">") {
            prev.dotted = true;
            pendingBrokenFactor = 0.5;
          } else {
            const halved = quarterBeatsToDuration(
              (unitLength * 4) * 0.5
            );
            prev.duration = halved.duration;
            delete prev.dotted;
            pendingBrokenFactor = 1.5;
          }
        }
        i++;
        continue;
      }

      // Note or rest token
      const nm = line
        .slice(i)
        .match(/^(\^\^|\^|__|_|=)?([A-Ga-gzx])([,']*)(\d*\/?\d*)?/);
      if (nm) {
        const [full, accStr, pitchCh, octStr, durStr] = nm;
        i += full.length;

        const unitFactor = parseDurationSuffix(durStr || "") * pendingBrokenFactor;
        pendingBrokenFactor = 1;
        const quarterBeats = unitFactor * unitLength * 4;
        const durCfg = quarterBeatsToDuration(quarterBeats);

        if (pitchCh === "z" || pitchCh === "x") {
          const ev: NoteEvent = {
            id: createId(),
            midi: null,
            isRest: true,
            ...durCfg,
          };
          currentMeasure.notes.push(ev);
          lineNotes.push(ev);
          continue;
        }

        const isLower = pitchCh === pitchCh.toLowerCase();
        const letter = pitchCh.toUpperCase();
        let octave = isLower ? 5 : 4;
        for (const oc of octStr || "") {
          if (oc === ",") octave--;
          else if (oc === "'") octave++;
        }

        let alter = barAccMap[letter] ?? baseKeyAcc[letter] ?? 0;
        let accidentalPref: "sharp" | "flat" | undefined;
        if (accStr === "^") {
          alter = 1;
          barAccMap[letter] = 1;
          accidentalPref = "sharp";
        } else if (accStr === "^^") {
          alter = 2;
          barAccMap[letter] = 2;
          accidentalPref = "sharp";
        } else if (accStr === "_") {
          alter = -1;
          barAccMap[letter] = -1;
          accidentalPref = "flat";
        } else if (accStr === "__") {
          alter = -2;
          barAccMap[letter] = -2;
          accidentalPref = "flat";
        } else if (accStr === "=") {
          alter = 0;
          barAccMap[letter] = 0;
        }

        const midi = Math.max(
          36,
          Math.min(108, (octave + 1) * 12 + LETTER_TO_SEMITONE[letter] + alter)
        );

        const ev: NoteEvent = {
          id: createId(),
          midi,
          isRest: false,
          ...durCfg,
          ...(accidentalPref ? { accidentalPref } : {}),
        };
        currentMeasure.notes.push(ev);
        lineNotes.push(ev);
        // Attach pending chord only once (first note already stored chord on measure)
        if (pendingChord) pendingChord = null;
        continue;
      }

      // Advance past unrecognized character (slurs, parentheses, etc.)
      i++;
    }

    if (lineNotes.length > 0) {
      lastLineNotes = lineNotes;
      lyricCursor = 0;
    }
  }

  flushMeasure();

  return {
    ...baseScore,
    id: createId(),
    title,
    composer,
    tempo,
    keyFifths,
    timeSignature: meter,
    measures: measures.length > 0 ? measures : [{ id: createId(), notes: [] }],
  };
}
