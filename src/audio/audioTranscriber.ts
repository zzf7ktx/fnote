import {
  BackingInstrument,
  BackingStyle,
  Measure,
  NoteDuration,
  NoteEvent,
  ScoreDocument,
  TimeSignature,
} from "../types/music";
import { DEFAULT_BACKING_CONFIG, parseChordSymbol } from "../music/chords";
import { createId, getKeySignatureInfo, getMeasureCapacityBeats } from "../music/theory";
import { countOutOfRangeNotes, findBestAutoFitShift, transposeScore } from "../music/transpose";
import {
  BasicPitchNoteEvent,
  BasicPitchRawOutput,
  bpTimeSecToFrame,
  decodeBasicPitchNotes,
  runBasicPitchInference,
} from "./basicPitchEngine";
import {
  HdEngineMode,
  mergeHybridLeadAndBacking,
  RmvpeRawOutput,
  YourMt3RawOutput,
} from "./hdHybridEngine";
import { runHdRmvpe, runHdYourMt3 } from "./hdOnnxClient";

export type { HdEngineMode } from "./hdHybridEngine";

export type MixClassification = "lead-and-backing" | "lead-only" | "backing-only";

export type BackingTrack2Mode =
  | "transcribed-backing"
  | "ballad-arpeggio"
  | "bass-harmony"
  | "chords-only";

export type LeadTargetMode = "wind-ocarina" | "auto" | "vocal" | "high-lead";

export interface DetectedVoice {
  midi: number;
  midiFloat: number;
  strength: number;
  harmonicity: number;
  centerness: number;
  fundamentalPurity: number;
}

export interface WindCandidate {
  midi: number;
  midiFloat: number;
  score: number;
  purity: number;
  excessRatio: number;
}

export interface DetectedSection {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  label: string;
  character: "plucked" | "vocal" | "bowed" | "wind" | "backing";
  avgLeadMidi: number | null;
  hasLead: boolean;
}

export interface AnalysisFrame {
  timeSec: number;
  totalRms: number;
  upperRms: number;
  lowRms: number;
  onsetFlux: number;
  chromaFlux: number;
  /** Dedicated un-peeled pure-tone Wind / Ocarina candidates (MIDI 60..96) */
  windCandidates: WindCandidate[];
  /** 0..1 confidence that a pure-tone wind instrument (Ocarina / Flute / Whistle) is playing */
  windConfidence: number;
  /** Up to 3 iteratively peeled simultaneous harmonic pitches (MIDI 36..96) */
  voices: DetectedVoice[];
  /** Ocarina/wind-notched backing chroma (70..920 Hz) for accurate Guitar/Piano/Guzheng chords */
  backingChroma: Float32Array;
  /** Bass fundamental MIDI (36..59) */
  bassMidi: number | null;
  bassStrength: number;
  /** Spectral tonality (detects spoken voice / non-musical outro) */
  tonality: number;
  /** Per-MIDI fundamental purity (0..255 = 0..1) for MIDI 48..96 — separates pure-tone Wind/Ocarina from Guitar/Guzheng harmonics */
  midiPurity: Uint8Array;
}

export interface AudioAnalysisData {
  fileName: string;
  durationSec: number;
  analyzedDurationSec: number;
  sampleRate: number;
  isStereoMix: boolean;
  frameDt: number;
  frames: AnalysisFrame[];
  detectedBpm: number;
  /** Sub-BPM tempo precision (e.g., 83.5 BPM) to prevent cumulative beat drift on long songs */
  detectedBpmFloat: number;
  detectedTimeSignature: TimeSignature;
  bpmConfidence: number;
  detectedKeyFifths: number;
  detectedKeyLabel: string;
  detectedMode: "major" | "minor";
  isPentatonic: boolean;
  recommendedLeadTarget: LeadTargetMode;
  detectedBackingInstrument: BackingInstrument;
  detectedBackingStyle: BackingStyle;
  windPresenceRatio: number;
  firstMusicSec: number;
  firstBeatSec: number;
  musicEndSec: number;
  medianRms: number;
  p85UpperRms: number;
  sections: DetectedSection[];
  leadEnvelope: number[];
  backingEnvelope: number[];
  /** Cached Spotify Basic Pitch neural output (re-decodes in < 15ms when tuning sliders) */
  basicPitch: BasicPitchRawOutput | null;
  engineUsed: "basic-pitch" | "dsp-fallback";
  basicPitchError?: string;
  /** Trimmed 16 kHz mono PCM for 1-click HD ONNX upgrade without re-decoding audio */
  mono16k?: Float32Array;
  rmvpe?: RmvpeRawOutput | null;
  yourMt3?: YourMt3RawOutput | null;
  hdEngineUsed?: HdEngineMode;
  hdError?: string;
}

export interface TranscriptionOptions {
  bpm: number;
  timeSignature: TimeSignature;
  keyFifths: number;
  firstBeatSec: number;
  rangeStartSec?: number;
  rangeEndSec?: number;
  leadTarget: LeadTargetMode;
  gridStepBeats: 0.5 | 0.25;
  leadSensitivity: number;
  snapToScale: boolean;
  /** Optional 1-step short-rest cleanup on the quantized grid */
  reduceShortRests: boolean;
  /** Use Spotify Basic Pitch neural transcription when available */
  useBasicPitch: boolean;
  /** Active recognition engine: standard (Basic Pitch), hd-fast (RMVPE+BP), or hd-studio (YourMT3+RMVPE+BP) */
  engineMode: HdEngineMode;
  backingMode: BackingTrack2Mode;
  backingInstrument: BackingInstrument;
  markBackingOnlyBars: boolean;
  autoFitToInstrument: boolean;
  allowSplitBarChords: boolean;
  maxMeasures?: number;
}

export interface BarRecognitionSummary {
  barNumber: number;
  startSec: number;
  endSec: number;
  role: "lead-and-backing" | "lead-only" | "backing-only" | "silence";
  chord: string;
  leadNoteCount: number;
  backingNoteCount: number;
  sectionLabel?: string;
}

export interface TranscriptionPreviewResult {
  score: ScoreDocument;
  mixType: MixClassification;
  leadBarsCount: number;
  backingBarsCount: number;
  backingOnlyBarsCount: number;
  totalBars: number;
  totalLeadNotes: number;
  totalBackingNotes: number;
  uniqueChords: string[];
  autoFitShift: number;
  effectiveOffsetSec: number;
  firstLeadDiag?: string;
  bars: BarRecognitionSummary[];
}

const TARGET_SR = 22050;
const FFT_SIZE = 4096;
const HOP_SIZE = 512; // 23.2 ms resolution
const MIN_MIDI = 36; // C2 (65.4 Hz)
const MAX_MIDI = 96; // C7 (2093 Hz)
const NUM_MIDI = MAX_MIDI - MIN_MIDI + 1; // 61
const LEAD_MIN_MIDI = 48; // C3
const LEAD_MAX_MIDI = 96; // C7
const LEAD_NUM_STATES = LEAD_MAX_MIDI - LEAD_MIN_MIDI + 1; // 49
const REST_STATE = LEAD_NUM_STATES;
const WIND_MIN_MIDI = 60; // C4
const WIND_MAX_MIDI = 96; // C7
const BASS_MAX_MIDI = 59; // B3

let fftBitRev: Uint32Array | null = null;
let fftCos: Float32Array | null = null;
let fftSin: Float32Array | null = null;
let hannWin: Float32Array | null = null;

function ensureFftTables(): void {
  if (fftBitRev && fftCos && fftSin && hannWin) return;
  const n = FFT_SIZE;
  const bits = Math.log2(n);
  fftBitRev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    fftBitRev[i] = r;
  }
  fftCos = new Float32Array(n / 2);
  fftSin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    const angle = (-2 * Math.PI * i) / n;
    fftCos[i] = Math.cos(angle);
    fftSin[i] = Math.sin(angle);
  }
  hannWin = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    hannWin[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  }
}

function computeWindowedMagnitude(
  signal: Float32Array,
  startOffset: number,
  re: Float32Array,
  im: Float32Array,
  magOut: Float32Array
): void {
  ensureFftTables();
  const bitRev = fftBitRev!;
  const cos = fftCos!;
  const sin = fftSin!;
  const win = hannWin!;
  const n = FFT_SIZE;
  const sigLen = signal.length;

  for (let i = 0; i < n; i++) {
    const idx = startOffset + i;
    const sample = idx >= 0 && idx < sigLen ? signal[idx] * win[i] : 0;
    const rev = bitRev[i];
    re[rev] = sample;
    im[rev] = 0;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0; j < half; j++) {
        const twIdx = j * step;
        const wr = cos[twIdx];
        const wi = sin[twIdx];
        const u = i + j;
        const v = u + half;
        const tr = wr * re[v] - wi * im[v];
        const ti = wr * im[v] + wi * re[v];
        re[v] = re[u] - tr;
        im[v] = im[u] - ti;
        re[u] += tr;
        im[u] += ti;
      }
    }
  }

  const invScale = 2 / n;
  const halfN = n >> 1;
  for (let k = 0; k <= halfN; k++) {
    magOut[k] = Math.hypot(re[k], im[k]) * invScale;
  }
}

function downsampleToTarget(
  input: Float32Array,
  srcRate: number,
  maxDurationSec: number
): Float32Array {
  const maxSrcSamples = Math.min(input.length, Math.floor(srcRate * maxDurationSec));
  if (Math.abs(srcRate - TARGET_SR) < 10) {
    return input.subarray(0, maxSrcSamples);
  }
  const ratio = srcRate / TARGET_SR;
  const outLen = Math.max(1, Math.floor(maxSrcSamples / ratio));
  const out = new Float32Array(outLen);
  if (ratio > 1) {
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(maxSrcSamples, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j];
      out[i] = sum / (end - start);
    }
  } else {
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = input[Math.min(maxSrcSamples - 1, idx)];
      const b = input[Math.min(maxSrcSamples - 1, idx + 1)];
      out[i] = a + (b - a) * frac;
    }
  }
  return out;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(Math.max(20, hz) / 440);
}

const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const MAJOR_PC_TO_FIFTHS: Record<number, number> = {
  0: 0,
  7: 1,
  2: 2,
  9: 3,
  4: 4,
  11: 5,
  5: -1,
  10: -2,
  3: -3,
  8: -4,
  1: -5,
  6: -5,
};

function fifthsToMajorTonicPc(fifths: number): number {
  return (((fifths * 7) % 12) + 12) % 12;
}

function getMajorScalePcs(fifths: number): Set<number> {
  const tonic = fifthsToMajorTonicPc(fifths);
  return new Set([0, 2, 4, 5, 7, 9, 11].map((iv) => (tonic + iv) % 12));
}

function getPentatonicPcs(fifths: number): Set<number> {
  const tonic = fifthsToMajorTonicPc(fifths);
  return new Set([0, 2, 4, 7, 9].map((iv) => (tonic + iv) % 12));
}

function pearsonCorr(a: number[] | Float32Array, b: number[], shift: number): number {
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < 12; i++) {
    meanA += a[(i + shift) % 12];
    meanB += b[i];
  }
  meanA /= 12;
  meanB /= 12;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < 12; i++) {
    const da = a[(i + shift) % 12] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-9 ? num / den : 0;
}

function detectGlobalKeyFromPitchClasses(pcHist: Float32Array): {
  fifths: number;
  mode: "major" | "minor";
  label: string;
  isPentatonic: boolean;
} {
  const SHARP_PC = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const FLAT_PC = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

  let bestScore = -Infinity;
  let bestTonic = 0;
  let bestMode: "major" | "minor" = "major";

  for (let pc = 0; pc < 12; pc++) {
    const maj = pearsonCorr(pcHist, KK_MAJOR, pc);
    if (maj > bestScore) {
      bestScore = maj;
      bestTonic = pc;
      bestMode = "major";
    }
    const min = pearsonCorr(pcHist, KK_MINOR, pc);
    if (min > bestScore) {
      bestScore = min;
      bestTonic = pc;
      bestMode = "minor";
    }
  }

  const relMajorPc = bestMode === "major" ? bestTonic : (bestTonic + 3) % 12;
  const fifths = MAJOR_PC_TO_FIFTHS[relMajorPc] ?? 0;
  const preferFlats = getKeySignatureInfo(fifths).preferFlats;
  const names = preferFlats ? FLAT_PC : SHARP_PC;
  const label =
    bestMode === "major" ? `${names[bestTonic]} Major` : `${names[bestTonic]} minor`;

  const pentPcs = getPentatonicPcs(fifths);
  let pentSum = 0;
  let totSum = 0;
  for (let pc = 0; pc < 12; pc++) {
    totSum += pcHist[pc];
    if (pentPcs.has(pc)) pentSum += pcHist[pc];
  }
  const isPentatonic = totSum > 1e-6 && pentSum / totSum >= 0.78;

  return { fifths, mode: bestMode, label, isPentatonic };
}

function estimateTempoAndBeat(
  frames: AnalysisFrame[],
  frameDt: number
): { bpm: number; bpmFloat: number; confidence: number; firstMusicSec: number; firstBeatSec: number } {
  const n = frames.length;
  if (n < 32) {
    return { bpm: 96, bpmFloat: 96, confidence: 0.2, firstMusicSec: 0, firstBeatSec: 0 };
  }

  const rmsSorted = frames.map((f) => f.totalRms).sort((a, b) => a - b);
  const p95Rms = rmsSorted[Math.min(n - 1, Math.floor(n * 0.95))] || 0.01;
  const onsetFloor = p95Rms * 0.07;

  let firstMusicIdx = 0;
  for (let i = 0; i < n; i++) {
    if (frames[i].totalRms >= onsetFloor) {
      firstMusicIdx = i;
      break;
    }
  }
  const firstMusicSec = firstMusicIdx * frameDt;

  let maxSpec = 1e-6;
  let maxChroma = 1e-6;
  for (let i = firstMusicIdx; i < n; i++) {
    if (frames[i].onsetFlux > maxSpec) maxSpec = frames[i].onsetFlux;
    if (frames[i].chromaFlux > maxChroma) maxChroma = frames[i].chromaFlux;
  }

  const rawNovelty = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    rawNovelty[i] =
      0.64 * (frames[i].onsetFlux / maxSpec) +
      0.36 * (frames[i].chromaFlux / maxChroma);
  }

  const flux = new Float32Array(n);
  const winRadius = Math.max(6, Math.round(0.35 / frameDt));
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - winRadius);
    const b = Math.min(n - 1, i + winRadius);
    let mean = 0;
    for (let j = a; j <= b; j++) mean += rawNovelty[j];
    mean /= b - a + 1;
    flux[i] = Math.max(0, rawNovelty[i] - mean * 0.96);
  }

  const dsStep = 2;
  const dsDt = frameDt * dsStep;
  const dsLen = Math.floor(n / dsStep);
  const dsFlux = new Float32Array(dsLen);
  for (let i = 0; i < dsLen; i++) {
    dsFlux[i] = Math.max(flux[i * 2], flux[i * 2 + 1] ?? 0);
  }
  const dsStart = Math.floor(firstMusicIdx / dsStep);

  const minLag = Math.max(4, Math.floor(60 / 168 / dsDt));
  const maxLag = Math.min(Math.floor(dsLen / 2), Math.ceil(60 / 54 / dsDt));
  const ac = new Float32Array(maxLag * 2 + 4);

  let energy0 = 0;
  for (let i = dsStart; i < dsLen; i++) energy0 += dsFlux[i] * dsFlux[i];
  if (energy0 < 1e-8) {
    return { bpm: 96, bpmFloat: 96, confidence: 0.2, firstMusicSec, firstBeatSec: firstMusicSec };
  }

  const maxEvalLag = Math.min(dsLen - dsStart - 2, maxLag * 2 + 2);
  for (let lag = Math.max(2, Math.floor(minLag / 2)); lag <= maxEvalLag; lag++) {
    let sum = 0;
    const end = dsLen - lag;
    for (let i = dsStart; i < end; i++) {
      sum += dsFlux[i] * dsFlux[i + lag];
    }
    ac[lag] = sum / energy0;
  }

  let bestLag = Math.round(60 / 100 / dsDt);
  let bestScore = -1;
  const scores = new Float32Array(maxLag + 1);

  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpmCand = 60 / (lag * dsDt);
    const logDist = Math.log2(bpmCand / 102);
    const prior = Math.exp(-0.5 * (logDist / 0.54) * (logDist / 0.54));
    const doubleLag = lag * 2;
    const halfLag = Math.round(lag / 2);
    const raw =
      ac[lag] +
      (doubleLag < ac.length ? 0.42 * ac[doubleLag] : 0) +
      (halfLag >= 2 && halfLag < ac.length ? 0.2 * ac[halfLag] : 0);
    const weighted = raw * (0.4 + 0.6 * prior);
    scores[lag] = weighted;
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
    }
  }

  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const s0 = scores[bestLag - 1];
    const s1 = scores[bestLag];
    const s2 = scores[bestLag + 1];
    const denom = 2 * (2 * s1 - s0 - s2);
    if (Math.abs(denom) > 1e-7) {
      refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, (s2 - s0) / denom));
    }
  }

  const bpmFloat = Math.max(52, Math.min(176, 60 / (refinedLag * dsDt)));
  const bpm = Math.round(bpmFloat);
  const beatSec = 60 / bpmFloat;

  let bestPhase = 0;
  let bestPhaseScore = -1;
  const stepSec = 0.012;
  const maxCheckSec = Math.min(n * frameDt, firstMusicSec + 60);

  for (let phase = 0; phase < beatSec; phase += stepSec) {
    let score = 0;
    for (let t = firstMusicSec + phase; t < maxCheckSec; t += beatSec) {
      const fi = Math.round(t / frameDt);
      if (fi >= 0 && fi < n) {
        score += flux[fi];
        if (fi > 0) score += 0.45 * flux[fi - 1];
        if (fi + 1 < n) score += 0.45 * flux[fi + 1];
      }
    }
    const anchorBonus = phase < beatSec * 0.22 ? 1.08 : 1.0;
    if (score * anchorBonus > bestPhaseScore) {
      bestPhaseScore = score * anchorBonus;
      bestPhase = phase;
    }
  }

  const firstBeatSec =
    bestPhase > beatSec * 0.78
      ? Math.max(0, firstMusicSec - (beatSec - bestPhase))
      : firstMusicSec + bestPhase;

  const confidence = Math.max(0.15, Math.min(0.99, bestScore * 2.1));
  return {
    bpm,
    bpmFloat: Number(bpmFloat.toFixed(2)),
    confidence,
    firstMusicSec: Number(firstMusicSec.toFixed(3)),
    firstBeatSec: Number(firstBeatSec.toFixed(3)),
  };
}

/**
 * Fine-tune sub-BPM tempo & Beat 1 phase using Basic Pitch's razor-sharp neural note onsets.
 * Prevents cumulative half-beat drift after 30-60 seconds on human-played recordings.
 */
function refineTempoWithNeuralNotes(
  notes: BasicPitchNoteEvent[],
  baseBpmFloat: number,
  firstMusicSec: number,
  musicEndSec: number
): { bpm: number; bpmFloat: number; firstBeatSec: number } {
  const valid = notes.filter(
    (ev) => ev.startTimeSeconds <= musicEndSec && ev.durationSeconds >= 0.06 && ev.amplitude >= 0.22
  );
  if (valid.length < 16) {
    return {
      bpm: Math.round(baseBpmFloat),
      bpmFloat: Number(baseBpmFloat.toFixed(2)),
      firstBeatSec: Number(firstMusicSec.toFixed(3)),
    };
  }

  const gridDt = 0.01; // 10 ms resolution
  const maxSec = Math.min(musicEndSec, firstMusicSec + 95);
  const gridLen = Math.max(100, Math.ceil(maxSec / gridDt) + 4);
  const onsetCurve = new Float32Array(gridLen);

  for (const ev of valid) {
    if (ev.startTimeSeconds >= maxSec) continue;
    const idx = Math.round(ev.startTimeSeconds / gridDt);
    const w = ev.amplitude * (0.65 + Math.min(1.0, ev.durationSeconds * 1.4));
    for (let d = -2; d <= 2; d++) {
      const k = idx + d;
      if (k >= 0 && k < gridLen) {
        const gauss = d === 0 ? 1.0 : Math.abs(d) === 1 ? 0.6 : 0.22;
        onsetCurve[k] += w * gauss;
      }
    }
  }

  const minBpm = Math.max(52, baseBpmFloat - 2.6);
  const maxBpm = Math.min(176, baseBpmFloat + 2.6);

  let bestBpm = baseBpmFloat;
  let bestPhase = 0;
  let bestScore = -1;

  for (let candBpm = minBpm; candBpm <= maxBpm + 1e-4; candBpm += 0.1) {
    const beatSec = 60 / candBpm;
    const prior = 1 - Math.abs(candBpm - baseBpmFloat) * 0.015;
    const phaseStep = 0.015;

    for (let ph = 0; ph < beatSec; ph += phaseStep) {
      let score = 0;
      let count = 0;
      for (let t = firstMusicSec + ph; t < maxSec; t += beatSec) {
        const bIdx = Math.round(t / gridDt);
        if (bIdx >= 0 && bIdx < gridLen) score += onsetCurve[bIdx];
        const halfIdx = Math.round((t + beatSec * 0.5) / gridDt);
        if (halfIdx >= 0 && halfIdx < gridLen) score += onsetCurve[halfIdx] * 0.42;
        count++;
      }
      const normScore = (count > 0 ? score / count : 0) * prior;
      if (normScore > bestScore) {
        bestScore = normScore;
        bestBpm = candBpm;
        bestPhase = ph;
      }
    }
  }

  const bestBeatSec = 60 / bestBpm;
  let firstBeatSec =
    bestPhase > bestBeatSec * 0.78
      ? Math.max(0, firstMusicSec - (bestBeatSec - bestPhase))
      : firstMusicSec + bestPhase;

  // Never clip opening intro notes (e.g. Guitar Intro notes starting around 0.4s..1.0s before the first detected beat!)
  const earliestNoteSec = valid.reduce(
    (mn, ev) => (ev.amplitude >= 0.28 ? Math.min(mn, ev.startTimeSeconds) : mn),
    firstBeatSec
  );
  while (firstBeatSec - bestBeatSec >= 0 && firstBeatSec > earliestNoteSec + 0.14) {
    firstBeatSec -= bestBeatSec;
  }

  return {
    bpm: Math.round(bestBpm),
    bpmFloat: Number(bestBpm.toFixed(2)),
    firstBeatSec: Number(firstBeatSec.toFixed(3)),
  };
}

/**
 * Auto-detects 6/8 (compound triplet ballads like Hallelujah), 3/4 (waltz), vs 4/4
 * directly from Basic Pitch neural note onsets.
 * When 6/8 is detected from a dotted-quarter pulse (<= 92 BPM), converts tempo to FNote's quarter-note BPM (* 1.5).
 */
function detectTimeSignatureFromNotes(
  notes: BasicPitchNoteEvent[],
  bpmFloat: number,
  firstBeatSec: number,
  musicEndSec: number
): { timeSignature: TimeSignature; bpmFloat: number; bpm: number } {
  const valid = notes.filter(
    (ev) =>
      ev.startTimeSeconds >= firstBeatSec &&
      ev.startTimeSeconds <= Math.min(musicEndSec, firstBeatSec + 80) &&
      ev.amplitude >= 0.22
  );
  if (valid.length < 24) {
    return {
      timeSignature: { beats: 4, beatValue: 4 },
      bpmFloat: Number(bpmFloat.toFixed(2)),
      bpm: Math.round(bpmFloat),
    };
  }

  const beatSec = 60 / bpmFloat;

  // 1. Check for compound 6/8 triplet subdivisions (onsets landing on 1/3 & 2/3 of the beat vs 1/2)
  if (bpmFloat <= 92) {
    let dupletHit = 0;
    let tripletHit = 0;
    for (const ev of valid) {
      const rel = (ev.startTimeSeconds - firstBeatSec) / beatSec;
      const frac = ((rel % 1) + 1) % 1;
      const w = ev.amplitude * (0.65 + Math.min(0.7, ev.durationSeconds));
      if (Math.abs(frac - 0.5) <= 0.085) {
        dupletHit += w;
      }
      if (Math.abs(frac - 1 / 3) <= 0.085 || Math.abs(frac - 2 / 3) <= 0.085) {
        // Normalize 2 triplet windows against 1 duplet window
        tripletHit += w * 0.56;
      }
    }
    if (tripletHit > dupletHit * 1.28 && tripletHit >= 6) {
      const quarterBpm = Math.min(180, bpmFloat * 1.5);
      return {
        timeSignature: { beats: 6, beatValue: 8 },
        bpmFloat: Number(quarterBpm.toFixed(2)),
        bpm: Math.round(quarterBpm),
      };
    }
  }

  // 2. Check bar-accent grouping for 3/4 waltz vs 4/4
  const maxBeats = Math.min(96, Math.floor((Math.min(musicEndSec, firstBeatSec + 80) - firstBeatSec) / beatSec));
  if (maxBeats >= 16) {
    const beatAccent = new Float32Array(maxBeats);
    for (const ev of valid) {
      const bIdx = Math.round((ev.startTimeSeconds - firstBeatSec) / beatSec);
      const dist = Math.abs((ev.startTimeSeconds - firstBeatSec) / beatSec - bIdx);
      if (bIdx >= 0 && bIdx < maxBeats && dist <= 0.18) {
        // Weight low bass roots & strong attacks higher for downbeat detection
        const bassW = ev.pitchMidi <= 56 ? 1.6 : 0.85;
        beatAccent[bIdx] += ev.amplitude * bassW;
      }
    }
    let total = 0;
    for (let b = 0; b < maxBeats; b++) total += beatAccent[b];
    const mean = total / maxBeats;
    if (mean > 1e-5) {
      let best3 = 0;
      for (let p = 0; p < 3; p++) {
        let s = 0;
        let c = 0;
        for (let b = p; b < maxBeats; b += 3) {
          s += beatAccent[b];
          c++;
        }
        if (c > 0) best3 = Math.max(best3, s / c / mean);
      }
      let best4 = 0;
      for (let p = 0; p < 4; p++) {
        let s = 0;
        let c = 0;
        for (let b = p; b < maxBeats; b += 4) {
          s += beatAccent[b];
          c++;
        }
        if (c > 0) best4 = Math.max(best4, s / c / mean);
      }
      if (best3 > best4 * 1.18 && best3 >= 1.15) {
        return {
          timeSignature: { beats: 3, beatValue: 4 },
          bpmFloat: Number(bpmFloat.toFixed(2)),
          bpm: Math.round(bpmFloat),
        };
      }
    }
  }

  return {
    timeSignature: { beats: 4, beatValue: 4 },
    bpmFloat: Number(bpmFloat.toFixed(2)),
    bpm: Math.round(bpmFloat),
  };
}

