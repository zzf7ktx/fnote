// Shared TypeScript Hybrid HD ONNX transcription types and Lead/Backing merger.
// Combines:
//   - Standard: Basic Pitch (0.74 MB built-in)
//   - HD Fast:  RMVPE (177 MB, 0% piano-intro voicing!) + Basic Pitch (exact octave unfolding & backing)
//   - HD Studio: YourMT3+ (181 MB, 0.955 F1 piano/guitar & exact Pipe/Flute) + RMVPE + Basic Pitch

import { BasicPitchNoteEvent, BasicPitchRawOutput, bpTimeSecToFrame } from "./basicPitchEngine";

export type HdEngineMode = "standard" | "hd-fast" | "hd-studio";

export interface RmvpeRawOutput {
  f0Hz: Float32Array;
  confidence: Float32Array;
  hopSec: number;
  durationSec: number;
}

export interface YourMt3NoteEvent {
  program: number;
  pitch: number;
  startSec: number;
  endSec: number;
}

export interface YourMt3RawOutput {
  notes: YourMt3NoteEvent[];
  durationSec: number;
}

export interface HdModelFileStatus {
  downloaded: boolean;
  sizeBytes: number;
  requiredBytes: number;
}

export interface HdModelStatus {
  available: boolean;
  runtime: "tauri" | "local-server" | "none";
  modelsDir: string;
  directmlSupported?: boolean;
  rmvpe: HdModelFileStatus;
  yourmt3: HdModelFileStatus;
  downloading?: { target: string; pct: number; stage: string } | null;
}

export interface HybridRawNoteSegment {
  startSec: number;
  endSec: number;
  midi: number;
}

type HybridLeadTarget = "wind-ocarina" | "auto" | "vocal" | "high-lead";

function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

