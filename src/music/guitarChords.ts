import { parseMeasureChords, transposeChordString } from "./chords";
import { ScoreDocument } from "../types/music";

export interface GuitarChordVoicing {
  name: string;
  /** 6 strings low-E -> high-e: -1 muted (X), 0 open (O), >=1 fret number */
  frets: [number, number, number, number, number, number];
  /** Starting fret shown at top of diagram (1 = nut) */
  baseFret: number;
  barre?: { fret: number; fromString: number; toString: number };
  isEasyOpen?: boolean;
}

const VOICINGS: Record<string, Omit<GuitarChordVoicing, "name">> = {
  // Major open & standard
  C: { frets: [-1, 3, 2, 0, 1, 0], baseFret: 1, isEasyOpen: true },
  D: { frets: [-1, -1, 0, 2, 3, 2], baseFret: 1, isEasyOpen: true },
  E: { frets: [0, 2, 2, 1, 0, 0], baseFret: 1, isEasyOpen: true },
  F: { frets: [1, 3, 3, 2, 1, 1], baseFret: 1, barre: { fret: 1, fromString: 1, toString: 6 } },
  G: { frets: [3, 2, 0, 0, 0, 3], baseFret: 1, isEasyOpen: true },
  A: { frets: [-1, 0, 2, 2, 2, 0], baseFret: 1, isEasyOpen: true },
  B: { frets: [-1, 2, 4, 4, 4, 2], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
  Bb: { frets: [-1, 1, 3, 3, 3, 1], baseFret: 1, barre: { fret: 1, fromString: 1, toString: 5 } },
  Eb: { frets: [-1, -1, 1, 3, 4, 3], baseFret: 1 },
  Ab: { frets: [4, 6, 6, 5, 4, 4], baseFret: 4, barre: { fret: 4, fromString: 1, toString: 6 } },
  Db: { frets: [-1, 4, 6, 6, 6, 4], baseFret: 4, barre: { fret: 4, fromString: 1, toString: 5 } },
  Gb: { frets: [2, 4, 4, 3, 2, 2], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 6 } },

  // Minor
  Am: { frets: [-1, 0, 2, 2, 1, 0], baseFret: 1, isEasyOpen: true },
  Em: { frets: [0, 2, 2, 0, 0, 0], baseFret: 1, isEasyOpen: true },
  Dm: { frets: [-1, -1, 0, 2, 3, 1], baseFret: 1, isEasyOpen: true },
  Bm: { frets: [-1, 2, 4, 4, 3, 2], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 5 } },
  Cm: { frets: [-1, 3, 5, 5, 4, 3], baseFret: 3, barre: { fret: 3, fromString: 1, toString: 5 } },
  Fm: { frets: [1, 3, 3, 1, 1, 1], baseFret: 1, barre: { fret: 1, fromString: 1, toString: 6 } },
  Gm: { frets: [3, 5, 5, 3, 3, 3], baseFret: 3, barre: { fret: 3, fromString: 1, toString: 6 } },
  "F#m": { frets: [2, 4, 4, 2, 2, 2], baseFret: 2, barre: { fret: 2, fromString: 1, toString: 6 } },
  "C#m": { frets: [-1, 4, 6, 6, 5, 4], baseFret: 4, barre: { fret: 4, fromString: 1, toString: 5 } },
  "G#m": { frets: [4, 6, 6, 4, 4, 4], baseFret: 4, barre: { fret: 4, fromString: 1, toString: 6 } },
  Bbm: { frets: [-1, 1, 3, 3, 2, 1], baseFret: 1, barre: { fret: 1, fromString: 1, toString: 5 } },
  Ebm: { frets: [-1, -1, 1, 3, 4, 2], baseFret: 1 },

  // Dominant 7th
  C7: { frets: [-1, 3, 2, 3, 1, 0], baseFret: 1, isEasyOpen: true },
  D7: { frets: [-1, -1, 0, 2, 1, 2], baseFret: 1, isEasyOpen: true },
  E7: { frets: [0, 2, 0, 1, 0, 0], baseFret: 1, isEasyOpen: true },
  G7: { frets: [3, 2, 0, 0, 0, 1], baseFret: 1, isEasyOpen: true },
  A7: { frets: [-1, 0, 2, 0, 2, 0], baseFret: 1, isEasyOpen: true },
  B7: { frets: [-1, 2, 1, 2, 0, 2], baseFret: 1, isEasyOpen: true },
  F7: { frets: [1, 3, 1, 2, 1, 1], baseFret: 1, barre: { fret: 1, fromString: 1, toString: 6 } },

  // Minor 7th & Major 7th & Sus
  Am7: { frets: [-1, 0, 2, 0, 1, 0], baseFret: 1, isEasyOpen: true },
  Em7: { frets: [0, 2, 2, 0, 3, 0], baseFret: 1, isEasyOpen: true },
  Dm7: { frets: [-1, -1, 0, 2, 1, 1], baseFret: 1, isEasyOpen: true },
  Cmaj7: { frets: [-1, 3, 2, 0, 0, 0], baseFret: 1, isEasyOpen: true },
  Fmaj7: { frets: [-1, -1, 3, 2, 1, 0], baseFret: 1, isEasyOpen: true },
  Gmaj7: { frets: [3, 2, 0, 0, 0, 2], baseFret: 1, isEasyOpen: true },
  Dmaj7: { frets: [-1, -1, 0, 2, 2, 2], baseFret: 1, isEasyOpen: true },
  Amaj7: { frets: [-1, 0, 2, 1, 2, 0], baseFret: 1, isEasyOpen: true },
  Asus2: { frets: [-1, 0, 2, 2, 0, 0], baseFret: 1, isEasyOpen: true },
  Asus4: { frets: [-1, 0, 2, 2, 3, 0], baseFret: 1, isEasyOpen: true },
  Dsus2: { frets: [-1, -1, 0, 2, 3, 0], baseFret: 1, isEasyOpen: true },
  Dsus4: { frets: [-1, -1, 0, 2, 3, 3], baseFret: 1, isEasyOpen: true },
  Esus4: { frets: [0, 2, 2, 2, 0, 0], baseFret: 1, isEasyOpen: true },
  Cadd9: { frets: [-1, 3, 2, 0, 3, 0], baseFret: 1, isEasyOpen: true },
};