function detectMusicEndSec(
  frames: AnalysisFrame[],
  frameDt: number,
  medianRms: number,
  analyzedDurationSec: number
): number {
  const n = frames.length;
  if (n < 100 || analyzedDurationSec < 30) return analyzedDurationSec;

  const startSearch = Math.floor(n * 0.65);
  const quietThresh = Math.max(0.0018, medianRms * 0.14);
  const minGapFrames = Math.round(0.9 / frameDt);

  let gapStart = -1;
  let gapLen = 0;
  const longSilenceFrames = Math.round(2.5 / frameDt);
  for (let i = startSearch; i < n; i++) {
    if (frames[i].totalRms < quietThresh) {
      if (gapStart < 0) gapStart = i;
      gapLen++;
    } else {
      if (gapLen >= minGapFrames && gapStart > startSearch) {
        let tonSum = 0;
        let windHits = 0;
        let cnt = 0;
        for (let k = i; k < n; k++) {
          if (frames[k].totalRms >= quietThresh) {
            tonSum += frames[k].tonality;
            if (frames[k].windConfidence >= 0.4) windHits++;
            cnt++;
          }
        }
        const avgTon = cnt > 0 ? tonSum / cnt : 0;
        if (
          (gapLen >= longSilenceFrames && cnt <= 25) ||
          (cnt > 20 && avgTon < 0.34 && windHits < cnt * 0.08)
        ) {
          return Number((gapStart * frameDt).toFixed(2));
        }
      }
      gapStart = -1;
      gapLen = 0;
    }
  }

  return analyzedDurationSec;
}

function detectMusicalSections(
  frames: AnalysisFrame[],
  frameDt: number,
  musicEndSec: number,
  isWindTrack: boolean
): DetectedSection[] {
  const activeFrames = frames.filter((f) => f.timeSec <= musicEndSec);
  if (activeFrames.length < 40 || musicEndSec < 12) {
    return [
      {
        id: "sec-1",
        index: 0,
        startSec: 0,
        endSec: musicEndSec,
        label: "Full Song",
        character: isWindTrack ? "wind" : "vocal",
        avgLeadMidi: null,
        hasLead: true,
      },
    ];
  }

  if (isWindTrack) {
    const winSec = 0.5;
    const winCount = Math.max(1, Math.ceil(musicEndSec / winSec));
    const winHasWind = new Uint8Array(winCount);

    for (let w = 0; w < winCount; w++) {
      const f0 = Math.floor((w * winSec) / frameDt);
      const f1 = Math.min(activeFrames.length, Math.ceil(((w + 1) * winSec) / frameDt));
      let windFrames = 0;
      let cnt = 0;
      for (let fi = f0; fi < f1; fi++) {
        cnt++;
        if (activeFrames[fi].windConfidence >= 0.38) windFrames++;
      }
      winHasWind[w] = cnt > 0 && windFrames / cnt >= 0.3 ? 1 : 0;
    }

    // Filter isolated short piano/guitar bell blips BEFORE bridging gaps so they don't chain into real wind entries
    for (let w = 0; w < winCount; ) {
      if (winHasWind[w] === 1) {
        const runStart = w;
        while (w < winCount && winHasWind[w] === 1) w++;
        const runEnd = w;
        const runLen = runEnd - runStart;
        if (runLen <= 3) {
          const f0 = Math.floor((runStart * winSec) / frameDt);
          const f1 = Math.min(activeFrames.length, Math.ceil((runEnd * winSec) / frameDt));
          const frameCount = Math.max(0, f1 - f0);
          let windConfSum = 0;
          let earlyMax = 0;
          let lateSum = 0;
          let lateCnt = 0;
          const split = f0 + Math.max(2, Math.floor(frameCount * 0.35));
          for (let fi = f0; fi < f1; fi++) {
            windConfSum += activeFrames[fi].windConfidence;
            if (fi < split) {
              if (activeFrames[fi].upperRms > earlyMax) earlyMax = activeFrames[fi].upperRms;
            } else {
              lateSum += activeFrames[fi].upperRms;
              lateCnt++;
            }
          }
          const avgWindConf = frameCount > 0 ? windConfSum / frameCount : 0;
          const lateAvg = lateCnt > 0 ? lateSum / lateCnt : 0;
          const isDecayingBell = earlyMax > 1e-5 && lateAvg / earlyMax < 0.56;
          let zerosBefore = 0;
          for (let k = runStart - 1; k >= 0 && winHasWind[k] === 0; k--) zerosBefore++;
          let zerosAfter = 0;
          for (let k = runEnd; k < winCount && winHasWind[k] === 0; k++) zerosAfter++;
          const isIsolatedPostIntroBlip = zerosBefore >= 6 && zerosAfter >= 1;
          if (
            (runLen <= 2 && avgWindConf < 0.62) ||
            (runLen <= 3 && isDecayingBell) ||
            isIsolatedPostIntroBlip
          ) {
            for (let k = runStart; k < runEnd; k++) winHasWind[k] = 0;
          }
        }
      } else {
        w++;
      }
    }

    for (let w = 1; w < winCount - 1; w++) {
      if (winHasWind[w] === 0) {
        let gap = 0;
        while (w + gap < winCount && winHasWind[w + gap] === 0) gap++;
        if (gap <= 6 && w > 0 && w + gap < winCount && winHasWind[w - 1] === 1 && winHasWind[w + gap] === 1) {
          for (let g = 0; g < gap; g++) winHasWind[w + g] = 1;
        }
        w += Math.max(0, gap - 1);
      }
    }

    const runs: Array<{ startW: number; endW: number; isWind: boolean }> = [];
    let curStart = 0;
    let curVal = winHasWind[0];
    for (let w = 1; w < winCount; w++) {
      if (winHasWind[w] !== curVal) {
        runs.push({ startW: curStart, endW: w, isWind: curVal === 1 });
        curStart = w;
        curVal = winHasWind[w];
      }
    }
    runs.push({ startW: curStart, endW: winCount, isWind: curVal === 1 });

    const merged: typeof runs = [];
    for (const r of runs) {
      const minSec = r.isWind ? 5.5 : 4.0;
      if (
        merged.length > 0 &&
        ((r.endW - r.startW) * winSec < minSec || merged[merged.length - 1].isWind === r.isWind)
      ) {
        merged[merged.length - 1].endW = r.endW;
      } else {
        merged.push({ ...r });
      }
    }
    if (merged.length >= 2 && merged[0].isWind && (merged[0].endW - merged[0].startW) * winSec < 5.5) {
      merged[1].startW = merged[0].startW;
      merged.shift();
    }

    let leadIdx = 0;
    return merged.map((r, i) => {
      const startSec = Number((r.startW * winSec).toFixed(1));
      const endSec = Number(Math.min(musicEndSec, r.endW * winSec).toFixed(1));
      if (!r.isWind) {
        const lbl =
          i === 0
            ? "Intro (Backing)"
            : i === merged.length - 1
            ? "Outro (Backing)"
            : "Interlude (Backing)";
        return {
          id: `sec-${i + 1}`,
          index: i,
          startSec,
          endSec,
          label: lbl,
          character: "backing",
          avgLeadMidi: null,
          hasLead: false,
        };
      }
      leadIdx++;
      return {
        id: `sec-${i + 1}`,
        index: i,
        startSec,
        endSec,
        label: merged.filter((x) => x.isWind).length > 1 ? `Ocarina/Wind Part ${leadIdx}` : "Ocarina / Wind Lead",
        character: "wind",
        avgLeadMidi: 76,
        hasLead: true,
      };
    });
  }

  const winSec = 0.5;
  const winCount = Math.max(1, Math.floor(musicEndSec / winSec));
  const feats: Array<number[]> = [];

  for (let w = 0; w < winCount; w++) {
    const f0 = Math.floor((w * winSec) / frameDt);
    const f1 = Math.min(activeFrames.length, Math.ceil(((w + 1) * winSec) / frameDt));
    let midiSum = 0;
    let midiCnt = 0;
    let upperRatioSum = 0;
    let fluxRatioSum = 0;
    let puritySum = 0;
    let windSum = 0;
    let rmsSum = 0;
    let cnt = 0;

    for (let fi = f0; fi < f1; fi++) {
      const fr = activeFrames[fi];
      cnt++;
      rmsSum += fr.totalRms;
      upperRatioSum += fr.upperRms / (fr.upperRms + fr.lowRms + 1e-5);
      fluxRatioSum += fr.onsetFlux / (fr.totalRms * 40 + 0.3);
      windSum += fr.windConfidence;
      const topV = fr.voices.find((v) => v.midi >= 50) ?? fr.voices[0];
      if (topV) {
        midiSum += topV.midi;
        puritySum += topV.fundamentalPurity;
        midiCnt++;
      }
    }

    const avgMidi = midiCnt > 0 ? midiSum / midiCnt : 60;
    feats.push([
      (avgMidi - 48) / 48,
      cnt > 0 ? upperRatioSum / cnt : 0.5,
      Math.min(1, cnt > 0 ? fluxRatioSum / cnt / 3.5 : 0.3),
      midiCnt > 0 ? puritySum / midiCnt : 0.5,
      cnt > 0 ? windSum / cnt : 0,
      cnt > 0 ? Math.min(1, rmsSum / cnt / 0.12) : 0,
    ]);
  }

  const rad = 10;
  const novelty = new Float32Array(winCount);
  for (let w = rad; w < winCount - rad; w++) {
    const meanA = [0, 0, 0, 0, 0, 0];
    const meanB = [0, 0, 0, 0, 0, 0];
    for (let d = 1; d <= rad; d++) {
      for (let k = 0; k < 6; k++) {
        meanA[k] += feats[w - d][k] / rad;
        meanB[k] += feats[w + d][k] / rad;
      }
    }
    const weights = [1.5, 1.3, 1.3, 1.1, 1.4, 0.8];
    let dist = 0;
    for (let k = 0; k < 6; k++) {
      const diff = meanA[k] - meanB[k];
      dist += diff * diff * weights[k];
    }
    novelty[w] = Math.sqrt(dist);
  }

  const sortedNov = Array.from(novelty).filter((v) => v > 0).sort((a, b) => a - b);
  const threshold = Math.max(
    0.26,
    (sortedNov[Math.floor(sortedNov.length * 0.78)] ?? 0.3) * 1.05
  );

  const boundaries: number[] = [0];
  const minGapWins = Math.round(10 / winSec);
  const candidates: Array<{ w: number; val: number }> = [];
  for (let w = rad; w < winCount - rad; w++) {
    if (
      novelty[w] >= threshold &&
      novelty[w] >= novelty[w - 1] &&
      novelty[w] >= novelty[w + 1]
    ) {
      candidates.push({ w, val: novelty[w] });
    }
  }
  candidates.sort((a, b) => b.val - a.val);

  const chosenWins: number[] = [];
  for (const c of candidates) {
    if (chosenWins.length >= 7) break;
    if (
      c.w >= minGapWins &&
      winCount - c.w >= minGapWins &&
      chosenWins.every((cw) => Math.abs(cw - c.w) >= minGapWins)
    ) {
      chosenWins.push(c.w);
    }
  }
  chosenWins.sort((a, b) => a - b);
  for (const cw of chosenWins) boundaries.push(cw * winSec);
  boundaries.push(musicEndSec);

  const sections: DetectedSection[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const startSec = Number(boundaries[i].toFixed(1));
    const endSec = Number(boundaries[i + 1].toFixed(1));
    const f0 = Math.floor(startSec / frameDt);
    const f1 = Math.min(activeFrames.length, Math.ceil(endSec / frameDt));

    const leadMidis: number[] = [];
    let windAvg = 0;
    let fluxSum = 0;
    let rmsSum = 0;
    let puritySum = 0;
    let upperSum = 0;
    let lowSum = 0;
    let cnt = 0;

    for (let fi = f0; fi < f1; fi++) {
      const fr = activeFrames[fi];
      cnt++;
      windAvg += fr.windConfidence;
      fluxSum += fr.onsetFlux;
      rmsSum += fr.totalRms;
      upperSum += fr.upperRms;
      lowSum += fr.lowRms;
      const top = fr.voices.find((v) => v.midi >= 52);
      if (top) {
        leadMidis.push(top.midi);
        puritySum += top.fundamentalPurity;
      }
    }

    leadMidis.sort((a, b) => a - b);
    const medMidi = leadMidis.length > 0 ? leadMidis[Math.floor(leadMidis.length * 0.5)] : null;
    const avgPurity = leadMidis.length > 0 ? puritySum / leadMidis.length : 0.4;
    const avgWind = cnt > 0 ? windAvg / cnt : 0;
    const avgFluxNorm = cnt > 0 ? fluxSum / cnt / ((rmsSum / cnt) * 35 + 0.25) : 0.4;
    const upperShare = upperSum / (upperSum + lowSum + 1e-5);
    const hasLead = leadMidis.length >= Math.max(8, cnt * 0.18);

    let character: DetectedSection["character"] = "vocal";
    let label = `Part ${i + 1}`;

    if (!hasLead || upperShare < 0.26) {
      character = "backing";
      label = i === 0 ? "Intro (Backing)" : i === boundaries.length - 2 ? "Outro" : "Interlude";
    } else if (avgWind >= 0.42 || (medMidi !== null && medMidi >= 75 && avgPurity >= 0.52)) {
      character = "wind";
      label = "Flute / Wind Solo";
    } else if (avgFluxNorm >= 0.92 && i === 0) {
      character = "plucked";
      label = "Intro (Plucked)";
    } else if (avgFluxNorm < 0.62 && avgPurity < 0.52 && medMidi !== null && medMidi >= 62) {
      character = "bowed";
      label = "Solo / Strings";
    } else if (avgFluxNorm >= 0.95) {
      character = "plucked";
      label = "Plucked Section";
    } else {
      character = "vocal";
      label = "Vocal / Melody";
    }

    sections.push({
      id: `sec-${i + 1}`,
      index: i,
      startSec,
      endSec,
      label,
      character,
      avgLeadMidi: medMidi,
      hasLead,
    });
  }

  return sections;
}

function buildEnvelopeBuckets(values: number[], bucketCount: number): number[] {
  if (values.length === 0) return new Array(bucketCount).fill(0);
  const out = new Array(bucketCount).fill(0);
  let maxVal = 1e-6;
  for (let b = 0; b < bucketCount; b++) {
    const start = Math.floor((b * values.length) / bucketCount);
    const end = Math.max(start + 1, Math.floor(((b + 1) * values.length) / bucketCount));
    let sum = 0;
    for (let i = start; i < end && i < values.length; i++) sum += values[i];
    const avg = sum / Math.max(1, end - start);
    out[b] = avg;
    if (avg > maxVal) maxVal = avg;
  }
  return out.map((v) => Math.min(1, v / maxVal));
}

