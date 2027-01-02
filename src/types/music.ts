export type InstrumentType =
  | "ocarina-12"
  | "ocarina-6"
  | "ocarina-4"
  | "ocarina-double"
  | "ocarina-triple"
  | "tin-whistle"
  | "recorder"
  | "sao-truc-6"
  | "sao-truc-10"
  | "kalimba-17"
  | "hulusi"
  | "guitar";

export type InstrumentKey =
  | "AC" // Alto C (standard)
  | "SC" // Soprano C (+12)
  | "SF" // Soprano F (+5)
  | "BC" // Bass C (-12)
  | "AA" // Alto A (-3)
  | "AG" // Alto G (-5)
  | "AF" // Alto F (-7)
  | "D"  // High D Tin Whistle (standard)
  | "C"  // High C Tin Whistle
  | "G"  // Tin Whistle in G
  | "Bb" // Tin Whistle in Bb
  | "LowD" // Low D Tin Whistle
  | "RecSoprano" // Soprano Recorder in C (standard Baroque)
  | "RecAlto"    // Alto Recorder in F (-7 semitones, Baroque fingering)
  | "SaoC" // Sáo Trúc C5 (Đô chuẩn)
  | "SaoBb" // Sáo Trúc Bb4 (Si giáng)
  | "SaoA" // Sáo Trúc A4 (La trầm)
  | "SaoG" // Sáo Trúc G4 (Sol trầm)
  | "SaoF" // Sáo Trúc F4 (Fa trầm)
  | "SaoD" // Sáo Trúc D5 (Rê cao)
  | "KalimbaC" // 17-Key Kalimba in C Major
  | "KalimbaG" // 17-Key Kalimba in G Major (-5)
  | "HulusiBb" // Hulusi in Bb (standard)
  | "HulusiC"  // Hulusi in C
  | "HulusiG"  // Hulusi in G (-5)
  | "Standard" // Guitar Standard Tuning (E A D G B e)
  | "DropD"    // Guitar Drop D Tuning (D A D G B e)
  | "HalfDown" // Guitar Eb Standard (-1 semitone)
  | "Capo2"    // Guitar Capo 2 (+2 semitones)
  | "Capo3"    // Guitar Capo 3 (+3 semitones)
  | "Capo5";   // Guitar Capo 5 (+5 semitones)

export type BackingInstrument = "piano" | "guitar" | "guzheng";

export type BackingTrackVoice =
  | BackingInstrument
  | "ocarina-12"
  | "tin-whistle"
  | "recorder"
  | "sao-truc-6"
  | "kalimba-17"
  | "hulusi";

export type BackingStyle = "arpeggio" | "ballad" | "strum" | "block" | "off";

export type NotationMode = "transposing" | "concert";

export type NoteLabelMode = "abc" | "solfege" | "jianpu" | "off";

export type NoteDuration =
  | "whole"
  | "half"
  | "quarter"
  | "eighth"
  | "sixteenth"
  | "thirty-second";

export type Accidental = "natural" | "sharp" | "flat";

export type ClefType = "treble" | "bass" | "alto" | "tenor";

export type ArticulationType = "staccato" | "accent" | "tenuto" | "marcato";

export type OrnamentType = "trill" | "mordent" | "turn" | "vibrato" | "tongue" | "slide";

export type DynamicMarking = "pp" | "p" | "mp" | "mf" | "f" | "ff";

export type HairpinMark = "cresc-start" | "cresc-end" | "dim-start" | "dim-end";

export type BarlineType = "normal" | "double" | "final";

export type JumpType = "dc" | "dc-fine" | "ds" | "ds-coda" | "fine" | "to-coda";

export type MarkerType = "segno" | "coda";

export type HoleState = 0 | 1 | 2; // 0 = open, 1 = closed, 2 = half-covered

