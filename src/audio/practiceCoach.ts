import { getFingering, getSoundingMidi, INSTRUMENTS } from "../music/fingerings";
import { parseMeasureChords } from "../music/chords";
import { applyCapoToChord } from "../music/guitarChords";
import { expandPlaybackOrder, getEventBeats, spellMidiNote } from "../music/theory";
import { ScoreDocument } from "../types/music";
import { RecordedTake } from "./recorder";

export interface PitchFrame {
  timeSec: number;
  freqHz: number | null;
  midiFloat: number | null;
  rms: number;
  clarity: number;
}

export interface LiveCoachStatus {
  timeSec: number;
  rms: number;
  detectedHz: number | null;
  detectedMidi: number | null;
  detectedLabel: string | null;
  targetLabel: string | null;
  centsOff: number | null;
  inTune: boolean;
  barNumber: number;
}

export interface ExpectedNoteTarget {
  noteId: string;
  measureId: string;
  barNumber: number;
  writtenMidi: number;
  soundingMidi: number;
  label: string;
  lyric?: string;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ExpectedChordTarget {
  measureId: string;
  barNumber: number;
  symbol: string;
  pitchClasses: number[];
  startSec: number;
  endSec: number;
}

export type NoteGradeStatus =
  | "perfect"
  | "good"
  | "sharp"
  | "flat"
  | "wrong-note"
  | "missed";

export interface NoteReviewItem {
  noteId: string;
  measureId: string;
  barNumber: number;
  label: string;
  lyric?: string;
  expectedMidi: number;
  detectedMidi: number | null;
  detectedLabel: string | null;
  pitchErrorCents: number | null;
  stabilityCents: number | null;
  onsetOffsetMs: number | null;
  status: NoteGradeStatus;
  score: number;
  octaveIssue?: "high" | "low";
}

export interface MeasureReviewItem {
  measureId: string;
  barNumber: number;
  chordSymbol?: string;
  score: number;
  status: "great" | "ok" | "needs-work";
  notes: NoteReviewItem[];
  voicedCoverage?: number;
}

export interface CoachFeedbackTip {
  kind: "strength" | "pitch" | "rhythm" | "breath" | "focus";
  title: string;
  detail: string;
  focusBar?: number;
  focusMeasureId?: string;
}

export interface PracticeReviewReport {
  mode: "lead" | "guitar";
  scoreTitle: string;
  scoreSnapshot: ScoreDocument;
  startMeasureIndex: number;
  instrumentLabel: string;
  tempoBpm: number;
  practiceSpeed: number;
  durationSec: number;
  barsCovered: number;
  totalBars: number;
  overallScore: number;
  grade: "S" | "A" | "B" | "C" | "D";
  pitchScore: number;
  timingScore: number;
  steadinessScore: number;
  completionRate: number;
  avgCentsBias: number | null;
  avgTimingOffsetMs: number | null;
  estimatedLatencyMs: number;
  perfectCount: number;
  goodCount: number;
  issueCount: number;
  missedCount: number;
  totalEvaluatedNotes: number;
  measures: MeasureReviewItem[];
  tips: CoachFeedbackTip[];
  take: RecordedTake | null;
  createdAt: string;
}

export function freqToMidi(freqHz: number): number {
  return 69 + 12 * Math.log2(freqHz / 440);
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * YIN pitch detector (Cheveigné & Kawahara) with parabolic interpolation.
 * Tuned for acoustic wind instruments (ocarina, sáo trúc, tin whistle) and guitar (75 Hz - 2400 Hz).
 */
export function detectPitchYIN(
  buffer: Float32Array,
  sampleRate: number,
  options: { minFreq?: number; maxFreq?: number; rmsThreshold?: number; threshold?: number } = {}
): { freqHz: number; midiFloat: number; clarity: number; rms: number } | null {
  const minFreq = options.minFreq ?? 75;
  const maxFreq = options.maxFreq ?? 2400;
  const rmsThreshold = options.rmsThreshold ?? 0.014;
  const threshold = options.threshold ?? 0.16;

  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    const v = buffer[i];
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / buffer.length);
  if (rms < rmsThreshold) return null;

  const halfLen = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(halfLen - 2, Math.ceil(sampleRate / minFreq));
  if (maxTau <= minTau + 2) return null;

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < halfLen; i++) {
      const delta = buffer[i] - buffer[i + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference function (CMNDF)
  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  // First local minimum below threshold
  let tauEstimate = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Fallback to global minimum if reasonably clear
  if (tauEstimate === -1) {
    let bestVal = 1;
    let bestTau = -1;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (cmndf[tau] < bestVal) {
        bestVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (bestTau === -1 || bestVal > 0.28) return null;
    tauEstimate = bestTau;
  }

  // Parabolic interpolation around tauEstimate for sub-cent precision
  let betterTau = tauEstimate;
  if (tauEstimate > 1 && tauEstimate < maxTau) {
    const s0 = cmndf[tauEstimate - 1];
    const s1 = cmndf[tauEstimate];
    const s2 = cmndf[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-8) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) <= 1) {
        betterTau = tauEstimate + shift;
      }
    }
  }

  const freqHz = sampleRate / betterTau;
  if (!Number.isFinite(freqHz) || freqHz < minFreq || freqHz > maxFreq) return null;

  const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));
  return {
    freqHz,
    midiFloat: freqToMidi(freqHz),
    clarity,
    rms,
  };
}