export async function analyzeAudioPcm(params: {
  left: Float32Array;
  right?: Float32Array | null;
  sampleRate: number;
  fileName: string;
  maxDurationSec?: number;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<AudioAnalysisData> {
  const {
    left,
    right,
    sampleRate,
    fileName,
    maxDurationSec = 260,
    onProgress,
  } = params;

  onProgress?.(4, "Preparing audio buffer...");

  const origDurationSec = left.length / Math.max(1, sampleRate);
  const leftDs = downsampleToTarget(left, sampleRate, maxDurationSec);
  const rightDs = right ? downsampleToTarget(right, sampleRate, maxDurationSec) : null;

  const numSamples = leftDs.length;
  const mid = new Float32Array(numSamples);
  let side: Float32Array | null = null;
  let isStereoMix = false;

  if (rightDs && rightDs.length === numSamples) {
    let midSq = 0;
    let sideSq = 0;
    const tempSide = new Float32Array(numSamples);
    for (let i = 0; i < numSamples; i++) {
      const m = 0.5 * (leftDs[i] + rightDs[i]);
      const s = 0.5 * (leftDs[i] - rightDs[i]);
      mid[i] = m;
      tempSide[i] = s;
      midSq += m * m;
      sideSq += s * s;
    }
    const sideRatio = Math.sqrt(sideSq / (midSq + 1e-10));
    if (sideRatio > 0.08) {
      isStereoMix = true;
      side = tempSide;
    }
  } else {
    mid.set(leftDs);
  }

  onProgress?.(10, "Analyzing Ocarina/Wind lead & Multi-F0 harmony...");

  const halfN = FFT_SIZE >> 1;
  const binHz = TARGET_SR / FFT_SIZE; // ~5.383 Hz/bin
  const frameDt = HOP_SIZE / TARGET_SR; // ~0.02322 s
  const totalFrames = Math.max(1, Math.floor((numSamples - FFT_SIZE) / HOP_SIZE) + 1);

  const bin65 = Math.max(1, Math.floor(65 / binHz));
  const bin80 = Math.max(1, Math.floor(80 / binHz));
  const bin220 = Math.floor(220 / binHz);
  const bin920 = Math.min(halfN, Math.ceil(920 / binHz));
  const bin3200 = Math.min(halfN, Math.ceil(3200 / binHz));
  const bin4800 = Math.min(halfN, Math.ceil(4800 / binHz));
  const binMaxSpec = Math.min(halfN, Math.ceil(6400 / binHz));

  const midiHarmBins: Array<Array<{ lo: number; hi: number; w: number }>> = [];
  for (let m = MIN_MIDI; m <= MAX_MIDI; m++) {
    const f0 = midiToHz(m);
    const harms: Array<{ lo: number; hi: number; w: number }> = [];
    for (let h = 1; h <= 6; h++) {
      const fh = f0 * h;
      if (fh > 6200) break;
      const tol = Math.max(binHz * 0.85, fh * 0.023);
      const lo = Math.max(1, Math.floor((fh - tol) / binHz));
      const hi = Math.min(binMaxSpec, Math.ceil((fh + tol) / binHz));
      const w = (f0 + 52) / (h * f0 + 320);
      harms.push({ lo, hi, w });
    }
    midiHarmBins.push(harms);
  }

  const windBinInfo: Array<{
    midi: number;
    h1Lo: number;
    h1Hi: number;
    h2Lo: number;
    h2Hi: number;
    h3Lo: number;
    h3Hi: number;
    sub2Lo: number;
    sub2Hi: number;
    sub3Lo: number;
    sub3Hi: number;
    sub4Lo: number;
    sub4Hi: number;
  }> = [];
  for (let m = WIND_MIN_MIDI; m <= WIND_MAX_MIDI; m++) {
    const f0 = midiToHz(m);
    const win = (hz: number, pct = 0.024) => {
      const tol = Math.max(binHz * 0.9, hz * pct);
      return [
        Math.max(1, Math.floor((hz - tol) / binHz)),
        Math.min(binMaxSpec, Math.ceil((hz + tol) / binHz)),
      ];
    };
    const [h1Lo, h1Hi] = win(f0, 0.024);
    const [h2Lo, h2Hi] = f0 * 2 <= 6200 ? win(f0 * 2, 0.026) : [0, 0];
    const [h3Lo, h3Hi] = f0 * 3 <= 6200 ? win(f0 * 3, 0.026) : [0, 0];
    const [sub2Lo, sub2Hi] = win(f0 / 2, 0.028);
    const [sub3Lo, sub3Hi] = f0 / 3 >= 65 ? win(f0 / 3, 0.028) : [0, 0];
    const [sub4Lo, sub4Hi] = f0 / 4 >= 65 ? win(f0 / 4, 0.028) : [0, 0];
    windBinInfo.push({
      midi: m,
      h1Lo,
      h1Hi,
      h2Lo,
      h2Hi,
      h3Lo,
      h3Hi,
      sub2Lo,
      sub2Hi,
      sub3Lo,
      sub3Hi,
      sub4Lo,
      sub4Hi,
    });
  }

  const binPc = new Int8Array(bin920 + 1).fill(-1);
  const binChromaWt = new Float32Array(bin920 + 1);
  for (let k = bin65; k <= bin920; k++) {
    const hz = k * binHz;
    const mf = hzToMidi(hz);
    const nearest = Math.round(mf);
    const dist = Math.abs(mf - nearest);
    if (dist <= 0.42) {
      binPc[k] = ((nearest % 12) + 12) % 12;
      const bw = hz < 110 ? 0.85 : hz <= 550 ? 1.0 : 0.62;
      binChromaWt[k] = bw * (1 - dist * 0.85);
    }
  }

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const midMag = new Float32Array(halfN + 1);
  const sideMag = new Float32Array(halfN + 1);
  const mixMag = new Float32Array(binMaxSpec + 1);
  const centerRatioArr = new Float32Array(binMaxSpec + 1);
  const peakMag = new Float32Array(binMaxSpec + 1);
  const residMag = new Float32Array(binMaxSpec + 1);
  const backChromaMag = new Float32Array(bin920 + 1);
  const prefixMag = new Float32Array(binMaxSpec + 2);
  const prevLogMag = new Float32Array(bin4800 + 1);
  const prevChroma = new Float32Array(12);

  const frames: AnalysisFrame[] = new Array(totalFrames);
  const windEnvArr: number[] = new Array(totalFrames);
  const upperRmsArr: number[] = new Array(totalFrames);
  const lowRmsArr: number[] = new Array(totalFrames);
  const globalPitchHist = new Float32Array(12);
  const rawMidiScores = new Float32Array(NUM_MIDI);
  const rawOddIntegrity = new Float32Array(NUM_MIDI);

  let strumFluxSum = 0;
  let activeFrameCount = 0;

  for (let fi = 0; fi < totalFrames; fi++) {
    const offset = fi * HOP_SIZE;
    computeWindowedMagnitude(mid, offset, re, im, midMag);
    if (isStereoMix && side) {
      computeWindowedMagnitude(side, offset, re, im, sideMag);
    }

    let upperE = 0;
    let lowE = 0;
    let onsetFlux = 0;
    let maxSpecBin = 0;
    let specSum = 0;

    for (let k = 0; k <= binMaxSpec; k++) {
      const mVal = midMag[k];
      const sVal = isStereoMix ? sideMag[k] : 0;
      const tot = isStereoMix ? Math.hypot(mVal, sVal) : mVal;
      mixMag[k] = tot;
      centerRatioArr[k] = isStereoMix ? (mVal * mVal) / (mVal * mVal + sVal * sVal + 1e-10) : 1;

      if (k >= bin220 && k <= bin3200) {
        upperE += tot * tot;
        specSum += tot;
        if (tot > maxSpecBin) maxSpecBin = tot;
      }
      if (k >= bin65 && k <= bin920) lowE += tot * tot;

      if (k >= bin80 && k <= bin4800) {
        const logM = Math.log1p(tot * 140);
        const diff = logM - prevLogMag[k];
        if (diff > 0) onsetFlux += diff;
        prevLogMag[k] = logM;
      }
    }

    const upperRms = Math.sqrt(upperE);
    const lowRms = Math.sqrt(lowE);
    const totalRms = Math.hypot(upperRms, lowRms);
    upperRmsArr[fi] = upperRms;
    lowRmsArr[fi] = lowRms;

    const meanUpperBin = specSum / Math.max(1, bin3200 - bin220 + 1);
    const tonality = meanUpperBin > 1e-7 ? Math.min(1, maxSpecBin / (meanUpperBin * 18)) : 0;

    if (totalRms > 0.004) {
      activeFrameCount++;
      strumFluxSum += onsetFlux;
    }

    prefixMag[0] = 0;
    for (let k = 0; k <= binMaxSpec; k++) {
      prefixMag[k + 1] = prefixMag[k] + mixMag[k];
    }
    const floorRad = 10;
    for (let k = 0; k <= binMaxSpec; k++) {
      const a = Math.max(0, k - floorRad);
      const b = Math.min(binMaxSpec, k + floorRad);
      const avg = (prefixMag[b + 1] - prefixMag[a]) / (b - a + 1);
      peakMag[k] = Math.max(0, mixMag[k] - avg * 0.85);
      residMag[k] = peakMag[k];
    }

    // PASS A: DEDICATED UN-PEELED PURE-TONE WIND / OCARINA DETECTOR (MIDI 60..96)
    const windCandidates: WindCandidate[] = [];
    let bestWindScore = 0;
    let windScoreSum = 0;
    let bestWindPurity = 0;
    let bestWindPeak = 0;
    let bestWindBin = 0;
    let bestWindMidi = -1;

    if (upperRms > 0.0015) {
      let top1: WindCandidate | null = null;
      let top2: WindCandidate | null = null;

      for (let wi = 0; wi < windBinInfo.length; wi++) {
        const info = windBinInfo[wi];
        let h1 = 0;
        let h1Bin = info.h1Lo;
        for (let k = info.h1Lo; k <= info.h1Hi; k++) {
          if (peakMag[k] > h1) {
            h1 = peakMag[k];
            h1Bin = k;
          }
        }
        if (h1 <= 1e-5) continue;

        let h2 = 0;
        if (info.h2Hi > 0) {
          for (let k = info.h2Lo; k <= info.h2Hi; k++) if (peakMag[k] > h2) h2 = peakMag[k];
        }
        let h3 = 0;
        if (info.h3Hi > 0) {
          for (let k = info.h3Lo; k <= info.h3Hi; k++) if (peakMag[k] > h3) h3 = peakMag[k];
        }
        let sub2 = 0;
        for (let k = info.sub2Lo; k <= info.sub2Hi; k++) if (peakMag[k] > sub2) sub2 = peakMag[k];
        let sub3 = 0;
        if (info.sub3Hi > 0) {
          for (let k = info.sub3Lo; k <= info.sub3Hi; k++) if (peakMag[k] > sub3) sub3 = peakMag[k];
        }
        let sub4 = 0;
        if (info.sub4Hi > 0) {
          for (let k = info.sub4Lo; k <= info.sub4Hi; k++) if (peakMag[k] > sub4) sub4 = peakMag[k];
        }

        const concentration = h1 / (upperRms + 1e-6);
        if (concentration < 0.34 || h1 < maxSpecBin * 0.42) continue;

        const purity = h1 / (h1 + h2 * 1.15 + h3 * 1.45 + 1e-6);
        const maxSub = Math.max(sub2, sub3 * 0.9, sub4 * 0.78);
        if (h1 < maxSub * 1.12) continue;

        const overtoneFloor = sub2 * 0.55 + sub3 * 0.35 + sub4 * 0.2;
        const excess = Math.max(0, h1 - overtoneFloor);
        const excessRatio = excess / (h1 + 1e-6);

        if (purity < 0.58 || excessRatio < 0.3) continue;

        const purityWeight = Math.pow(purity, 1.9);
        const regBoost = info.midi >= 67 && info.midi <= 92 ? 1.15 : 0.85;
        const wScore = excess * purityWeight * regBoost * Math.min(1.4, concentration * 1.6);
        windScoreSum += wScore;

        let refHz = h1Bin * binHz;
        if (h1Bin > 1 && h1Bin < binMaxSpec) {
          const a = peakMag[h1Bin - 1];
          const b = peakMag[h1Bin];
          const c = peakMag[h1Bin + 1];
          const den = a - 2 * b + c;
          if (Math.abs(den) > 1e-9) {
            refHz = (h1Bin + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den))) * binHz;
          }
        }
        const mf = Math.abs(hzToMidi(refHz) - info.midi) <= 0.6 ? hzToMidi(refHz) : info.midi;

        const cand: WindCandidate = {
          midi: info.midi,
          midiFloat: mf,
          score: wScore,
          purity,
          excessRatio,
        };

        if (!top1 || wScore > top1.score) {
          top2 = top1;
          top1 = cand;
          bestWindScore = wScore;
          bestWindPurity = purity;
          bestWindPeak = h1;
          bestWindBin = h1Bin;
          bestWindMidi = info.midi;
        } else if (!top2 || wScore > top2.score) {
          top2 = cand;
        }
      }

      if (top1) {
        windCandidates.push(top1);
        if (top2 && top2.score > top1.score * 0.45) windCandidates.push(top2);
      }
    }

    const windMean = windScoreSum / Math.max(1, windBinInfo.length);
    const windP2M = windMean > 1e-8 ? bestWindScore / windMean : 0;
    const peakConcentration = bestWindPeak / (upperRms + 1e-5);
    const windConfidence =
      bestWindMidi >= 0 && peakConcentration >= 0.36
        ? Math.max(
            0,
            Math.min(
              1,
              Math.min(1, (windP2M - 2.0) / 7.0) *
                Math.min(1, (peakConcentration - 0.3) / 0.38) *
                Math.min(1, (bestWindPurity - 0.54) / 0.34)
            )
          )
        : 0;
    windEnvArr[fi] = bestWindPeak * windConfidence;

    for (let k = bin65; k <= bin920; k++) backChromaMag[k] = mixMag[k];
    if (bestWindMidi >= 0 && windConfidence >= 0.32 && bestWindBin <= bin920) {
      const fW = midiToHz(bestWindMidi);
      for (let h = 1; h <= 2; h++) {
        const fh = fW * h;
        if (fh > bin920 * binHz) break;
        const lo = Math.max(bin65, Math.floor((fh * 0.96) / binHz));
        const hi = Math.min(bin920, Math.ceil((fh * 1.04) / binHz));
        const atten = Math.max(0.08, 1 - windConfidence * 0.9);
        for (let k = lo; k <= hi; k++) backChromaMag[k] *= atten;
      }
    }

    const backingChroma = new Float32Array(12);
    for (let k = bin65; k <= bin920; k++) {
      const pc = binPc[k];
      if (pc >= 0) {
        backingChroma[pc] += Math.pow(backChromaMag[k], 1.35) * binChromaWt[k];
      }
    }

    let cNorm = 0;
    for (let pc = 0; pc < 12; pc++) cNorm += backingChroma[pc] * backingChroma[pc];
    cNorm = Math.sqrt(cNorm) + 1e-6;
    let chromaFlux = 0;
    for (let pc = 0; pc < 12; pc++) {
      const nc = backingChroma[pc] / cNorm;
      const d = nc - prevChroma[pc];
      if (d > 0) chromaFlux += d;
      prevChroma[pc] = nc;
    }

    // Compute compact per-MIDI fundamental purity (MIDI 48..96) BEFORE peeling
    // Used by the Basic Pitch hybrid lead/backing classifier to distinguish pure-tone Ocarina/Flute from rich-harmonic Guitar/Guzheng
    const midiPurity = new Uint8Array(LEAD_NUM_STATES);
    if (upperRms > 0.0012) {
      for (let m = LEAD_MIN_MIDI; m <= LEAD_MAX_MIDI; m++) {
        const harms = midiHarmBins[m - MIN_MIDI];
        let h1 = 0;
        let h2 = 0;
        let h3 = 0;
        if (harms[0]) {
          for (let k = harms[0].lo; k <= harms[0].hi; k++) if (peakMag[k] > h1) h1 = peakMag[k];
        }
        if (h1 > 1e-5) {
          if (harms[1]) {
            for (let k = harms[1].lo; k <= harms[1].hi; k++) if (peakMag[k] > h2) h2 = peakMag[k];
          }
          if (harms[2]) {
            for (let k = harms[2].lo; k <= harms[2].hi; k++) if (peakMag[k] > h3) h3 = peakMag[k];
          }
          const pur = h1 / (h1 + h2 * 1.15 + h3 * 1.4 + 1e-6);
          midiPurity[m - LEAD_MIN_MIDI] = Math.max(0, Math.min(255, Math.round(pur * 255)));
        }
      }
    }

    // PASS B: ITERATIVE MULTI-F0 SPECTRAL PEELING
    const voices: DetectedVoice[] = [];
    let firstPassScore = 0;

    if (bestWindMidi >= 0 && windConfidence >= 0.36 && windCandidates[0]) {
      const wc = windCandidates[0];
      voices.push({
        midi: wc.midi,
        midiFloat: wc.midiFloat,
        strength: bestWindPeak * 1.45,
        harmonicity: Math.max(0.6, windConfidence),
        centerness: centerRatioArr[Math.min(binMaxSpec, bestWindBin)] ?? 0.85,
        fundamentalPurity: wc.purity,
      });
      globalPitchHist[((wc.midi % 12) + 12) % 12] += bestWindPeak * 1.4;

      const fW = midiToHz(wc.midiFloat);
      for (let h = 1; h <= 2; h++) {
        const fh = fW * h;
        if (fh > 6200) break;
        const tol = Math.max(binHz * 1.0, fh * 0.028);
        const lo = Math.max(1, Math.floor((fh - tol) / binHz));
        const hi = Math.min(binMaxSpec, Math.ceil((fh + tol) / binHz));
        for (let k = lo; k <= hi; k++) residMag[k] *= 0.1;
      }
    }

    const remainingPasses = 3 - voices.length;
    if (totalRms > 0.0012 && remainingPasses > 0) {
      for (let pass = 0; pass < remainingPasses; pass++) {
        let scoreSum = 0;
        for (let idx = 0; idx < NUM_MIDI; idx++) {
          const harms = midiHarmBins[idx];
          let h1 = 0;
          let h2 = 0;
          let h3 = 0;
          let h4 = 0;
          let maxH = 0;
          let sum = 0;
          let wSum = 0;

          for (let h = 0; h < harms.length; h++) {
            const { lo, hi, w } = harms[h];
            let p = 0;
            for (let k = lo; k <= hi; k++) {
              if (residMag[k] > p) p = residMag[k];
            }
            if (h === 0) h1 = p;
            else if (h === 1) h2 = p;
            else if (h === 2) h3 = p;
            else if (h === 3) h4 = p;
            if (p > maxH) maxH = p;
            sum += p * w;
            wSum += w;
          }

          let score = wSum > 0 ? sum / Math.pow(wSum, 0.45) : 0;
          const oddSum = h1 + h3;
          const evenSum = h2 + h4 + 1e-8;
          rawOddIntegrity[idx] = h1 > maxH * 0.14 ? oddSum / (oddSum + evenSum) : 0;

          if (h1 < maxH * 0.11 && oddSum < evenSum * 0.24) {
            score *= 0.18;
          } else if (h1 > maxH * 0.32 && h3 > maxH * 0.1) {
            score *= 1.15;
          }
          if (MIN_MIDI + idx >= 72 && h1 > 0 && h1 >= maxH * 0.72) {
            score *= 1.14;
          }

          rawMidiScores[idx] = score;
          scoreSum += score;
        }

        for (let idx = 12; idx < NUM_MIDI; idx++) {
          if (
            rawOddIntegrity[idx - 12] > 0.3 &&
            rawMidiScores[idx - 12] > rawMidiScores[idx] * 0.76
          ) {
            rawMidiScores[idx] *= 0.78;
          }
        }

        let bestIdx = -1;
        let bestScore = 0;
        for (let idx = 0; idx < NUM_MIDI; idx++) {
          if (rawMidiScores[idx] > bestScore) {
            bestScore = rawMidiScores[idx];
            bestIdx = idx;
          }
        }

        const meanScore = scoreSum / NUM_MIDI;
        const p2m = meanScore > 1e-8 ? bestScore / meanScore : 0;

        if (bestIdx < 0 || bestScore <= 1e-4 || p2m < (pass === 0 ? 2.4 : 2.9)) break;
        if (pass === 0) firstPassScore = bestScore;
        else if (bestScore < firstPassScore * 0.22) break;

        const bestMidi = MIN_MIDI + bestIdx;
        if (voices.some((v) => Math.abs(v.midi - bestMidi) <= 1)) break;

        const harms = midiHarmBins[bestIdx];
        let h1Peak = 0;
        let h1Bin = harms[0].lo;
        let upperHarmSum = 0;
        for (let h = 0; h < harms.length; h++) {
          const { lo, hi } = harms[h];
          let p = 0;
          let pBin = lo;
          for (let k = lo; k <= hi; k++) {
            if (residMag[k] > p) {
              p = residMag[k];
              pBin = k;
            }
          }
          if (h === 0) {
            h1Peak = p;
            h1Bin = pBin;
          } else {
            upperHarmSum += p;
          }
        }

        let refinedHz = h1Bin * binHz;
        if (h1Bin > 1 && h1Bin < binMaxSpec && h1Peak > 0) {
          const a = residMag[h1Bin - 1];
          const b = residMag[h1Bin];
          const c = residMag[h1Bin + 1];
          const den = a - 2 * b + c;
          if (Math.abs(den) > 1e-9) {
            refinedHz = (h1Bin + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den))) * binHz;
          }
        }
        const midiFloat =
          h1Peak > 0 && Math.abs(hzToMidi(refinedHz) - bestMidi) <= 0.6
            ? hzToMidi(refinedHz)
            : bestMidi;

        voices.push({
          midi: bestMidi,
          midiFloat,
          strength: bestScore,
          harmonicity: Math.max(0, Math.min(1, (p2m - 2.2) / 7.5)),
          centerness: centerRatioArr[Math.min(binMaxSpec, h1Bin)] ?? 0.5,
          fundamentalPurity: h1Peak / (h1Peak + upperHarmSum * 0.55 + 1e-6),
        });

        globalPitchHist[((bestMidi % 12) + 12) % 12] += bestScore * (pass === 0 ? 1.0 : 0.65);

        const fPeel = midiToHz(midiFloat);
        for (let h = 1; h <= 7; h++) {
          const fh = fPeel * h;
          if (fh > 6200) break;
          const tol = Math.max(binHz * 1.0, fh * 0.028);
          const lo = Math.max(1, Math.floor((fh - tol) / binHz));
          const hi = Math.min(binMaxSpec, Math.ceil((fh + tol) / binHz));
          for (let k = lo; k <= hi; k++) residMag[k] *= 0.14;
        }
      }
    }

    let bassMidi: number | null = null;
    let bassStrength = 0;
    for (const v of voices) {
      if (v.midi <= BASS_MAX_MIDI && (bassMidi === null || v.midi < bassMidi)) {
        bassMidi = v.midi;
        bassStrength = v.strength;
      }
    }

    frames[fi] = {
      timeSec: fi * frameDt,
      totalRms,
      upperRms,
      lowRms,
      onsetFlux,
      chromaFlux,
      windCandidates,
      windConfidence,
      voices,
      backingChroma,
      bassMidi,
      bassStrength,
      tonality,
      midiPurity,
    };

    if (fi > 0 && fi % 380 === 0) {
      onProgress?.(
        10 + Math.round((fi / totalFrames) * 72),
        "Extracting Ocarina/Wind lead & Multi-F0 backing..."
      );
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress?.(85, "Detecting tempo, key, backing instrument & sections...");

  const rmsList = frames.map((f) => f.totalRms).sort((a, b) => a - b);
  const medianRms = rmsList[Math.floor(rmsList.length * 0.5)] || 0.01;
  const upperSorted = [...upperRmsArr].sort((a, b) => a - b);
  const p85UpperRms =
    upperSorted[Math.min(upperSorted.length - 1, Math.floor(upperSorted.length * 0.85))] || 0.005;

  const analyzedDurationSec = numSamples / TARGET_SR;
  const musicEndSec = detectMusicEndSec(frames, frameDt, medianRms, analyzedDurationSec);

  const musicFrames = frames.filter((f) => f.timeSec <= musicEndSec);
  const activeMusicFrames = musicFrames.filter((f) => f.totalRms >= medianRms * 0.2);
  const windActiveFrames = activeMusicFrames.filter((f) => f.windConfidence >= 0.36);
  const windPresenceRatio =
    activeMusicFrames.length > 0 ? windActiveFrames.length / activeMusicFrames.length : 0;

  const isWindTrack = windPresenceRatio >= 0.38;
  const { bpm, bpmFloat, confidence, firstMusicSec, firstBeatSec } = estimateTempoAndBeat(
    musicFrames,
    frameDt
  );
  const keyInfo = detectGlobalKeyFromPitchClasses(globalPitchHist);
  const sections = detectMusicalSections(frames, frameDt, musicEndSec, isWindTrack);

  const avgStrumFlux = activeFrameCount > 0 ? strumFluxSum / activeFrameCount : 0;
  let detectedBackingInstrument: BackingInstrument = "piano";
  let detectedBackingStyle: BackingStyle = "ballad";

  if (isWindTrack && avgStrumFlux >= 4.2) {
    detectedBackingInstrument = "guitar";
    detectedBackingStyle = "strum";
  } else if (keyInfo.isPentatonic && avgStrumFlux < 10) {
    detectedBackingInstrument = "guzheng";
    detectedBackingStyle = "ballad";
  } else if (avgStrumFlux >= 10) {
    detectedBackingInstrument = "guitar";
    detectedBackingStyle = "strum";
  } else {
    detectedBackingInstrument = "piano";
    detectedBackingStyle = "ballad";
  }

  const recommendedLeadTarget: LeadTargetMode = isWindTrack ? "wind-ocarina" : "auto";

  onProgress?.(100, "Analysis complete!");

  return {
    fileName,
    durationSec: origDurationSec,
    analyzedDurationSec,
    sampleRate: TARGET_SR,
    isStereoMix,
    frameDt,
    frames,
    detectedBpm: bpm,
    detectedBpmFloat: bpmFloat,
    detectedTimeSignature: { beats: 4, beatValue: 4 },
    bpmConfidence: confidence,
    detectedKeyFifths: keyInfo.fifths,
    detectedKeyLabel: keyInfo.label,
    detectedMode: keyInfo.mode,
    isPentatonic: keyInfo.isPentatonic,
    recommendedLeadTarget,
    detectedBackingInstrument,
    detectedBackingStyle,
    windPresenceRatio,
    firstMusicSec,
    firstBeatSec,
    musicEndSec,
    medianRms,
    p85UpperRms,
    sections,
    leadEnvelope: buildEnvelopeBuckets(isWindTrack ? windEnvArr : upperRmsArr, 140),
    backingEnvelope: buildEnvelopeBuckets(lowRmsArr, 140),
    basicPitch: null,
    engineUsed: "dsp-fallback",
  };
}

function resampleTo16kMono(
  left: Float32Array,
  right: Float32Array | null,
  sampleRate: number,
  maxDurationSec: number
): Float32Array {
  const targetSr = 16000;
  const maxSrcSamples = Math.min(left.length, Math.ceil(maxDurationSec * sampleRate));
  const outLen = Math.max(1, Math.floor((maxSrcSamples * targetSr) / sampleRate));
  const out = new Float32Array(outLen);
  const ratio = sampleRate / targetSr;
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(maxSrcSamples, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) {
      const s = right && j < right.length ? 0.5 * (left[j] + right[j]) : left[j];
      sum += s;
    }
    out[i] = sum / (end - start);
  }
  return out;
}

export async function upgradeAnalysisWithHd(
  analysis: AudioAnalysisData,
  targetMode: "hd-fast" | "hd-studio",
  options?: {
    useGpu?: boolean;
    signal?: AbortSignal;
    onProgress?: (pct: number, stage: string) => void;
  }
): Promise<AudioAnalysisData> {
  if (!analysis.mono16k || analysis.mono16k.length === 0) {
    throw new Error("16 kHz audio buffer unavailable — please re-upload the audio file.");
  }

  let rmvpe = analysis.rmvpe ?? null;
  let yourMt3 = analysis.yourMt3 ?? null;
  const needRmvpe = !rmvpe;
  const needYmt3 = targetMode === "hd-studio" && !yourMt3;

  if (needRmvpe) {
    rmvpe = await runHdRmvpe(analysis.mono16k, {
      useGpu: options?.useGpu,
      signal: options?.signal,
      onProgress: (frac, stage) => {
        const pct = needYmt3 ? Math.round(frac * 35) : Math.round(frac * 96);
        options?.onProgress?.(pct, stage);
      },
    });
  }

  if (needYmt3) {
    yourMt3 = await runHdYourMt3(analysis.mono16k, {
      useGpu: options?.useGpu,
      signal: options?.signal,
      onProgress: (frac, stage) => {
        const base = needRmvpe ? 35 : 0;
        const pct = base + Math.round(frac * (98 - base));
        options?.onProgress?.(pct, stage);
      },
    });
  }

  options?.onProgress?.(100, targetMode === "hd-studio" ? "HD Studio complete!" : "HD Fast complete!");
  return {
    ...analysis,
    rmvpe,
    yourMt3,
    hdEngineUsed: targetMode,
    hdError: undefined,
  };
}

