import {
  FingeringSpec,
  HoleState,
  InstrumentDefinition,
  InstrumentKey,
  InstrumentType,
  NotationMode,
} from "../types/music";

export interface KeyConfig {
  id: InstrumentKey;
  label: string;
  shortLabel: string;
  /** Sounding offset in semitones relative to canonical base (AC for ocarinas, High D for tin whistles) */
  audioOffset: number;
}

export const INSTRUMENT_KEYS: Record<InstrumentKey, KeyConfig> = {
  AC: { id: "AC", label: "Alto C (AC)", shortLabel: "Alto C", audioOffset: 0 },
  SC: { id: "SC", label: "Soprano C (SC)", shortLabel: "Soprano C", audioOffset: 12 },
  SF: { id: "SF", label: "Soprano F (SF)", shortLabel: "Soprano F", audioOffset: 5 },
  BC: { id: "BC", label: "Bass C (BC)", shortLabel: "Bass C", audioOffset: -12 },
  AA: { id: "AA", label: "Alto A (AA)", shortLabel: "Alto A", audioOffset: -3 },
  AG: { id: "AG", label: "Alto G (AG)", shortLabel: "Alto G", audioOffset: -5 },
  AF: { id: "AF", label: "Alto F (AF)", shortLabel: "Alto F", audioOffset: -7 },
  D: { id: "D", label: "High D Whistle", shortLabel: "Key of D", audioOffset: 0 },
  C: { id: "C", label: "High C Whistle", shortLabel: "Key of C", audioOffset: -2 },
  Bb: { id: "Bb", label: "Whistle in Bb", shortLabel: "Key of Bb", audioOffset: -4 },
  G: { id: "G", label: "Whistle in G", shortLabel: "Key of G", audioOffset: -7 },
  LowD: { id: "LowD", label: "Low D Whistle", shortLabel: "Low D", audioOffset: -12 },
  RecSoprano: { id: "RecSoprano", label: "Soprano Recorder (C)", shortLabel: "Soprano C", audioOffset: 0 },
  RecAlto: { id: "RecAlto", label: "Alto Recorder (F)", shortLabel: "Alto F", audioOffset: -7 },
  SaoC: { id: "SaoC", label: "Sáo Đô (C5)", shortLabel: "C5 (Đô)", audioOffset: 0 },
  SaoBb: { id: "SaoBb", label: "Sáo Si Giáng (Bb4)", shortLabel: "Bb4 (Si♭)", audioOffset: -2 },
  SaoA: { id: "SaoA", label: "Sáo La Trầm (A4)", shortLabel: "A4 (La)", audioOffset: -3 },
  SaoG: { id: "SaoG", label: "Sáo Sol Trầm (G4)", shortLabel: "G4 (Sol)", audioOffset: -5 },
  SaoF: { id: "SaoF", label: "Sáo Fa Trầm (F4)", shortLabel: "F4 (Fa)", audioOffset: -7 },
  SaoD: { id: "SaoD", label: "Sáo Rê Cao (D5)", shortLabel: "D5 (Rê)", audioOffset: 2 },
  KalimbaC: { id: "KalimbaC", label: "C Major (17-Key)", shortLabel: "C Major", audioOffset: 0 },
  KalimbaG: { id: "KalimbaG", label: "G Major (17-Key)", shortLabel: "G Major", audioOffset: -5 },
  HulusiBb: { id: "HulusiBb", label: "Hulusi in Bb", shortLabel: "Key of Bb", audioOffset: -2 },
  HulusiC: { id: "HulusiC", label: "Hulusi in C", shortLabel: "Key of C", audioOffset: 0 },
  HulusiG: { id: "HulusiG", label: "Hulusi in G", shortLabel: "Key of G", audioOffset: -5 },
  Standard: { id: "Standard", label: "Standard (E-A-D-G-B-e)", shortLabel: "Standard", audioOffset: 0 },
  DropD: { id: "DropD", label: "Drop D (D-A-D-G-B-e)", shortLabel: "Drop D", audioOffset: 0 },
  HalfDown: { id: "HalfDown", label: "Eb Tuning (-1)", shortLabel: "Eb (-1)", audioOffset: -1 },
  Capo2: { id: "Capo2", label: "Capo Fret 2 (+2)", shortLabel: "Capo 2", audioOffset: 2 },
  Capo3: { id: "Capo3", label: "Capo Fret 3 (+3)", shortLabel: "Capo 3", audioOffset: 3 },
  Capo5: { id: "Capo5", label: "Capo Fret 5 (+5)", shortLabel: "Capo 5", audioOffset: 5 },
};