const ENHARMONIC_ALIASES: Record<string, string> = {
  "A#": "Bb",
  "D#": "Eb",
  "G#": "Ab",
  "C#": "Db",
  "F#": "Gb",
  "A#m": "Bbm",
  "D#m": "Ebm",
  "Gbm": "F#m",
  "Dbm": "C#m",
  "Abm": "G#m",
};

/**
 * Look up a guitar chord diagram for any chord symbol (stripping slash bass for shape lookup if needed).
 */
export function getGuitarChordVoicing(symbol: string): GuitarChordVoicing | null {
  const clean = symbol.trim();
  if (!clean) return null;
  const withoutSlash = clean.split("/")[0];

  if (VOICINGS[withoutSlash]) {
    return { name: clean, ...VOICINGS[withoutSlash] };
  }
  const alias = ENHARMONIC_ALIASES[withoutSlash];
  if (alias && VOICINGS[alias]) {
    return { name: clean, ...VOICINGS[alias] };
  }
  // Fallback: simplify extensions (e.g., Gm7 -> Gm, Bbadd9 -> Bb)
  const simplified = withoutSlash.replace(/(maj7|add9|sus[24]|7|9|6)$/, "");
  if (VOICINGS[simplified]) {
    return { name: clean, ...VOICINGS[simplified] };
  }
  const simpAlias = ENHARMONIC_ALIASES[simplified];
  if (simpAlias && VOICINGS[simpAlias]) {
    return { name: clean, ...VOICINGS[simpAlias] };
  }
  return null;
}

/**
 * Apply a guitar capo (e.g., Capo 5 shifts sounding Am -> play Em shape) to a chord string.
 */
export function applyCapoToChord(chordStr: string | undefined, capoFret: number): string {
  if (!chordStr || !chordStr.trim()) return "";
  if (capoFret <= 0) return chordStr.trim();
  // Prefer sharps for common guitar keys (G, D, A, E) unless flat makes a standard chord
  const transposed = transposeChordString(chordStr, -capoFret, false) || chordStr;
  return transposed
    .split(/\s+/)
    .map((tok) => {
      const [base, slash] = tok.split("/");
      const mapped = ENHARMONIC_ALIASES[base] ?? base;
      return slash ? `${mapped}/${ENHARMONIC_ALIASES[slash] ?? slash}` : mapped;
    })
    .join(" ");
}

/**
 * Collect unique guitar chords across the score (with Capo applied).
 */
export function getUniqueScoreChords(
  score: ScoreDocument,
  capoFret: number = 0
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const m of score.measures) {
    if (!m.chord) continue;
    const adjusted = applyCapoToChord(m.chord, capoFret);
    const parsed = parseMeasureChords(adjusted);
    const syms = parsed.length > 0 ? parsed.map((c) => c.symbol) : adjusted.split(/\s+/);
    for (const s of syms) {
      if (s && !seen.has(s)) {
        seen.add(s);
        ordered.push(s);
      }
    }
  }
  return ordered;
}

/**
 * Suggest the best Capo fret (0..7) that maximizes easy open guitar chord shapes!
 */
export function findBestEasyCapo(score: ScoreDocument): {
  capo: number;
  easyCount: number;
  totalUnique: number;
} {
  let bestCapo = 0;
  let bestEasy = -1;
  let totalUnique = 0;

  for (let capo = 0; capo <= 7; capo++) {
    const chords = getUniqueScoreChords(score, capo);
    if (capo === 0) totalUnique = chords.length;
    if (chords.length === 0) return { capo: 0, easyCount: 0, totalUnique: 0 };

    let easy = 0;
    for (const ch of chords) {
      const v = getGuitarChordVoicing(ch);
      if (v?.isEasyOpen) easy++;
    }
    if (easy > bestEasy) {
      bestEasy = easy;
      bestCapo = capo;
    }
  }

  return { capo: bestCapo, easyCount: bestEasy, totalUnique };
}