export async function analyzeAudioFile(
  file: File,
  options?: {
    maxDurationSec?: number;
    useBasicPitch?: boolean;
    hdMode?: HdEngineMode;
    useGpu?: boolean;
    signal?: AbortSignal;
    onProgress?: (pct: number, stage: string) => void;
  }
): Promise<AudioAnalysisData> {
  const wantBasicPitch = options?.useBasicPitch ?? true;
  const hdMode: HdEngineMode = options?.hdMode ?? "standard";
  const maxDurationSec = options?.maxDurationSec ?? 260;

  options?.onProgress?.(2, `Decoding "${file.name}"...`);
  const arrayBuffer = await file.arrayBuffer();
  if (options?.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  let left: Float32Array;
  let right: Float32Array | null;
  let sampleRate: number;
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    left = new Float32Array(audioBuffer.getChannelData(0));
    right =
      audioBuffer.numberOfChannels > 1 ? new Float32Array(audioBuffer.getChannelData(1)) : null;
    sampleRate = audioBuffer.sampleRate;
  } finally {
    try {
      await ctx.close();
    } catch {
      // ignore
    }
  }

  // Stage 1: Fast acoustic timbre, section, and stereo analysis
  const baseData = await analyzeAudioPcm({
    left,
    right,
    sampleRate,
    fileName: file.name,
    maxDurationSec,
    onProgress: (pct, stage) => {
      const mapped = wantBasicPitch ? 4 + Math.round(pct * 0.28) : pct;
      options?.onProgress?.(mapped, stage);
    },
  });

  if (!wantBasicPitch) {
    return baseData;
  }

  if (options?.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  // Stage 2: Offline Spotify Basic Pitch neural polyphonic transcription (22,050 Hz mono)
  options?.onProgress?.(34, "Loading offline Basic Pitch neural model...");

  try {
    const leftDs = downsampleToTarget(left, sampleRate, maxDurationSec);
    const rightDs = right ? downsampleToTarget(right, sampleRate, maxDurationSec) : null;
    const trimSamples = Math.min(
      leftDs.length,
      Math.max(TARGET_SR * 4, Math.ceil((baseData.musicEndSec + 1.5) * TARGET_SR))
    );
    const mono22k = new Float32Array(trimSamples);
    if (rightDs && rightDs.length >= trimSamples) {
      for (let i = 0; i < trimSamples; i++) mono22k[i] = 0.5 * (leftDs[i] + rightDs[i]);
    } else {
      mono22k.set(leftDs.subarray(0, trimSamples));
    }

    const bpRaw = await runBasicPitchInference(mono22k, {
      signal: options?.signal,
      onProgress: (frac) => {
        const pct = 36 + Math.round(frac * 54);
        options?.onProgress?.(
          pct,
          `Running offline Basic Pitch AI (${Math.round(frac * 100)}%)...`
        );
      },
    });

    options?.onProgress?.(92, "Refining key, beat grid & Lead/Backing separation...");

    // Decode baseline neural notes to refine Key Signature and sub-BPM Tempo/Beat 1
    const baselineNotes = decodeBasicPitchNotes(bpRaw, {
      onsetThreshold: 0.46,
      frameThreshold: 0.28,
      minNoteLengthFrames: 4,
      minMidi: 36,
      maxMidi: 96,
    });

    let detectedKeyFifths = baseData.detectedKeyFifths;
    let detectedKeyLabel = baseData.detectedKeyLabel;
    let detectedMode = baseData.detectedMode;
    let isPentatonic = baseData.isPentatonic;

    if (baselineNotes.length >= 12) {
      const bpPitchHist = new Float32Array(12);
      for (const ev of baselineNotes) {
        if (ev.startTimeSeconds > baseData.musicEndSec) continue;
        const pc = ((ev.pitchMidi % 12) + 12) % 12;
        bpPitchHist[pc] += ev.durationSeconds * ev.amplitude * (ev.pitchMidi >= 60 ? 1.2 : 0.85);
      }
      const refinedKey = detectGlobalKeyFromPitchClasses(bpPitchHist);
      detectedKeyFifths = refinedKey.fifths;
      detectedKeyLabel = refinedKey.label;
      detectedMode = refinedKey.mode;
      isPentatonic = refinedKey.isPentatonic;
    }

    const refinedTempo = refineTempoWithNeuralNotes(
      baselineNotes,
      baseData.detectedBpmFloat,
      baseData.firstMusicSec,
      baseData.musicEndSec
    );

    const detectedMeter = detectTimeSignatureFromNotes(
      baselineNotes,
      refinedTempo.bpmFloat,
      refinedTempo.firstBeatSec,
      baseData.musicEndSec
    );

    // Auto-recommend "vocal" when stepwise sustained singing notes in D3..D5 dominate over high stepwise wind/flute solos
    // (ignores wide-leap high Guzheng/Piano sparkle arpeggios above the singer!)
    let recommendedLeadTarget: LeadTargetMode = baseData.recommendedLeadTarget;
    if (recommendedLeadTarget !== "wind-ocarina" && baselineNotes.length >= 24) {
      const sustained = baselineNotes.filter(
        (ev) =>
          ev.startTimeSeconds <= baseData.musicEndSec &&
          ev.durationSeconds >= 0.18 &&
          ev.amplitude >= 0.28 &&
          ev.pitchMidi >= 50 &&
          ev.pitchMidi <= 94
      );
      let vocalStepwise = 0;
      let highStepwise = 0;
      for (let i = 0; i < sustained.length; i++) {
        const a = sustained[i];
        let hasStepNeighbor = false;
        for (let j = Math.max(0, i - 6); j < Math.min(sustained.length, i + 7); j++) {
          if (i === j) continue;
          const b = sustained[j];
          if (
            Math.abs(b.startTimeSeconds - a.startTimeSeconds) <= 1.25 &&
            Math.abs(b.pitchMidi - a.pitchMidi) <= 5
          ) {
            hasStepNeighbor = true;
            break;
          }
        }
        if (!hasStepNeighbor) continue;
        if (a.pitchMidi >= 50 && a.pitchMidi <= 74) vocalStepwise++;
        else if (a.pitchMidi >= 76) highStepwise++;
      }
      const share = vocalStepwise / Math.max(1, vocalStepwise + highStepwise);
      if (vocalStepwise >= 14 && share >= 0.7) {
        recommendedLeadTarget = "vocal";
      }
    }

    // Enrich visual leadEnvelope with Basic Pitch note activity so softer low lead notes are clearly visible
    let leadEnvelope = baseData.leadEnvelope;
    if (baselineNotes.length > 0 && baseData.frames.length > 0) {
      const envArr = new Array<number>(baseData.frames.length).fill(0);
      const isWind = baseData.recommendedLeadTarget === "wind-ocarina";
      for (const ev of baselineNotes) {
        if (ev.pitchMidi < (isWind ? 60 : 52)) continue;
        const f0 = Math.max(0, Math.floor(ev.startTimeSeconds / baseData.frameDt));
        const f1 = Math.min(baseData.frames.length - 1, Math.ceil(ev.endTimeSeconds / baseData.frameDt));
        for (let fi = f0; fi <= f1; fi++) {
          const fr = baseData.frames[fi];
          const pur =
            ev.pitchMidi >= LEAD_MIN_MIDI && ev.pitchMidi <= LEAD_MAX_MIDI
              ? fr.midiPurity[ev.pitchMidi - LEAD_MIN_MIDI] / 255
              : 0.4;
          const wt = isWind
            ? pur >= 0.44 || fr.windConfidence >= 0.3
              ? ev.amplitude * (0.45 + 0.55 * pur)
              : 0
            : ev.amplitude;
          if (wt > envArr[fi]) envArr[fi] = wt;
        }
      }
      const bpBuckets = buildEnvelopeBuckets(envArr, 140);
      leadEnvelope = baseData.leadEnvelope.map((v, idx) =>
        Math.min(1, v * 0.45 + (bpBuckets[idx] ?? 0) * 0.65)
      );
    }

    const trimSec = Math.min(maxDurationSec, baseData.musicEndSec + 1.5);
    const mono16k = resampleTo16kMono(left, right, sampleRate, trimSec);

    let result: AudioAnalysisData = {
      ...baseData,
      detectedBpm: detectedMeter.bpm,
      detectedBpmFloat: detectedMeter.bpmFloat,
      detectedTimeSignature: detectedMeter.timeSignature,
      firstBeatSec: refinedTempo.firstBeatSec,
      detectedKeyFifths,
      detectedKeyLabel,
      detectedMode,
      isPentatonic,
      recommendedLeadTarget,
      leadEnvelope,
      basicPitch: bpRaw,
      engineUsed: "basic-pitch",
      mono16k,
      rmvpe: null,
      yourMt3: null,
      hdEngineUsed: "standard",
    };

    if (hdMode === "hd-fast" || hdMode === "hd-studio") {
      try {
        result = await upgradeAnalysisWithHd(result, hdMode, {
          useGpu: options?.useGpu,
          signal: options?.signal,
          onProgress: (pct, stage) => {
            options?.onProgress?.(Math.min(99, 60 + Math.round(pct * 0.39)), stage);
          },
        });
      } catch (hdErr) {
        if (hdErr instanceof DOMException && hdErr.name === "AbortError") throw hdErr;
        console.warn("[FNote] HD ONNX upgrade failed, falling back to Basic Pitch:", hdErr);
        result = {
          ...result,
          hdEngineUsed: "standard",
          hdError: hdErr instanceof Error ? hdErr.message : String(hdErr),
        };
      }
    }

    options?.onProgress?.(100, "Neural analysis complete!");
    return result;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    console.warn("[FNote] Basic Pitch neural inference failed, falling back to DSP:", err);
    options?.onProgress?.(100, "Analysis complete (DSP fallback)");
    return {
      ...baseData,
      basicPitch: null,
      engineUsed: "dsp-fallback",
      basicPitchError: err instanceof Error ? err.message : String(err),
    };
  }
}

interface RawNoteSegment {
  startSec: number;
  endSec: number;
  midi: number;
}

function snapMidiToScale(midi: number, scalePcs: Set<number>): number {
  const pc = ((midi % 12) + 12) % 12;
  if (scalePcs.has(pc)) return midi;
  const downIn = scalePcs.has(((midi - 1) % 12 + 12) % 12);
  const upIn = scalePcs.has(((midi + 1) % 12 + 12) % 12);
  if (downIn && !upIn) return midi - 1;
  if (upIn && !downIn) return midi + 1;
  return midi - 1;
}

function decodeLeadFromMultiF0(params: {
  frames: AnalysisFrame[];
  frameDt: number;
  medianRms: number;
  p85UpperRms: number;
  keyFifths: number;
  isPentatonic: boolean;
  leadTarget: LeadTargetMode;
  leadSensitivity: number;
  snapToScale: boolean;
}): { leadSegments: RawNoteSegment[]; frameLeadMidi: Int16Array } {
  const {
    frames,
    frameDt,
    medianRms,
    p85UpperRms,
    keyFifths,
    isPentatonic,
    leadTarget,
    leadSensitivity,
    snapToScale,
  } = params;
  const n = frames.length;
  const frameLeadMidi = new Int16Array(n).fill(-1);
  if (n === 0) return { leadSegments: [], frameLeadMidi };

  const scalePcs = getMajorScalePcs(keyFifths);
  const pentPcs = getPentatonicPcs(keyFifths);

  const totalStates = LEAD_NUM_STATES + 1;
  const backptr = new Uint8Array(n * totalStates);
  let prevDp = new Float32Array(totalStates).fill(-1e9);
  let currDp = new Float32Array(totalStates).fill(-1e9);
  prevDp[REST_STATE] = 0;

  const sens = Math.max(0.15, Math.min(0.9, leadSensitivity));
  const isWindOnly = leadTarget === "wind-ocarina";

  const restBaseline = (isWindOnly ? 0.52 : 0.5) - (sens - 0.5) * 0.52;
  const rmsFloor = Math.max(0.0018, medianRms * (0.24 - (sens - 0.5) * 0.18));
  const upperRmsGate = Math.max(rmsFloor * 0.35, p85UpperRms * (0.14 - (sens - 0.5) * 0.1));
  const windConfFloor = Math.max(0.16, 0.36 - (sens - 0.5) * 0.34);

  const emitBuf = new Float32Array(totalStates);
  const fluxSorted = frames.map((f) => f.onsetFlux).sort((a, b) => a - b);
  const p80Flux = fluxSorted[Math.floor(n * 0.8)] || 0.8;
  const splitFluxThresh = Math.max(1.2, p80Flux * 1.9);

  const windPeakArr = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    windPeakArr[t] = frames[t].windCandidates[0]?.score ?? 0;
  }

  const getTargetWeight = (v: DetectedVoice, maxStrength: number, isHighest: boolean): number => {
    const m = v.midi;
    const relStr = v.strength / (maxStrength + 1e-8);
    const centerFactor = 0.88 + 0.24 * v.centerness;
    const skylineBonus = isHighest && m >= 55 && relStr >= 0.32 ? 1.24 : 1.0;

    if (leadTarget === "vocal") {
      const reg = m <= 77 ? (m < 52 ? 0.85 : 1.05) : m <= 82 ? 0.72 : 0.22;
      return relStr * reg * centerFactor * skylineBonus;
    }
    if (leadTarget === "high-lead") {
      const reg = m < 58 ? 0.25 : m < 62 ? 0.65 : 1.08;
      return relStr * reg * centerFactor * skylineBonus;
    }
    const reg = m < 52 ? 0.32 : m < 57 ? 0.72 : 1.05;
    return relStr * reg * centerFactor * skylineBonus;
  };

  for (let t = 0; t < n; t++) {
    const f = frames[t];
    emitBuf.fill(-0.24);

    let isQuiet = f.totalRms < rmsFloor || f.upperRms < upperRmsGate;
    let bestVoiceHarm = 0;

    if (isWindOnly) {
      if (!isQuiet && f.windConfidence >= windConfFloor && f.windCandidates.length > 0) {
        const topScore = f.windCandidates[0].score;
        for (const wc of f.windCandidates) {
          const idx = wc.midi - LEAD_MIN_MIDI;
          if (idx < 0 || idx >= LEAD_NUM_STATES) continue;
          const rel = wc.score / (topScore + 1e-8);
          const pc = ((wc.midi % 12) + 12) % 12;
          const scaleBonus = scalePcs.has(pc) ? 0.11 : -0.05;
          emitBuf[idx] = rel * (0.4 + 0.85 * f.windConfidence) + scaleBonus;
        }
        bestVoiceHarm = f.windConfidence;
      } else {
        isQuiet = true;
      }
    } else {
      const eligible = f.voices.filter((v) => v.midi >= LEAD_MIN_MIDI && v.midi <= LEAD_MAX_MIDI);
      if (!isQuiet && eligible.length > 0) {
        let maxStr = 0;
        let highestMidi = -1;
        for (const v of eligible) if (v.strength > maxStr) maxStr = v.strength;
        for (const v of eligible) {
          if (v.strength >= maxStr * 0.3 && v.midi > highestMidi) highestMidi = v.midi;
        }

        for (const v of eligible) {
          const idx = v.midi - LEAD_MIN_MIDI;
          const w = getTargetWeight(v, maxStr, v.midi === highestMidi);
          const pc = ((v.midi % 12) + 12) % 12;
          const scaleBonus = isPentatonic
            ? pentPcs.has(pc)
              ? 0.14
              : scalePcs.has(pc)
              ? 0.05
              : -0.06
            : scalePcs.has(pc)
            ? 0.1
            : -0.04;
          const score = w * (0.42 + 0.72 * v.harmonicity) + scaleBonus;
          if (score > emitBuf[idx]) {
            emitBuf[idx] = score;
            if (v.harmonicity > bestVoiceHarm) bestVoiceHarm = v.harmonicity;
          }
        }
      } else {
        isQuiet = true;
      }
    }

    emitBuf[REST_STATE] = isQuiet ? 1.18 : restBaseline + (1 - bestVoiceHarm) * 0.38;

    let bestOverallVal = -1e9;
    let bestOverallState = REST_STATE;
    for (let p = 0; p < totalStates; p++) {
      if (prevDp[p] > bestOverallVal) {
        bestOverallVal = prevDp[p];
        bestOverallState = p;
      }
    }

    const jumpScale = leadTarget === "vocal" ? 1.25 : 1.0;

    for (let s = 0; s < totalStates; s++) {
      const emit = emitBuf[s];
      let bestVal = -1e9;
      let bestPrev = REST_STATE;

      if (s === REST_STATE) {
        bestVal = prevDp[REST_STATE];
        bestPrev = REST_STATE;
        const fromPitch = bestOverallVal - 0.22;
        if (bestOverallState !== REST_STATE && fromPitch > bestVal) {
          bestVal = fromPitch;
          bestPrev = bestOverallState;
        }
      } else {
        bestVal = prevDp[REST_STATE] - (isWindOnly ? 0.3 : 0.26);
        bestPrev = REST_STATE;

        const lo = Math.max(0, s - 14);
        const hi = Math.min(LEAD_NUM_STATES - 1, s + 14);
        for (let p = lo; p <= hi; p++) {
          const diff = Math.abs(s - p);
          const pen =
            diff === 0
              ? 0
              : diff <= 5
              ? 0.08 + diff * 0.015
              : diff <= 12
              ? 0.18 + (diff - 5) * 0.025
              : 0.45 + (diff - 12) * 0.04;
          const v = prevDp[p] - pen * jumpScale;
          if (v > bestVal) {
            bestVal = v;
            bestPrev = p;
          }
        }
        if (bestOverallState !== REST_STATE && Math.abs(s - bestOverallState) > 14) {
          const v = bestOverallVal - 0.68 * jumpScale;
          if (v > bestVal) {
            bestVal = v;
            bestPrev = bestOverallState;
          }
        }
      }

      currDp[s] = bestVal + emit;
      backptr[t * totalStates + s] = bestPrev;
    }

    const tmp = prevDp;
    prevDp = currDp;
    currDp = tmp;
  }

  let curState = REST_STATE;
  let bestEnd = -1e9;
  for (let s = 0; s < totalStates; s++) {
    if (prevDp[s] > bestEnd) {
      bestEnd = prevDp[s];
      curState = s;
    }
  }
  for (let t = n - 1; t >= 0; t--) {
    frameLeadMidi[t] = curState === REST_STATE ? -1 : LEAD_MIN_MIDI + curState;
    curState = backptr[t * totalStates + curState];
  }

  const smoothed = new Int16Array(frameLeadMidi);
  for (let t = 2; t < n - 2; t++) {
    if (frameLeadMidi[t - 1] === frameLeadMidi[t + 1] && frameLeadMidi[t] !== frameLeadMidi[t - 1]) {
      smoothed[t] = frameLeadMidi[t - 1];
    } else if (
      frameLeadMidi[t - 2] === frameLeadMidi[t + 2] &&
      frameLeadMidi[t - 1] === frameLeadMidi[t - 2] &&
      frameLeadMidi[t] !== frameLeadMidi[t - 2]
    ) {
      smoothed[t] = frameLeadMidi[t - 2];
    }
  }
  frameLeadMidi.set(smoothed);

  const rawSegs: RawNoteSegment[] = [];
  let segMidi = -1;
  let segStart = 0;

  const flushSeg = (endIdx: number) => {
    if (segMidi < 0) return;
    const durSec = (endIdx - segStart) * frameDt;
    if (durSec >= 0.085) {
      const floats: number[] = [];
      for (let k = segStart; k < endIdx; k++) {
        const wMatch = frames[k].windCandidates.find((w) => w.midi === segMidi);
        if (wMatch) {
          floats.push(wMatch.midiFloat);
        } else {
          const vMatch = frames[k].voices.find((v) => v.midi === segMidi);
          if (vMatch) floats.push(vMatch.midiFloat);
        }
      }
      let finalMidi = segMidi;
      if (floats.length >= 3) {
        floats.sort((a, b) => a - b);
        finalMidi = Math.round(floats[Math.floor(floats.length * 0.5)]);
      }
      if (snapToScale) {
        finalMidi = snapMidiToScale(finalMidi, scalePcs);
      }
      rawSegs.push({
        startSec: frames[segStart].timeSec,
        endSec: frames[Math.min(n - 1, endIdx)].timeSec,
        midi: finalMidi,
      });
    }
    segMidi = -1;
  };

  for (let t = 0; t < n; t++) {
    const m = smoothed[t];
    if (m !== segMidi) {
      flushSeg(t);
      if (m >= 0) {
        segMidi = m;
        segStart = t;
      }
    } else if (m >= 0) {
      const elapsed = (t - segStart) * frameDt;
      if (isWindOnly) {
        const dip =
          t >= 2 &&
          t + 1 < n &&
          windPeakArr[t - 1] < windPeakArr[t - 2] * 0.62 &&
          windPeakArr[t] > windPeakArr[t - 1] * 1.45;
        if (elapsed >= 0.16 && dip) {
          flushSeg(t);
          segMidi = m;
          segStart = t;
        }
      } else if (
        elapsed >= 0.19 &&
        frames[t].onsetFlux >= splitFluxThresh &&
        (t === 0 || frames[t].onsetFlux >= frames[t - 1].onsetFlux) &&
        (t + 1 >= n || frames[t].onsetFlux > frames[t + 1].onsetFlux)
      ) {
        flushSeg(t);
        segMidi = m;
        segStart = t;
      }
    }
  }
  flushSeg(n);

  const cleaned: RawNoteSegment[] = [];
  for (let i = 0; i < rawSegs.length; i++) {
    const cur = rawSegs[i];
    const prev = cleaned[cleaned.length - 1];
    const next = rawSegs[i + 1];
    if (
      prev &&
      next &&
      prev.midi === next.midi &&
      cur.endSec - cur.startSec < 0.11 &&
      Math.abs(cur.midi - prev.midi) <= 2 &&
      cur.startSec - prev.endSec < 0.06
    ) {
      prev.endSec = next.endSec;
      i++;
      continue;
    }
    cleaned.push({ ...cur });
  }

  return { leadSegments: cleaned, frameLeadMidi };
}

interface ChordTemplate {
  suffix: string;
  intervals: number[];
  bias: number;
}

const CHORD_TEMPLATES: ChordTemplate[] = [
  { suffix: "", intervals: [0, 4, 7], bias: 0.09 },
  { suffix: "m", intervals: [0, 3, 7], bias: 0.09 },
  { suffix: "7", intervals: [0, 4, 7, 10], bias: -0.02 },
  { suffix: "maj7", intervals: [0, 4, 7, 11], bias: -0.025 },
  { suffix: "m7", intervals: [0, 3, 7, 10], bias: -0.01 },
  { suffix: "sus4", intervals: [0, 5, 7], bias: -0.11 },
];

const SHARP_ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

interface ChordCandidate {
  symbol: string;
  rootPc: number;
  intervals: number[];
  diatonic: boolean;
  bias: number;
}

function buildChordBank(keyFifths: number): ChordCandidate[] {
  const preferFlats = getKeySignatureInfo(keyFifths).preferFlats;
  const rootNames = preferFlats ? FLAT_ROOTS : SHARP_ROOTS;
  const scalePcs = getMajorScalePcs(keyFifths);
  const bank: ChordCandidate[] = [];
  for (let root = 0; root < 12; root++) {
    for (const tpl of CHORD_TEMPLATES) {
      const diatonic = tpl.intervals.every((iv) => scalePcs.has((root + iv) % 12));
      bank.push({
        symbol: `${rootNames[root]}${tpl.suffix}`,
        rootPc: root,
        intervals: tpl.intervals,
        diatonic,
        bias: tpl.bias,
      });
    }
  }
  return bank;
}

function scoreChordEmission(
  cand: ChordCandidate,
  chroma: Float32Array,
  chromaNorm: number,
  dominantBassPc: number,
  bassMax: number
): number {
  let dot = 0;
  let tplNormSq = 0;
  const inChord = new Uint8Array(12);
  for (let idx = 0; idx < cand.intervals.length; idx++) {
    const pc = (cand.rootPc + cand.intervals[idx]) % 12;
    inChord[pc] = 1;
    const w = idx === 0 ? 1.25 : idx === 1 ? 1.0 : idx === 2 ? 0.94 : 0.75;
    dot += chroma[pc] * w;
    tplNormSq += w * w;
  }
  let outE = 0;
  for (let pc = 0; pc < 12; pc++) {
    if (!inChord[pc]) outE += chroma[pc];
  }
  const cosine = dot / (chromaNorm * Math.sqrt(tplNormSq));
  const outPen = (outE / (chromaNorm * 3.0)) * 0.14;
  const diatonicBonus = cand.diatonic ? 0.16 : -0.05;
  const bassBonus =
    dominantBassPc === cand.rootPc && bassMax > 0.12
      ? 0.25
      : dominantBassPc >= 0 && inChord[dominantBassPc] && bassMax > 0.12
      ? 0.08
      : 0;
  const triadBonus = cand.intervals.length === 3 ? 0.05 : 0;
  return cosine - outPen + diatonicBonus + bassBonus + triadBonus + cand.bias;
}

function decodeChordProgressionHMM(
  barStats: Array<{
    hasBacking: boolean;
    chroma: Float32Array;
    bassPcVotes: Float32Array;
  }>,
  keyFifths: number
): string[] {
  const mCount = barStats.length;
  if (mCount === 0) return [];
  const bank = buildChordBank(keyFifths);
  const C = bank.length;

  const dp = new Float32Array(C).fill(0);
  const nextDp = new Float32Array(C);
  const backptr = new Int16Array(mCount * C);
  const activeBar = new Uint8Array(mCount);

  for (let mi = 0; mi < mCount; mi++) {
    const st = barStats[mi];
    let norm = 0;
    for (let i = 0; i < 12; i++) norm += st.chroma[i] * st.chroma[i];
    norm = Math.sqrt(norm);
    if (!st.hasBacking || norm < 1e-6) {
      for (let c = 0; c < C; c++) {
        nextDp[c] = dp[c];
        backptr[mi * C + c] = c;
      }
      dp.set(nextDp);
      continue;
    }

    activeBar[mi] = 1;
    let bassMax = 0;
    let domBass = -1;
    for (let i = 0; i < 12; i++) {
      if (st.bassPcVotes[i] > bassMax) {
        bassMax = st.bassPcVotes[i];
        domBass = i;
      }
    }

    let bestPrevVal = -1e9;
    let bestPrevIdx = 0;
    for (let p = 0; p < C; p++) {
      if (dp[p] > bestPrevVal) {
        bestPrevVal = dp[p];
        bestPrevIdx = p;
      }
    }

    for (let c = 0; c < C; c++) {
      const emit = scoreChordEmission(bank[c], st.chroma, norm, domBass, bassMax);
      if (mi === 0) {
        nextDp[c] = emit;
        backptr[mi * C + c] = c;
        continue;
      }

      let bestVal = dp[c];
      let bestP = c;
      const switchVal = bestPrevVal - 0.11;
      if (bestPrevIdx !== c && switchVal > bestVal) {
        bestVal = switchVal;
        bestP = bestPrevIdx;
      }
      if (bestPrevIdx !== c) {
        const rootDiff = ((bank[c].rootPc - bank[bestPrevIdx].rootPc) % 12 + 12) % 12;
        if (rootDiff === 5 || rootDiff === 7 || rootDiff === 2 || rootDiff === 10) {
          const smoothVal = bestPrevVal - 0.065;
          if (smoothVal > bestVal) {
            bestVal = smoothVal;
            bestP = bestPrevIdx;
          }
        }
      }

      nextDp[c] = bestVal + emit;
      backptr[mi * C + c] = bestP;
    }
    dp.set(nextDp);
  }

  let curC = 0;
  let bestEnd = -1e9;
  for (let c = 0; c < C; c++) {
    if (dp[c] > bestEnd) {
      bestEnd = dp[c];
      curC = c;
    }
  }
  const result = new Array<string>(mCount).fill("");
  for (let mi = mCount - 1; mi >= 0; mi--) {
    result[mi] = activeBar[mi] ? bank[curC].symbol : "";
    curC = backptr[mi * C + curC];
  }
  return result;
}

function decomposeBeatsToEvents(
  totalBeats: number,
  midi: number | null,
  isRest: boolean,
  tieFinalToNextMeasure: boolean
): NoteEvent[] {
  const ATOMIC: Array<{ beats: number; duration: NoteDuration; dotted?: boolean }> = [
    { beats: 4, duration: "whole" },
    { beats: 3, duration: "half", dotted: true },
    { beats: 2, duration: "half" },
    { beats: 1.5, duration: "quarter", dotted: true },
    { beats: 1, duration: "quarter" },
    { beats: 0.75, duration: "eighth", dotted: true },
    { beats: 0.5, duration: "eighth" },
    { beats: 0.25, duration: "sixteenth" },
  ];

  const events: NoteEvent[] = [];
  let rem = Math.round(totalBeats * 4) / 4;

  while (rem >= 0.25 - 1e-6) {
    const piece = ATOMIC.find((a) => a.beats <= rem + 1e-6) ?? ATOMIC[ATOMIC.length - 1];
    rem = Math.round((rem - piece.beats) * 4) / 4;
    const moreInSameNote = !isRest && rem >= 0.25 - 1e-6;
    events.push({
      id: createId(),
      midi: isRest ? null : midi,
      isRest,
      duration: piece.duration,
      ...(piece.dotted ? { dotted: true } : {}),
      ...(moreInSameNote || (!isRest && tieFinalToNextMeasure) ? { tied: true } : {}),
    });
  }
  return events;
}