export const INSTRUMENTS: Record<InstrumentType, InstrumentDefinition> = {
  "ocarina-12": {
    id: "ocarina-12",
    name: "12-Hole Ocarina",
    shortName: "12-Hole",
    category: "ocarina",
    description: "Standard 12-hole transverse ocarina (A4 – F6, 21 notes)",
    availableKeys: ["AC", "SC", "SF", "BC", "AA", "AG", "AF"],
    defaultKey: "AC",
    minMidi: 69, // A4
    maxMidi: 89, // F6
  },
  "ocarina-6": {
    id: "ocarina-6",
    name: "6-Hole Pendant Ocarina",
    shortName: "6-Hole",
    category: "ocarina",
    description: "English 6-hole pendant ocarina (C5 – D6, 15 notes)",
    availableKeys: ["AC", "SC", "SF", "BC", "AG", "AF"],
    defaultKey: "AC",
    minMidi: 72, // C5
    maxMidi: 86, // D6
  },
  "ocarina-4": {
    id: "ocarina-4",
    name: "4-Hole Pendant Ocarina",
    shortName: "4-Hole",
    category: "ocarina",
    description: "Classic 4-hole pendant ocarina (C5 – C6, 1 octave)",
    availableKeys: ["AC", "SC", "SF", "AG", "AF"],
    defaultKey: "AC",
    minMidi: 72, // C5
    maxMidi: 84, // C6
  },
  "ocarina-double": {
    id: "ocarina-double",
    name: "Double Ocarina",
    shortName: "Double",
    category: "ocarina",
    description: "Two-chamber transverse ocarina (A4 – C7, 2+ octaves)",
    availableKeys: ["AC", "SC", "SF", "BC", "AA", "AG"],
    defaultKey: "AC",
    minMidi: 69, // A4
    maxMidi: 96, // C7
  },
  "ocarina-triple": {
    id: "ocarina-triple",
    name: "Triple Ocarina",
    shortName: "Triple",
    category: "ocarina",
    description: "Three-chamber transverse ocarina (A4 – G7, ~3 octaves)",
    availableKeys: ["AC", "BC", "AA", "AG"],
    defaultKey: "AC",
    minMidi: 69, // A4
    maxMidi: 103, // G7
  },
  "tin-whistle": {
    id: "tin-whistle",
    name: "Tin Whistle (6-Hole)",
    shortName: "Tin Whistle",
    category: "whistle",
    description: "6-hole Irish pennywhistle (2 full octaves with overblow)",
    availableKeys: ["D", "C", "G", "Bb", "LowD"],
    defaultKey: "D",
    minMidi: 74, // D5 (adjusted dynamically by whistle key)
    maxMidi: 98, // D7
  },
  recorder: {
    id: "recorder",
    name: "Recorder (Baroque 8-Hole)",
    shortName: "Recorder",
    category: "whistle",
    description: "Soprano (C) & Alto (F) Baroque recorder with thumb & double holes (C5 – D7 written)",
    availableKeys: ["RecSoprano", "RecAlto"],
    defaultKey: "RecSoprano",
    minMidi: 72, // C5 written (F4 sounding on Alto F)
    maxMidi: 98, // D7 written (G6 sounding on Alto F)
  },
  "kalimba-17": {
    id: "kalimba-17",
    name: "Kalimba (17-Key)",
    shortName: "Kalimba",
    category: "kalimba",
    description: "17-tine diatonic thumb piano (C4 – E6 in C Major, G3 – B5 in G Major)",
    availableKeys: ["KalimbaC", "KalimbaG"],
    defaultKey: "KalimbaC",
    minMidi: 60, // C4
    maxMidi: 88, // E6
  },
  hulusi: {
    id: "hulusi",
    name: "Hulusi (葫芦丝)",
    shortName: "Hulusi",
    category: "whistle",
    description: "7-hole Yunnan gourd free-reed flute (G4 – G5 written with thumb hole)",
    availableKeys: ["HulusiBb", "HulusiC", "HulusiG"],
    defaultKey: "HulusiBb",
    minMidi: 67, // G4 written
    maxMidi: 79, // G5 written
  },
  "sao-truc-6": {
    id: "sao-truc-6",
    name: "Vietnamese Bamboo Flute (Sáo Trúc 6-Hole)",
    shortName: "Sáo Trúc 6",
    category: "flute",
    description: "Traditional 6-hole Vietnamese transverse bamboo flute (C5 – G7, 2.5 octaves)",
    availableKeys: ["SaoC", "SaoBb", "SaoA", "SaoG", "SaoF", "SaoD"],
    defaultKey: "SaoC",
    minMidi: 72, // Canonical C5 (Đô 1)
    maxMidi: 103, // Canonical G7 (Sol 3)
  },
  "sao-truc-10": {
    id: "sao-truc-10",
    name: "Vietnamese Bamboo Flute (Sáo Trúc 10-Hole)",
    shortName: "Sáo Trúc 10",
    category: "flute",
    description: "Chromatic 10-hole Vietnamese concert bamboo flute (C5 – G7, auxiliary chromatic holes)",
    availableKeys: ["SaoC", "SaoBb", "SaoA", "SaoG", "SaoF", "SaoD"],
    defaultKey: "SaoC",
    minMidi: 72, // Canonical C5
    maxMidi: 103, // Canonical G7
  },
  guitar: {
    id: "guitar",
    name: "Acoustic Guitar (TAB)",
    shortName: "Guitar",
    category: "guitar",
    description: "6-string acoustic guitar with automatic TAB fret notation (E2 – E6)",
    availableKeys: ["Standard", "DropD", "HalfDown", "Capo2", "Capo3", "Capo5"],
    defaultKey: "Standard",
    minMidi: 40, // E2 (38 in Drop D)
    maxMidi: 88, // E6 (24th fret on high e)
  },
};

const GUITAR_STRING_NAMES = ["e", "B", "G", "D", "A", "E"] as const;

export function getGuitarOpenStrings(
  key: InstrumentKey
): readonly [number, number, number, number, number, number] {
  return key === "DropD"
    ? [64, 59, 55, 50, 45, 38]
    : [64, 59, 55, 50, 45, 40];
}

/**
 * Pick an ergonomic guitar string (1=high e .. 6=low E) and fret (0..24) for a MIDI note,
 * optionally avoiding strings already occupied by another note in a vertical chord stack.
 */