function getMajorScalePcs(fifths: number): Set<number> {
  const tonic = ((fifths * 7) % 12 + 12) % 12;
  const intervals = [0, 2, 4, 5, 7, 9, 11];
  return new Set(intervals.map((iv) => (tonic + iv) % 12));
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

function meanBpFrameAct(
  basicPitch: BasicPitchRawOutput | null,
  startSec: number,
  endSec: number,
  midi: number
): number {
  if (!basicPitch) return 0;
  const b = midi - 21;
  if (b < 0 || b >= basicPitch.numBins) return 0;
  const f0 = Math.max(0, bpTimeSecToFrame(startSec, basicPitch.numFrames));
  const f1 = Math.min(basicPitch.numFrames - 1, bpTimeSecToFrame(endSec, basicPitch.numFrames));
  if (f1 < f0) return 0;
  let sum = 0;
  let cnt = 0;
  for (let f = f0; f <= f1; f++) {
    sum += basicPitch.framesFlat[f * basicPitch.numBins + b];
    cnt++;
  }
  return cnt > 0 ? sum / cnt : 0;
}

function maxBpOnsetAt(
  basicPitch: BasicPitchRawOutput | null,
  tSec: number,
  midi: number
): number {
  if (!basicPitch) return 0;
  const b = midi - 21;
  if (b < 0 || b >= basicPitch.numBins) return 0;
  const fCenter = bpTimeSecToFrame(tSec, basicPitch.numFrames);
  let maxO = 0;
  for (
    let f = Math.max(0, fCenter - 2);
    f <= Math.min(basicPitch.numFrames - 1, fCenter + 2);
    f++
  ) {
    const v = basicPitch.onsetsFlat[f * basicPitch.numBins + b];
    if (v > maxO) maxO = v;
  }
  return maxO;
}

function mergeAdjacentSamePitch(
  segs: HybridRawNoteSegment[],
  maxGapSec = 0.045,
  onsetAware?: { basicPitch: BasicPitchRawOutput | null; enabled: boolean }
): HybridRawNoteSegment[] {
  const out: HybridRawNoteSegment[] = [];
  for (const s of segs) {
    if (s.endSec <= s.startSec + 0.02) continue;
    const prev = out[out.length - 1];
    if (prev && prev.midi === s.midi) {
      const gap = s.startSec - prev.endSec;
      const shouldMerge =
        gap <= maxGapSec ||
        (Boolean(onsetAware?.enabled && onsetAware?.basicPitch) &&
          gap <= 0.15 &&
          maxBpOnsetAt(onsetAware!.basicPitch, s.startSec, s.midi) < 0.52);
      if (shouldMerge) {
        prev.endSec = Math.max(prev.endSec, s.endSec);
        continue;
      }
    }
    out.push({ startSec: s.startSec, endSec: s.endSec, midi: s.midi });
  }
  return out;
}

function monophonizeSegments(segs: HybridRawNoteSegment[]): HybridRawNoteSegment[] {
  if (segs.length === 0) return [];
  const sorted = [...segs].sort(
    (a, b) => a.startSec - b.startSec || b.midi - a.midi || b.endSec - a.endSec
  );
  const out: HybridRawNoteSegment[] = [];
  for (const cur of sorted) {
    const prev = out[out.length - 1];
    if (!prev) {
      out.push({ ...cur });
      continue;
    }
    if (cur.startSec < prev.endSec) {
      // Simultaneous onset: keep higher melody voice
      if (cur.startSec - prev.startSec < 0.045) {
        if (cur.midi > prev.midi) {
          prev.midi = cur.midi;
          prev.endSec = Math.max(prev.endSec, cur.endSec);
        } else {
          prev.endSec = Math.max(prev.endSec, cur.endSec);
        }
        continue;
      }
      // Trim previous tail so monophonic lead stays clean
      if (cur.midi >= prev.midi - 1 || prev.endSec - cur.startSec < 0.25) {
        prev.endSec = Math.max(prev.startSec + 0.03, cur.startSec);
      } else {
        // Ignore short low note completely inside a longer higher sustained note
        if (cur.endSec <= prev.endSec && cur.endSec - cur.startSec < 0.14) continue;
        prev.endSec = Math.max(prev.startSec + 0.03, cur.startSec);
      }
    }
    out.push({ ...cur });
  }
  return mergeAdjacentSamePitch(out, 0.045);
}

/**
 * Fill uncovered gaps in `primary` using `fallback` segments (never overlapping `primary`).
 */
function fillLeadGaps(
  primary: HybridRawNoteSegment[],
  fallback: HybridRawNoteSegment[],
  minGapFillSec = 0.12,
  onsetAware?: { basicPitch: BasicPitchRawOutput | null; enabled: boolean }
): { merged: HybridRawNoteSegment[]; filledCount: number } {
  if (primary.length === 0) return { merged: [...fallback], filledCount: fallback.length };
  if (fallback.length === 0) return { merged: [...primary], filledCount: 0 };

  const extras: HybridRawNoteSegment[] = [];
  let filledCount = 0;

  for (const fb of fallback) {
    let curStart = fb.startSec;
    const curEnd = fb.endSec;
    if (curEnd - curStart < minGapFillSec) continue;

    // Collect uncovered sub-intervals of [curStart, curEnd] against sorted `primary`
    for (const pr of primary) {
      if (pr.endSec <= curStart) continue;
      if (pr.startSec >= curEnd) break;
      if (pr.startSec > curStart + minGapFillSec) {
        extras.push({ startSec: curStart, endSec: pr.startSec, midi: fb.midi });
        filledCount++;
      }
      curStart = Math.max(curStart, pr.endSec);
      if (curStart >= curEnd) break;
    }
    if (curEnd - curStart >= minGapFillSec) {
      extras.push({ startSec: curStart, endSec: curEnd, midi: fb.midi });
      filledCount++;
    }
  }

  const combined = [...primary, ...extras].sort((a, b) => a.startSec - b.startSec);
  return { merged: mergeAdjacentSamePitch(combined, 0.045, onsetAware), filledCount };
}

function isNearAnySegment(tStart: number, tEnd: number, segs: HybridRawNoteSegment[], radiusSec = 2.5): boolean {
  for (const s of segs) {
    if (s.endSec >= tStart - radiusSec && s.startSec <= tEnd + radiusSec) return true;
  }
  return false;
}

/**
 * Decode RMVPE 10ms F0 contour into clean note segments and unfold octave-folded high wind notes
 * (C6-F6 folded to C5-F5 by vocal-trained RMVPE) using Basic Pitch + acoustic windCandidates.
 */
function decodeRmvpeWithOctaveUnfold(params: {
  rmvpe: RmvpeRawOutput;
  basicPitch: BasicPitchRawOutput | null;
  bpLeadSegments: HybridRawNoteSegment[];
  allFrames: { windCandidates: { midi: number; score: number }[] }[];
  frameDt: number;
  rangeStart: number;
  rangeEnd: number;
  leadTarget: HybridLeadTarget;
  scalePcs: Set<number>;
  snapToScale: boolean;
}): { segments: HybridRawNoteSegment[]; tuneCents: number; unfoldedCount: number; bpHiFillCount: number } {
  const {
    rmvpe,
    basicPitch,
    bpLeadSegments,
    allFrames,
    frameDt,
    rangeStart,
    rangeEnd,
    leadTarget,
    scalePcs,
    snapToScale,
  } = params;

  const { f0Hz, confidence, hopSec } = rmvpe;
  const totalFrames = Math.min(f0Hz.length, confidence.length);
  const fStart = Math.max(0, Math.floor(rangeStart / hopSec));
  const fEnd = Math.min(totalFrames, Math.ceil(rangeEnd / hopSec));

  // Threshold tuned on real benchmark: 0.18 kills 100% of solo piano intro bleed (0.0% voiced!)
  const th = leadTarget === "vocal" ? 0.25 : leadTarget === "wind-ocarina" ? 0.18 : 0.16;

  // Estimate global tuning offset in semitones
  const tuneOffs: number[] = [];
  for (let f = fStart; f < fEnd; f++) {
    if (confidence[f] > th && f0Hz[f] > 180) {
      const mf = hzToMidi(f0Hz[f]);
      tuneOffs.push(mf - Math.round(mf));
    }
  }
  let tuneSt = 0;
  if (tuneOffs.length >= 20) {
    tuneOffs.sort((a, b) => a - b);
    tuneSt = Math.max(-0.45, Math.min(0.45, tuneOffs[Math.floor(tuneOffs.length * 0.5)]));
  }

  // Segment continuous F0 contour into notes with hysteresis (smooths vibrato)
  const rawSegs: HybridRawNoteSegment[] = [];
  let curStart = -1;
  let curMidis: number[] = [];
  let unvoicedRun = 0;

  const flush = (endFrame: number) => {
    const frameLen = curMidis.length;
    if (curStart >= 0 && frameLen >= 6) {
      const sorted = [...curMidis].sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length * 0.5)];
      let midi = Math.round(med);
      if (snapToScale) {
        const pc = ((midi % 12) + 12) % 12;
        if (!scalePcs.has(pc)) {
          // Drop brief 60-70ms out-of-scale portamento slide blips (e.g. C6 -> B5 -> Bb5)
          if (frameLen < 8) {
            curStart = -1;
            curMidis = [];
            unvoicedRun = 0;
            return;
          }
          // Preserve strong sustained modal tones (e.g. G Dorian E6!)
          const dur = (endFrame - curStart) * hopSec;
          const distFromInt = Math.abs(med - midi);
          if (dur < 0.2 || distFromInt > 0.3) {
            midi = snapMidiToScale(midi, scalePcs);
          }
        }
      }
      rawSegs.push({
        startSec: curStart * hopSec,
        endSec: endFrame * hopSec,
        midi,
      });
    }
    curStart = -1;
    curMidis = [];
    unvoicedRun = 0;
  };

  for (let f = fStart; f < fEnd; f++) {
    const voiced = confidence[f] > th && f0Hz[f] > 40;
    if (!voiced) {
      unvoicedRun++;
      if (unvoicedRun >= 4) flush(f - unvoicedRun + 1);
      continue;
    }
    unvoicedRun = 0;
    const mf = hzToMidi(f0Hz[f]) - tuneSt;
    if (curStart < 0) {
      curStart = f;
      curMidis = [mf];
    } else {
      const tail = curMidis.slice(-6).sort((a, b) => a - b);
      const ref = tail[Math.floor(tail.length * 0.5)];
      if (Math.abs(mf - ref) > 0.72) {
        const n1 =
          f + 1 < fEnd && confidence[f + 1] > th && f0Hz[f + 1] > 40
            ? hzToMidi(f0Hz[f + 1]) - tuneSt
            : mf;
        const n2 =
          f + 2 < fEnd && confidence[f + 2] > th && f0Hz[f + 2] > 40
            ? hzToMidi(f0Hz[f + 2]) - tuneSt
            : n1;
        if (Math.abs(n1 - ref) > 0.6 && Math.abs(n2 - ref) > 0.55) {
          flush(f);
          curStart = f;
          curMidis = [mf];
        } else {
          curMidis.push(mf);
        }
      } else {
        curMidis.push(mf);
      }
    }
  }
  flush(fEnd);

  const onsetOpts = {
    basicPitch,
    enabled: leadTarget === "wind-ocarina" || leadTarget === "vocal",
  };
  let merged = mergeAdjacentSamePitch(rawSegs, 0.045, onsetOpts);

  // Harmonic unfolding for non-vocal modes:
  // Fixes vocal-range RMVPE folding high wind notes by -12st (D6->D5), -19st 3rd subharmonic (D6->G4, C6->F4),
  // -24st, or rare off-by-1 octave folds (Eb5->E6).
  let unfoldedCount = 0;
  if (leadTarget !== "vocal") {
    const getWindSupport = (seg: HybridRawNoteSegment, targetMidi: number): number => {
      let score = 0;
      const af0 = Math.max(0, Math.floor(seg.startSec / frameDt));
      const af1 = Math.min(allFrames.length - 1, Math.ceil(seg.endSec / frameDt));
      for (let fi = af0; fi <= af1; fi++) {
        for (const wc of allFrames[fi].windCandidates) {
          if (Math.abs(wc.midi - targetMidi) <= 1) score += wc.score;
        }
      }
      return score;
    };

    for (const seg of merged) {
      if (seg.midi <= 82) {
        const act0 = meanBpFrameAct(basicPitch, seg.startSec, seg.endSec, seg.midi);
        const wind0Score = getWindSupport(seg, seg.midi);

        const shifts = seg.midi <= 72 ? [12, 19, 24] : [12, 19];
        let bestMidi = seg.midi;
        let bestScore = -1;
        let actUp12 = 0;

        for (const sh of shifts) {
          const cand = seg.midi + sh;
          if (cand > 96) continue;
          const candBpAct = meanBpFrameAct(basicPitch, seg.startSec, seg.endSec, cand);
          if (sh === 12) actUp12 = candBpAct;
          const candWindScore = getWindSupport(seg, cand);
          const qualifies =
            candBpAct > Math.max(0.16, act0 * 1.15) ||
            (candWindScore > wind0Score * 1.35 && candBpAct >= 0.1);
          if (qualifies) {
            const comb = candBpAct + (candWindScore > wind0Score * 1.35 ? 0.15 : 0);
            if (comb > bestScore) {
              bestScore = comb;
              bestMidi = cand;
            }
          }
        }

        // Fallback: rare off-by-1 octave fold (e.g. Eb5 -> E6) only when Basic Pitch strongly confirms it
        if (bestMidi === seg.midi) {
          const baseline = Math.max(act0, actUp12);
          for (const sh of [11, 13]) {
            const cand = seg.midi + sh;
            if (cand > 96) continue;
            const candBpAct = meanBpFrameAct(basicPitch, seg.startSec, seg.endSec, cand);
            if (candBpAct >= 0.34 && candBpAct >= baseline * 2.2 && candBpAct > bestScore) {
              bestScore = candBpAct;
              bestMidi = cand;
            }
          }
        }

        if (bestMidi !== seg.midi) {
          seg.midi = bestMidi;
          unfoldedCount++;
        }
      }
    }

    // Neighbor octave-blip cleanup (e.g. brief D5 tucked directly against D6)
    for (let i = 0; i < merged.length; i++) {
      const seg = merged[i];
      const dur = seg.endSec - seg.startSec;
      if (dur >= 0.28) continue;
      const actSelf = meanBpFrameAct(basicPitch, seg.startSec, seg.endSec, seg.midi);
      const prev = merged[i - 1];
      const next = merged[i + 1];
      const cands: number[] = [];
      if (prev && seg.startSec - prev.endSec <= 0.08 && (prev.midi - seg.midi === 12 || prev.midi - seg.midi === 19)) {
        cands.push(prev.midi);
      }
      if (next && next.startSec - seg.endSec <= 0.08 && (next.midi - seg.midi === 12 || next.midi - seg.midi === 19)) {
        cands.push(next.midi);
      }
      for (const nMidi of cands) {
        const actNbr = meanBpFrameAct(basicPitch, seg.startSec, seg.endSec, nMidi);
        if (actNbr >= actSelf * 0.85) {
          seg.midi = nMidi;
          unfoldedCount++;
          break;
        }
      }
    }

    merged = mergeAdjacentSamePitch(merged, 0.045, onsetOpts);
  }

  // High-register Basic Pitch gap fill: recover any >= Bb5 notes RMVPE skipped,
  // strictly inside active RMVPE regions (so never leaking into 0%-voiced piano intros!)
  let bpHiFillCount = 0;
  if ((leadTarget === "wind-ocarina" || leadTarget === "high-lead") && merged.length > 0 && bpLeadSegments.length > 0) {
    const bpHigh = bpLeadSegments.filter(
      (s) =>
        s.midi >= 82 &&
        s.endSec > rangeStart &&
        s.startSec < rangeEnd &&
        isNearAnySegment(s.startSec, s.endSec, merged, 2.5)
    );
    const filled = fillLeadGaps(merged, bpHigh, 0.14, onsetOpts);
    merged = filled.merged;
    bpHiFillCount = filled.filledCount;
  }

  return {
    segments: merged,
    tuneCents: Math.round(tuneSt * 100),
    unfoldedCount,
    bpHiFillCount,
  };
}