function buildBackingNotesForMeasure(params: {
  mode: BackingTrack2Mode;
  chordStr: string;
  measureCapBeats: number;
  beatBackingPitches: Array<number[]>;
  bassMidiHalf1: number | null;
  bassMidiHalf2: number | null;
}): NoteEvent[] {
  const { mode, chordStr, measureCapBeats, beatBackingPitches, bassMidiHalf1, bassMidiHalf2 } = params;
  if (mode === "chords-only") return [];

  const chordTokens = chordStr.trim().split(/\s+/).filter(Boolean);
  const parsedList = chordTokens
    .map((tok) => parseChordSymbol(tok))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  const toBassRegister = (pc: number, detectedBass: number | null): number => {
    if (detectedBass !== null && ((detectedBass % 12) + 12) % 12 === pc) {
      return Math.max(38, Math.min(58, detectedBass));
    }
    return pc >= 9 ? 36 + pc : 48 + pc;
  };

  if (mode === "transcribed-backing") {
    const numBeats = Math.max(1, Math.round(measureCapBeats));
    const events: NoteEvent[] = [];
    for (let b = 0; b < numBeats; b++) {
      const detected = beatBackingPitches[b] ?? [];
      if (detected.length > 0) {
        const sorted = [...detected].sort((a, b2) => a - b2);
        const low = Math.max(36, Math.min(64, sorted[0]));
        const harm = sorted.slice(1, 3).filter((m) => m > low && m <= low + 19);
        events.push({
          id: createId(),
          midi: low,
          isRest: false,
          duration: "quarter",
          ...(harm.length > 0 ? { harmonyMidis: harm } : {}),
        });
      } else if (b === 0 && parsedList[0]) {
        const bass = toBassRegister(parsedList[0].bassPc, bassMidiHalf1);
        events.push({
          id: createId(),
          midi: bass,
          isRest: false,
          duration: "quarter",
        });
      } else {
        events.push({
          id: createId(),
          midi: null,
          isRest: true,
          duration: "quarter",
        });
      }
    }
    const compact: NoteEvent[] = [];
    let i = 0;
    while (i < events.length) {
      if (events[i].isRest) {
        let rCount = 1;
        while (i + rCount < events.length && events[i + rCount].isRest) rCount++;
        compact.push(...decomposeBeatsToEvents(rCount, null, true, false));
        i += rCount;
      } else {
        compact.push(events[i]);
        i++;
      }
    }
    return compact;
  }

  if (parsedList.length === 0) return [];

  if (mode === "ballad-arpeggio") {
    const totalSteps = Math.max(2, Math.round(measureCapBeats / 0.5));
    const events: NoteEvent[] = [];
    const arpOrder = [0, 2, 3, 1, 0, 2, 3, 2];
    for (let i = 0; i < totalSteps; i++) {
      const ch =
        parsedList.length > 1 && i >= Math.floor(totalSteps / 2) ? parsedList[1] : parsedList[0];
      const pool = ch.midiNotes.slice(0, 4);
      const noteMidi = pool[arpOrder[i % arpOrder.length] % pool.length] ?? ch.midiNotes[0];
      events.push({
        id: createId(),
        midi: Math.max(38, Math.min(72, noteMidi)),
        isRest: false,
        duration: "eighth",
      });
    }
    return events;
  }

  const c1 = parsedList[0];
  if (parsedList.length === 2 && measureCapBeats >= 2) {
    const halfBeats = Math.round((measureCapBeats / 2) * 4) / 4;
    const remBeats = Math.round((measureCapBeats - halfBeats) * 4) / 4;
    const c2 = parsedList[1];
    const b1 = toBassRegister(c1.bassPc, bassMidiHalf1);
    const b2 = toBassRegister(c2.bassPc, bassMidiHalf2);
    const h1 = c1.midiNotes.filter((m) => m > b1 && m <= b1 + 16).slice(0, 2);
    const h2 = c2.midiNotes.filter((m) => m > b2 && m <= b2 + 16).slice(0, 2);

    const e1 = decomposeBeatsToEvents(halfBeats, b1, false, false);
    if (e1[0] && h1.length > 0) e1[0].harmonyMidis = h1;
    const e2 = decomposeBeatsToEvents(remBeats, b2, false, false);
    if (e2[0] && h2.length > 0) e2[0].harmonyMidis = h2;
    return [...e1, ...e2];
  }

  const bassRoot = toBassRegister(c1.bassPc, bassMidiHalf1);
  const harmony = c1.midiNotes.filter((m) => m > bassRoot && m <= bassRoot + 16).slice(0, 2);
  if (measureCapBeats >= 4) {
    const secondBass =
      bassMidiHalf2 !== null && bassMidiHalf2 !== bassRoot
        ? Math.max(38, Math.min(58, bassMidiHalf2))
        : bassRoot + 7 <= 60
        ? bassRoot + 7
        : bassRoot;
    const e1 = decomposeBeatsToEvents(2, bassRoot, false, false);
    if (e1[0] && harmony.length > 0) e1[0].harmonyMidis = harmony;
    const e2 = decomposeBeatsToEvents(measureCapBeats - 2, secondBass, false, false);
    if (e2[0] && harmony.length > 0 && secondBass === bassRoot) e2[0].harmonyMidis = harmony;
    return [...e1, ...e2];
  }

  const full = decomposeBeatsToEvents(measureCapBeats, bassRoot, false, false);
  if (full[0] && harmony.length > 0) full[0].harmonyMidis = harmony;
  return full;
}

/**
 * Builds polyphonic 8th-note Track 2 backing (Guitar Intro, Guitar Interlude, Fingerpicking & Chords)
 * directly from Basic Pitch's neural backing notes pool.
 */
function buildNeuralBackingMeasureNotes(params: {
  backingNotesPool: BasicPitchNoteEvent[];
  mStart: number;
  mEnd: number;
  secPerBeat: number;
  measureCapBeats: number;
  keyFifths: number;
  snapToScale: boolean;
  backingInstrument: BackingInstrument;
  isBackingOnlyBar: boolean;
  chordStr: string;
  bassMidiHalf1: number | null;
  /** Optional per-8th-step cue melody pitch already shown on Track 1 (avoid doubling it on Track 2) */
  cueMelodyByEighth?: Int16Array | null;
}): NoteEvent[] {
  const {
    backingNotesPool,
    mStart,
    mEnd,
    secPerBeat,
    measureCapBeats,
    keyFifths,
    snapToScale,
    backingInstrument,
    isBackingOnlyBar,
    chordStr,
    bassMidiHalf1,
    cueMelodyByEighth,
  } = params;

  const stepBeats = 0.5;
  const stepSec = stepBeats * secPerBeat;
  const numSteps = Math.max(2, Math.round(measureCapBeats / stepBeats));
  const minMidi = backingInstrument === "guitar" ? 40 : 36;
  const maxMidi = isBackingOnlyBar ? 84 : backingInstrument === "guitar" ? 76 : 74;
  const minAmp = isBackingOnlyBar ? 0.21 : 0.27;
  const maxPoly = isBackingOnlyBar ? 4 : 3;
  const scalePcs = getMajorScalePcs(keyFifths);

  interface StepCluster {
    midis: number[];
    endStep: number;
  }

  const rawByStep: Array<BasicPitchNoteEvent[]> = Array.from({ length: numSteps }, () => []);
  const beat1Carry: BasicPitchNoteEvent[] = [];

  for (const bn of backingNotesPool) {
    if (bn.startTimeSeconds >= mEnd + stepSec * 0.45) break;
    if (bn.endTimeSeconds <= mStart) continue;
    if (bn.pitchMidi < minMidi || bn.pitchMidi > maxMidi || bn.amplitude < minAmp) continue;

    const relStep = Math.round((bn.startTimeSeconds - mStart) / stepSec);
    if (relStep >= 0 && relStep < numSteps) {
      // If Track 1 is already showing the top Guitar/Piano Intro cue melody at this step,
      // keep Track 2 focused on the lower bass/chord harmony so we don't double the exact same pitch!
      const cueM = cueMelodyByEighth ? cueMelodyByEighth[relStep] : -1;
      if (cueM >= 0 && Math.abs(bn.pitchMidi - cueM) <= 1) continue;
      rawByStep[relStep].push(bn);
    } else if (relStep < 0 && bn.endTimeSeconds >= mStart + stepSec * 0.45) {
      const cueM0 = cueMelodyByEighth ? cueMelodyByEighth[0] : -1;
      if (cueM0 >= 0 && Math.abs(bn.pitchMidi - cueM0) <= 1) continue;
      beat1Carry.push(bn);
    }
  }

  const pickCluster = (cands: BasicPitchNoteEvent[], stepIdx: number): StepCluster | null => {
    if (cands.length === 0) return null;
    // Deduplicate same pitch (keep strongest + longest)
    const byMidi = new Map<number, { amp: number; endSec: number }>();
    for (const c of cands) {
      const m = snapToScale ? snapMidiToScale(c.pitchMidi, scalePcs) : c.pitchMidi;
      const prev = byMidi.get(m);
      if (!prev || c.amplitude > prev.amp) {
        byMidi.set(m, {
          amp: c.amplitude,
          endSec: prev ? Math.max(prev.endSec, c.endTimeSeconds) : c.endTimeSeconds,
        });
      }
    }

    const entries = Array.from(byMidi.entries());
    let chosen: Array<[number, { amp: number; endSec: number }]>;
    if (entries.length <= maxPoly) {
      chosen = entries;
    } else {
      // Preserve lowest bass root + highest melody tone + strongest inner chord notes
      const byPitch = [...entries].sort((a, b) => a[0] - b[0]);
      const lowest = byPitch[0];
      const highest = byPitch[byPitch.length - 1];
      const middle = byPitch
        .slice(1, -1)
        .sort((a, b) => b[1].amp - a[1].amp)
        .slice(0, Math.max(0, maxPoly - 2));
      chosen = [lowest, ...middle, highest];
    }

    chosen.sort((a, b) => a[0] - b[0]);
    const midis = chosen.map((e) => e[0]);
    const maxEndSec = chosen.reduce((mx, e) => Math.max(mx, e[1].endSec), mStart + (stepIdx + 1) * stepSec);
    const endStep = Math.min(numSteps, Math.max(stepIdx + 1, Math.round((maxEndSec - mStart) / stepSec)));
    return { midis, endStep };
  };

  const stepClusters: Array<StepCluster | null> = rawByStep.map((cands, s) => pickCluster(cands, s));

  // If Beat 1 has no fresh pluck, carry over ringing notes from just before the barline or anchor chord root
  if (!stepClusters[0]) {
    if (beat1Carry.length > 0) {
      stepClusters[0] = pickCluster(beat1Carry, 0);
    } else if (chordStr) {
      const firstTok = chordStr.trim().split(/\s+/)[0];
      const parsed = firstTok ? parseChordSymbol(firstTok) : null;
      if (parsed) {
        const root =
          bassMidiHalf1 !== null && ((bassMidiHalf1 % 12) + 12) % 12 === parsed.bassPc
            ? Math.max(minMidi, Math.min(58, bassMidiHalf1))
            : parsed.bassPc >= 9
            ? 36 + parsed.bassPc
            : 48 + parsed.bassPc;
        stepClusters[0] = { midis: [root], endStep: Math.min(numSteps, 2) };
      }
    }
  }

  const events: NoteEvent[] = [];
  let cursor = 0;
  while (cursor < numSteps) {
    const cl = stepClusters[cursor];
    if (!cl) {
      let rEnd = cursor + 1;
      while (rEnd < numSteps && !stepClusters[rEnd]) rEnd++;
      events.push(...decomposeBeatsToEvents((rEnd - cursor) * stepBeats, null, true, false));
      cursor = rEnd;
      continue;
    }

    let nextAttack = cursor + 1;
    while (nextAttack < numSteps && !stepClusters[nextAttack]) nextAttack++;

    // Let acoustic guitar/guzheng notes ring smoothly up to their natural decay (and bridge tiny 1-step gaps during solo intros)
    let endStep = Math.min(nextAttack, cl.endStep);
    if (isBackingOnlyBar && nextAttack - endStep === 1) {
      endStep = nextAttack;
    }
    const durBeats = Math.max(stepBeats, (endStep - cursor) * stepBeats);
    const rootMidi = cl.midis[0];
    const harmMidis = cl.midis.slice(1);
    const pieces = decomposeBeatsToEvents(durBeats, rootMidi, false, false);
    if (harmMidis.length > 0) {
      for (const p of pieces) {
        p.harmonyMidis = harmMidis;
      }
    }
    events.push(...pieces);
    cursor = endStep;
  }

  return events;
}

/**
 * Extracts a clean monophonic skyline cue melody (e.g., Acoustic Guitar Intro / Interlude melody)
 * onto the quantized grid for backing-only bars (matching FNote's native cue notation style).
 */
function extractBackingCueMelodyGrid(params: {
  pluckedNotes: BasicPitchNoteEvent[];
  mStart: number;
  mEnd: number;
  secPerBeat: number;
  stepBeats: number;
  stepsPerMeasure: number;
  fillLimitSteps: number;
  keyFifths: number;
  snapToScale: boolean;
  reduceShortRests: boolean;
}): { cueMidi: Int16Array; cueAttack: Uint8Array } {
  const {
    pluckedNotes,
    mStart,
    mEnd,
    secPerBeat,
    stepBeats,
    stepsPerMeasure,
    fillLimitSteps,
    keyFifths,
    snapToScale,
    reduceShortRests,
  } = params;

  const cueMidi = new Int16Array(stepsPerMeasure).fill(-1);
  const cueAttack = new Uint8Array(stepsPerMeasure);
  if (fillLimitSteps <= 0 || pluckedNotes.length === 0) {
    return { cueMidi, cueAttack };
  }

  const scalePcs = getMajorScalePcs(keyFifths);
  const limitSec = mStart + fillLimitSteps * stepBeats * secPerBeat;
  const rawCands = pluckedNotes.filter(
    (ev) =>
      ev.startTimeSeconds < limitSec &&
      ev.endTimeSeconds > mStart &&
      ev.pitchMidi >= 52 &&
      ev.pitchMidi <= 88 &&
      ev.amplitude >= 0.22
  );
  if (rawCands.length === 0) return { cueMidi, cueAttack };

  // Filter out octave-up (+12st) harmonic ghosts above a stronger fundamental before skyline selection
  const noGhostCands = rawCands.filter((b, i) => {
    const midT = 0.5 * (Math.max(mStart, b.startTimeSeconds) + Math.min(limitSec, b.endTimeSeconds));
    for (let j = 0; j < rawCands.length; j++) {
      if (i === j) continue;
      const a = rawCands[j];
      if (a.startTimeSeconds > midT) break;
      if (
        b.pitchMidi === a.pitchMidi + 12 &&
        a.endTimeSeconds >= midT &&
        a.amplitude >= b.amplitude * 0.68
      ) {
        return false;
      }
    }
    return true;
  });

  // Keep only skyline melody voices (exclude lower strummed chord/bass strings ringing underneath a higher picked melody note!)
  const cands = noGhostCands.filter((a, i) => {
    const midT = 0.5 * (Math.max(mStart, a.startTimeSeconds) + Math.min(limitSec, a.endTimeSeconds));
    for (let j = 0; j < noGhostCands.length; j++) {
      if (i === j) continue;
      const b = noGhostCands[j];
      if (b.startTimeSeconds > midT) break;
      if (
        b.endTimeSeconds >= midT &&
        b.pitchMidi >= a.pitchMidi + 3 &&
        !(b.pitchMidi === a.pitchMidi + 12 && b.amplitude < a.amplitude * 0.85) &&
        b.amplitude >= a.amplitude * 0.45
      ) {
        return false;
      }
    }
    return true;
  });
  if (cands.length === 0) return { cueMidi, cueAttack };

  const hasRightHandNotes = cands.some((c) => c.pitchMidi >= 64);

  // Group simultaneous guitar/piano plucks within 55ms and pick the top melodic skyline note
  const segs: RawNoteSegment[] = [];
  let idx = 0;
  let prevMidi = -1;
  while (idx < cands.length) {
    const group: BasicPitchNoteEvent[] = [cands[idx]];
    const t0 = cands[idx].startTimeSeconds;
    idx++;
    while (idx < cands.length && cands[idx].startTimeSeconds - t0 <= 0.055) {
      group.push(cands[idx]);
      idx++;
    }

    // Prefer the highest prominent voice (the picked intro melody above the bass/strum chords)
    let maxAmp = 0;
    for (const g of group) if (g.amplitude > maxAmp) maxAmp = g.amplitude;
    let best = group[0];
    let bestScore = -1e9;
    for (const g of group) {
      if (g.amplitude < maxAmp * 0.42) continue;
      const pitchBonus = (g.pitchMidi - 52) * 0.018;
      let contBonus = 0;
      if (prevMidi >= 0) {
        const diff = Math.abs(g.pitchMidi - prevMidi);
        contBonus = diff <= 5 ? 0.22 : diff <= 8 ? 0.12 : diff >= 12 ? -0.24 : 0;
      }
      const bassPenalty = hasRightHandNotes && g.pitchMidi < 60 ? -0.18 : 0;
      const s = g.amplitude + pitchBonus + contBonus + bassPenalty;
      if (s > bestScore) {
        bestScore = s;
        best = g;
      }
    }

    const startSec = Math.max(mStart, best.startTimeSeconds);
    const endSec = Math.min(limitSec, best.endTimeSeconds);
    if (endSec - startSec < 0.04) continue;

    const prevSeg = segs[segs.length - 1];
    if (prevSeg && startSec < prevSeg.endSec) {
      // Do NOT let a lower strummed chord string chop a higher picked intro melody note while it is still ringing!
      if (best.pitchMidi <= prevSeg.midi - 4 && prevSeg.endSec - startSec > 0.1) {
        continue;
      }
      prevSeg.endSec = Math.max(prevSeg.startSec + 0.04, startSec);
    }

    const finalMidi = snapToScale ? snapMidiToScale(best.pitchMidi, scalePcs) : best.pitchMidi;
    // Merge adjacent same-pitch ringing guitar segments when separated by < 50ms
    const lastSeg = segs[segs.length - 1];
    if (lastSeg && lastSeg.midi === finalMidi && startSec - lastSeg.endSec < 0.05 && endSec - startSec < 0.25) {
      lastSeg.endSec = Math.max(lastSeg.endSec, endSec);
    } else {
      segs.push({ startSec, endSec, midi: finalMidi });
    }
    prevMidi = finalMidi;
  }

  const stepSec = stepBeats * secPerBeat;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const s0 = Math.max(0, Math.round((seg.startSec - mStart) / stepSec));
    if (s0 >= fillLimitSteps) continue;
    let s1 = Math.min(fillLimitSteps, Math.max(s0 + 1, Math.round((seg.endSec - mStart) / stepSec)));
    const nextSeg = segs[i + 1];
    if (nextSeg) {
      const nextS0 = Math.round((nextSeg.startSec - mStart) / stepSec);
      if (nextS0 > s0 && s1 > nextS0) s1 = nextS0;
    }
    cueAttack[s0] = 1;
    for (let s = s0; s < s1; s++) cueMidi[s] = seg.midi;
  }

  if (reduceShortRests) {
    const maxGap = Math.max(1, Math.round(0.5 / stepBeats));
    let s = 0;
    while (s < fillLimitSteps) {
      if (cueMidi[s] < 0) {
        let rEnd = s;
        while (rEnd < fillLimitSteps && cueMidi[rEnd] < 0) rEnd++;
        if (rEnd - s <= maxGap && s > 0 && cueMidi[s - 1] >= 0 && rEnd < fillLimitSteps && cueMidi[rEnd] >= 0) {
          for (let k = s; k < rEnd; k++) {
            cueMidi[k] = cueMidi[s - 1];
            cueAttack[k] = 0;
          }
        }
        s = rEnd;
      } else {
        s++;
      }
    }
  }

  return { cueMidi, cueAttack };
}