export function getGuitarStringFret(
  midi: number,
  key: InstrumentKey = "Standard",
  mode: NotationMode = "transposing",
  usedStrings?: Set<number>
): { string: 1 | 2 | 3 | 4 | 5 | 6; fret: number } | null {
  const offset = getEffectiveAudioOffset(key, mode);
  const canonicalMidi = mode === "concert" ? midi - offset : midi;
  const opens = getGuitarOpenStrings(key);

  // First pass: prefer comfortable first-position frets (0..4)
  for (let i = 0; i < 6; i++) {
    const strNum = (i + 1) as 1 | 2 | 3 | 4 | 5 | 6;
    if (usedStrings?.has(strNum)) continue;
    const fret = canonicalMidi - opens[i];
    if (fret >= 0 && fret <= 4) {
      return { string: strNum, fret };
    }
  }
  // Second pass: lowest non-negative fret up to fret 24
  let best: { string: 1 | 2 | 3 | 4 | 5 | 6; fret: number } | null = null;
  for (let i = 0; i < 6; i++) {
    const strNum = (i + 1) as 1 | 2 | 3 | 4 | 5 | 6;
    if (usedStrings?.has(strNum)) continue;
    const fret = canonicalMidi - opens[i];
    if (fret >= 0 && fret <= 24) {
      if (!best || fret < best.fret) {
        best = { string: strNum, fret };
      }
    }
  }
  return best;
}

export function getEffectiveAudioOffset(
  key: InstrumentKey,
  mode: NotationMode = "transposing"
): number {
  if (mode === "concert") return 0;
  return INSTRUMENT_KEYS[key]?.audioOffset ?? 0;
}

export function getPlayableRange(
  instrument: InstrumentType,
  key: InstrumentKey,
  mode: NotationMode = "transposing"
): { minMidi: number; maxMidi: number } {
  const def = INSTRUMENTS[instrument];
  const baseMin = instrument === "guitar" && key === "DropD" ? 38 : def.minMidi;
  if (mode === "concert") {
    const offset = INSTRUMENT_KEYS[key]?.audioOffset ?? 0;
    return {
      minMidi: baseMin + offset,
      maxMidi: def.maxMidi + offset,
    };
  }
  return { minMidi: baseMin, maxMidi: def.maxMidi };
}

/**
 * Helper to create a hole state record from a list of closed/half hole IDs
 */
function makeHoles(
  allIds: string[],
  closed: string[],
  half: string[] = []
): Record<string, HoleState> {
  const res: Record<string, HoleState> = {};
  for (const id of allIds) res[id] = 0;
  for (const id of closed) res[id] = 1;
  for (const id of half) res[id] = 2;
  return res;
}

// ---------------------------------------------------------------------------
// 12-HOLE OCARINA (Standard Asian / Focalink / STL / Songbird / Night by Noble)
// Player top-down hole layout:
//   Left hand (bottom-left -> top-right): L1 (index), L2 (middle), L3 (ring), L4 (pinky), LS (left subhole)
//   Right hand (bottom-left -> top-right): R1 (index), R2 (middle), R3 (ring), R4 (pinky), RS (right subhole)
//   Underside thumbs: LT (left thumb), RT (right thumb)
// ---------------------------------------------------------------------------
const OCARINA_12_IDS = [
  "LT", "RT",
  "L1", "L2", "L3", "L4", "LS",
  "R1", "R2", "R3", "R4", "RS",
];

const OCARINA_12_CHART: Record<number, { closed: string[]; half?: string[]; hint?: string }> = {
  69: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "LS", "R1", "R2", "R3", "R4", "RS"], hint: "Soft breath, both subholes closed" }, // A4
  70: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "LS", "R1", "R2", "R3", "R4"], hint: "Left subhole closed" }, // A#4 / Bb4
  71: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R1", "R2", "R3", "R4", "RS"], hint: "Right subhole closed" }, // B4
  72: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R1", "R2", "R3", "R4"] }, // C5
  73: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R1", "R2", "R3", "RS"] }, // C#5 / Db5
  74: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R1", "R2", "R3"] }, // D5
  75: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R1", "R2", "RS"] }, // D#5 / Eb5
  76: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R1", "R2"] }, // E5
  77: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R1"] }, // F5
  78: { closed: ["LT", "RT", "L1", "L2", "L3", "L4", "R3"] }, // F#5 / Gb5
  79: { closed: ["LT", "RT", "L1", "L2", "L3", "L4"] }, // G5
  80: { closed: ["LT", "RT", "L1", "L2", "L4", "R3"] }, // G#5 / Ab5
  81: { closed: ["LT", "RT", "L1", "L2", "L4"] }, // A5
  82: { closed: ["LT", "RT", "L1", "L4", "R3"] }, // A#5 / Bb5
  83: { closed: ["LT", "RT", "L1", "L4"] }, // B5
  84: { closed: ["LT", "RT", "L4"] }, // C6
  85: { closed: ["RT", "L4", "R3"] }, // C#6 / Db6
  86: { closed: ["RT", "L4"] }, // D6
  87: { closed: ["L4", "R3"] }, // D#6 / Eb6
  88: { closed: ["L4"] }, // E6
  89: { closed: [], hint: "Acute bend, firm breath" }, // F6
};

// ---------------------------------------------------------------------------
// 6-HOLE PENDANT OCARINA (English Pendant System)
// Holes: TL, TR, BL, BR (front), LT, RT (back thumbs)
// ---------------------------------------------------------------------------
const OCARINA_6_IDS = ["TL", "TR", "BL", "BR", "LT", "RT"];