/**
 * Build the exact expected sounding timeline for the score (merging tied notes cleanly).
 */
export function buildExpectedTimeline(
  score: ScoreDocument,
  effectiveTempoBpm: number,
  startMeasureIndex: number = 0
): {
  notes: ExpectedNoteTarget[];
  chords: ExpectedChordTarget[];
  measureSpans: { measureId: string; barNumber: number; startSec: number; endSec: number; chordSymbol?: string }[];
  totalDurationSec: number;
} {
  const mode = score.notationMode ?? "transposing";
  const capo = score.guitarCapo ?? 0;

  interface RawNote {
    noteId: string;
    measureId: string;
    barNumber: number;
    midi: number | null;
    isRest: boolean;
    isCue: boolean;
    tied?: boolean;
    lyric?: string;
    accidentalPref?: "sharp" | "flat";
    startSec: number;
    durationSec: number;
  }

  const rawNotes: RawNote[] = [];
  const chords: ExpectedChordTarget[] = [];
  const measureSpans: {
    measureId: string;
    barNumber: number;
    startSec: number;
    endSec: number;
    chordSymbol?: string;
  }[] = [];

  let cursorSec = 0.04;
  let lastChordPitchClasses: number[] | null = null;
  let lastChordSymbol: string | undefined;
  const tempoScale = effectiveTempoBpm / Math.max(30, score.tempo || 100);
  let activeTempo = effectiveTempoBpm;
  let activeTimeSig = score.timeSignature;
  for (let mi = 0; mi < startMeasureIndex && mi < score.measures.length; mi++) {
    const m = score.measures[mi];
    if (m.tempo) activeTempo = m.tempo * tempoScale;
    if (m.timeSignature) activeTimeSig = m.timeSignature;
  }

  const playbackOrder = expandPlaybackOrder(score.measures, startMeasureIndex);

  for (const mi of playbackOrder) {
    const m = score.measures[mi];
    if (m.tempo) activeTempo = m.tempo * tempoScale;
    if (m.timeSignature) activeTimeSig = m.timeSignature;
    const mSecPerBeat = 60 / Math.max(30, Math.min(260, activeTempo));
    const mCapBeats = activeTimeSig.beats * (4 / activeTimeSig.beatValue);
    const barNumber = mi + 1;
    const measureStartSec = cursorSec;

    if (m.multiRest && m.multiRest > 1) {
      const measureEndSec = measureStartSec + m.multiRest * mCapBeats * mSecPerBeat;
      measureSpans.push({
        measureId: m.id,
        barNumber,
        startSec: measureStartSec,
        endSec: measureEndSec,
        chordSymbol: lastChordSymbol,
      });
      cursorSec = measureEndSec;
      continue;
    }

    let leadBeats = 0;
    let leadT = measureStartSec;
    for (const ev of m.notes) {
      const b = getEventBeats(ev);
      const durSec = b * mSecPerBeat * (ev.fermata ? 1.65 : 1);
      rawNotes.push({
        noteId: ev.id,
        measureId: m.id,
        barNumber,
        midi: ev.midi,
        isRest: ev.isRest,
        isCue: Boolean(m.isBackingOnly || ev.isCue),
        tied: ev.tied,
        lyric: ev.lyric,
        accidentalPref: ev.accidentalPref,
        startSec: leadT,
        durationSec: durSec,
      });
      leadT += durSec;
      leadBeats += b;
    }

    const backBeats = (m.backingNotes ?? []).reduce(
      (sum, ev) => sum + getEventBeats(ev) * (ev.fermata ? 1.65 : 1),
      0
    );
    const measureBeats =
      leadBeats > 0 || backBeats > 0 ? Math.max(leadBeats, backBeats) : mCapBeats;
    const measureEndSec =
      leadBeats > 0 ? Math.max(leadT, measureStartSec + backBeats * mSecPerBeat) : measureStartSec + measureBeats * mSecPerBeat;

    const parsedChords = parseMeasureChords(m.chord);
    if (parsedChords.length > 0) {
      const segSec = (measureEndSec - measureStartSec) / parsedChords.length;
      parsedChords.forEach((ch, ci) => {
        const displaySym = capo > 0 ? applyCapoToChord(ch.symbol, capo) : ch.symbol;
        const pcs = Array.from(new Set(ch.midiNotes.map((mn) => ((mn % 12) + 12) % 12)));
        chords.push({
          measureId: m.id,
          barNumber,
          symbol: displaySym,
          pitchClasses: pcs,
          startSec: measureStartSec + ci * segSec,
          endSec: measureStartSec + (ci + 1) * segSec,
        });
        lastChordPitchClasses = pcs;
        lastChordSymbol = displaySym;
      });
    } else if (lastChordPitchClasses && lastChordSymbol) {
      chords.push({
        measureId: m.id,
        barNumber,
        symbol: lastChordSymbol,
        pitchClasses: lastChordPitchClasses,
        startSec: measureStartSec,
        endSec: measureEndSec,
      });
    }

    measureSpans.push({
      measureId: m.id,
      barNumber,
      startSec: measureStartSec,
      endSec: measureEndSec,
      chordSymbol: m.chord
        ? capo > 0
          ? applyCapoToChord(m.chord, capo)
          : m.chord
        : lastChordSymbol,
    });

    cursorSec = measureEndSec;
  }

  // Merge tied lead notes into continuous expected targets
  const notes: ExpectedNoteTarget[] = [];
  let skipTied = false;
  for (let i = 0; i < rawNotes.length; i++) {
    const item = rawNotes[i];
    if (skipTied) {
      skipTied = Boolean(
        item.tied &&
          rawNotes[i + 1] &&
          !rawNotes[i + 1].isRest &&
          rawNotes[i + 1].midi === item.midi
      );
      continue;
    }
    if (item.isRest || item.isCue || item.midi === null) continue;

    let totalDur = item.durationSec;
    let k = i;
    while (
      rawNotes[k].tied &&
      rawNotes[k + 1] &&
      !rawNotes[k + 1].isRest &&
      !rawNotes[k + 1].isCue &&
      rawNotes[k + 1].midi === item.midi
    ) {
      k++;
      totalDur += rawNotes[k].durationSec;
    }
    if (k > i) skipTied = true;

    const soundingMidi = getSoundingMidi(item.midi, score.instrument, score.instrumentKey, mode);
    const label = spellMidiNote(item.midi, score.keyFifths, item.accidentalPref).label;

    notes.push({
      noteId: item.noteId,
      measureId: item.measureId,
      barNumber: item.barNumber,
      writtenMidi: item.midi,
      soundingMidi,
      label,
      lyric: item.lyric,
      startSec: item.startSec,
      endSec: item.startSec + totalDur,
      durationSec: totalDur,
    });
  }

  return { notes, chords, measureSpans, totalDurationSec: cursorSec };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stdDev(values: number[], meanVal?: number): number {
  if (values.length < 2) return 0;
  const mean = meanVal ?? values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(variance);
}

function scoreToGrade(score: number): "S" | "A" | "B" | "C" | "D" {
  if (score >= 93) return "S";
  if (score >= 82) return "A";
  if (score >= 68) return "B";
  if (score >= 52) return "C";
  return "D";
}

/**
 * Estimate constant audio/mic latency offset so Windows/Bluetooth buffer delay doesn't penalize timing.
 */
function estimateLatencyOffsetSec(
  frames: PitchFrame[],
  expectedNotes: ExpectedNoteTarget[]
): number {
  const voiced = frames.filter((f) => f.midiFloat !== null);
  if (voiced.length < 5 || expectedNotes.length < 2) return 0;

  let bestOffset = 0;
  let bestHitScore = -1;

  for (let offset = -0.14; offset <= 0.22; offset += 0.02) {
    let scoreSum = 0;
    for (const note of expectedNotes) {
      const winStart = note.startSec + offset;
      const winEnd = note.endSec + offset;
      let matched = 0;
      let total = 0;
      for (const f of voiced) {
        if (f.timeSec < winStart) continue;
        if (f.timeSec > winEnd) break;
        total++;
        const diffCents = Math.abs(((f.midiFloat as number) - note.soundingMidi) * 100);
        if (diffCents <= 65) matched++;
      }
      if (total > 0) {
        scoreSum += matched / total;
      }
    }
    // Slight preference for smaller latency magnitude on ties
    const adjusted = scoreSum - Math.abs(offset) * 0.15;
    if (adjusted > bestHitScore) {
      bestHitScore = adjusted;
      bestOffset = offset;
    }
  }

  return bestOffset;
}

/**
 * Analyze a completed live practice take against the score and generate structured review + tips.
 */
export function analyzePracticeTake(params: {
  score: ScoreDocument;
  frames: PitchFrame[];
  durationSec: number;
  effectiveTempoBpm: number;
  practiceSpeed: number;
  startMeasureIndex?: number;
  mode: "lead" | "guitar";
  take: RecordedTake | null;
}): PracticeReviewReport {
  const {
    score,
    frames,
    durationSec,
    effectiveTempoBpm,
    practiceSpeed,
    startMeasureIndex = 0,
    mode,
    take,
  } = params;

  const timeline = buildExpectedTimeline(score, effectiveTempoBpm, startMeasureIndex);
  const instDef = INSTRUMENTS[score.instrument];
  const instrumentLabel = mode === "guitar" ? "Acoustic Guitar (Chords)" : instDef.name;

  // Evaluate only measures that overlapped with the recorded duration
  const coveredMeasures = timeline.measureSpans.filter(
    (ms) => ms.startSec < Math.max(durationSec - 0.15, 0.5)
  );
  const coveredMeasureIds = new Set(coveredMeasures.map((m) => m.measureId));
  const coveredNotes = timeline.notes.filter(
    (n) => coveredMeasureIds.has(n.measureId) && n.startSec < durationSec - 0.08
  );

  // Latency alignment
  const latencySec = mode === "lead" ? estimateLatencyOffsetSec(frames, coveredNotes) : 0;
  const alignedFrames = frames.map((f) => ({
    ...f,
    timeSec: f.timeSec - latencySec,
  }));

  if (mode === "guitar") {
    return analyzeGuitarTake({
      score,
      startMeasureIndex,
      alignedFrames,
      coveredMeasures,
      chords: timeline.chords.filter((c) => coveredMeasureIds.has(c.measureId)),
      durationSec,
      effectiveTempoBpm,
      practiceSpeed,
      instrumentLabel,
      take,
    });
  }

  const noteReviews: NoteReviewItem[] = [];
  const signedCentsList: number[] = [];
  const absTimingOffsets: number[] = [];
  const signedTimingOffsets: number[] = [];
  const stabilityValues: number[] = [];
  let octaveHighCount = 0;
  let octaveLowCount = 0;

  for (const target of coveredNotes) {
    // Allow small grace padding around note edges for natural human attack/release
    const pad = Math.min(0.09, target.durationSec * 0.2);
    const coreStart = target.startSec + Math.min(0.04, target.durationSec * 0.12);
    const coreEnd = target.endSec - Math.min(0.03, target.durationSec * 0.1);

    const windowFrames = alignedFrames.filter(
      (f) => f.midiFloat !== null && f.timeSec >= target.startSec - pad && f.timeSec <= target.endSec + pad
    );
    const coreFrames = alignedFrames.filter(
      (f) => f.midiFloat !== null && f.timeSec >= coreStart && f.timeSec <= Math.max(coreStart + 0.05, coreEnd)
    );
    const evalFrames = coreFrames.length >= 2 ? coreFrames : windowFrames;

    if (evalFrames.length === 0) {
      noteReviews.push({
        noteId: target.noteId,
        measureId: target.measureId,
        barNumber: target.barNumber,
        label: target.label,
        lyric: target.lyric,
        expectedMidi: target.soundingMidi,
        detectedMidi: null,
        detectedLabel: null,
        pitchErrorCents: null,
        stabilityCents: null,
        onsetOffsetMs: null,
        status: "missed",
        score: 0,
      });
      continue;
    }

    const midis = evalFrames.map((f) => f.midiFloat as number);
    const medMidi = median(midis);
    const centsErr = Math.round((medMidi - target.soundingMidi) * 100);
    const absCents = Math.abs(centsErr);

    // Check for octave overblow/underblow (±1130..1270 cents)
    let octaveIssue: "high" | "low" | undefined;
    if (Math.abs(centsErr - 1200) <= 70) {
      octaveIssue = "high";
      octaveHighCount++;
    } else if (Math.abs(centsErr + 1200) <= 70) {
      octaveIssue = "low";
      octaveLowCount++;
    }

    // Filter out outlier transition frames when measuring breath steadiness
    const inlierCents = midis
      .map((m) => (m - medMidi) * 100)
      .filter((c) => Math.abs(c) <= 120);
    const stability = inlierCents.length >= 2 ? Math.round(stdDev(inlierCents, 0)) : 8;

    // Onset timing: find first voiced frame close to expected note (within 1.5 semitones or first voiced)
    const firstNear =
      windowFrames.find((f) => Math.abs(((f.midiFloat as number) - target.soundingMidi) * 100) <= 150) ??
      windowFrames[0];
    const onsetOffsetMs = firstNear
      ? Math.round((firstNear.timeSec - target.startSec) * 1000)
      : 0;

    let status: NoteGradeStatus;
    let noteScore: number;

    if (absCents <= 24) {
      status = Math.abs(onsetOffsetMs) <= 120 ? "perfect" : "good";
      noteScore = Math.max(82, Math.round(100 - absCents * 0.5 - Math.max(0, Math.abs(onsetOffsetMs) - 70) * 0.08));
    } else if (absCents <= 48) {
      status = "good";
      noteScore = Math.max(68, Math.round(92 - absCents * 0.55));
    } else if (absCents < 88) {
      status = centsErr > 0 ? "sharp" : "flat";
      noteScore = Math.max(42, Math.round(80 - absCents * 0.45));
    } else {
      status = "wrong-note";
      noteScore = octaveIssue ? 38 : 20;
    }

    if (absCents < 150) {
      signedCentsList.push(centsErr);
    }
    stabilityValues.push(stability);
    absTimingOffsets.push(Math.abs(onsetOffsetMs));
    signedTimingOffsets.push(onsetOffsetMs);

    const roundedMidi = Math.round(medMidi);
    const detectedLabel = spellMidiNote(roundedMidi, score.keyFifths).label;

    noteReviews.push({
      noteId: target.noteId,
      measureId: target.measureId,
      barNumber: target.barNumber,
      label: target.label,
      lyric: target.lyric,
      expectedMidi: target.soundingMidi,
      detectedMidi: medMidi,
      detectedLabel,
      pitchErrorCents: centsErr,
      stabilityCents: stability,
      onsetOffsetMs,
      status,
      score: noteScore,
      octaveIssue,
    });
  }

  // Group into measures
  const measureItems: MeasureReviewItem[] = coveredMeasures.map((ms) => {
    const mNotes = noteReviews.filter((n) => n.measureId === ms.measureId);
    const avgScore =
      mNotes.length > 0
        ? Math.round(mNotes.reduce((s, n) => s + n.score, 0) / mNotes.length)
        : 100;
    const status: "great" | "ok" | "needs-work" =
      avgScore >= 82 ? "great" : avgScore >= 62 ? "ok" : "needs-work";
    return {
      measureId: ms.measureId,
      barNumber: ms.barNumber,
      chordSymbol: ms.chordSymbol,
      score: avgScore,
      status,
      notes: mNotes,
    };
  });

  const totalEvaluatedNotes = noteReviews.length;
  const perfectCount = noteReviews.filter((n) => n.status === "perfect").length;
  const goodCount = noteReviews.filter((n) => n.status === "good").length;
  const missedCount = noteReviews.filter((n) => n.status === "missed").length;
  const issueCount = totalEvaluatedNotes - perfectCount - goodCount - missedCount;

  const playedNotes = noteReviews.filter((n) => n.status !== "missed");
  const completionRate =
    totalEvaluatedNotes > 0 ? Math.round((playedNotes.length / totalEvaluatedNotes) * 100) : 0;

  // Pitch score across evaluated notes
  const pitchScore =
    totalEvaluatedNotes > 0
      ? Math.round(noteReviews.reduce((s, n) => s + n.score, 0) / totalEvaluatedNotes)
      : 0;

  // Timing score from onset offsets
  const avgAbsTiming =
    absTimingOffsets.length > 0
      ? absTimingOffsets.reduce((s, v) => s + v, 0) / absTimingOffsets.length
      : 180;
  const timingScore =
    playedNotes.length > 0
      ? Math.max(25, Math.min(100, Math.round(104 - avgAbsTiming * 0.34)))
      : 0;

  // Steadiness score from breath/pitch variance
  const avgStability =
    stabilityValues.length > 0
      ? stabilityValues.reduce((s, v) => s + v, 0) / stabilityValues.length
      : 35;
  const steadinessScore =
    playedNotes.length > 0
      ? Math.max(25, Math.min(100, Math.round(105 - avgStability * 1.45)))
      : 0;

  const overallScore =
    totalEvaluatedNotes === 0
      ? 0
      : Math.round(
          pitchScore * 0.54 + timingScore * 0.24 + steadinessScore * 0.14 + completionRate * 0.08
        );

  const avgCentsBias =
    signedCentsList.length > 0
      ? Math.round(signedCentsList.reduce((s, v) => s + v, 0) / signedCentsList.length)
      : null;
  const avgTimingOffsetMs =
    signedTimingOffsets.length > 0
      ? Math.round(signedTimingOffsets.reduce((s, v) => s + v, 0) / signedTimingOffsets.length)
      : null;

  // Generate personalized, actionable coaching tips
  const tips = generateLeadCoachingTips({
    score,
    overallScore,
    pitchScore,
    timingScore,
    steadinessScore,
    completionRate,
    avgCentsBias,
    avgTimingOffsetMs,
    avgStability,
    octaveHighCount,
    octaveLowCount,
    measureItems,
    noteReviews,
  });

  return {
    mode: "lead",
    scoreTitle: score.title || "Untitled Melody",
    scoreSnapshot: { ...score, tempo: Math.round(effectiveTempoBpm) },
    startMeasureIndex,
    instrumentLabel,
    tempoBpm: Math.round(effectiveTempoBpm),
    practiceSpeed,
    durationSec,
    barsCovered: coveredMeasures.length,
    totalBars: score.measures.length,
    overallScore,
    grade: scoreToGrade(overallScore),
    pitchScore,
    timingScore,
    steadinessScore,
    completionRate,
    avgCentsBias,
    avgTimingOffsetMs,
    estimatedLatencyMs: Math.round(latencySec * 1000),
    perfectCount,
    goodCount,
    issueCount,
    missedCount,
    totalEvaluatedNotes,
    measures: measureItems,
    tips,
    take,
    createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
}

function generateLeadCoachingTips(ctx: {
  score: ScoreDocument;
  overallScore: number;
  pitchScore: number;
  timingScore: number;
  steadinessScore: number;
  completionRate: number;
  avgCentsBias: number | null;
  avgTimingOffsetMs: number | null;
  avgStability: number;
  octaveHighCount: number;
  octaveLowCount: number;
  measureItems: MeasureReviewItem[];
  noteReviews: NoteReviewItem[];
}): CoachFeedbackTip[] {
  const tips: CoachFeedbackTip[] = [];
  const isSao = ctx.score.instrument.startsWith("sao-truc");
  const isWhistle =
    ctx.score.instrument === "tin-whistle" ||
    ctx.score.instrument === "recorder" ||
    ctx.score.instrument === "hulusi";
  const isGuitarLead = ctx.score.instrument === "guitar";
  const isKalimba = ctx.score.instrument === "kalimba-17";
  const isOcarina = !isSao && !isWhistle && !isGuitarLead && !isKalimba;

  if (ctx.completionRate < 25) {
    tips.push({
      kind: "focus",
      title: "Low microphone pickup detected",
      detail:
        "Most notes weren't clearly heard. Move closer to your microphone, play at a comfortable volume, or use headphones for the backing track so your instrument stands out cleanly.",
    });
    return tips;
  }

  // 1. Highlight strongest area
  const bestBars = ctx.measureItems.filter((m) => m.notes.length > 0 && m.score >= 85);
  if (bestBars.length > 0) {
    const barList = bestBars
      .slice(0, 4)
      .map((b) => `Bar ${b.barNumber}`)
      .join(", ");
    tips.push({
      kind: "strength",
      title:
        ctx.overallScore >= 85
          ? "Expressive, accurate run!"
          : "Strong phrasing in key sections",
      detail: `${barList}${bestBars.length > 4 ? ` (+${bestBars.length - 4} more)` : ""} locked right into pitch and groove. Keep that same relaxed breath control across the whole piece.`,
    });
  }

  // 2. Pitch bias advice tailored to wind acoustics
  if (ctx.avgCentsBias !== null && Math.abs(ctx.avgCentsBias) >= 16) {
    if (ctx.avgCentsBias > 0) {
      tips.push({
        kind: "pitch",
        title: `Slightly sharp overall (+${ctx.avgCentsBias}¢)`,
        detail: isOcarina
          ? "On ocarina, blowing a little too hard pushes notes sharp. Try softening your breath pressure slightly — especially on higher notes — to settle right on pitch."
          : isSao
          ? "Your sáo trúc averaged sharp — roll the blowhole slightly inward toward your lip or relax your airstream speed."
          : "Your tin whistle averaged sharp — ease your breath slightly or slide the mouthpiece tuning joint out 1–2 mm if tunable.",
      });
    } else {
      tips.push({
        kind: "pitch",
        title: `Slightly flat overall (${ctx.avgCentsBias}¢)`,
        detail: isOcarina
          ? "Support your airstream a touch firmer (use warm, steady diaphragm pressure) and double-check that every covered hole seals cleanly."
          : isSao
          ? "Roll the sáo trúc embouchure slightly outward and focus the air jet cleanly across the edge to brighten the pitch."
          : "Increase breath support slightly on low/middle notes so the whistle speaks at full concert pitch.",
      });
    }
  } else if (ctx.pitchScore >= 82) {
    tips.push({
      kind: "pitch",
      title: "Centered intonation",
      detail: `Average pitch bias was just ${ctx.avgCentsBias !== null ? `${ctx.avgCentsBias >= 0 ? "+" : ""}${ctx.avgCentsBias}¢` : "0¢"} — right in the sweet spot!`,
    });
  }

  // 3. Octave register advice
  if (ctx.octaveHighCount >= 2 || ctx.octaveLowCount >= 2) {
    tips.push({
      kind: "breath",
      title:
        ctx.octaveHighCount >= ctx.octaveLowCount
          ? "Watch octave overblowing"
          : "Register break dropped an octave",
      detail:
        ctx.octaveHighCount >= ctx.octaveLowCount
          ? "Several notes jumped an octave higher than written. Ease breath velocity on lower-register passages."
          : "A few high-register notes spoke an octave lower. Aim a faster, more focused airstream for upper-octave notes.",
    });
  }

  // 4. Breath steadiness
  if (ctx.avgStability > 24) {
    tips.push({
      kind: "breath",
      title: "Smooth out breath steadiness",
      detail: `Held notes fluctuated by about ±${Math.round(ctx.avgStability)}¢. Try long-tone warmups focusing on even airflow from attack to release.`,
    });
  }

  // 5. Timing & speed advice
  if (ctx.timingScore < 76 && ctx.avgTimingOffsetMs !== null) {
    const dir = ctx.avgTimingOffsetMs > 20 ? "behind the beat" : ctx.avgTimingOffsetMs < -20 ? "ahead of the beat (rushing)" : "uneven";
    tips.push({
      kind: "rhythm",
      title: `Timing drifted ${dir}`,
      detail:
        "Try dropping Let's Play speed to 75% with the Metronome toggled on, then step back up to 90% and 100% once transitions feel effortless.",
    });
  }

  // 6. Specific tricky bars to drill
  const weakBars = ctx.measureItems
    .filter((m) => m.notes.length > 0 && m.score < 70)
    .sort((a, b) => a.score - b.score);

  if (weakBars.length > 0) {
    const worst = weakBars[0];
    const problemNotes = worst.notes
      .filter((n) => n.status !== "perfect" && n.status !== "good")
      .slice(0, 3)
      .map((n) => {
        const fing = getFingering(
          n.expectedMidi,
          ctx.score.instrument,
          ctx.score.instrumentKey,
          ctx.score.notationMode ?? "transposing"
        );
        return fing?.hint ? `${n.label} (${fing.hint})` : n.label;
      });
    tips.push({
      kind: "focus",
      title: `Priority drill: Bar ${worst.barNumber} (${worst.score}%)`,
      detail:
        problemNotes.length > 0
          ? `Focus on ${problemNotes.join(", ")} in Bar ${worst.barNumber}${weakBars.length > 1 ? ` and Bar ${weakBars[1].barNumber}` : ""}. Click "Drill Bar ${worst.barNumber}" below to practice that transition.`
          : `Bar ${worst.barNumber} had the lowest score — click "Drill Bar ${worst.barNumber}" below to loop through it.`,
      focusBar: worst.barNumber,
      focusMeasureId: worst.measureId,
    });
  }

  return tips.slice(0, 5);
}

/**
 * Guitar Mode analysis: evaluates strumming consistency, rhythmic presence, and harmonic alignment with chord tones.
 */
function analyzeGuitarTake(params: {
  score: ScoreDocument;
  startMeasureIndex: number;
  alignedFrames: PitchFrame[];
  coveredMeasures: { measureId: string; barNumber: number; startSec: number; endSec: number; chordSymbol?: string }[];
  chords: ExpectedChordTarget[];
  durationSec: number;
  effectiveTempoBpm: number;
  practiceSpeed: number;
  instrumentLabel: string;
  take: RecordedTake | null;
}): PracticeReviewReport {
  const {
    score,
    startMeasureIndex,
    alignedFrames,
    coveredMeasures,
    chords,
    durationSec,
    effectiveTempoBpm,
    practiceSpeed,
    instrumentLabel,
    take,
  } = params;

  const measureItems: MeasureReviewItem[] = [];
  let activeBars = 0;
  let harmonicHits = 0;
  let harmonicChecks = 0;
  const rmsSamples: number[] = [];

  for (const ms of coveredMeasures) {
    const barFrames = alignedFrames.filter(
      (f) => f.timeSec >= ms.startSec && f.timeSec <= ms.endSec
    );
    const loudFrames = barFrames.filter((f) => f.rms >= 0.015);
    const coverage = barFrames.length > 0 ? loudFrames.length / barFrames.length : 0;
    if (coverage >= 0.2) activeBars++;

    const barChords = chords.filter((c) => c.measureId === ms.measureId);
    const chordPcs = new Set<number>();
    barChords.forEach((c) => c.pitchClasses.forEach((pc) => chordPcs.add(pc)));

    let barHarmonicHit = 0;
    let barHarmonicTotal = 0;
    for (const f of loudFrames) {
      rmsSamples.push(f.rms);
      if (f.midiFloat !== null && chordPcs.size > 0) {
        barHarmonicTotal++;
        harmonicChecks++;
        const pc = ((Math.round(f.midiFloat) % 12) + 12) % 12;
        if (chordPcs.has(pc)) {
          barHarmonicHit++;
          harmonicHits++;
        }
      }
    }

    const harmonicRatio = barHarmonicTotal > 0 ? barHarmonicHit / barHarmonicTotal : coverage;
    const barScore = Math.min(
      100,
      Math.round(Math.min(1, coverage / 0.55) * 58 + harmonicRatio * 42)
    );
    const status: "great" | "ok" | "needs-work" =
      barScore >= 78 ? "great" : barScore >= 55 ? "ok" : "needs-work";

    measureItems.push({
      measureId: ms.measureId,
      barNumber: ms.barNumber,
      chordSymbol: ms.chordSymbol,
      score: barScore,
      status,
      notes: [],
      voicedCoverage: Math.round(coverage * 100),
    });
  }

  const completionRate =
    coveredMeasures.length > 0 ? Math.round((activeBars / coveredMeasures.length) * 100) : 0;
  const pitchScore =
    harmonicChecks > 0 ? Math.min(100, Math.round((harmonicHits / harmonicChecks) * 115)) : completionRate;
  const avgRms =
    rmsSamples.length > 0 ? rmsSamples.reduce((s, v) => s + v, 0) / rmsSamples.length : 0;
  const rmsCv = avgRms > 0 ? stdDev(rmsSamples, avgRms) / avgRms : 1;
  const steadinessScore =
    rmsSamples.length > 4 ? Math.max(40, Math.min(100, Math.round(108 - rmsCv * 45))) : 0;
  const timingScore =
    measureItems.length > 0
      ? Math.round(measureItems.reduce((s, m) => s + m.score, 0) / measureItems.length)
      : 0;
  const overallScore = Math.round(
    pitchScore * 0.4 + timingScore * 0.35 + steadinessScore * 0.15 + completionRate * 0.1
  );

  const tips: CoachFeedbackTip[] = [];
  if (completionRate < 30) {
    tips.push({
      kind: "focus",
      title: "Guitar signal was very quiet",
      detail: "Position the mic closer to the 12th fret of your guitar and strum firmly so chord changes register clearly.",
    });
  } else {
    tips.push({
      kind: "strength",
      title: `Solid accompaniment across ${activeBars}/${coveredMeasures.length} bars`,
      detail: "Listen back to your recording below to check how cleanly your chord transitions sit with the melody.",
    });
    const weakBar = measureItems.find((m) => m.status === "needs-work");
    if (weakBar) {
      tips.push({
        kind: "focus",
        title: `Smooth out chord change at Bar ${weakBar.barNumber}${weakBar.chordSymbol ? ` (${weakBar.chordSymbol})` : ""}`,
        detail: `Strumming energy or chord tone clarity dipped in Bar ${weakBar.barNumber}. Try drilling that chord switch at 75% speed.`,
        focusBar: weakBar.barNumber,
        focusMeasureId: weakBar.measureId,
      });
    }
    if (steadinessScore < 75) {
      tips.push({
        kind: "rhythm",
        title: "Keep strumming dynamics even",
        detail: "Aim for a relaxed, consistent right-hand pendulum so downstrokes and upstrokes blend smoothly behind the lead wind melody.",
      });
    }
  }

  return {
    mode: "guitar",
    scoreTitle: score.title || "Untitled Melody",
    scoreSnapshot: { ...score, tempo: Math.round(effectiveTempoBpm) },
    startMeasureIndex,
    instrumentLabel,
    tempoBpm: Math.round(effectiveTempoBpm),
    practiceSpeed,
    durationSec,
    barsCovered: coveredMeasures.length,
    totalBars: score.measures.length,
    overallScore,
    grade: scoreToGrade(overallScore),
    pitchScore,
    timingScore,
    steadinessScore,
    completionRate,
    avgCentsBias: null,
    avgTimingOffsetMs: null,
    estimatedLatencyMs: 0,
    perfectCount: measureItems.filter((m) => m.status === "great").length,
    goodCount: measureItems.filter((m) => m.status === "ok").length,
    issueCount: measureItems.filter((m) => m.status === "needs-work").length,
    missedCount: coveredMeasures.length - activeBars,
    totalEvaluatedNotes: coveredMeasures.length,
    measures: measureItems,
    tips,
    take,
    createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
}

/**
 * Live Microphone Session for Practice Coach:
 * Records audio AND runs real-time YIN pitch tracking synchronized to the score timeline.
 */
class PracticeCoachEngine {
  private stream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private audioCtx: AudioContext | null = null;
  private rafId: number | null = null;
  private startTimeMs = 0;
  private frames: PitchFrame[] = [];
  private active = false;

  public async requestMicrophone(): Promise<void> {
    if (this.stream && this.stream.active) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone access is not available in this browser/webview.");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  }

  private pickMimeType(): string {
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4",
    ];
    for (const c of candidates) {
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c)) {
        return c;
      }
    }
    return "";
  }

  public startSession(params: {
    score: ScoreDocument;
    effectiveTempoBpm: number;
    startMeasureIndex?: number;
    onLiveStatus?: (status: LiveCoachStatus) => void;
  }): void {
    if (!this.stream) {
      throw new Error("Microphone stream not initialized");
    }

    const { score, effectiveTempoBpm, startMeasureIndex = 0, onLiveStatus } = params;
    const timeline = buildExpectedTimeline(score, effectiveTempoBpm, startMeasureIndex);

    this.chunks = [];
    this.frames = [];
    this.active = true;
    this.startTimeMs = performance.now();

    const mimeType = this.pickMimeType();
    const rec = mimeType
      ? new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: 192000 })
      : new MediaRecorder(this.stream);

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.mediaRecorder = rec;
    rec.start(250);

    // Real-time YIN pitch analysis loop
    try {
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(this.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      this.audioCtx = ctx;

      let lastSampleMs = 0;
      const tick = () => {
        if (!this.active || !this.audioCtx) return;
        const now = performance.now();
        // ~35 fps sampling is ideal for YIN pitch tracking without CPU overhead
        if (now - lastSampleMs >= 26) {
          lastSampleMs = now;
          const timeSec = Math.max(0, (now - this.startTimeMs) / 1000);
          analyser.getFloatTimeDomainData(buf);

          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
          const rms = Math.sqrt(sumSq / buf.length);

          const pitch = detectPitchYIN(buf, ctx.sampleRate);
          const frame: PitchFrame = {
            timeSec,
            freqHz: pitch?.freqHz ?? null,
            midiFloat: pitch?.midiFloat ?? null,
            rms,
            clarity: pitch?.clarity ?? 0,
          };
          this.frames.push(frame);

          if (onLiveStatus) {
            const targetNote = timeline.notes.find(
              (n) => timeSec >= n.startSec - 0.05 && timeSec <= n.endSec + 0.05
            );
            const activeSpan =
              timeline.measureSpans.find(
                (ms) => timeSec >= ms.startSec && timeSec <= ms.endSec
              ) ?? timeline.measureSpans[timeline.measureSpans.length - 1];

            const detectedMidi = pitch ? pitch.midiFloat : null;
            const detectedLabel =
              detectedMidi !== null
                ? spellMidiNote(Math.round(detectedMidi), score.keyFifths).label
                : null;
            const centsOff =
              detectedMidi !== null
                ? targetNote
                  ? Math.round((detectedMidi - targetNote.soundingMidi) * 100)
                  : Math.round((detectedMidi - Math.round(detectedMidi)) * 100)
                : null;

            onLiveStatus({
              timeSec,
              rms: Math.min(1, rms * 3.8),
              detectedHz: pitch?.freqHz ?? null,
              detectedMidi,
              detectedLabel,
              targetLabel: targetNote?.label ?? null,
              centsOff,
              inTune: centsOff !== null && Math.abs(centsOff) <= 25,
              barNumber: activeSpan?.barNumber ?? startMeasureIndex + 1,
            });
          }
        }
        this.rafId = window.requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Fall back to recording-only if AudioContext fails
    }
  }

  public stopAndAnalyze(params: {
    score: ScoreDocument;
    effectiveTempoBpm: number;
    practiceSpeed: number;
    startMeasureIndex?: number;
    mode: "lead" | "guitar";
  }): Promise<PracticeReviewReport> {
    return new Promise((resolve) => {
      this.active = false;
      this.stopAnalyser();

      const elapsedSec = Math.max(0.3, (performance.now() - this.startTimeMs) / 1000);
      const capturedFrames = [...this.frames];
      this.frames = [];

      const finalize = (take: RecordedTake | null) => {
        this.releaseStream();
        const report = analyzePracticeTake({
          score: params.score,
          frames: capturedFrames,
          durationSec: elapsedSec,
          effectiveTempoBpm: params.effectiveTempoBpm,
          practiceSpeed: params.practiceSpeed,
          startMeasureIndex: params.startMeasureIndex ?? 0,
          mode: params.mode,
          take,
        });
        resolve(report);
      };

      const rec = this.mediaRecorder;
      if (!rec || rec.state === "inactive") {
        this.mediaRecorder = null;
        finalize(null);
        return;
      }

      const mimeType = rec.mimeType || "audio/webm";
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: mimeType });
        this.chunks = [];
        this.mediaRecorder = null;
        if (blob.size === 0) {
          finalize(null);
          return;
        }
        const ext = mimeType.includes("mp4")
          ? "m4a"
          : mimeType.includes("ogg")
          ? "ogg"
          : "webm";
        const safe = (params.score.title || "practice-take")
          .trim()
          .replace(/[<>:"/\\|?*]+/g, "")
          .replace(/\s+/g, "-")
          .toLowerCase();
        const url = URL.createObjectURL(blob);
        finalize({
          blob,
          url,
          durationSec: elapsedSec,
          mimeType,
          fileName: `${safe}-practice.${ext}`,
        });
      };

      rec.stop();
    });
  }

  public cancel(): void {
    this.active = false;
    this.stopAnalyser();
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.mediaRecorder = null;
    this.chunks = [];
    this.frames = [];
    this.releaseStream();
  }

  public isActive(): boolean {
    return this.active;
  }

  private stopAnalyser(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
    }
  }

  private releaseStream(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}

export const practiceCoach = new PracticeCoachEngine();