function decodeLeadAndBackingFromBasicPitch(params: {
  basicPitch: BasicPitchRawOutput;
  allFrames: AnalysisFrame[];
  frameDt: number;
  rangeStart: number;
  rangeEnd: number;
  keyFifths: number;
  leadTarget: LeadTargetMode;
  leadSensitivity: number;
  snapToScale: boolean;
  sections: DetectedSection[];
}): {
  leadSegments: RawNoteSegment[];
  backingNotesPool: BasicPitchNoteEvent[];
  frameLeadMidi: Int16Array;
  startFrameIdx: number;
  firstLeadDiag: string;
} {
  const {
    basicPitch,
    allFrames,
    frameDt,
    rangeStart,
    rangeEnd,
    keyFifths,
    leadTarget,
    leadSensitivity,
    snapToScale,
    sections,
  } = params;

  const startFrameIdx = Math.max(0, Math.floor(rangeStart / frameDt));
  const endFrameIdx = Math.min(allFrames.length, Math.ceil(rangeEnd / frameDt));
  const regionLen = Math.max(0, endFrameIdx - startFrameIdx);
  const frameLeadMidi = new Int16Array(regionLen).fill(-1);

  const sens = Math.max(0.15, Math.min(0.9, leadSensitivity));
  const onsetThreshold = Math.max(0.24, Math.min(0.66, 0.68 - sens * 0.42));
  const isSustainedLead = leadTarget === "wind-ocarina" || leadTarget === "vocal";
  // Slightly lower sustain threshold for Wind/Vocal so held notes survive soft decrescendos without breaking into rests
  const frameThreshold = isSustainedLead
    ? Math.max(0.13, Math.min(0.4, 0.42 - sens * 0.36))
    : Math.max(0.15, Math.min(0.45, 0.46 - sens * 0.34));

  const allNotes = decodeBasicPitchNotes(basicPitch, {
    onsetThreshold,
    frameThreshold,
    minNoteLengthFrames: 4,
    // Disable amplitude-difference inferred onsets for vibrato-rich Wind/Ocarina & Vocal tracks
    // so held notes aren't falsely chopped into repeated 8th notes!
    inferOnsets: !isSustainedLead,
    melodiaTrick: true,
    energyTolerance: isSustainedLead ? 14 : 10,
    minMidi: MIN_MIDI,
    maxMidi: MAX_MIDI,
  });

  const regionNotes = allNotes.filter(
    (ev) => ev.endTimeSeconds > rangeStart - 0.05 && ev.startTimeSeconds < rangeEnd + 0.05
  );

  if (regionNotes.length === 0) {
    return {
      leadSegments: [],
      backingNotesPool: [],
      frameLeadMidi,
      startFrameIdx,
      firstLeadDiag: "lead0=none",
    };
  }

  const scalePcs = getMajorScalePcs(keyFifths);

  interface EnrichedBpNote {
    ev: BasicPitchNoteEvent;
    purity: number;
    windConf: number;
    windMatchRatio: number;
    isSkyline: boolean;
  }

  // Enrich every Basic Pitch note with acoustic harmonic purity & skyline status
  const enriched: EnrichedBpNote[] = regionNotes.map((ev) => {
    const f0 = Math.max(0, Math.floor(ev.startTimeSeconds / frameDt));
    const f1 = Math.min(allFrames.length - 1, Math.ceil(ev.endTimeSeconds / frameDt));
    const purVals: number[] = [];
    const windVals: number[] = [];
    let windMatches = 0;
    let frameCnt = 0;

    for (let fi = f0; fi <= f1; fi++) {
      const fr = allFrames[fi];
      frameCnt++;
      windVals.push(fr.windConfidence);
      if (ev.pitchMidi >= LEAD_MIN_MIDI && ev.pitchMidi <= LEAD_MAX_MIDI) {
        purVals.push(fr.midiPurity[ev.pitchMidi - LEAD_MIN_MIDI] / 255);
      }
      if (fr.windCandidates.some((wc) => Math.abs(wc.midi - ev.pitchMidi) <= 1)) {
        windMatches++;
      }
    }

    purVals.sort((a, b) => a - b);
    windVals.sort((a, b) => a - b);
    const purity = purVals.length > 0 ? purVals[Math.floor(purVals.length * 0.5)] : 0;
    const windConf = windVals.length > 0 ? windVals[Math.floor(windVals.length * 0.5)] : 0;
    const windMatchRatio = frameCnt > 0 ? windMatches / frameCnt : 0;

    return { ev, purity, windConf, windMatchRatio, isSkyline: true };
  });

  // Mark skyline status (highest prominent active voice at each note's midpoint)
  // Ignore weak upper-octave harmonics so they never mask the true fundamental!
  for (let i = 0; i < enriched.length; i++) {
    const a = enriched[i];
    const midT = 0.5 * (a.ev.startTimeSeconds + a.ev.endTimeSeconds);
    for (let j = 0; j < enriched.length; j++) {
      if (i === j) continue;
      const b = enriched[j];
      if (b.ev.startTimeSeconds > midT) break; // regionNotes is sorted by startTimeSeconds
      if (b.ev.endTimeSeconds < midT) continue;
      if (b.ev.pitchMidi < a.ev.pitchMidi + 3) continue;
      // Ignore weak octave-up harmonic ghost above a strong fundamental
      if (b.ev.pitchMidi === a.ev.pitchMidi + 12 && b.ev.amplitude < a.ev.amplitude * 0.92) {
        continue;
      }
      // In wind-ocarina mode, ignore noisy/impure upper guitar overtones dominating a pure wind note
      if (leadTarget === "wind-ocarina" && a.purity >= 0.55 && b.purity < 0.34 && b.windMatchRatio < 0.25) {
        continue;
      }
      if (b.ev.amplitude >= a.ev.amplitude * 0.58) {
        a.isSkyline = false;
        break;
      }
    }
  }

  // Build local wind-phrase activity bins (0.25s resolution) strictly from acoustic pure-tone wind detection
  // (never poisoned by solo picked Guitar or Piano intro notes that have windConfidence === 0!)
  const binDur = 0.25;
  const binCount = Math.max(1, Math.ceil((rangeEnd - rangeStart + 0.5) / binDur));
  const windBinActive = new Uint8Array(binCount);
  if (leadTarget === "wind-ocarina") {
    for (let b = 0; b < binCount; b++) {
      const t0 = rangeStart + b * binDur;
      const t1 = t0 + binDur;
      const f0 = Math.max(0, Math.floor(t0 / frameDt));
      const f1 = Math.min(allFrames.length - 1, Math.ceil(t1 / frameDt));
      let windHits = 0;
      let cnt = 0;
      for (let fi = f0; fi <= f1; fi++) {
        cnt++;
        const fr = allFrames[fi];
        if (
          fr.windConfidence >= 0.36 ||
          (fr.windCandidates.length > 0 &&
            fr.windCandidates[0].purity >= 0.8 &&
            fr.windConfidence >= 0.18)
        ) {
          windHits++;
        }
      }
      if (cnt > 0 && windHits / cnt >= 0.35) {
        windBinActive[b] = 1;
      }
    }
    // 1-bin spike filter: clear isolated single active bins (< 0.25s) inside solo guitar/piano intros
    for (let b = 1; b < binCount - 1; b++) {
      if (windBinActive[b] === 1 && windBinActive[b - 1] === 0 && windBinActive[b + 1] === 0) {
        windBinActive[b] = 0;
      }
    }
  }

  // Asymmetric boundary-safe check: bridges soft low Ocarina notes mid-phrase
  // without bleeding backward into a Guitar/Piano Intro or forward into an Interlude.
  const isInsideActiveWindPhrase = (tStart: number, tEnd: number): boolean => {
    const bStart = Math.max(0, Math.floor((tStart - rangeStart) / binDur));
    const bEnd = Math.min(binCount - 1, Math.floor((tEnd - rangeStart) / binDur));
    for (let b = bStart; b <= bEnd; b++) {
      if (windBinActive[b]) return true;
    }
    const center = Math.floor((0.5 * (tStart + tEnd) - rangeStart) / binDur);
    const rad = 6; // 1.5s each side
    let leftHits = 0;
    let leftTot = 0;
    for (let b = Math.max(0, center - rad); b < Math.max(0, center); b++) {
      leftTot++;
      if (windBinActive[b]) leftHits++;
    }
    let rightHits = 0;
    let rightTot = 0;
    for (let b = Math.min(binCount, center + 1); b <= Math.min(binCount - 1, center + rad); b++) {
      rightTot++;
      if (windBinActive[b]) rightHits++;
    }
    const leftRatio = leftTot > 0 ? leftHits / leftTot : 0;
    const rightRatio = rightTot > 0 ? rightHits / rightTot : 0;
    return leftRatio >= 0.25 && rightRatio >= 0.25;
  };

  // Allow soft low pickup notes entering immediately before an active wind phrase
  const isWindPhrasePickup = (tStart: number, tEnd: number): boolean => {
    if (tEnd - tStart > 0.75) return false;
    const bEnd = Math.max(0, Math.min(binCount - 1, Math.floor((tEnd - rangeStart) / binDur)));
    const next1 = bEnd + 1 < binCount ? windBinActive[bEnd + 1] : 0;
    const next2 = bEnd + 2 < binCount ? windBinActive[bEnd + 2] : 0;
    if (!next1 && !next2) return false;
    let rightHits = 0;
    let rightTot = 0;
    for (let b = bEnd + 1; b <= Math.min(binCount - 1, bEnd + 6); b++) {
      rightTot++;
      if (windBinActive[b]) rightHits++;
    }
    const rightRatio = rightTot > 0 ? rightHits / rightTot : 0;
    return rightRatio >= 0.45;
  };

  // Estimate the robust pitch floor of the actual Wind/Ocarina instrument in this section
  // (prevents stray lower guitar strings like C#4/D4/E4 bleeding through brief breath rests!)
  let windCoreFloorMidi = WIND_MIN_MIDI;
  if (leadTarget === "wind-ocarina") {
    const coreWindMidis: number[] = [];
    for (const en of enriched) {
      if (
        en.ev.pitchMidi >= WIND_MIN_MIDI &&
        en.ev.pitchMidi <= WIND_MAX_MIDI &&
        en.isSkyline &&
        en.purity >= 0.56 &&
        en.windMatchRatio >= 0.32 &&
        en.ev.amplitude >= 0.28 &&
        en.ev.durationSeconds >= 0.09
      ) {
        coreWindMidis.push(en.ev.pitchMidi);
      }
    }
    if (coreWindMidis.length >= 10) {
      coreWindMidis.sort((a, b) => a - b);
      const p05 = coreWindMidis[Math.floor(coreWindMidis.length * 0.05)];
      const med = coreWindMidis[Math.floor(coreWindMidis.length * 0.5)];
      // 12-hole ocarinas span ~20 semitones (e.g. A4..F6 or D5..F6), so allow 12 semitones below median
      // (or 4 below p05) to preserve soft low melody pickups like D5/A4 while still rejecting lower guitar/piano chords.
      windCoreFloorMidi = Math.max(WIND_MIN_MIDI, Math.min(med - 12, p05 - 4));
    }
  }

  // Estimate robust Vocal pitch core when leadTarget === "vocal"
  // (prevents sparkly high Guzheng/Piano arpeggios above the singer from hijacking Track 1!)
  let vocalFloorMidi = 48;
  let vocalMedMidi = 62;
  let vocalCeilingMidi = 76;
  if (leadTarget === "vocal") {
    const weightedMidis: number[] = [];
    for (const en of enriched) {
      if (
        en.ev.pitchMidi >= 48 &&
        en.ev.pitchMidi <= 74 &&
        en.ev.durationSeconds >= 0.2 &&
        en.ev.amplitude >= 0.28
      ) {
        const reps = Math.max(1, Math.min(8, Math.round(en.ev.durationSeconds * en.ev.amplitude * 10)));
        for (let r = 0; r < reps; r++) weightedMidis.push(en.ev.pitchMidi);
      }
    }
    if (weightedMidis.length >= 12) {
      weightedMidis.sort((a, b) => a - b);
      const p12 = weightedMidis[Math.floor(weightedMidis.length * 0.12)];
      const med = weightedMidis[Math.floor(weightedMidis.length * 0.5)];
      const p88 = weightedMidis[Math.floor(weightedMidis.length * 0.88)];
      vocalMedMidi = med;
      vocalFloorMidi = Math.max(52, p12 - 2);
      // Vocal melodies stay within ~10 semitones above their sustained median;
      // Guzheng/Piano sparkle arpeggios sit 10-24 semitones above vocalMedMidi!
      vocalCeilingMidi = Math.min(76, Math.min(p88 + 3, med + 10));
    }
  }

  // Respect verified backing-only sections (Intro/Interlude/Outro) in wind-ocarina mode
  // so sustained Guitar lead or Piano sustain-pedal chords never leak into Track 1
  const hasWindSection = sections.some((s) => s.character === "wind");
  const isInsideBackingOnlySection = (midT: number): boolean => {
    if (leadTarget !== "wind-ocarina" || !hasWindSection) return false;
    const inBackingSec = sections.some(
      (s) => s.character === "backing" && midT >= s.startSec && midT <= s.endSec
    );
    if (!inBackingSec) return false;
    const nearWindSec = sections.some(
      (w) => w.character === "wind" && midT >= w.startSec - 0.65 && midT <= w.endSec + 0.35
    );
    return !nearWindSec;
  };

  // Partition Basic Pitch notes into Lead Candidates vs Backing Pool
  const leadCandidates: EnrichedBpNote[] = [];
  const backingNotesPool: BasicPitchNoteEvent[] = [];

  for (const en of enriched) {
    const { ev, purity, windMatchRatio, isSkyline } = en;
    const m = ev.pitchMidi;
    const midT = 0.5 * (ev.startTimeSeconds + ev.endTimeSeconds);
    let isLeadCand = false;

    if (leadTarget === "wind-ocarina") {
      if (isInsideBackingOnlySection(midT)) {
        isLeadCand = false;
      } else if (m >= WIND_MIN_MIDI && m <= WIND_MAX_MIDI) {
        const inActiveWindPhrase = isInsideActiveWindPhrase(ev.startTimeSeconds, ev.endTimeSeconds);
        const belowWindCore = m < windCoreFloorMidi;

        // Check if note decays sharply like a hammer-struck Piano/Guitar chord vs sustained Wind breath
        const nf0 = Math.max(0, Math.floor(ev.startTimeSeconds / frameDt));
        const nf1 = Math.min(allFrames.length - 1, Math.ceil(ev.endTimeSeconds / frameDt));
        const nfLen = nf1 - nf0 + 1;
        let isHammerDecay = false;
        if (nfLen >= 6) {
          const split = nf0 + Math.max(2, Math.floor(nfLen * 0.3));
          let earlyMax = 0;
          let lateSum = 0;
          let lateCnt = 0;
          for (let fi = nf0; fi < split; fi++) {
            if (allFrames[fi].upperRms > earlyMax) earlyMax = allFrames[fi].upperRms;
          }
          for (let fi = split; fi <= nf1; fi++) {
            lateSum += allFrames[fi].upperRms;
            lateCnt++;
          }
          const lateAvg = lateCnt > 0 ? lateSum / lateCnt : 0;
          isHammerDecay = earlyMax > 1e-5 && lateAvg / earlyMax < 0.54;
        }

        if (!inActiveWindPhrase) {
          // Outside an active acoustic wind phrase (Guitar Lead Intro, Piano Intro, Guitar Interlude):
          // Require unambiguous sustained pure-tone acoustic wind match (never accepts Guitar/Piano leads!),
          // or a clean phrase-entry pickup leading directly into an active wind phrase.
          isLeadCand =
            (isSkyline &&
              !belowWindCore &&
              !isHammerDecay &&
              m >= 64 &&
              en.windConf >= 0.38 &&
              purity >= 0.72 &&
              windMatchRatio >= 0.55 &&
              ev.amplitude >= 0.38 &&
              ev.durationSeconds >= 0.14) ||
            (!belowWindCore &&
              !isHammerDecay &&
              isSkyline &&
              isWindPhrasePickup(ev.startTimeSeconds, ev.endTimeSeconds) &&
              ev.amplitude >= 0.22 &&
              ev.durationSeconds >= 0.09 &&
              (purity >= 0.42 || windMatchRatio >= 0.28)) ||
            (!belowWindCore &&
              !isHammerDecay &&
              isSkyline &&
              purity >= 0.82 &&
              windMatchRatio >= 0.55 &&
              ev.amplitude >= 0.26 &&
              ev.durationSeconds >= 0.08);
        } else if (belowWindCore) {
          // Far below the instrument's active wind pitch core -> only allow if unmistakable pure wind solo
          isLeadCand =
            isSkyline &&
            !isHammerDecay &&
            purity >= 0.7 &&
            windMatchRatio >= 0.65 &&
            ev.amplitude >= 0.38 &&
            ev.durationSeconds >= 0.14;
        } else {
          // Inside the validated Ocarina/Wind pitch core & active phrase:
          // Preserve soft low notes (e.g. A4/B4/C#5) & fast high ornaments while excluding lower guitar/piano chords!
          isLeadCand =
            (isSkyline &&
              ev.amplitude >= 0.2 &&
              (purity >= 0.35 ||
                (en.windConf >= 0.2 && purity >= 0.28) ||
                windMatchRatio >= 0.28)) ||
            (isSkyline && purity >= 0.78 && windMatchRatio >= 0.32 && ev.amplitude >= 0.16) ||
            (windMatchRatio >= 0.5 && purity >= 0.56 && ev.amplitude >= 0.3);
        }
      }
    } else if (leadTarget === "vocal") {
      // Do NOT require isSkyline in vocal mode: high Guzheng/Piano arpeggios sit ABOVE the singer!
      // Instead stay cleanly inside the validated vocal pitch core!
      isLeadCand =
        m >= vocalFloorMidi &&
        m <= vocalCeilingMidi &&
        (ev.amplitude >= 0.26 || (isSkyline && ev.amplitude >= 0.22));
    } else if (leadTarget === "high-lead") {
      isLeadCand = m >= 58 && m <= 96 && (isSkyline || ev.amplitude >= 0.34);
    } else {
      // auto
      isLeadCand = m >= 50 && m <= 96 && (isSkyline || ev.amplitude >= 0.36);
    }

    if (isLeadCand) {
      leadCandidates.push(en);
    } else {
      backingNotesPool.push(ev);
    }
  }

  // Resolve simultaneous lead candidates into a clean monophonic Track 1 melody
  const monoChosen: Array<{
    startSec: number;
    endSec: number;
    midi: number;
    amplitude: number;
    purity: number;
    isSkyline: boolean;
    windMatchRatio: number;
    ev: BasicPitchNoteEvent;
  }> = [];

  let prevLeadMidi = -1;
  let idx = 0;
  while (idx < leadCandidates.length) {
    // Group notes starting within 45ms of each other
    const group: EnrichedBpNote[] = [leadCandidates[idx]];
    const tAnchor = leadCandidates[idx].ev.startTimeSeconds;
    idx++;
    while (idx < leadCandidates.length && leadCandidates[idx].ev.startTimeSeconds - tAnchor <= 0.045) {
      group.push(leadCandidates[idx]);
      idx++;
    }

    let bestItem = group[0];
    let bestScore = -1e9;
    for (const item of group) {
      const { ev, purity, windMatchRatio, isSkyline } = item;
      const pc = ((ev.pitchMidi % 12) + 12) % 12;
      const scaleW = scalePcs.has(pc) ? 1.12 : 0.92;
      const skyW = leadTarget === "vocal" ? (isSkyline ? 1.04 : 0.98) : isSkyline ? 1.24 : 0.78;
      const durW =
        leadTarget === "vocal"
          ? 0.7 + Math.min(0.85, ev.durationSeconds * 1.4)
          : 0.75 + Math.min(0.45, ev.durationSeconds * 0.9);
      let contW = 1.0;
      if (prevLeadMidi >= 0) {
        const diff = Math.abs(ev.pitchMidi - prevLeadMidi);
        if (leadTarget === "vocal") {
          contW = diff <= 4 ? 1.5 : diff <= 7 ? 1.15 : diff <= 10 ? 0.78 : 0.32;
        } else {
          contW = diff <= 5 ? 1.15 : diff <= 12 ? 1.0 : 0.82;
        }
      }

      let s = ev.amplitude * scaleW * skyW * durW * contW;
      if (leadTarget === "wind-ocarina") {
        s *= (0.45 + 0.85 * purity) * (windMatchRatio >= 0.3 ? 1.18 : 1.0);
      } else if (leadTarget === "vocal") {
        const distFromMed = Math.abs(ev.pitchMidi - vocalMedMidi);
        const regW = distFromMed <= 6 ? 1.22 : distFromMed <= 9 ? 1.0 : 0.62;
        s *= regW;
      }

      if (s > bestScore) {
        bestScore = s;
        bestItem = item;
      }
    }

    for (const item of group) {
      if (item !== bestItem) backingNotesPool.push(item.ev);
    }

    monoChosen.push({
      startSec: bestItem.ev.startTimeSeconds,
      endSec: bestItem.ev.endTimeSeconds,
      midi: bestItem.ev.pitchMidi,
      amplitude: bestItem.ev.amplitude,
      purity: bestItem.purity,
      isSkyline: bestItem.isSkyline,
      windMatchRatio: bestItem.windMatchRatio,
      ev: bestItem.ev,
    });
    prevLeadMidi = bestItem.ev.pitchMidi;
  }

  // Trim reverb-tail overlaps so consecutive notes never collide,
  // while preventing lower guitar/backing intrusions from chopping a sustained Lead note!
  const leadSegments: RawNoteSegment[] = [];
  const leadMeta: Array<{ amplitude: number; purity: number; windMatchRatio: number }> = [];

  for (const cur of monoChosen) {
    const prev = leadSegments[leadSegments.length - 1];
    const prevM = leadMeta[leadMeta.length - 1];
    if (prev && prevM && cur.startSec < prev.endSec) {
      const prevDur = prev.endSec - prev.startSec;
      const curDur = cur.endSec - cur.startSec;
      const prevRemaining = prev.endSec - cur.startSec;

      if (cur.midi === prev.midi && cur.startSec - prev.startSec < 0.08) {
        prev.endSec = Math.max(prev.endSec, cur.endSec);
        continue;
      }
      // Reject sub-95ms bleed completely inside a longer sustained lead note
      if (cur.endSec <= prev.endSec && curDur < 0.095 && prevDur > 0.22) {
        backingNotesPool.push(cur.ev);
        continue;
      }
      // Reject a lower, weaker/less-pure accompaniment note entering while a higher Lead note is still strongly sustaining
      if (
        cur.midi <= prev.midi - 3 &&
        prevRemaining > 0.14 &&
        (!cur.isSkyline ||
          (leadTarget === "wind-ocarina" &&
            cur.purity < prevM.purity - 0.12 &&
            cur.amplitude < prevM.amplitude * 0.88))
      ) {
        backingNotesPool.push(cur.ev);
        continue;
      }
      // In vocal mode, do NOT let a sudden high plucked Guzheng/Piano arpeggio ping chop a sustained vocal note!
      if (
        leadTarget === "vocal" &&
        cur.midi >= prev.midi + 7 &&
        prevRemaining > 0.12 &&
        (curDur < 0.42 || cur.amplitude < prevM.amplitude * 1.1)
      ) {
        backingNotesPool.push(cur.ev);
        continue;
      }
      // Reject a faint octave-up harmonic popping up inside a sustained fundamental
      if (
        cur.midi === prev.midi + 12 &&
        cur.endSec <= prev.endSec + 0.06 &&
        cur.amplitude < prevM.amplitude * 0.85
      ) {
        backingNotesPool.push(cur.ev);
        continue;
      }

      prev.endSec = Math.max(prev.startSec + 0.04, cur.startSec);
    }

    const curPc = ((cur.midi % 12) + 12) % 12;
    const keepRealAccidental =
      !scalePcs.has(curPc) &&
      cur.endSec - cur.startSec >= 0.12 &&
      cur.amplitude >= 0.24 &&
      (leadTarget !== "wind-ocarina" || (cur.purity >= 0.62 && cur.windMatchRatio >= 0.45));
    const finalMidi =
      snapToScale && !keepRealAccidental ? snapMidiToScale(cur.midi, scalePcs) : cur.midi;
    leadSegments.push({
      startSec: cur.startSec,
      endSec: Math.max(cur.startSec + 0.045, cur.endSec),
      midi: finalMidi,
    });
    leadMeta.push({
      amplitude: cur.amplitude,
      purity: cur.purity,
      windMatchRatio: cur.windMatchRatio,
    });
  }

  // Post-pass 1: Remove isolated bleed blips (guitar strings in wind mode, high Guzheng/Piano arpeggios in vocal mode)
  const filteredSegs: RawNoteSegment[] = [];
  for (let i = 0; i < leadSegments.length; i++) {
    const seg = leadSegments[i];
    const prev = filteredSegs[filteredSegs.length - 1];
    const next = leadSegments[i + 1];
    const dur = seg.endSec - seg.startSec;

    if (leadTarget === "wind-ocarina") {
      // Stray isolated single-note guitar harmonic sitting inside a long backing-only intro or interlude
      const gapBefore = prev ? seg.startSec - prev.endSec : Infinity;
      const gapAfter = next ? next.startSec - seg.endSec : Infinity;
      if (dur < 0.35 && gapBefore >= 1.8 && gapAfter >= 1.8) {
        continue;
      }
      // Isolated downward bleed blip far below both immediate neighbors
      if (
        dur < 0.28 &&
        prev &&
        next &&
        prev.midi - seg.midi >= 9 &&
        next.midi - seg.midi >= 9 &&
        seg.startSec - prev.endSec < 0.5 &&
        next.startSec - seg.endSec < 0.5
      ) {
        continue;
      }
    } else if (leadTarget === "vocal") {
      // Remove 1-to-3 note upward Guzheng/Piano arpeggio interjections jumping >= 8 semitones above the vocal line
      if (prev && seg.midi - prev.midi >= 8 && dur < 0.5) {
        let clusterEnd = i;
        while (
          clusterEnd + 1 < leadSegments.length &&
          clusterEnd - i < 3 &&
          leadSegments[clusterEnd + 1].midi - prev.midi >= 8 &&
          leadSegments[clusterEnd + 1].endSec - leadSegments[clusterEnd + 1].startSec < 0.55
        ) {
          clusterEnd++;
        }
        const afterCluster = leadSegments[clusterEnd + 1];
        if (afterCluster && seg.midi - afterCluster.midi >= 8) {
          i = clusterEnd;
          continue;
        }
      }
    }
    filteredSegs.push({ ...seg });
  }

  // Upgrade isolated-island filter to phrase-cluster level for wind-ocarina:
  // drop stray Guitar/Piano intro/interlude bursts separated by >= 1.8s gaps with low windConfidence
  if (leadTarget === "wind-ocarina" && filteredSegs.length > 0) {
    const phrases: RawNoteSegment[][] = [[filteredSegs[0]]];
    for (let i = 1; i < filteredSegs.length; i++) {
      const prevSeg = filteredSegs[i - 1];
      const curSeg = filteredSegs[i];
      if (curSeg.startSec - prevSeg.endSec >= 1.8) {
        phrases.push([curSeg]);
      } else {
        phrases[phrases.length - 1].push(curSeg);
      }
    }
    let maxPhraseNotes = 0;
    for (const phrase of phrases) {
      if (phrase.length > maxPhraseNotes) maxPhraseNotes = phrase.length;
    }
    const keptSegs: RawNoteSegment[] = [];
    for (const phrase of phrases) {
      let voicedDur = 0;
      for (const s of phrase) voicedDur += s.endSec - s.startSec;
      const isShortIsland =
        maxPhraseNotes >= 12
          ? phrase.length <= 4 && voicedDur < 4.2
          : phrase.length <= 3 && voicedDur < 1.1;
      const minWindConf = maxPhraseNotes >= 12 ? 0.65 : 0.52;
      if (isShortIsland) {
        let windSum = 0;
        let windCnt = 0;
        for (const s of phrase) {
          const f0 = Math.max(0, Math.floor(s.startSec / frameDt));
          const f1 = Math.min(allFrames.length - 1, Math.ceil(s.endSec / frameDt));
          for (let fi = f0; fi <= f1; fi++) {
            windSum += allFrames[fi].windConfidence;
            windCnt++;
          }
        }
        const avgWindConf = windCnt > 0 ? windSum / windCnt : 0;
        if (avgWindConf < minWindConf) {
          continue;
        }
      }
      keptSegs.push(...phrase);
    }
    filteredSegs.length = 0;
    filteredSegs.push(...keptSegs);
  }

  // In vocal mode, detect solo wide-leap plucked intros (e.g. Guzheng Intro before singer enters)
  // so they cleanly render as Backing-Only Intro Cue bars instead of fake vocal bars!
  if (leadTarget === "vocal" && filteredSegs.length >= 12) {
    let vocalStartIdx = 0;
    for (let i = 0; i < Math.min(filteredSegs.length - 5, 45); i++) {
      if (filteredSegs[i].startSec > rangeStart + 22) break;
      // Check if a 5-note window starting at i looks like stepwise singing (small intervals, avg leap <= 3.4 st)
      let leapSum = 0;
      for (let k = 0; k < 4; k++) {
        leapSum += Math.abs(filteredSegs[i + k + 1].midi - filteredSegs[i + k].midi);
      }
      const avgLeap = leapSum / 4;
      if (avgLeap <= 3.2) {
        vocalStartIdx = i;
        break;
      }
    }
    if (vocalStartIdx >= 6 && filteredSegs[vocalStartIdx].startSec - rangeStart >= 3.5) {
      filteredSegs.splice(0, vocalStartIdx);
    }
  }

  // Estimate global wind tuning offset (in semitones) so sharp/flat acoustic wind instruments
  // don't push notes across half-semitone boundaries (e.g., sharp D6 -> Eb6).
  let windTuningOffsetSt = 0;
  if (leadTarget === "wind-ocarina") {
    const offsets: number[] = [];
    for (let fi = startFrameIdx; fi < endFrameIdx; fi++) {
      const fr = allFrames[fi];
      if (fr.windConfidence >= 0.45 && fr.windCandidates.length > 0) {
        const wc = fr.windCandidates[0];
        if (wc.purity >= 0.62) {
          offsets.push(wc.midiFloat - wc.midi);
        }
      }
    }
    if (offsets.length >= 20) {
      offsets.sort((a, b) => a - b);
      const medOffset = offsets[Math.floor(offsets.length * 0.5)];
      windTuningOffsetSt = Math.max(-0.42, Math.min(0.42, medOffset));
    }
  }

  // Post-pass 2: Smooth un-tongued 1-semitone vibrato wobbles and re-merge vibrato-split sustained notes
  const getRawNeuralOnset = (tSec: number, midi: number): number => {
    const b = midi - 21;
    if (b < 0 || b >= basicPitch.numBins) return 0;
    const fCenter = bpTimeSecToFrame(tSec, basicPitch.numFrames);
    let maxO = 0;
    for (let f = Math.max(0, fCenter - 2); f <= Math.min(basicPitch.numFrames - 1, fCenter + 2); f++) {
      const v = basicPitch.onsetsFlat[f * basicPitch.numBins + b];
      if (v > maxO) maxO = v;
    }
    return maxO;
  };

  // Detect whether a real acoustic re-tongue dip happened in the wind/ocarina energy across [prevEndSec..nextStartSec]
  // (tolerates wide +-75-cent Water Ocarina vibrato via +-2 semitone band and 2nd-lowest frame energy!)
  const hasAcousticTongueDip = (prevEndSec: number, nextStartSec: number, midi: number): boolean => {
    const fStart = Math.max(0, Math.round(prevEndSec / frameDt) - 1);
    const fEnd = Math.min(allFrames.length - 1, Math.round(nextStartSec / frameDt) + 1);
    if (fStart < 2 || fEnd >= allFrames.length - 2 || fEnd < fStart) return true;
    const getWindEnergyAt = (fi: number): number => {
      const fr = allFrames[fi];
      let best = 0;
      for (const wc of fr.windCandidates) {
        if (Math.abs(wc.midi - midi) <= 2 && wc.score > best) best = wc.score;
      }
      return best;
    };
    const midVals: number[] = [];
    for (let f = fStart; f <= fEnd; f++) {
      midVals.push(getWindEnergyAt(f));
    }
    midVals.sort((a, b) => a - b);
    const trough = midVals.length >= 3 ? midVals[1] : (midVals[0] ?? 0);

    let neighborSum = 0;
    let neighborCnt = 0;
    for (let f = Math.max(0, fStart - 4); f <= fStart - 1; f++) {
      neighborSum += getWindEnergyAt(f);
      neighborCnt++;
    }
    for (let f = fEnd + 1; f <= Math.min(allFrames.length - 1, fEnd + 4); f++) {
      neighborSum += getWindEnergyAt(f);
      neighborCnt++;
    }
    const avgNeighbor = neighborCnt > 0 ? neighborSum / neighborCnt : 0;
    if (avgNeighbor <= 1e-5) return true;
    return trough < avgNeighbor * 0.46;
  };

  // Check if Basic Pitch's raw frame activation stays continuously active within +-1 semitone across the boundary
  const hasContinuousNeuralPitchBand = (
    prevEndSec: number,
    nextStartSec: number,
    midi: number,
    minThreshold = 0.28
  ): boolean => {
    const b = midi - 21;
    if (b < 0 || b >= basicPitch.numBins) return false;
    const f0 = Math.max(0, bpTimeSecToFrame(prevEndSec, basicPitch.numFrames) - 1);
    const f1 = Math.min(basicPitch.numFrames - 1, bpTimeSecToFrame(nextStartSec, basicPitch.numFrames) + 1);
    if (f1 < f0) return false;
    const bLo = Math.max(0, b - 1);
    const bHi = Math.min(basicPitch.numBins - 1, b + 1);
    let minBandAct = Infinity;
    for (let f = f0; f <= f1; f++) {
      let frameMax = 0;
      const row = f * basicPitch.numBins;
      for (let bb = bLo; bb <= bHi; bb++) {
        const v = basicPitch.framesFlat[row + bb];
        if (v > frameMax) frameMax = v;
      }
      if (frameMax < minBandAct) minBandAct = frameMax;
    }
    return minBandAct >= minThreshold;
  };

  // Return the median & count of the highest-scoring acoustic windCandidate midiFloat across seg
  // (matching seg.midi or refMidi within +-1 st); if fewer than 3 frames match windCandidates,
  // also consult pure fr.voices on frames without a windCandidate match.
  const getSegmentWindPitchStats = (
    seg: RawNoteSegment,
    refMidi: number
  ): { median: number; count: number } | null => {
    const f0 = Math.max(0, Math.floor(seg.startSec / frameDt));
    const f1 = Math.min(allFrames.length - 1, Math.ceil(seg.endSec / frameDt));
    const vals: number[] = [];
    const fallbackVoiceVals: number[] = [];
    for (let fi = f0; fi <= f1; fi++) {
      const fr = allFrames[fi];
      let bestScore = -1;
      let bestMf: number | null = null;
      for (const wc of fr.windCandidates) {
        if (Math.abs(wc.midi - seg.midi) <= 1 || Math.abs(wc.midi - refMidi) <= 1) {
          if (wc.score > bestScore) {
            bestScore = wc.score;
            bestMf = wc.midiFloat;
          }
        }
      }
      if (bestMf !== null) {
        vals.push(bestMf);
      } else {
        let bestVoiceStr = -1;
        let bestVoiceMf: number | null = null;
        for (const v of fr.voices) {
          if (
            v.fundamentalPurity >= 0.4 &&
            (Math.abs(v.midi - seg.midi) <= 1 || Math.abs(v.midi - refMidi) <= 1) &&
            v.strength > bestVoiceStr
          ) {
            bestVoiceStr = v.strength;
            bestVoiceMf = v.midiFloat;
          }
        }
        if (bestVoiceMf !== null) fallbackVoiceVals.push(bestVoiceMf);
      }
    }
    const mergedVals = vals.length >= 3 ? vals : vals.concat(fallbackVoiceVals);
    if (mergedVals.length < 2) return null;
    mergedVals.sort((a, b) => a - b);
    return { median: mergedVals[Math.floor(mergedVals.length * 0.5)], count: mergedVals.length };
  };

  const getSegmentMedianWindMidiFloat = (seg: RawNoteSegment, refMidi: number): number | null => {
    return getSegmentWindPitchStats(seg, refMidi)?.median ?? null;
  };

  const meanBpAct = (seg: RawNoteSegment, midi: number): number => {
    const b = midi - 21;
    if (b < 0 || b >= basicPitch.numBins) return 0;
    const f0 = Math.max(0, bpTimeSecToFrame(seg.startSec, basicPitch.numFrames));
    const f1 = Math.min(basicPitch.numFrames - 1, bpTimeSecToFrame(seg.endSec, basicPitch.numFrames));
    if (f1 < f0) return 0;
    let sum = 0;
    let cnt = 0;
    for (let f = f0; f <= f1; f++) {
      sum += basicPitch.framesFlat[f * basicPitch.numBins + b];
      cnt++;
    }
    return cnt > 0 ? sum / cnt : 0;
  };

  // Combined Basic Pitch + acoustic ±1st pitch-boundary refinement for wind-ocarina
  // (corrects tuning-drift ±1st errors and preserves strongly confirmed modal/chromatic notes)
  if (leadTarget === "wind-ocarina") {
    const isPitchAllowed = (m: number, strongAcoustic: boolean): boolean =>
      !snapToScale || scalePcs.has(((m % 12) + 12) % 12) || strongAcoustic;

    for (const seg of filteredSegs) {
      const stats = getSegmentWindPitchStats(seg, seg.midi);
      const minFrames = seg.endSec - seg.startSec < 0.25 ? 2 : 3;
      const corrMf = stats ? stats.median - windTuningOffsetSt : null;
      const actLo = meanBpAct(seg, seg.midi - 1);
      const actMid = meanBpAct(seg, seg.midi);
      const actHi = meanBpAct(seg, seg.midi + 1);

      let refined = false;
      // Rule A: Strong acoustic pitch match (also allows strongly confirmed chromatic/modal notes)
      if (stats && stats.count >= minFrames && corrMf !== null) {
        const nearestMidi = Math.round(corrMf);
        const strongAcoustic = stats.count >= 6 && Math.abs(corrMf - nearestMidi) <= 0.3;
        if (
          Math.abs(nearestMidi - seg.midi) === 1 &&
          Math.abs(corrMf - nearestMidi) <= 0.42 &&
          isPitchAllowed(nearestMidi, strongAcoustic)
        ) {
          seg.midi = nearestMidi;
          refined = true;
        }
      }

      // Rule B: Basic Pitch + acoustic agreement for borderline notes (e.g. Eb5 -> D5)
      if (!refined) {
        const altMidi = actLo >= actHi ? seg.midi - 1 : seg.midi + 1;
        const altAct = Math.max(actLo, actHi);
        const strongNeuralAlt =
          altAct >= actMid * 2.0 &&
          altAct >= 0.32 &&
          (corrMf === null || Math.abs(corrMf - altMidi) <= 0.45);
        if (isPitchAllowed(altMidi, strongNeuralAlt)) {
          const bpFavorsAlt =
            altAct >= actMid * 1.15 &&
            altAct >= 0.2 &&
            (corrMf === null || Math.abs(corrMf - altMidi) <= 0.52);
          const bothFavorAlt =
            stats !== null &&
            stats.count >= minFrames &&
            corrMf !== null &&
            Math.round(corrMf) === altMidi &&
            Math.abs(corrMf - altMidi) <= 0.48 &&
            altAct >= actMid * 0.7;
          if (bpFavorsAlt || bothFavorAlt) {
            seg.midi = altMidi;
          }
        }
      }
    }
  }

  const mergeSamePitchSegs = (segs: RawNoteSegment[]): RawNoteSegment[] => {
    const out: RawNoteSegment[] = [];
    for (const seg of segs) {
      const prev = out[out.length - 1];
      if (isSustainedLead && prev && prev.midi === seg.midi) {
        const gap = seg.startSec - prev.endSec;
        const rawO = getRawNeuralOnset(seg.startSec, seg.midi);
        const tongueDip = hasAcousticTongueDip(prev.endSec, seg.startSec, seg.midi);
        const bandContinues = hasContinuousNeuralPitchBand(prev.endSec, seg.startSec, seg.midi);
        const strongBandContinues = hasContinuousNeuralPitchBand(prev.endSec, seg.startSec, seg.midi, 0.34);
        const shouldMerge =
          (gap <= 0.065 && rawO < 0.54) ||
          (leadTarget === "wind-ocarina" &&
            ((gap <= 0.14 && rawO < 0.78 && !tongueDip) ||
              (gap <= 0.12 && bandContinues && !tongueDip && rawO < 0.88) ||
              (gap <= 0.045 && strongBandContinues && rawO < 0.72)));
        if (shouldMerge) {
          prev.endSec = Math.max(prev.endSec, seg.endSec);
          continue;
        }
      }
      out.push({ ...seg });
    }
    return out;
  };

  // Pass 1: Merge same-pitch vibrato splits first so prev durations are intact before wobble smoothing
  const preMergedSegs = mergeSamePitchSegs(filteredSegs);

  // Pass 2: Conservative 1-semitone un-tongued vibrato wobble smoother for wind-ocarina
  let deWobbledSegs: RawNoteSegment[] = preMergedSegs;
  if (leadTarget === "wind-ocarina" && preMergedSegs.length >= 3) {
    deWobbledSegs = [];
    for (let i = 0; i < preMergedSegs.length; i++) {
      const seg = preMergedSegs[i];
      const prev = deWobbledSegs[deWobbledSegs.length - 1];
      const next = preMergedSegs[i + 1];
      const dur = seg.endSec - seg.startSec;

      if (prev && next) {
        const gapBefore = seg.startSec - prev.endSec;
        const gapAfter = next.startSec - seg.endSec;
        const semitoneDiff = Math.abs(seg.midi - prev.midi);
        const rawSegO = getRawNeuralOnset(seg.startSec, seg.midi);
        const medMf = semitoneDiff === 1 ? getSegmentMedianWindMidiFloat(seg, prev.midi) : null;
        const corrMf = medMf !== null ? medMf - windTuningOffsetSt : null;
        const isUnreachedPitchBend =
          corrMf !== null &&
          rawSegO < 0.75 &&
          ((seg.midi === prev.midi + 1 && corrMf < prev.midi + 0.72) ||
            (seg.midi === prev.midi - 1 && corrMf > prev.midi - 0.72));

        const isSandwichWobble =
          prev.midi === next.midi &&
          semitoneDiff === 1 &&
          gapBefore <= 0.1 &&
          gapAfter <= 0.1 &&
          ((dur < 0.48 && rawSegO < 0.62 && !hasAcousticTongueDip(prev.endSec, seg.startSec, prev.midi)) ||
            (dur < 0.56 && isUnreachedPitchBend) ||
            (dur < 0.52 &&
              rawSegO < 0.65 &&
              !hasAcousticTongueDip(prev.endSec, seg.startSec, prev.midi) &&
              hasContinuousNeuralPitchBand(prev.endSec, seg.startSec, prev.midi, 0.24)));

        const isOppositeTailWobble =
          semitoneDiff === 1 &&
          (seg.midi - prev.midi) * (next.midi - prev.midi) < 0 &&
          prev.endSec - prev.startSec >= 0.42 &&
          gapBefore <= 0.1 &&
          ((dur < 0.44 && rawSegO < 0.56 && !hasAcousticTongueDip(prev.endSec, seg.startSec, prev.midi)) ||
            (dur < 0.54 && isUnreachedPitchBend));

        if (isSandwichWobble || isOppositeTailWobble) {
          prev.endSec = Math.max(prev.endSec, seg.endSec);
          continue;
        }
      }
      deWobbledSegs.push(seg);
    }
  }

  // Pass 3: Re-merge any adjacent same-pitch notes newly united by wobble removal
  const mergedSegs = mergeSamePitchSegs(deWobbledSegs);

  // Leading intro-tail check (run after vibrato merging so held piano sustain notes count as 1 segment):
  // catches both low-windConfidence and soft/decaying high-windConfidence solo-piano arpeggio tails
  // (e.g. a quiet rising C5-F5-C6 sustain fade right before the Ocarina enters)!
  let droppedIntroCount = 0;
  if (
    leadTarget === "wind-ocarina" &&
    mergedSegs.length >= 16 &&
    mergedSegs[0].startSec >= rangeStart + 3.0
  ) {
    let splitIdx = -1;
    for (let i = 0; i < Math.min(10, mergedSegs.length - 1); i++) {
      if (mergedSegs[i].endSec - mergedSegs[0].startSec > 4.5) break;
      if (mergedSegs[i + 1].startSec - mergedSegs[i].endSec >= 0.45) {
        splitIdx = i + 1;
        break;
      }
    }
    if (splitIdx > 0) {
      let voicedDur = 0;
      for (let i = 0; i < splitIdx; i++) {
        voicedDur += mergedSegs[i].endSec - mergedSegs[i].startSec;
      }
      if (voicedDur < 3.6) {
        const calcAvgWind = (from: number, to: number) => {
          let sum = 0;
          let cnt = 0;
          for (let i = from; i < to; i++) {
            const s = mergedSegs[i];
            const f0 = Math.max(0, Math.floor(s.startSec / frameDt));
            const f1 = Math.min(allFrames.length - 1, Math.ceil(s.endSec / frameDt));
            for (let fi = f0; fi <= f1; fi++) {
              sum += allFrames[fi].windConfidence;
              cnt++;
            }
          }
          return cnt > 0 ? sum / cnt : 0;
        };
        const calcAvgUpperRms = (from: number, to: number) => {
          let sum = 0;
          let cnt = 0;
          for (let i = from; i < to; i++) {
            const s = mergedSegs[i];
            const f0 = Math.max(0, Math.floor(s.startSec / frameDt));
            const f1 = Math.min(allFrames.length - 1, Math.ceil(s.endSec / frameDt));
            for (let fi = f0; fi <= f1; fi++) {
              sum += allFrames[fi].upperRms;
              cnt++;
            }
          }
          return cnt > 0 ? sum / cnt : 0;
        };
        const firstNoteWind = calcAvgWind(0, 1);
        const clusterAvgWind = calcAvgWind(0, splitIdx);
        const clusterAvgUpperRms = calcAvgUpperRms(0, splitIdx);
        const mainAvgUpperRms = calcAvgUpperRms(splitIdx, Math.min(mergedSegs.length, splitIdx + 24));
        const lastSeg = mergedSegs[splitIdx - 1];
        const lastDur = lastSeg.endSec - lastSeg.startSec;
        let tailDecayRatio = 1;
        if (lastDur >= 0.45) {
          const f0 = Math.max(0, Math.floor(lastSeg.startSec / frameDt));
          const f1 = Math.min(allFrames.length - 1, Math.ceil(lastSeg.endSec / frameDt));
          const frameCount = f1 - f0 + 1;
          const split = f0 + Math.max(2, Math.floor(frameCount * 0.3));
          let earlyMax = 0;
          let lateSum = 0;
          let lateCnt = 0;
          for (let fi = f0; fi <= f1; fi++) {
            const rms = allFrames[fi].upperRms;
            if (fi < split) {
              if (rms > earlyMax) earlyMax = rms;
            } else {
              lateSum += rms;
              lateCnt++;
            }
          }
          const lateAvg = lateCnt > 0 ? lateSum / lateCnt : 0;
          tailDecayRatio = earlyMax > 1e-5 ? lateAvg / earlyMax : 1;
        }
        const isLowWindTail =
          clusterAvgWind < 0.65 || (firstNoteWind < 0.4 && clusterAvgWind < 0.75);
        const isQuietIntroTail =
          mainAvgUpperRms > 1e-5 && clusterAvgUpperRms < mainAvgUpperRms * 0.66;
        const isDecayingSustainTail = lastDur >= 0.45 && tailDecayRatio < 0.58;
        if (isLowWindTail || isQuietIntroTail || isDecayingSustainTail) {
          mergedSegs.splice(0, splitIdx);
          droppedIntroCount = splitIdx;
        }
      }
    }
  }

  let firstLeadDiag = mergedSegs.length > 0 ? `lead0=${mergedSegs[0].startSec.toFixed(2)}s` : "lead0=none";
  if (leadTarget === "wind-ocarina") {
    firstLeadDiag += `,tune=${Math.round(windTuningOffsetSt * 100)}c`;
  }
  if (droppedIntroCount > 0) {
    firstLeadDiag += `,dropIntro=${droppedIntroCount}`;
  }
  if (mergedSegs.length >= 2) {
    let diagSplit = -1;
    for (let i = 0; i < Math.min(10, mergedSegs.length - 1); i++) {
      if (mergedSegs[i + 1].startSec - mergedSegs[i].endSec >= 0.35) {
        diagSplit = i + 1;
        break;
      }
    }
    if (diagSplit > 0) {
      const gap = mergedSegs[diagSplit].startSec - mergedSegs[diagSplit - 1].endSec;
      const avgField = (from: number, to: number, pick: (fr: AnalysisFrame) => number) => {
        let sum = 0;
        let cnt = 0;
        for (let i = from; i < to; i++) {
          const s = mergedSegs[i];
          const f0 = Math.max(0, Math.floor(s.startSec / frameDt));
          const f1 = Math.min(allFrames.length - 1, Math.ceil(s.endSec / frameDt));
          for (let fi = f0; fi <= f1; fi++) {
            sum += pick(allFrames[fi]);
            cnt++;
          }
        }
        return cnt > 0 ? sum / cnt : 0;
      };
      const w0 = avgField(0, 1, (fr) => fr.windConfidence);
      const wAvg = avgField(0, diagSplit, (fr) => fr.windConfidence);
      const rmsCluster = avgField(0, diagSplit, (fr) => fr.upperRms);
      const rmsMain = avgField(diagSplit, Math.min(mergedSegs.length, diagSplit + 24), (fr) => fr.upperRms);
      const rmsRatio = rmsMain > 1e-5 ? rmsCluster / rmsMain : 1;
      const lastSeg = mergedSegs[diagSplit - 1];
      let dec = 1;
      const f0 = Math.max(0, Math.floor(lastSeg.startSec / frameDt));
      const f1 = Math.min(allFrames.length - 1, Math.ceil(lastSeg.endSec / frameDt));
      const split = f0 + Math.max(2, Math.floor((f1 - f0 + 1) * 0.3));
      let earlyMax = 0;
      let lateSum = 0;
      let lateCnt = 0;
      for (let fi = f0; fi <= f1; fi++) {
        const rms = allFrames[fi].upperRms;
        if (fi < split) {
          if (rms > earlyMax) earlyMax = rms;
        } else {
          lateSum += rms;
          lateCnt++;
        }
      }
      if (earlyMax > 1e-5 && lateCnt > 0) dec = (lateSum / lateCnt) / earlyMax;
      firstLeadDiag += `(n=${diagSplit},gap=${gap.toFixed(2)},w0=${w0.toFixed(2)},w=${wAvg.toFixed(2)},rms=${rmsRatio.toFixed(2)},dec=${dec.toFixed(2)})`;
    }
  }

  // Populate frameLeadMidi for backing subtraction
  for (const seg of mergedSegs) {
    const f0 = Math.max(0, Math.floor(seg.startSec / frameDt) - startFrameIdx);
    const f1 = Math.min(regionLen, Math.ceil(seg.endSec / frameDt) - startFrameIdx);
    for (let fi = f0; fi < f1; fi++) {
      frameLeadMidi[fi] = seg.midi;
    }
  }

  backingNotesPool.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);

  return {
    leadSegments: mergedSegs,
    backingNotesPool,
    frameLeadMidi,
    startFrameIdx,
    firstLeadDiag,
  };
}