const OCARINA_6_CHART: Record<number, { closed: string[]; half?: string[]; hint?: string }> = {
  72: { closed: ["TL", "TR", "BL", "BR", "LT", "RT"] }, // C5
  73: { closed: ["TL", "TR", "BL", "LT", "RT"], half: ["BR"], hint: "Half-cover bottom-right" }, // C#5
  74: { closed: ["TL", "TR", "BL", "LT", "RT"] }, // D5
  75: { closed: ["TL", "BL", "BR", "LT", "RT"] }, // D#5
  76: { closed: ["TL", "BL", "LT", "RT"] }, // E5
  77: { closed: ["TR", "BL", "BR", "LT", "RT"] }, // F5
  78: { closed: ["TR", "BL", "LT", "RT"] }, // F#5
  79: { closed: ["BL", "BR", "LT", "RT"] }, // G5
  80: { closed: ["BL", "LT", "RT"] }, // G#5
  81: { closed: ["TR", "BR", "LT", "RT"] }, // A5
  82: { closed: ["TR", "LT", "RT"] }, // A#5
  83: { closed: ["BR", "LT", "RT"] }, // B5
  84: { closed: ["LT", "RT"] }, // C6
  85: { closed: ["LT"] }, // C#6
  86: { closed: [] }, // D6
};

// ---------------------------------------------------------------------------
// 4-HOLE PENDANT OCARINA (John Taylor / English 4-hole)
// Holes: TL, TR, BL, BR
// ---------------------------------------------------------------------------
const OCARINA_4_IDS = ["TL", "TR", "BL", "BR"];

const OCARINA_4_CHART: Record<number, { closed: string[]; half?: string[]; hint?: string }> = {
  72: { closed: ["TL", "TR", "BL", "BR"] }, // C5
  73: { closed: ["TL", "TR", "BL"], half: ["BR"], hint: "Half-cover bottom-right" }, // C#5
  74: { closed: ["TL", "TR", "BL"] }, // D5
  75: { closed: ["TL", "BL", "BR"] }, // D#5
  76: { closed: ["TL", "BL"] }, // E5
  77: { closed: ["TR", "BL", "BR"] }, // F5
  78: { closed: ["TR", "BL"] }, // F#5
  79: { closed: ["BL", "BR"] }, // G5
  80: { closed: ["BL"] }, // G#5
  81: { closed: ["TR", "BR"] }, // A5
  82: { closed: ["TR"] }, // A#5
  83: { closed: ["BR"] }, // B5
  84: { closed: [] }, // C6
};

// ---------------------------------------------------------------------------
// MULTI-CHAMBER OCARINA (Standard Asian / Focalink / STL Double & Triple AC)
// Chamber 1: A4–E6 (standard 12-hole chamber, MIDI 69–88)
// Chamber 2: F6–C7 (4 right-hand holes C2_1..C2_4 + subhole C2_S, MIDI 89–96)
// Chamber 3: C#7–G7 (4 right-hand holes C3_1..C3_4, MIDI 97–103)
// ---------------------------------------------------------------------------
const CHAMBER2_IDS = ["C2_1", "C2_2", "C2_3", "C2_4", "C2_S"];
const CHAMBER2_CHART: Record<number, { closed: string[]; half?: string[]; hint?: string }> = {
  89: { closed: ["C2_1", "C2_2", "C2_3", "C2_4"], hint: "Switch to Chamber 2 (all 4 closed)" }, // F6
  90: { closed: ["C2_1", "C2_2", "C2_3", "C2_S"], hint: "CH2: right subhole closed" }, // F#6 / Gb6
  91: { closed: ["C2_1", "C2_2", "C2_3"] }, // G6
  92: { closed: ["C2_1", "C2_2", "C2_S"], hint: "CH2: right subhole closed" }, // G#6 / Ab6
  93: { closed: ["C2_1", "C2_2"] }, // A6
  94: { closed: ["C2_1", "C2_3"], hint: "CH2: cross-finger 1 + 3" }, // A#6 / Bb6
  95: { closed: ["C2_1"] }, // B6
  96: { closed: [], hint: "CH2: all open" }, // C7
};

const CHAMBER3_IDS = ["C3_1", "C3_2", "C3_3", "C3_4"];
const CHAMBER3_CHART: Record<number, { closed: string[]; half?: string[]; hint?: string }> = {
  97: { closed: ["C3_1", "C3_2", "C3_3", "C3_4"], hint: "Switch to Chamber 3 (all 4 closed)" }, // C#7 / Db7
  98: { closed: ["C3_1", "C3_2", "C3_3"] }, // D7
  99: { closed: ["C3_1", "C3_2", "C3_4"], hint: "CH3: cross-finger 1 + 2 + 4" }, // D#7 / Eb7
  100: { closed: ["C3_1", "C3_2"] }, // E7
  101: { closed: ["C3_1"] }, // F7
  102: { closed: ["C3_2"], hint: "CH3: cross-finger hole 2" }, // F#7 / Gb7
  103: { closed: [], hint: "CH3: all open, firm breath" }, // G7
};

// ---------------------------------------------------------------------------
// TIN WHISTLE (6-hole Irish Pennywhistle, relative to tonic)
// Holes top-to-bottom: W1, W2, W3 (left hand), W4, W5, W6 (right hand)
// ---------------------------------------------------------------------------
const WHISTLE_IDS = ["W1", "W2", "W3", "W4", "W5", "W6"];

const WHISTLE_RELATIVE: Record<
  number,
  { states: [HoleState, HoleState, HoleState, HoleState, HoleState, HoleState]; octave: 0 | 1 | 2; hint?: string }