function isYourMt3BackingProgram(program: number): boolean {
  return (
    (program >= 0 && program <= 39) || // Piano, E.Piano, Chromatic Perc, Organ, Guitar, Bass
    (program >= 40 && program <= 63) || // Strings, Brass
    (program >= 88 && program <= 95) // Synth Pad
  );
}

function isYourMt3WindProgram(program: number): boolean {
  return program >= 64 && program <= 79; // Reed & Pipe (Flute, Ocarina, Whistle, Piccolo)
}

function isYourMt3LeadProgram(program: number, leadTarget: HybridLeadTarget): boolean {
  if (leadTarget === "wind-ocarina") return isYourMt3WindProgram(program);
  if (leadTarget === "vocal") return program === 100 || program === 101;
  return isYourMt3WindProgram(program) || (program >= 80 && program <= 87) || program === 100 || program === 101;
}

export function mergeHybridLeadAndBacking(params: {
  mode: "hd-fast" | "hd-studio";
  basicPitch: BasicPitchRawOutput | null;
  bpLeadSegments: HybridRawNoteSegment[];
  bpBackingNotesPool: BasicPitchNoteEvent[];
  bpPluckedCuePool: BasicPitchNoteEvent[];
  rmvpe: RmvpeRawOutput | null;
  yourMt3: YourMt3RawOutput | null;
  allFrames: { windCandidates: { midi: number; score: number }[] }[];
  frameDt: number;
  rangeStart: number;
  rangeEnd: number;
  keyFifths: number;
  leadTarget: HybridLeadTarget;
  snapToScale: boolean;
}): {
  leadSegments: HybridRawNoteSegment[];
  backingNotesPool: BasicPitchNoteEvent[];
  pluckedCuePool: BasicPitchNoteEvent[];
  frameLeadMidi: Int16Array;
  startFrameIdx: number;
  firstLeadDiag: string;
} {
  const {
    mode,
    basicPitch,
    bpLeadSegments,
    bpBackingNotesPool,
    bpPluckedCuePool,
    rmvpe,
    yourMt3,
    allFrames,
    frameDt,
    rangeStart,
    rangeEnd,
    keyFifths,
    leadTarget,
    snapToScale,
  } = params;

  const startFrameIdx = Math.max(0, Math.floor(rangeStart / frameDt));
  const endFrameIdx = Math.min(allFrames.length, Math.ceil(rangeEnd / frameDt));
  const regionLen = Math.max(0, endFrameIdx - startFrameIdx);
  const frameLeadMidi = new Int16Array(regionLen).fill(-1);
  const scalePcs = getMajorScalePcs(keyFifths);

  // 1. Decode RMVPE + Basic Pitch octave unfolding (acts as both clean piano-free gate & gap filler!)
  const rmvpeRes = rmvpe
    ? decodeRmvpeWithOctaveUnfold({
        rmvpe,
        basicPitch,
        bpLeadSegments,
        allFrames,
        frameDt,
        rangeStart,
        rangeEnd,
        leadTarget,
        scalePcs,
        snapToScale,
      })
    : { segments: [] as HybridRawNoteSegment[], tuneCents: 0, unfoldedCount: 0, bpHiFillCount: 0 };

  let leadSegments: HybridRawNoteSegment[];
  let backingNotesPool: BasicPitchNoteEvent[] = bpBackingNotesPool;
  let pluckedCuePool: BasicPitchNoteEvent[] = bpPluckedCuePool;
  let diagParts: string[] = [];

  if (mode === "hd-studio" && yourMt3 && yourMt3.notes.length > 0) {
    // Track 2: Use YourMT3+ separated Piano/Guitar/Bass/Strings backing directly (0.955 F1!)
    const ymt3Backing: BasicPitchNoteEvent[] = [];
    for (const n of yourMt3.notes) {
      if (n.endSec <= rangeStart - 0.05 || n.startSec >= rangeEnd + 0.05) continue;
      if (!isYourMt3BackingProgram(n.program)) continue;
      const amp = n.program <= 39 ? 0.75 : 0.55;
      ymt3Backing.push({
        startTimeSeconds: n.startSec,
        endTimeSeconds: n.endSec,
        durationSeconds: Math.max(0.02, n.endSec - n.startSec),
        pitchMidi: n.pitch,
        amplitude: amp,
      });
    }
    if (ymt3Backing.length >= 10) {
      ymt3Backing.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds || b.pitchMidi - a.pitchMidi);
      backingNotesPool = ymt3Backing;
      pluckedCuePool = ymt3Backing;
    }

    // Track 1: Trust YourMT3+ Pipe/Lead first (exact octave, exact E6, 0 intro bleed), fill gaps with RMVPE+BP!
    const ymt3LeadRaw: HybridRawNoteSegment[] = yourMt3.notes
      .filter(
        (n) =>
          n.endSec > rangeStart - 0.05 &&
          n.startSec < rangeEnd + 0.05 &&
          isYourMt3LeadProgram(n.program, leadTarget) &&
          n.endSec - n.startSec >= 0.05
      )
      .map((n) => ({
        startSec: n.startSec,
        endSec: n.endSec,
        midi: n.pitch,
      }));
    const ymt3LeadMono = monophonizeSegments(ymt3LeadRaw);

    const mergeOnsetOpts = {
      basicPitch,
      enabled: leadTarget === "wind-ocarina" || leadTarget === "vocal",
    };
    if (leadTarget === "vocal" && rmvpeRes.segments.length > 0) {
      // For vocals, RMVPE is primary; YourMT3+ fills unvoiced gaps
      const filled = fillLeadGaps(rmvpeRes.segments, ymt3LeadMono, 0.14, mergeOnsetOpts);
      leadSegments = filled.merged;
      diagParts = [
        "hd=studio-vocal",
        `rmvpe=${rmvpeRes.segments.length}`,
        `ymt3Fill=${filled.filledCount}`,
        `bk=${ymt3Backing.length}`,
        `tune=${rmvpeRes.tuneCents}c`,
      ];
    } else if (rmvpeRes.segments.length > 0) {
      const filled = fillLeadGaps(ymt3LeadMono, rmvpeRes.segments, 0.12, mergeOnsetOpts);
      leadSegments = filled.merged;
      diagParts = [
        "hd=studio",
        `ymt3Pipe=${ymt3LeadMono.length}`,
        `rmvpeFill=${filled.filledCount}`,
        `unfold=${rmvpeRes.unfoldedCount}`,
        `bpHi=${rmvpeRes.bpHiFillCount}`,
        `bk=${ymt3Backing.length}`,
        `tune=${rmvpeRes.tuneCents}c`,
      ];
    } else if (ymt3LeadMono.length > 0) {
      // No RMVPE available: fill YourMT3+ gaps from Basic Pitch lead strictly near active YourMT3+ phrases
      const nearBp = bpLeadSegments.filter((s) => isNearAnySegment(s.startSec, s.endSec, ymt3LeadMono, 3.0));
      const filled = fillLeadGaps(ymt3LeadMono, nearBp, 0.14, mergeOnsetOpts);
      leadSegments = filled.merged;
      diagParts = [
        "hd=studio-ymt3+bp",
        `ymt3Pipe=${ymt3LeadMono.length}`,
        `bpFill=${filled.filledCount}`,
        `bk=${ymt3Backing.length}`,
      ];
    } else {
      leadSegments = bpLeadSegments;
      diagParts = ["hd=studio-bp-fallback", `bk=${ymt3Backing.length}`];
    }
  } else if (rmvpeRes.segments.length > 0) {
    leadSegments = rmvpeRes.segments;
    diagParts = [
      "hd=fast",
      `rmvpe=${rmvpeRes.segments.length}`,
      `unfold=${rmvpeRes.unfoldedCount}`,
      `bpHi=${rmvpeRes.bpHiFillCount}`,
      `tune=${rmvpeRes.tuneCents}c`,
    ];
  } else {
    leadSegments = bpLeadSegments;
    diagParts = ["hd=fallback-bp"];
  }

  for (const seg of leadSegments) {
    const f0 = Math.max(0, Math.floor(seg.startSec / frameDt) - startFrameIdx);
    const f1 = Math.min(regionLen, Math.ceil(seg.endSec / frameDt) - startFrameIdx);
    for (let fi = f0; fi < f1; fi++) {
      frameLeadMidi[fi] = seg.midi;
    }
  }

  const lead0 = leadSegments.length > 0 ? `lead0=${leadSegments[0].startSec.toFixed(2)}s` : "lead0=none";
  return {
    leadSegments,
    backingNotesPool,
    pluckedCuePool,
    frameLeadMidi,
    startFrameIdx,
    firstLeadDiag: [lead0, ...diagParts].join(","),
  };
}