export function buildScoreFromAnalysis(
  analysis: AudioAnalysisData,
  baseScore: ScoreDocument,
  options: TranscriptionOptions
): TranscriptionPreviewResult {
  const bpm = Math.max(40, Math.min(220, Math.round(options.bpm || analysis.detectedBpm)));
  // Use sub-BPM precision when user hasn't manually overridden BPM, eliminating beat drift on 2-4 min recordings
  const effectiveBpm =
    bpm === analysis.detectedBpm && analysis.detectedBpmFloat >= 40 && analysis.detectedBpmFloat <= 220
      ? analysis.detectedBpmFloat
      : bpm;
  const secPerBeat = 60 / effectiveBpm;
  const ts = options.timeSignature;
  const measureCapBeats = getMeasureCapacityBeats(ts);
  const measureDurSec = measureCapBeats * secPerBeat;
  const stepBeats = options.gridStepBeats;
  const stepsPerMeasure = Math.max(2, Math.round(measureCapBeats / stepBeats));

  const rangeStart = Math.max(0, options.rangeStartSec ?? options.firstBeatSec);
  const rangeEnd = Math.min(
    analysis.analyzedDurationSec,
    options.rangeEndSec ?? analysis.musicEndSec
  );

  const startFrameIdx = Math.max(0, Math.floor(rangeStart / analysis.frameDt));
  const endFrameIdx = Math.min(analysis.frames.length, Math.ceil(rangeEnd / analysis.frameDt));
  const regionFrames = analysis.frames.slice(startFrameIdx, endFrameIdx);

  const usingBasicPitch = Boolean(options.useBasicPitch && analysis.basicPitch);
  let leadSegments: RawNoteSegment[];
  let frameLeadMidi: Int16Array;
  let backingNotesPool: BasicPitchNoteEvent[] = [];
  let pluckedCuePool: BasicPitchNoteEvent[] = [];
  let firstLeadDiag: string | undefined;

  if (usingBasicPitch && analysis.basicPitch) {
    const bpDecoded = decodeLeadAndBackingFromBasicPitch({
      basicPitch: analysis.basicPitch,
      allFrames: analysis.frames,
      frameDt: analysis.frameDt,
      rangeStart,
      rangeEnd,
      keyFifths: options.keyFifths,
      leadTarget: options.leadTarget,
      leadSensitivity: options.leadSensitivity,
      snapToScale: options.snapToScale,
      sections: analysis.sections,
    });
    leadSegments = bpDecoded.leadSegments;
    frameLeadMidi = bpDecoded.frameLeadMidi;
    backingNotesPool = bpDecoded.backingNotesPool;
    firstLeadDiag = bpDecoded.firstLeadDiag;

    // Decode crisp plucked notes (with inferOnsets: true) for Guitar/Guzheng/Piano Intro & Interlude melodies
    const sens = Math.max(0.15, Math.min(0.9, options.leadSensitivity));
    pluckedCuePool = decodeBasicPitchNotes(analysis.basicPitch, {
      onsetThreshold: Math.max(0.24, Math.min(0.58, 0.62 - sens * 0.38)),
      frameThreshold: Math.max(0.16, Math.min(0.38, 0.38 - sens * 0.26)),
      minNoteLengthFrames: 3,
      inferOnsets: true,
      melodiaTrick: true,
      energyTolerance: 8,
      minMidi: MIN_MIDI,
      maxMidi: MAX_MIDI,
    }).filter((ev) => ev.endTimeSeconds > rangeStart - 0.05 && ev.startTimeSeconds < rangeEnd + 0.05);

    // Hybrid HD ONNX merge (RMVPE + Basic Pitch or YourMT3+ + RMVPE + Basic Pitch)
    if (
      (options.engineMode === "hd-fast" || options.engineMode === "hd-studio") &&
      (analysis.rmvpe || analysis.yourMt3)
    ) {
      const hybrid = mergeHybridLeadAndBacking({
        mode: options.engineMode,
        basicPitch: analysis.basicPitch,
        bpLeadSegments: leadSegments,
        bpBackingNotesPool: backingNotesPool,
        bpPluckedCuePool: pluckedCuePool,
        rmvpe: analysis.rmvpe ?? null,
        yourMt3: analysis.yourMt3 ?? null,
        allFrames: analysis.frames,
        frameDt: analysis.frameDt,
        rangeStart,
        rangeEnd,
        keyFifths: options.keyFifths,
        leadTarget: options.leadTarget,
        snapToScale: options.snapToScale,
      });
      leadSegments = hybrid.leadSegments;
      backingNotesPool = hybrid.backingNotesPool;
      pluckedCuePool = hybrid.pluckedCuePool;
      frameLeadMidi = hybrid.frameLeadMidi;
      firstLeadDiag = hybrid.firstLeadDiag;
    }
  } else {
    const dspDecoded = decodeLeadFromMultiF0({
      frames: regionFrames,
      frameDt: analysis.frameDt,
      medianRms: analysis.medianRms,
      p85UpperRms: analysis.p85UpperRms,
      keyFifths: options.keyFifths,
      isPentatonic: analysis.isPentatonic,
      leadTarget: options.leadTarget,
      leadSensitivity: options.leadSensitivity,
      snapToScale: options.snapToScale,
    });
    leadSegments = dspDecoded.leadSegments;
    frameLeadMidi = dspDecoded.frameLeadMidi;
  }

  // When a section pill is selected, snap its start to the nearest beat on the global beat grid
  // so Beat 1 alignment never drifts off by 0.25-0.5s!
  let effectiveStartSec: number;
  if (options.rangeStartSec !== undefined && options.rangeStartSec > options.firstBeatSec + 0.1) {
    const kBeats = Math.round((options.rangeStartSec - options.firstBeatSec) / secPerBeat);
    effectiveStartSec = Math.max(0, options.firstBeatSec + kBeats * secPerBeat);
  } else {
    effectiveStartSec = Math.max(0, options.firstBeatSec);
  }

  const silenceRms = Math.max(0.0018, analysis.medianRms * 0.14);
  let lastActiveSec = effectiveStartSec + measureDurSec;
  for (let i = regionFrames.length - 1; i >= 0; i--) {
    if (regionFrames[i].totalRms >= silenceRms) {
      lastActiveSec = Math.max(lastActiveSec, regionFrames[i].timeSec + analysis.frameDt);
      break;
    }
  }
  const maxMeasures = options.maxMeasures ?? 128;
  const totalMeasures = Math.max(
    1,
    Math.min(
      maxMeasures,
      Math.ceil(Math.max(measureDurSec, lastActiveSec - effectiveStartSec) / measureDurSec)
    )
  );

  const totalSteps = totalMeasures * stepsPerMeasure;
  const gridMidi = new Int16Array(totalSteps).fill(-1);
  const gridIsNewAttack = new Uint8Array(totalSteps);
  const gridSegStartSec = new Float32Array(totalSteps).fill(-1);

  let prevQuantS0 = -1;
  let prevSegDur = 0;
  for (let idxSeg = 0; idxSeg < leadSegments.length; idxSeg++) {
    const seg = leadSegments[idxSeg];
    const relStartBeats = (seg.startSec - effectiveStartSec) / secPerBeat;
    const relEndBeats = (seg.endSec - effectiveStartSec) / secPerBeat;
    if (relEndBeats <= 0) continue;
    let s0 = Math.max(0, Math.round(relStartBeats / stepBeats));
    let s1 = Math.min(totalSteps, Math.max(s0 + 1, Math.round(relEndBeats / stepBeats)));
    if (s0 >= totalSteps) continue;

    const nextSeg = leadSegments[idxSeg + 1];
    const nextS0 = nextSeg
      ? Math.round(((nextSeg.startSec - effectiveStartSec) / secPerBeat) / stepBeats)
      : totalSteps;

    // Collision-safe bump: prevent a distinct note from overwriting the previous note on the same step
    if (
      s0 === prevQuantS0 &&
      prevSegDur >= 0.14 &&
      s0 + 1 < totalSteps &&
      (s1 > s0 + 1 || !nextSeg || nextS0 > s0 + 1)
    ) {
      s0 = s0 + 1;
      s1 = Math.min(totalSteps, Math.max(s0 + 1, s1));
    }

    // Prevent a note from bleeding past the next note's quantized onset
    if (nextSeg && nextS0 > s0 && s1 > nextS0) {
      s1 = nextS0;
    }

    gridIsNewAttack[s0] = 1;
    gridSegStartSec[s0] = seg.startSec;
    for (let s = s0; s < s1; s++) gridMidi[s] = seg.midi;
    prevQuantS0 = s0;
    prevSegDur = seg.endSec - seg.startSec;
  }

  // Optional 1-step short-rest cleanup (OFF by default)
  if (options.reduceShortRests) {
    const maxAbsorbSteps = Math.max(1, Math.round(0.5 / stepBeats));
    let s = 0;
    while (s < totalSteps) {
      if (gridMidi[s] < 0) {
        let rEnd = s;
        while (rEnd < totalSteps && gridMidi[rEnd] < 0) rEnd++;
        if (
          rEnd - s <= maxAbsorbSteps &&
          s > 0 &&
          gridMidi[s - 1] >= 0 &&
          rEnd < totalSteps &&
          gridMidi[rEnd] >= 0
        ) {
          const prevPitch = gridMidi[s - 1];
          for (let k = s; k < rEnd; k++) {
            gridMidi[k] = prevPitch;
            gridIsNewAttack[k] = 0;
          }
          if (
            options.leadTarget === "wind-ocarina" &&
            gridMidi[rEnd] === prevPitch &&
            usingBasicPitch &&
            analysis.basicPitch
          ) {
            const b = prevPitch - 21;
            if (b >= 0 && b < analysis.basicPitch.numBins) {
              const atkSec =
                gridSegStartSec[rEnd] >= 0
                  ? gridSegStartSec[rEnd]
                  : effectiveStartSec + rEnd * stepBeats * secPerBeat;
              const fC = bpTimeSecToFrame(atkSec, analysis.basicPitch.numFrames);
              let maxO = 0;
              for (
                let f = Math.max(0, fC - 3);
                f <= Math.min(analysis.basicPitch.numFrames - 1, fC + 3);
                f++
              ) {
                const v = analysis.basicPitch.onsetsFlat[f * analysis.basicPitch.numBins + b];
                if (v > maxO) maxO = v;
              }
              if (maxO < 0.62) {
                gridIsNewAttack[rEnd] = 0;
              }
            }
          }
        }
        s = rEnd;
      } else {
        s++;
      }
    }
  }

  const aggregateBackingSpan = (t0: number, t1: number) => {
    const chroma = new Float32Array(12);
    const bassPcVotes = new Float32Array(12);
    const bassMidiCounts = new Map<number, number>();
    const residualPitchCounts = new Map<number, number>();
    let lowRmsSum = 0;
    let totalRmsSum = 0;
    let residualVoiceCount = 0;
    let count = 0;

    for (let i = 0; i < regionFrames.length; i++) {
      const fr = regionFrames[i];
      if (fr.timeSec < t0) continue;
      if (fr.timeSec >= t1) break;
      count++;
      lowRmsSum += fr.lowRms;
      totalRmsSum += fr.totalRms;

      const leadM = frameLeadMidi[i];
      const chromaScale = usingBasicPitch ? 0.55 : 0.85;
      for (let pc = 0; pc < 12; pc++) chroma[pc] += fr.backingChroma[pc] * chromaScale;

      if (!usingBasicPitch) {
        for (const v of fr.voices) {
          const isLeadVoice = leadM >= 0 && Math.abs(v.midi - leadM) <= 1;
          if (!isLeadVoice) {
            residualVoiceCount++;
            const pc = ((v.midi % 12) + 12) % 12;
            chroma[pc] += v.strength * 1.85;
            if (v.midi <= 68) {
              residualPitchCounts.set(v.midi, (residualPitchCounts.get(v.midi) ?? 0) + v.strength);
            }
            if (v.midi <= BASS_MAX_MIDI) {
              bassPcVotes[pc] += v.strength;
              bassMidiCounts.set(v.midi, (bassMidiCounts.get(v.midi) ?? 0) + v.strength);
            }
          }
        }
      }
      if (fr.bassMidi !== null && (leadM < 0 || Math.abs(fr.bassMidi - leadM) > 1)) {
        const pc = ((fr.bassMidi % 12) + 12) % 12;
        const bWt = fr.bassStrength * (usingBasicPitch ? 0.45 : 0.85);
        bassPcVotes[pc] += bWt;
        bassMidiCounts.set(fr.bassMidi, (bassMidiCounts.get(fr.bassMidi) ?? 0) + bWt);
      }
    }

    // Fuse Basic Pitch neural backing notes for much cleaner Guitar/Piano/Guzheng chords & bass roots!
    if (usingBasicPitch && backingNotesPool.length > 0) {
      const spanDur = Math.max(0.05, t1 - t0);
      for (const bn of backingNotesPool) {
        if (bn.startTimeSeconds >= t1) break;
        if (bn.endTimeSeconds <= t0) continue;
        const overlap = Math.min(t1, bn.endTimeSeconds) - Math.max(t0, bn.startTimeSeconds);
        if (overlap <= 0.015) continue;

        const w = (overlap / spanDur) * bn.amplitude * Math.max(6, count * 0.45);
        const pc = ((bn.pitchMidi % 12) + 12) % 12;
        chroma[pc] += w * 1.65;
        residualVoiceCount += Math.max(1, Math.round(overlap / analysis.frameDt));

        if (bn.pitchMidi <= 70) {
          residualPitchCounts.set(
            bn.pitchMidi,
            (residualPitchCounts.get(bn.pitchMidi) ?? 0) + w
          );
        }
        if (bn.pitchMidi <= BASS_MAX_MIDI) {
          bassPcVotes[pc] += w * 1.35;
          bassMidiCounts.set(bn.pitchMidi, (bassMidiCounts.get(bn.pitchMidi) ?? 0) + w * 1.35);
        }
      }
    }

    let bestBassMidi: number | null = null;
    let bestBassWt = 0;
    for (const [m, wt] of bassMidiCounts.entries()) {
      if (wt > bestBassWt) {
        bestBassWt = wt;
        bestBassMidi = m;
      }
    }

    const topBackingPitches = Array.from(residualPitchCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([m]) => m);

    return {
      chroma,
      bassPcVotes,
      bestBassMidi,
      topBackingPitches,
      avgLowRms: count > 0 ? lowRmsSum / count : 0,
      avgTotalRms: count > 0 ? totalRmsSum / count : 0,
      residualDensity: count > 0 ? residualVoiceCount / Math.max(1, count) : 0,
    };
  };

  const measureSpans = Array.from({ length: totalMeasures }, (_, mi) => {
    const mStart = effectiveStartSec + mi * measureDurSec;
    const mEnd = mStart + measureDurSec;
    const agg = aggregateBackingSpan(mStart, mEnd);
    const lowRatio = agg.avgLowRms / (agg.avgTotalRms + 1e-6);
    const hasBacking =
      agg.avgTotalRms >= silenceRms && (agg.residualDensity >= 0.16 || lowRatio >= 0.24);
    return { mStart, mEnd, agg, hasBacking };
  });

  const hmmChords = decodeChordProgressionHMM(
    measureSpans.map((ms) => ({
      hasBacking: ms.hasBacking,
      chroma: ms.agg.chroma,
      bassPcVotes: ms.agg.bassPcVotes,
    })),
    options.keyFifths
  );

  const measures: Measure[] = [];
  const bars: BarRecognitionSummary[] = [];
  const chordSet = new Set<string>();
  let leadBarsCount = 0;
  let backingBarsCount = 0;
  let backingOnlyBarsCount = 0;
  let totalLeadNotes = 0;
  let totalBackingNotes = 0;

  for (let mi = 0; mi < totalMeasures; mi++) {
    const { mStart, mEnd, agg, hasBacking } = measureSpans[mi];
    const mMid = mStart + measureDurSec * 0.5;
    const stepBase = mi * stepsPerMeasure;

    // Count true Lead steps first so Guitar/Piano Intro cue notes never alter Lead vs Backing-Only classification
    let leadVoicedSteps = 0;
    let firstLeadStep = stepsPerMeasure;
    for (let s = 0; s < stepsPerMeasure; s++) {
      if (gridMidi[stepBase + s] >= 0) {
        leadVoicedSteps++;
        if (s < firstLeadStep) firstLeadStep = s;
      }
    }
    const hasLead = leadVoicedSteps * stepBeats >= 0.45;
    const prevWasBackingOnly = mi > 0 && bars[mi - 1]?.role === "backing-only";

    // On Backing-Only bars (Guitar Intro, Guitar Interlude) — and the leading resting beats of a transition bar
    // right before the Ocarina enters (e.g. Bar 4 before the pickup) — show the Guitar/Piano melody as FNote Cue notes!
    const shouldShowCueMelody =
      usingBasicPitch &&
      hasBacking &&
      pluckedCuePool.length > 0 &&
      (!hasLead || (prevWasBackingOnly && firstLeadStep >= Math.max(2, Math.round(1.5 / stepBeats))));

    const cueFillLimit = !hasLead ? stepsPerMeasure : firstLeadStep;
    const { cueMidi, cueAttack } = shouldShowCueMelody
      ? extractBackingCueMelodyGrid({
          pluckedNotes: pluckedCuePool,
          mStart,
          mEnd,
          secPerBeat,
          stepBeats,
          stepsPerMeasure,
          fillLimitSteps: cueFillLimit,
          keyFifths: options.keyFifths,
          snapToScale: options.snapToScale,
          reduceShortRests: options.reduceShortRests,
        })
      : { cueMidi: null, cueAttack: null };

    const leadNotes: NoteEvent[] = [];
    let cursor = 0;
    while (cursor < stepsPerMeasure) {
      const realLeadM = gridMidi[stepBase + cursor];
      const useCueHere = realLeadM < 0 && cueMidi !== null && cueMidi[cursor] >= 0;
      const mVal = useCueHere ? cueMidi[cursor] : realLeadM;

      let runLen = 1;
      while (cursor + runLen < stepsPerMeasure) {
        const nextRealM = gridMidi[stepBase + cursor + runLen];
        const nextUseCue = nextRealM < 0 && cueMidi !== null && cueMidi[cursor + runLen] >= 0;
        const nextVal = nextUseCue ? cueMidi[cursor + runLen] : nextRealM;
        if (nextVal !== mVal || nextUseCue !== useCueHere) break;
        if (mVal >= 0) {
          const isNewAtk = useCueHere
            ? cueAttack?.[cursor + runLen] === 1
            : gridIsNewAttack[stepBase + cursor + runLen] === 1;
          if (isNewAtk) break;
        }
        runLen++;
      }

      const runBeats = runLen * stepBeats;
      if (mVal < 0) {
        leadNotes.push(...decomposeBeatsToEvents(runBeats, null, true, false));
      } else {
        const nextStepIdx = stepBase + cursor + runLen;
        const tiesAcrossBar =
          !useCueHere &&
          cursor + runLen === stepsPerMeasure &&
          nextStepIdx < totalSteps &&
          gridMidi[nextStepIdx] === mVal &&
          gridIsNewAttack[nextStepIdx] === 0;
        const pieces = decomposeBeatsToEvents(runBeats, mVal, false, tiesAcrossBar);
        if (useCueHere) {
          for (const p of pieces) p.isCue = true;
        }
        leadNotes.push(...pieces);
      }
      cursor += runLen;
    }

    // Build an 8th-step lookup of Track 1 cue melody pitches so Track 2 plays lower bass/chords without doubling the cue melody
    let cueMelodyByEighth: Int16Array | null = null;
    if (cueMidi) {
      const numEighths = Math.max(2, Math.round(measureCapBeats / 0.5));
      cueMelodyByEighth = new Int16Array(numEighths).fill(-1);
      const ratio = 0.5 / stepBeats;
      for (let e = 0; e < numEighths; e++) {
        const idxStep = Math.min(stepsPerMeasure - 1, Math.floor(e * ratio));
        cueMelodyByEighth[e] = cueMidi[idxStep];
      }
    }

    let chordStr = hmmChords[mi] || "";
    let bassHalf1 = agg.bestBassMidi;
    let bassHalf2 = agg.bestBassMidi;

    if (hasBacking && options.allowSplitBarChords && measureCapBeats >= 3 && chordStr) {
      const h1 = aggregateBackingSpan(mStart, mMid);
      const h2 = aggregateBackingSpan(mMid, mEnd);
      bassHalf1 = h1.bestBassMidi ?? agg.bestBassMidi;
      bassHalf2 = h2.bestBassMidi ?? agg.bestBassMidi;
      const splitChords = decodeChordProgressionHMM(
        [
          { hasBacking: true, chroma: h1.chroma, bassPcVotes: h1.bassPcVotes },
          { hasBacking: true, chroma: h2.chroma, bassPcVotes: h2.bassPcVotes },
        ],
        options.keyFifths
      );
      if (splitChords[0] && splitChords[1] && splitChords[0] !== splitChords[1]) {
        chordStr = `${splitChords[0]} ${splitChords[1]}`;
      }
    }

    if (chordStr) chordStr.split(/\s+/).forEach((c) => chordSet.add(c));

    const numBeats = Math.max(1, Math.round(measureCapBeats));
    const beatBackingPitches: Array<number[]> = [];
    const backingSourcePool = !hasLead && pluckedCuePool.length > 0 ? pluckedCuePool : backingNotesPool;
    const useNeuralBacking =
      usingBasicPitch &&
      options.backingMode === "transcribed-backing" &&
      backingSourcePool.length > 0;

    if (options.backingMode === "transcribed-backing" && hasBacking && !useNeuralBacking) {
      for (let b = 0; b < numBeats; b++) {
        const bAgg = aggregateBackingSpan(mStart + b * secPerBeat, mStart + (b + 1) * secPerBeat);
        beatBackingPitches.push(bAgg.topBackingPitches);
      }
    }

    const backingNotes = hasBacking
      ? useNeuralBacking
        ? buildNeuralBackingMeasureNotes({
            backingNotesPool: backingSourcePool,
            mStart,
            mEnd,
            secPerBeat,
            measureCapBeats,
            keyFifths: options.keyFifths,
            snapToScale: options.snapToScale,
            backingInstrument: options.backingInstrument,
            isBackingOnlyBar: !hasLead,
            chordStr,
            bassMidiHalf1: bassHalf1,
            cueMelodyByEighth,
          })
        : buildBackingNotesForMeasure({
            mode: options.backingMode,
            chordStr,
            measureCapBeats,
            beatBackingPitches,
            bassMidiHalf1: bassHalf1,
            bassMidiHalf2: bassHalf2,
          })
      : [];

    const role: BarRecognitionSummary["role"] =
      hasLead && hasBacking
        ? "lead-and-backing"
        : hasLead
        ? "lead-only"
        : hasBacking
        ? "backing-only"
        : "silence";

    if (hasLead) leadBarsCount++;
    if (hasBacking) backingBarsCount++;
    if (role === "backing-only") backingOnlyBarsCount++;

    const playableLeadCount = leadNotes.filter((n) => !n.isRest && !n.isCue).length;
    totalLeadNotes += playableLeadCount;
    totalBackingNotes += backingNotes.length;

    const isBackingOnlyBar = role === "backing-only" && options.markBackingOnlyBars;

    const matchingSection = analysis.sections.find(
      (sec) => sec.startSec >= mStart - measureDurSec * 0.25 && sec.startSec < mEnd - measureDurSec * 0.25
    );

    measures.push({
      id: createId(),
      notes: leadNotes,
      ...(backingNotes.length > 0 ? { backingNotes } : {}),
      ...(chordStr ? { chord: chordStr } : {}),
      ...(isBackingOnlyBar ? { isBackingOnly: true } : {}),
      ...(matchingSection ? { sectionLabel: matchingSection.label } : {}),
    });

    bars.push({
      barNumber: mi + 1,
      startSec: mStart,
      endSec: mEnd,
      role,
      chord: chordStr,
      leadNoteCount: playableLeadCount,
      backingNoteCount: backingNotes.length,
      sectionLabel: matchingSection?.label,
    });
  }

  while (bars.length > 1 && bars[bars.length - 1].role === "silence") {
    bars.pop();
    measures.pop();
  }

  let seenLead = false;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].role === "backing-only") {
      if (!seenLead && i === 0 && !measures[i].sectionLabel) {
        measures[i].sectionLabel = "Intro";
        bars[i].sectionLabel = "Intro";
      } else if (seenLead && i > 0 && bars[i - 1].role !== "backing-only" && !measures[i].sectionLabel) {
        const moreLead = bars.slice(i + 1).some((x) => x.role === "lead-and-backing" || x.role === "lead-only");
        const lbl = moreLead ? "Interlude" : "Outro";
        measures[i].sectionLabel = lbl;
        bars[i].sectionLabel = lbl;
      }
    } else if (bars[i].role === "lead-and-backing" || bars[i].role === "lead-only") {
      if (!seenLead && i > 0 && !measures[i].sectionLabel) {
        measures[i].sectionLabel = options.leadTarget === "wind-ocarina" ? "Ocarina" : "Lead";
        bars[i].sectionLabel = measures[i].sectionLabel;
      }
      seenLead = true;
    }
  }

  const activeBars = Math.max(1, bars.filter((b) => b.role !== "silence").length);
  const leadRatio = leadBarsCount / activeBars;
  const backingRatio = backingBarsCount / activeBars;
  const mixType: MixClassification =
    leadRatio >= 0.2 && backingRatio >= 0.3
      ? "lead-and-backing"
      : leadRatio >= 0.2
      ? "lead-only"
      : "backing-only";

  const cleanTitle = analysis.fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let builtScore: ScoreDocument = {
    ...baseScore,
    id: createId(),
    title: cleanTitle || "Recognized Audio Score",
    subtitle: `Auto-recognized (${analysis.detectedKeyLabel} · ${bpm} BPM)`,
    composer: baseScore.composer || "Audio Transcription",
    arranger: "FNote Audio Recognizer",
    tempo: bpm,
    timeSignature: ts,
    keyFifths: options.keyFifths,
    measures,
    showChords: true,
    showGuitarChords: options.backingInstrument === "guitar",
    showBackingTrack: options.backingMode !== "chords-only" && totalBackingNotes > 0,
    hideBackingOnSheet: false,
    track2Clef: options.backingInstrument === "guitar" ? "treble" : "bass",
    backingTrackVoice: options.backingInstrument,
    backing: {
      ...DEFAULT_BACKING_CONFIG,
      ...(baseScore.backing ?? {}),
      instrument: options.backingInstrument,
      style: options.backingMode === "chords-only" ? analysis.detectedBackingStyle : "off",
      muteLead: false,
      muteBacking: false,
    },
  };

  let autoFitShift = 0;
  if (options.autoFitToInstrument && totalLeadNotes > 0) {
    // 1. Preserve the exact original key (shift = 0) whenever >= 94% of lead notes already fit natively.
    const outAtZero = countOutOfRangeNotes(builtScore);
    const nativeInRangeRatio = (totalLeadNotes - outAtZero) / totalLeadNotes;
    if (nativeInRangeRatio < 0.94) {
      // 2. Next prefer a pure octave shift (+12 / -12 / +24) whenever >= 92% fits —
      // keeps Vocal tracks 100% in-key & in-tune with the attached MP3 instead of shifting +13 off-key!
      let bestOctaveShift = 0;
      let bestOctaveRatio = nativeInRangeRatio;
      for (const oct of [12, -12, 24]) {
        const candScore = transposeScore(builtScore, oct, false);
        const outOct = countOutOfRangeNotes(candScore);
        const ratio = (totalLeadNotes - outOct) / totalLeadNotes;
        if (ratio >= 0.92 && ratio > bestOctaveRatio) {
          bestOctaveRatio = ratio;
          bestOctaveShift = oct;
        }
      }

      if (bestOctaveShift !== 0) {
        autoFitShift = bestOctaveShift;
        builtScore = transposeScore(builtScore, bestOctaveShift, true);
        builtScore.measures.forEach((m, idx) => {
          if (bars[idx]) bars[idx].chord = m.chord ?? "";
        });
      } else {
        const fit = findBestAutoFitShift(builtScore, builtScore.instrument, builtScore.instrumentKey);
        if (fit.shift !== 0 && fit.inRangeCount > totalLeadNotes - outAtZero) {
          autoFitShift = fit.shift;
          builtScore = transposeScore(builtScore, fit.shift, true);
          builtScore.measures.forEach((m, idx) => {
            if (bars[idx]) bars[idx].chord = m.chord ?? "";
          });
        }
      }
    }
  }

  return {
    score: builtScore,
    mixType,
    leadBarsCount,
    backingBarsCount,
    backingOnlyBarsCount,
    totalBars: measures.length,
    totalLeadNotes,
    totalBackingNotes,
    uniqueChords: Array.from(chordSet),
    autoFitShift,
    effectiveOffsetSec: Number(effectiveStartSec.toFixed(3)),
    ...(firstLeadDiag ? { firstLeadDiag } : {}),
    bars,
  };
}