> = {
  0: { states: [1, 1, 1, 1, 1, 1], octave: 0 },
  1: { states: [1, 1, 1, 1, 1, 2], octave: 0, hint: "Half-hole 6" },
  2: { states: [1, 1, 1, 1, 1, 0], octave: 0 },
  3: { states: [1, 1, 1, 1, 2, 0], octave: 0, hint: "Half-hole 5" },
  4: { states: [1, 1, 1, 1, 0, 0], octave: 0 },
  5: { states: [1, 1, 1, 0, 0, 0], octave: 0 },
  6: { states: [1, 1, 2, 0, 0, 0], octave: 0, hint: "Half-hole 3" },
  7: { states: [1, 1, 0, 0, 0, 0], octave: 0 },
  8: { states: [1, 2, 0, 0, 0, 0], octave: 0, hint: "Half-hole 2" },
  9: { states: [1, 0, 0, 0, 0, 0], octave: 0 },
  10: { states: [0, 1, 1, 0, 0, 0], octave: 0, hint: "Cross-finger OXX OOO" },
  11: { states: [0, 0, 0, 0, 0, 0], octave: 0 },
  12: { states: [0, 1, 1, 1, 1, 1], octave: 1, hint: "Overblow, open top hole" },
  13: { states: [0, 1, 1, 1, 1, 2], octave: 1, hint: "Overblow + half-hole 6" },
  14: { states: [1, 1, 1, 1, 1, 0], octave: 1, hint: "Overblow 2nd octave" },
  15: { states: [1, 1, 1, 1, 2, 0], octave: 1, hint: "Overblow + half-hole 5" },
  16: { states: [1, 1, 1, 1, 0, 0], octave: 1 },
  17: { states: [1, 1, 1, 0, 0, 0], octave: 1 },
  18: { states: [1, 1, 2, 0, 0, 0], octave: 1 },
  19: { states: [1, 1, 0, 0, 0, 0], octave: 1 },
  20: { states: [1, 2, 0, 0, 0, 0], octave: 1 },
  21: { states: [1, 0, 0, 0, 0, 0], octave: 1 },
  22: { states: [0, 1, 1, 0, 0, 0], octave: 1 },
  23: { states: [0, 0, 0, 0, 0, 0], octave: 1 },
  24: { states: [0, 1, 1, 1, 1, 1], octave: 2, hint: "Strong overblow" },
};

// ---------------------------------------------------------------------------
// VIETNAMESE BAMBOO FLUTE — SÁO TRÚC 6 LỖ (Canonical C5 = MIDI 72 -> G7 = 103)
// Holes from embouchure (left) -> tail (right): S1, S2, S3 (left hand), S4, S5, S6 (right hand)
// ---------------------------------------------------------------------------
const SAO_6_IDS = ["S1", "S2", "S3", "S4", "S5", "S6"];

const SAO_6_RELATIVE: Record<
  number,
  { states: [HoleState, HoleState, HoleState, HoleState, HoleState, HoleState]; octave: 0 | 1 | 2; hint?: string }
> = {
  // Quãng 1 (Low register, soft warm breath)
  0: { states: [1, 1, 1, 1, 1, 1], octave: 0, hint: "Quãng 1 — all 6 closed" }, // C5 (Đô 1)
  1: { states: [1, 1, 1, 1, 1, 2], octave: 0, hint: "Half-open hole 6" }, // C#5
  2: { states: [1, 1, 1, 1, 1, 0], octave: 0 }, // D5 (Rê 1)
  3: { states: [1, 1, 1, 1, 2, 0], octave: 0, hint: "Half-open hole 5" }, // D#5
  4: { states: [1, 1, 1, 1, 0, 0], octave: 0 }, // E5 (Mi 1)
  5: { states: [1, 1, 1, 0, 0, 0], octave: 0 }, // F5 (Fa 1)
  6: { states: [1, 1, 2, 0, 0, 0], octave: 0, hint: "Half-open hole 3" }, // F#5
  7: { states: [1, 1, 0, 0, 0, 0], octave: 0 }, // G5 (Sol 1)
  8: { states: [1, 2, 0, 0, 0, 0], octave: 0, hint: "Half-open hole 2" }, // G#5
  9: { states: [1, 0, 0, 0, 0, 0], octave: 0 }, // A5 (La 1)
  10: { states: [2, 0, 0, 0, 0, 0], octave: 0, hint: "Half-open hole 1 (Si♭)" }, // Bb5
  11: { states: [0, 0, 0, 0, 0, 0], octave: 0 }, // B5 (Si 1)

  // Quãng 2 (Middle/High octave, firmer air stream +)
  12: { states: [0, 1, 1, 1, 1, 1], octave: 1, hint: "Quãng 2 — open hole 1, overblow" }, // C6 (Đô 2)
  13: { states: [0, 1, 1, 1, 1, 2], octave: 1, hint: "Quãng 2 — half-open hole 6" }, // C#6
  14: { states: [1, 1, 1, 1, 1, 0], octave: 1, hint: "Quãng 2 — overblow" }, // D6 (Rê 2)
  15: { states: [1, 1, 1, 1, 2, 0], octave: 1, hint: "Quãng 2 — half-open hole 5" }, // D#6
  16: { states: [1, 1, 1, 1, 0, 0], octave: 1 }, // E6 (Mi 2)
  17: { states: [1, 1, 1, 0, 0, 0], octave: 1 }, // F6 (Fa 2)
  18: { states: [1, 1, 2, 0, 0, 0], octave: 1, hint: "Quãng 2 — half-open hole 3" }, // F#6
  19: { states: [1, 1, 0, 0, 0, 0], octave: 1 }, // G6 (Sol 2)
  20: { states: [1, 2, 0, 0, 0, 0], octave: 1, hint: "Quãng 2 — half-open hole 2" }, // G#6
  21: { states: [1, 0, 0, 0, 0, 0], octave: 1 }, // A6 (La 2)
  22: { states: [2, 0, 0, 0, 0, 0], octave: 1, hint: "Quãng 2 — half-open hole 1" }, // Bb6
  23: { states: [0, 0, 0, 0, 0, 0], octave: 1 }, // B6 (Si 2)

  // Quãng 3 (3rd register harmonic overblow ++, iconic Vietnamese Sáo Trúc highs)
  24: { states: [0, 1, 1, 0, 0, 0], octave: 2, hint: "Quãng 3 — Đô 3 harmonic" }, // C7
  25: { states: [0, 1, 1, 1, 1, 0], octave: 2, hint: "Quãng 3 — C#7 harmonic" }, // C#7
  26: { states: [1, 0, 1, 1, 1, 0], octave: 2, hint: "Quãng 3 — Rê 3 harmonic" }, // D7
  27: { states: [1, 0, 1, 1, 0, 0], octave: 2, hint: "Quãng 3 — D#7 harmonic" }, // D#7
  28: { states: [1, 1, 0, 1, 0, 0], octave: 2, hint: "Quãng 3 — Mi 3 harmonic" }, // E7
  29: { states: [1, 0, 1, 0, 0, 0], octave: 2, hint: "Quãng 3 — Fa 3 harmonic" }, // F7
  30: { states: [0, 1, 0, 1, 0, 0], octave: 2, hint: "Quãng 3 — F#7 harmonic" }, // F#7
  31: { states: [0, 1, 0, 0, 0, 0], octave: 2, hint: "Quãng 3 — Sol 3 harmonic" }, // G7
};

