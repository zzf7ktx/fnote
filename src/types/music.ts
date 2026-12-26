export type InstrumentType =
  | "ocarina-12"
  | "ocarina-6"
  | "ocarina-4"
  | "ocarina-double"
  | "ocarina-triple"
  | "tin-whistle"
  | "sao-truc-6"
  | "sao-truc-10";

export type InstrumentKey =
  | "AC" // Alto C (standard)
  | "SC" // Soprano C (+12)
  | "BC" // Bass C (-12)
  | "AG" // Alto G (-5)
  | "AF" // Alto F (-7)
  | "D"  // High D Tin Whistle (standard)
  | "C"  // High C Tin Whistle
  | "G"  // Tin Whistle in G
  | "Bb" // Tin Whistle in Bb
  | "LowD" // Low D Tin Whistle
  | "SaoC" // Sáo Trúc C5 (Đô chuẩn)
  | "SaoBb" // Sáo Trúc Bb4 (Si giáng)
  | "SaoA" // Sáo Trúc A4 (La trầm)
  | "SaoG" // Sáo Trúc G4 (Sol trầm)
  | "SaoF" // Sáo Trúc F4 (Fa trầm)
  | "SaoD"; // Sáo Trúc D5 (Rê cao)

export type BackingInstrument = "piano" | "guitar" | "guzheng";

export type BackingTrackVoice =
  | BackingInstrument
  | "ocarina-12"
  | "tin-whistle"
  | "sao-truc-6";

export type BackingStyle = "arpeggio" | "strum" | "block" | "off";

export type NotationMode = "transposing" | "concert";

export type NoteDuration = "whole" | "half" | "quarter" | "eighth" | "sixteenth";

export type Accidental = "natural" | "sharp" | "flat";

export type HoleState = 0 | 1 | 2; // 0 = open, 1 = closed, 2 = half-covered

export interface NoteEvent {
  id: string;
  /** MIDI pitch number (e.g. 72 = C5). Null if isRest is true. */
  midi: number | null;
  isRest: boolean;
  duration: NoteDuration;
  dotted?: boolean;
  /** Optional tie to the next note of same pitch */
  tied?: boolean;
  /** Optional lyric syllable aligned beneath this note */
  lyric?: string;
  /** Optional breath mark (comma) after note */
  breathMark?: boolean;
  /** Optional accidental override for display spelling */
  accidentalPref?: "sharp" | "flat";
  /** If true, this note is a backing-track cue (no fingering tab, played by backing instrument) */
  isCue?: boolean;
}

export interface Measure {
  id: string;
  notes: NoteEvent[];
  /** Optional synchronized Track 2 (Backing / Duet) notes for this measure */
  backingNotes?: NoteEvent[];
  sectionLabel?: string;
  /** Optional chord symbols above this measure (space-separated for split-bar chords, e.g. "Am" or "F G") */
  chord?: string;
  /** If true, the entire measure is a backing-track cue (Intro/Interlude) */
  isBackingOnly?: boolean;
}

export interface TimeSignature {
  beats: number;     // numerator, e.g. 4, 3, 6
  beatValue: number; // denominator, e.g. 4, 8
}

export interface BackingConfig {
  instrument: BackingInstrument;
  style: BackingStyle;
  /** Volume 0..1 for synthesized backing cues & chords */
  volume: number;
  /** Volume 0..1 for lead ocarina/whistle */
  leadVolume: number;
  /** Mute lead synth so user can practice live along with backing track */
  muteLead: boolean;
  /** Mute synthesized backing cues & chords */
  muteBacking: boolean;
}

export interface ScoreDocument {
  version: number;
  id: string;
  title: string;
  subtitle: string;
  composer: string;
  arranger: string;
  instrument: InstrumentType;
  instrumentKey: InstrumentKey;
  /** "transposing" = same-fingering written notation; "concert" = exact sounding pitches */
  notationMode?: NotationMode;
  tempo: number; // BPM
  timeSignature: TimeSignature;
  /** Key signature fifths: -7 (Cb) to +7 (C#), 0 = C major / A minor */
  keyFifths: number;
  measures: Measure[];
  /** Display options stored with score */
  showNoteNames: boolean;
  showFingeringTabs: boolean;
  showLyrics: boolean;
  showStaff: boolean;
  showChords?: boolean;
  /** Show 6-string guitar chord fretboard diagrams in a strip below the header */
  showGuitarChords?: boolean;
  /** Optional Guitar Capo fret (0..7) for displaying easy open guitar chord shapes */
  guitarCapo?: number;
  /** Hide backing-only cue bars, Track 2 staff, and chords from the sheet view & export */
  hideBackingOnSheet?: boolean;
  /** Toggle synchronized 2nd staff (Backing / Duet track) */
  showBackingTrack?: boolean;
  /** Instrument voice for Track 2 custom notes (defaults to backing.instrument) */
  backingTrackVoice?: BackingTrackVoice;
  measuresPerRow: number;
  backing?: BackingConfig;
}

export interface FingeringSpec {
  instrument: InstrumentType;
  /** Map of hole ID -> HoleState (0 open, 1 closed, 2 half) */
  holes: Record<string, HoleState>;
  /** Active chamber for multi-chamber ocarinas (1, 2, or 3) */
  chamber?: 1 | 2 | 3;
  /** Overblow / octave indicator for tin whistle (0 = low, 1 = +, 2 = ++) */
  octaveMark?: 0 | 1 | 2;
  /** Optional short playing hint */
  hint?: string;
}

export interface InstrumentDefinition {
  id: InstrumentType;
  name: string;
  shortName: string;
  category: "ocarina" | "whistle" | "flute";
  description: string;
  availableKeys: InstrumentKey[];
  defaultKey: InstrumentKey;
  /** Written playable MIDI range (for ocarina) or base-D range (for whistle, adjusted by key) */
  minMidi: number;
  maxMidi: number;
}