export interface NoteEvent {
  id: string;
  /** MIDI pitch number (e.g. 72 = C5). Null if isRest is true. */
  midi: number | null;
  isRest: boolean;
  duration: NoteDuration;
  dotted?: boolean;
  /** Double-dotted duration (1.75x base beats) */
  doubleDotted?: boolean;
  /** Triplet subdivision (2/3 of written duration, rendered with a "3" bracket) */
  tuplet?: 3;
  /** Optional tie to the next note of same pitch (supports cross-barline ties) */
  tied?: boolean;
  /** Fermata hold (𝄐) extending the note expressively */
  fermata?: boolean;
  /** Start/end of a legato phrasing slur arc across different pitches */
  slurStart?: boolean;
  slurEnd?: boolean;
  /** Articulation mark: staccato (.), accent (>), tenuto (—), marcato (^) */
  articulation?: ArticulationType;
  /** Wind & classical ornament: trill, mordent, turn, vibrato (R), tongue (X), slide */
  ornament?: OrnamentType;
  /** Dynamic marking starting at this note (pp..ff) */
  dynamic?: DynamicMarking;
  /** Crescendo / decrescendo hairpin boundary */
  hairpin?: HairpinMark;
  /** Optional expression or tempo modifier text (e.g. "rit.", "accel.", "a tempo", "dolce") */
  expression?: string;
  /** Optional octave display shift (8 = 8va, -8 = 8vb) */
  octaveShift?: 8 | -8;
  /** Optional additional vertical chord pitches stacked on the same stem */
  harmonyMidis?: number[];
  /** Optional arpeggio roll (𝆃) for vertical chords */
  arpeggio?: boolean;
  /** Optional lyric syllable aligned beneath this note */
  lyric?: string;
  /** Optional breath mark (comma) after note */
  breathMark?: boolean;
  /** Optional accidental override for display spelling */
  accidentalPref?: "sharp" | "flat";
  /** Optional decorative grace notes (MIDI pitches) played crisply before this note */
  graceNotes?: number[];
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
  /** Repeat barlines */
  repeatStart?: boolean;
  repeatEnd?: boolean;
  /** Number of times to play repeated section (default 2) */
  repeatCount?: number;
  /** Volta bracket (1st, 2nd, or 3rd ending) */
  ending?: 1 | 2 | 3;
  /** Right barline style */
  barline?: BarlineType;
  /** Navigation jump / stop */
  jump?: JumpType;
  /** Navigation anchor marker (Segno / Coda) */
  marker?: MarkerType;
  /** Optional mid-score time signature change */
  timeSignature?: TimeSignature;
  /** Optional mid-score key signature modulation */
  keyFifths?: number;
  /** Optional mid-score tempo change (BPM) */
  tempo?: number;
  /** Pickup / anacrusis bar (incomplete bar without padding) */
  isPickup?: boolean;
  /** Multi-measure rest count (e.g. 4 = 4-bar rest block) */
  multiRest?: number;
  /** Optional clef override for this measure */
  clef?: ClefType;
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
  /** Show Jianpu (numbered musical notation: 1 2 3 5 6) row beneath note names */
  showJianpu?: boolean;
  /** Mutually exclusive note label mode: ABC letters, Do Re Mi solfege, 123 Jianpu, or Off */
  noteLabelMode?: NoteLabelMode;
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
  /** Show bar numbers at the start of each system row (default true) */
  showMeasureNumbers?: boolean;
  /** Default clef for Track 1 (treble or bass) */
  clef?: ClefType;
  /** Default clef for Track 2 (treble or bass) */
  track2Clef?: ClefType;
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
  /** Guitar string (1=high e .. 6=low E) and fret number (0=open) */
  guitarTab?: { string: 1 | 2 | 3 | 4 | 5 | 6; fret: number };
  /** 17-key Kalimba physical tine index (0..16 left-to-right) and Jianpu label */
  tineIndex?: number;
  tineLabel?: string;
  /** Optional short playing hint */
  hint?: string;
}

export interface InstrumentDefinition {
  id: InstrumentType;
  name: string;
  shortName: string;
  category: "ocarina" | "whistle" | "flute" | "guitar" | "kalimba";
  description: string;
  availableKeys: InstrumentKey[];
  defaultKey: InstrumentKey;
  /** Written playable MIDI range (for ocarina) or base-D range (for whistle, adjusted by key) */
  minMidi: number;
  maxMidi: number;
}