// ---------------------------------------------------------------------------
// VIETNAMESE BAMBOO FLUTE — SÁO TRÚC 10 LỖ (Chromatic concert bamboo flute)
// 6 main holes (S1..S6) + 4 chromatic auxiliary holes:
//   A1 (left thumb for Bb), A2 (left pinky for G#), A3 (right thumb for F#), A4 (right pinky for C#/D#)
// ---------------------------------------------------------------------------
const SAO_10_IDS = ["S1", "S2", "S3", "S4", "S5", "S6", "A1", "A2", "A3", "A4"];

function getSao10Entry(
  rel: number
): { closed: string[]; half?: string[]; octave: 0 | 1 | 2; hint?: string } | null {
  if (rel < 0 || rel > 31) return null;
  // Quãng 3 shares the 6-hole harmonic fingerings with chromatic holes open
  if (rel >= 24) {
    const base = SAO_6_RELATIVE[rel];
    if (!base) return null;
    const closed = SAO_6_IDS.filter((_, i) => base.states[i] === 1);
    return { closed, octave: 2, hint: base.hint };
  }

  const octave: 0 | 1 = rel >= 12 ? 1 : 0;
  const pc = rel % 12;
  const prefix = octave === 1 ? "Quãng 2 — " : "";

  switch (pc) {
    case 0: // C
      return {
        closed: octave === 0
          ? ["S1", "S2", "S3", "S4", "S5", "S6", "A1", "A2", "A3", "A4"]
          : ["S2", "S3", "S4", "S5", "S6", "A1", "A2", "A3", "A4"],
        octave,
        hint: octave === 0 ? "All 10 holes closed" : "Quãng 2 — open hole 1",
      };
    case 1: // C# (open right pinky A4)
      return {
        closed: octave === 0
          ? ["S1", "S2", "S3", "S4", "S5", "S6", "A1", "A2", "A3"]
          : ["S2", "S3", "S4", "S5", "S6", "A1", "A2", "A3"],
        octave,
        hint: `${prefix}Open right pinky (A4)`,
      };
    case 2: // D
      return { closed: ["S1", "S2", "S3", "S4", "S5", "A1", "A2", "A3"], octave };
    case 3: // D# (open S5, keep A4 closed or half S5 — standard 10-hole uses A4+S5 cross)
      return {
        closed: ["S1", "S2", "S3", "S4", "A1", "A2", "A3", "A4"],
        octave,
        hint: `${prefix}Chromatic D# (A4 closed)`,
      };
    case 4: // E
      return { closed: ["S1", "S2", "S3", "S4", "A1", "A2", "A3"], octave };
    case 5: // F
      return { closed: ["S1", "S2", "S3", "A1", "A2", "A3"], octave };
    case 6: // F# (open right thumb A3!)
      return {
        closed: ["S1", "S2", "S3", "A1", "A2"],
        octave,
        hint: `${prefix}Open right thumb (A3)`,
      };
    case 7: // G
      return { closed: ["S1", "S2", "A1", "A2"], octave };
    case 8: // G# (open left pinky A2!)
      return {
        closed: ["S1", "S2", "A1"],
        octave,
        hint: `${prefix}Open left pinky (A2)`,
      };
    case 9: // A
      return { closed: ["S1", "A1"], octave };
    case 10: // Bb (open left thumb A1!)
      return {
        closed: ["S1"],
        octave,
        hint: `${prefix}Open left thumb (A1)`,
      };
    case 11: // B
      return { closed: [], octave };
    default:
      return null;
  }
}

/**
 * Look up the exact fingering specification for a given MIDI note, instrument, key, and notation mode.
 * - In "transposing" mode, MIDI is written in canonical base notation (AC for ocarina, High D for whistle).
 * - In "concert" mode, MIDI is exact sounding concert pitch, mapped back into canonical fingerings via key offset.
 * Returns null if the note is outside the instrument's playable range.
 */