export function getDefaultTranscriptionOptions(
  analysis: AudioAnalysisData,
  _currentScore: ScoreDocument
): TranscriptionOptions {
  return {
    bpm: analysis.detectedBpm,
    timeSignature: analysis.detectedTimeSignature ?? { beats: 4, beatValue: 4 },
    keyFifths: analysis.detectedKeyFifths,
    firstBeatSec: analysis.firstBeatSec,
    leadTarget: analysis.recommendedLeadTarget,
    gridStepBeats: 0.5,
    leadSensitivity: 0.52,
    snapToScale: true,
    reduceShortRests: Boolean(analysis.basicPitch),
    useBasicPitch: Boolean(analysis.basicPitch),
    engineMode:
      analysis.hdEngineUsed === "hd-studio" && analysis.yourMt3
        ? "hd-studio"
        : analysis.hdEngineUsed === "hd-fast" && analysis.rmvpe
        ? "hd-fast"
        : "standard",
    backingMode: analysis.basicPitch
      ? "transcribed-backing"
      : analysis.detectedBackingInstrument === "guitar"
      ? "chords-only"
      : "transcribed-backing",
    backingInstrument: analysis.detectedBackingInstrument,
    markBackingOnlyBars: true,
    autoFitToInstrument: true,
    allowSplitBarChords: false,
    maxMeasures: 128,
  };
}