export function getFingering(
  midi: number,
  instrument: InstrumentType,
  key: InstrumentKey,
  mode: NotationMode = "transposing"
): FingeringSpec | null {
  const offset = INSTRUMENT_KEYS[key]?.audioOffset ?? 0;
  const canonicalMidi = mode === "concert" ? midi - offset : midi;

  if (instrument === "ocarina-12") {
    const entry = OCARINA_12_CHART[canonicalMidi];
    if (!entry) return null;
    return {
      instrument,
      holes: makeHoles(OCARINA_12_IDS, entry.closed, entry.half),
      hint: entry.hint,
    };
  }

  if (instrument === "ocarina-6") {
    const entry = OCARINA_6_CHART[canonicalMidi];
    if (!entry) return null;
    return {
      instrument,
      holes: makeHoles(OCARINA_6_IDS, entry.closed, entry.half),
      hint: entry.hint,
    };
  }

  if (instrument === "ocarina-4") {
    const entry = OCARINA_4_CHART[canonicalMidi];
    if (!entry) return null;
    return {
      instrument,
      holes: makeHoles(OCARINA_4_IDS, entry.closed, entry.half),
      hint: entry.hint,
    };
  }

  if (instrument === "ocarina-double" || instrument === "ocarina-triple") {
    if (canonicalMidi >= 69 && canonicalMidi <= 88) {
      const entry = OCARINA_12_CHART[canonicalMidi];
      if (!entry) return null;
      return {
        instrument,
        chamber: 1,
        holes: makeHoles(OCARINA_12_IDS, entry.closed, entry.half),
        hint: entry.hint,
      };
    }
    if (canonicalMidi >= 89 && canonicalMidi <= 96) {
      const entry = CHAMBER2_CHART[canonicalMidi];
      if (!entry) return null;
      return {
        instrument,
        chamber: 2,
        holes: makeHoles(CHAMBER2_IDS, entry.closed, entry.half),
        hint: entry.hint,
      };
    }
    if (instrument === "ocarina-triple" && canonicalMidi >= 97 && canonicalMidi <= 103) {
      const entry = CHAMBER3_CHART[canonicalMidi];
      if (!entry) return null;
      return {
        instrument,
        chamber: 3,
        holes: makeHoles(CHAMBER3_IDS, entry.closed, entry.half),
        hint: entry.hint,
      };
    }
    return null;
  }

  if (instrument === "tin-whistle") {
    const rel = canonicalMidi - 74; // Canonical High D tonic = D5 (MIDI 74)
    const entry = WHISTLE_RELATIVE[rel];
    if (!entry) return null;
    const holes: Record<string, HoleState> = {};
    WHISTLE_IDS.forEach((id, i) => {
      holes[id] = entry.states[i];
    });
    return {
      instrument,
      holes,
      octaveMark: entry.octave,
      hint: entry.hint,
    };
  }

  if (instrument === "recorder") {
    const RECORDER_IDS = ["T", "H1", "H2", "H3", "H4", "H5", "H6", "H7"] as const;
    // Standard Baroque 8-hole recorder chart (relative to written C5 = 72).
    // T: 0=open, 1=closed, 2=half-pinched thumb. H6/H7: 2=one double-hole closed.
    const RECORDER_RELATIVE: Record<
      number,
      { states: [HoleState, HoleState, HoleState, HoleState, HoleState, HoleState, HoleState, HoleState]; octave: 0 | 1 | 2; hint?: string }
    > = {
      0:  { states: [1, 1, 1, 1, 1, 1, 1, 1], octave: 0, hint: "All closed (thumb + 7 holes)" },
      1:  { states: [1, 1, 1, 1, 1, 1, 1, 2], octave: 0, hint: "Half-cover bottom double hole (H7)" },
      2:  { states: [1, 1, 1, 1, 1, 1, 1, 0], octave: 0 },
      3:  { states: [1, 1, 1, 1, 1, 1, 2, 0], octave: 0, hint: "Half-cover double hole (H6)" },
      4:  { states: [1, 1, 1, 1, 1, 1, 0, 0], octave: 0 },
      5:  { states: [1, 1, 1, 1, 1, 0, 1, 1], octave: 0, hint: "Baroque forked F" },
      6:  { states: [1, 1, 1, 1, 0, 1, 1, 1], octave: 0 },
      7:  { states: [1, 1, 1, 1, 0, 0, 0, 0], octave: 0 },
      8:  { states: [1, 1, 1, 0, 1, 1, 2, 0], octave: 0 },
      9:  { states: [1, 1, 1, 0, 0, 0, 0, 0], octave: 0 },
      10: { states: [1, 1, 0, 1, 1, 0, 0, 0], octave: 0, hint: "Baroque forked Bb" },
      11: { states: [1, 1, 0, 0, 0, 0, 0, 0], octave: 0 },
      12: { states: [1, 0, 1, 0, 0, 0, 0, 0], octave: 0 },
      13: { states: [0, 1, 1, 0, 0, 0, 0, 0], octave: 1, hint: "Thumb open" },
      14: { states: [0, 0, 1, 0, 0, 0, 0, 0], octave: 1, hint: "Thumb open, middle finger down" },
      15: { states: [0, 0, 1, 1, 1, 1, 1, 0], octave: 1, hint: "Thumb open" },
      16: { states: [2, 1, 1, 1, 1, 1, 0, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      17: { states: [2, 1, 1, 1, 1, 0, 1, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      18: { states: [2, 1, 1, 1, 0, 1, 0, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      19: { states: [2, 1, 1, 1, 0, 0, 0, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      20: { states: [2, 1, 1, 0, 1, 0, 0, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      21: { states: [2, 1, 1, 0, 0, 0, 0, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      22: { states: [2, 1, 1, 0, 1, 1, 1, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      23: { states: [2, 1, 1, 0, 1, 1, 0, 0], octave: 1, hint: "Pinch thumb hole (half)" },
      24: { states: [2, 1, 0, 0, 1, 1, 0, 0], octave: 2, hint: "Pinch thumb hole (high register)" },
      25: { states: [2, 1, 0, 1, 1, 0, 1, 2], octave: 2, hint: "Pinch thumb + half H7" },
      26: { states: [2, 1, 0, 1, 1, 0, 1, 0], octave: 2, hint: "Pinch thumb (top D)" },
    };
    const rel = canonicalMidi - 72;
    const entry = RECORDER_RELATIVE[rel];
    if (!entry) return null;
    const holes: Record<string, HoleState> = {};
    RECORDER_IDS.forEach((id, i) => {
      holes[id] = entry.states[i];
    });
    return {
      instrument,
      holes,
      octaveMark: entry.octave,
      hint: entry.hint,
    };
  }

  if (instrument === "sao-truc-6") {
    const rel = canonicalMidi - 72; // Canonical Sáo Đô tonic = C5 (MIDI 72)
    const entry = SAO_6_RELATIVE[rel];
    if (!entry) return null;
    const holes: Record<string, HoleState> = {};
    SAO_6_IDS.forEach((id, i) => {
      holes[id] = entry.states[i];
    });
    return {
      instrument,
      holes,
      octaveMark: entry.octave,
      hint: entry.hint,
    };
  }

  if (instrument === "sao-truc-10") {
    const rel = canonicalMidi - 72; // Canonical Sáo Đô 10-hole tonic = C5 (MIDI 72)
    const entry = getSao10Entry(rel);
    if (!entry) return null;
    return {
      instrument,
      holes: makeHoles(SAO_10_IDS, entry.closed, entry.half),
      octaveMark: entry.octave,
      hint: entry.hint,
    };
  }

  if (instrument === "kalimba-17") {
    // Physical left-to-right alternating tine layout for a standard 17-key C Major kalimba
    const KALIMBA_17_MIDIS = [
      86, 83, 79, 76, 72, 69, 65, 62, 60, 64, 67, 71, 74, 77, 81, 84, 88,
    ];
    const KALIMBA_17_LABELS = [
      "2̈", "7̇", "5̇", "3̇", "1̇", "6", "4", "2", "1", "3", "5", "7", "2̇", "4̇", "6̇", "1̈", "3̈",
    ];
    const tineIndex = KALIMBA_17_MIDIS.indexOf(canonicalMidi);
    if (tineIndex < 0) return null;
    const tineLabel = KALIMBA_17_LABELS[tineIndex];
    const side = tineIndex === 8 ? "Center" : tineIndex < 8 ? `L${8 - tineIndex}` : `R${tineIndex - 8}`;
    return {
      instrument,
      holes: {},
      tineIndex,
      tineLabel,
      hint: `Tine ${tineLabel} (${side})`,
    };
  }

  if (instrument === "hulusi") {
    // 7-hole Hulusi: 6 front holes (H1..H6) + 1 back thumb hole (T), written G4 (67) .. G5 (79)
    const HULUSI_IDS = ["T", "H1", "H2", "H3", "H4", "H5", "H6"] as const;
    const HULUSI_MAP: Record<
      number,
      { states: [HoleState, HoleState, HoleState, HoleState, HoleState, HoleState, HoleState]; hint?: string }
    > = {
      67: { states: [1, 1, 1, 1, 1, 1, 1], hint: "All closed (low 5)" },
      68: { states: [1, 1, 1, 1, 1, 1, 2], hint: "Half-cover bottom hole (H6)" },
      69: { states: [1, 1, 1, 1, 1, 1, 0], hint: "Low 6" },
      70: { states: [1, 1, 1, 1, 1, 2, 0], hint: "Half-cover H5" },
      71: { states: [1, 1, 1, 1, 1, 0, 0], hint: "Low 7" },
      72: { states: [1, 1, 1, 1, 0, 0, 0], hint: "Tonic 1" },
      73: { states: [1, 1, 1, 2, 0, 0, 0], hint: "Half-cover H3" },
      74: { states: [1, 1, 1, 0, 0, 0, 0], hint: "Scale 2" },
      75: { states: [1, 1, 2, 0, 0, 0, 0], hint: "Half-cover H2" },
      76: { states: [1, 1, 0, 0, 0, 0, 0], hint: "Scale 3" },
      77: { states: [1, 0, 0, 0, 0, 0, 0], hint: "Thumb only (4)" },
      78: { states: [2, 0, 0, 0, 0, 0, 0], hint: "Half-cover thumb hole (T)" },
      79: { states: [0, 0, 0, 0, 0, 0, 0], hint: "All open (5)" },
    };
    const entry = HULUSI_MAP[canonicalMidi];
    if (!entry) return null;
    const holes: Record<string, HoleState> = {};
    HULUSI_IDS.forEach((id, i) => {
      holes[id] = entry.states[i];
    });
    return {
      instrument,
      holes,
      hint: entry.hint,
    };
  }

  if (instrument === "guitar") {
    const tab = getGuitarStringFret(midi, key, mode);
    if (!tab) return null;
    const strName = GUITAR_STRING_NAMES[tab.string - 1];
    return {
      instrument,
      holes: {},
      guitarTab: tab,
      hint:
        tab.fret === 0
          ? `Open ${strName} (Str ${tab.string})`
          : `Str ${tab.string} (${strName}) · Fret ${tab.fret}`,
    };
  }

  return null;
}

/**
 * Compute the actual sounding MIDI pitch for audio playback based on instrument, key, and notation mode.
 */
export function getSoundingMidi(
  writtenMidi: number,
  _instrument: InstrumentType,
  key: InstrumentKey,
  mode: NotationMode = "transposing"
): number {
  return writtenMidi + getEffectiveAudioOffset(key, mode);
}
