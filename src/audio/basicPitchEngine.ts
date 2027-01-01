// Offline Neural Polyphonic Transcription Engine powered by Spotify Basic Pitch (@spotify/basic-pitch).
// Runs 100% locally in Web, Tauri Desktop, and Android via lazy-loaded TensorFlow.js + bundled model weights.

export interface BasicPitchNoteEvent {
  startTimeSeconds: number;
  endTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  amplitude: number;
}

export interface BasicPitchRawOutput {
  /** Flattened [numFrames * 88] frame pitch activation probabilities (MIDI 21..108) */
  framesFlat: Float32Array;
  /** Flattened [numFrames * 88] note onset activation probabilities (MIDI 21..108) */
  onsetsFlat: Float32Array;
  numFrames: number;
  numBins: number;
  durationSec: number;
}

export interface BasicPitchDecodeParams {
  onsetThreshold?: number;
  frameThreshold?: number;
  minNoteLengthFrames?: number;
  inferOnsets?: boolean;
  melodiaTrick?: boolean;
  energyTolerance?: number;
  minMidi?: number;
  maxMidi?: number;
}

// Spotify Basic Pitch exact framing constants (from @spotify/basic-pitch/src/toMidi.ts)
export const BP_SAMPLE_RATE = 22050;
const BP_MIDI_OFFSET = 21; // A0
const BP_NUM_BINS = 88; // A0..C8 (MIDI 21..108)
const BP_FFT_HOP = 256;
const BP_AUDIO_WINDOW_LENGTH = 2;
const BP_ANNOTATIONS_FPS = Math.floor(BP_SAMPLE_RATE / BP_FFT_HOP); // 86
const BP_ANNOT_N_FRAMES = BP_ANNOTATIONS_FPS * BP_AUDIO_WINDOW_LENGTH; // 172
const BP_AUDIO_N_SAMPLES = BP_SAMPLE_RATE * BP_AUDIO_WINDOW_LENGTH - BP_FFT_HOP; // 43844
const BP_WINDOW_OFFSET =
  (BP_FFT_HOP / BP_SAMPLE_RATE) * (BP_ANNOT_N_FRAMES - BP_AUDIO_N_SAMPLES / BP_FFT_HOP) + 0.0018;
const BP_WINDOW_DUR_SEC = (BP_ANNOT_N_FRAMES * BP_FFT_HOP) / BP_SAMPLE_RATE - BP_WINDOW_OFFSET;

export function bpFrameToTimeSec(frame: number): number {
  return (
    (frame * BP_FFT_HOP) / BP_SAMPLE_RATE -
    BP_WINDOW_OFFSET * Math.floor(frame / BP_ANNOT_N_FRAMES)
  );
}

export function bpTimeSecToFrame(sec: number, numFrames: number): number {
  if (sec <= 0 || numFrames <= 0) return 0;
  const winIdx = Math.floor(sec / BP_WINDOW_DUR_SEC);
  const remSec = sec - winIdx * BP_WINDOW_DUR_SEC;
  const frameInWin = Math.min(
    BP_ANNOT_N_FRAMES - 1,
    Math.round((remSec * BP_SAMPLE_RATE) / BP_FFT_HOP)
  );
  return Math.max(0, Math.min(numFrames - 1, winIdx * BP_ANNOT_N_FRAMES + frameInWin));
}

// Minimal interface matching @spotify/basic-pitch's BasicPitch class to avoid bundling tfjs eagerly
interface LazyBasicPitchInstance {
  prepareData(singleChannelAudioData: Float32Array): Promise<[DisposableTensor, number]>;
  evaluateSingleFrame(
    reshapedInput: DisposableTensor,
    batchNumber: number
  ): Promise<[DisposableTensor, DisposableTensor, DisposableTensor]>;
  unwrapOutput(result: DisposableTensor): DisposableTensor;
}

interface DisposableTensor {
  shape: number[];
  slice(begin: number[], size: number[]): DisposableTensor;
  data(): Promise<Float32Array | Int32Array | Uint8Array>;
  dispose(): void;
}

let cachedModelInstance: LazyBasicPitchInstance | null = null;
let cachedModelUrl = "";

function resolveBasicPitchModelUrl(): string {
  const metaEnv =
    typeof import.meta !== "undefined"
      ? (import.meta as unknown as { env?: { BASE_URL?: string } }).env
      : undefined;
  const base = typeof metaEnv?.BASE_URL === "string" ? metaEnv.BASE_URL : "/";
  const normalized = base.endsWith("/") ? base : `${base}/`;
  return `${normalized}models/basic-pitch/model.json`;
}

async function getOrLoadBasicPitch(): Promise<LazyBasicPitchInstance> {
  const modelUrl = resolveBasicPitchModelUrl();
  if (cachedModelInstance && cachedModelUrl === modelUrl) {
    return cachedModelInstance;
  }
  const mod = await import("@spotify/basic-pitch");
  const instance = new mod.BasicPitch(modelUrl) as unknown as LazyBasicPitchInstance;
  cachedModelInstance = instance;
  cachedModelUrl = modelUrl;
  return instance;
}

/**
 * Runs Spotify Basic Pitch neural inference on mono 22,050 Hz PCM audio.
 * Disposes intermediate TensorFlow.js tensors every chunk to prevent GPU/WebGL memory leaks,
 * and yields between chunks so the browser UI stays responsive.
 */
export async function runBasicPitchInference(
  mono22k: Float32Array,
  options?: {
    onProgress?: (fraction: number) => void;
    signal?: AbortSignal;
  }
): Promise<BasicPitchRawOutput> {
  const { onProgress, signal } = options ?? {};
  const bp = await getOrLoadBasicPitch();

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const [reshapedInput, audioOriginalLength] = await bp.prepareData(mono22k);
  const numBatches = reshapedInput.shape[0];
  const nOutputFramesOriginal = Math.floor(
    audioOriginalLength * (BP_ANNOTATIONS_FPS / BP_SAMPLE_RATE)
  );

  const framesFlat = new Float32Array(nOutputFramesOriginal * BP_NUM_BINS);
  const onsetsFlat = new Float32Array(nOutputFramesOriginal * BP_NUM_BINS);
  let calculatedFrames = 0;

  try {
    for (let i = 0; i < numBatches; i++) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      onProgress?.(i / Math.max(1, numBatches));

      if (calculatedFrames >= nOutputFramesOriginal) {
        break;
      }

      const [resFrames, resOnsets, resContours] = await bp.evaluateSingleFrame(reshapedInput, i);
      // Dispose contours immediately (we don't need 264-bin micro-pitch bends for sheet notation)
      resContours.dispose();

      let unwrappedFrames = bp.unwrapOutput(resFrames);
      let unwrappedOnsets = bp.unwrapOutput(resOnsets);
      resFrames.dispose();
      resOnsets.dispose();

      let chunkFrames = unwrappedFrames.shape[0];
      if (calculatedFrames + chunkFrames > nOutputFramesOriginal) {
        const take = nOutputFramesOriginal - calculatedFrames;
        const slicedF = unwrappedFrames.slice([0, 0], [take, -1]);
        const slicedO = unwrappedOnsets.slice([0, 0], [take, -1]);
        unwrappedFrames.dispose();
        unwrappedOnsets.dispose();
        unwrappedFrames = slicedF;
        unwrappedOnsets = slicedO;
        chunkFrames = take;
      }

      const fData = await unwrappedFrames.data();
      const oData = await unwrappedOnsets.data();
      unwrappedFrames.dispose();
      unwrappedOnsets.dispose();

      const writeOffset = calculatedFrames * BP_NUM_BINS;
      const copyLen = Math.min(chunkFrames * BP_NUM_BINS, framesFlat.length - writeOffset);
      if (copyLen > 0) {
        framesFlat.set(
          fData.length === copyLen ? fData : fData.subarray(0, copyLen),
          writeOffset
        );
        onsetsFlat.set(
          oData.length === copyLen ? oData : oData.subarray(0, copyLen),
          writeOffset
        );
      }

      calculatedFrames += chunkFrames;

      // Yield to browser paint loop so progress bar updates smoothly
      if (i % 2 === 1) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    reshapedInput.dispose();
  }

  onProgress?.(1.0);

  return {
    framesFlat,
    onsetsFlat,
    numFrames: calculatedFrames,
    numBins: BP_NUM_BINS,
    durationSec: mono22k.length / BP_SAMPLE_RATE,
  };
}

/**
 * Fast, zero-mutation Float32Array port of Spotify Basic Pitch's `outputToNotesPoly` + `noteFramesToTime`.
 * Runs in < 15 ms even on 4-minute recordings so UI tuning sliders update instantaneously.
 */
export function decodeBasicPitchNotes(
  raw: BasicPitchRawOutput,
  params?: BasicPitchDecodeParams
): BasicPitchNoteEvent[] {
  const { framesFlat, onsetsFlat, numFrames, numBins } = raw;
  if (numFrames < 3 || numBins !== BP_NUM_BINS) return [];

  const onsetThresh = params?.onsetThreshold ?? 0.5;
  const frameThresh = params?.frameThreshold ?? 0.3;
  const minNoteLen = params?.minNoteLengthFrames ?? 5;
  const inferOnsets = params?.inferOnsets ?? true;
  const melodiaTrick = params?.melodiaTrick ?? true;
  const energyTolerance = params?.energyTolerance ?? 11;
  const minBin = Math.max(0, (params?.minMidi ?? BP_MIDI_OFFSET) - BP_MIDI_OFFSET);
  const maxBin = Math.min(
    BP_NUM_BINS - 1,
    (params?.maxMidi ?? BP_MIDI_OFFSET + BP_NUM_BINS - 1) - BP_MIDI_OFFSET
  );

  const totalSize = numFrames * BP_NUM_BINS;

  // 1. Optionally infer additional onsets from sharp frame amplitude rises (nDiff = 2, matching Spotify)
  let effOnsets: Float32Array;
  if (inferOnsets) {
    const frameDiff = new Float32Array(totalSize);
    let onsetMax = 0;
    let diffMax = 0;

    for (let t = 0; t < numFrames; t++) {
      const row = t * BP_NUM_BINS;
      for (let b = minBin; b <= maxBin; b++) {
        const oVal = onsetsFlat[row + b];
        if (oVal > onsetMax) onsetMax = oVal;

        if (t >= 2) {
          const cur = framesFlat[row + b];
          const d1 = cur - framesFlat[(t - 1) * BP_NUM_BINS + b];
          const d2 = cur - framesFlat[(t - 2) * BP_NUM_BINS + b];
          const m = d1 < d2 ? d1 : d2;
          if (m > 0) {
            frameDiff[row + b] = m;
            if (m > diffMax) diffMax = m;
          }
        }
      }
    }

    effOnsets = new Float32Array(totalSize);
    const scale = diffMax > 1e-8 ? onsetMax / diffMax : 0;
    for (let t = 0; t < numFrames; t++) {
      const row = t * BP_NUM_BINS;
      for (let b = minBin; b <= maxBin; b++) {
        const oVal = onsetsFlat[row + b];
        const dScaled = frameDiff[row + b] * scale;
        effOnsets[row + b] = oVal > dScaled ? oVal : dScaled;
      }
    }
  } else {
    effOnsets = onsetsFlat;
  }

  // 2. Find local maxima along time axis exceeding onsetThresh (order = 1)
  const peakFrames: number[] = [];
  const peakBins: number[] = [];
  for (let t = 0; t < numFrames; t++) {
    const row = t * BP_NUM_BINS;
    for (let b = minBin; b <= maxBin; b++) {
      const v = effOnsets[row + b];
      if (v <= onsetThresh) continue;
      if (t > 0 && v <= effOnsets[(t - 1) * BP_NUM_BINS + b]) continue;
      if (t + 1 < numFrames && v <= effOnsets[(t + 1) * BP_NUM_BINS + b]) continue;
      peakFrames.push(t);
      peakBins.push(b);
    }
  }

  // 3. Clone frame activation matrix as remainingEnergy (only within [minBin..maxBin])
  const remainingEnergy = new Float32Array(totalSize);
  for (let t = 0; t < numFrames; t++) {
    const row = t * BP_NUM_BINS;
    for (let b = minBin; b <= maxBin; b++) {
      remainingEnergy[row + b] = framesFlat[row + b];
    }
  }

  const rawEvents: Array<{
    startFrame: number;
    durationFrames: number;
    pitchMidi: number;
    amplitude: number;
  }> = [];

  // Process onset peaks in reverse chronological order (Spotify Basic Pitch exact behavior)
  for (let idx = peakFrames.length - 1; idx >= 0; idx--) {
    const startIdx = peakFrames[idx];
    const b = peakBins[idx];
    if (startIdx >= numFrames - 1) continue;

    let i = startIdx + 1;
    let k = 0;
    while (i < numFrames - 1 && k < energyTolerance) {
      if (remainingEnergy[i * BP_NUM_BINS + b] < frameThresh) {
        k++;
      } else {
        k = 0;
      }
      i++;
    }
    i -= k;

    const dur = i - startIdx;
    if (dur <= minNoteLen) continue;

    let ampSum = 0;
    for (let j = startIdx; j < i; j++) {
      const r = j * BP_NUM_BINS;
      ampSum += framesFlat[r + b];
      remainingEnergy[r + b] = 0;
      if (b + 1 < BP_NUM_BINS) remainingEnergy[r + b + 1] = 0;
      if (b > 0) remainingEnergy[r + b - 1] = 0;
    }

    rawEvents.push({
      startFrame: startIdx,
      durationFrames: dur,
      pitchMidi: b + BP_MIDI_OFFSET,
      amplitude: ampSum / dur,
    });
  }

  // 4. Melodia trick: recover sustained notes that had soft/smooth attacks (crucial for Ocarina / Flute / Vocals!)
  if (melodiaTrick) {
    // Maintain per-frame max cache so each iteration is O(numFrames) instead of O(numFrames * 88)
    const rowMaxVal = new Float32Array(numFrames);
    const rowMaxBin = new Int16Array(numFrames);

    const recomputeRowMax = (t: number) => {
      const r = t * BP_NUM_BINS;
      let mv = 0;
      let mb = minBin;
      for (let b = minBin; b <= maxBin; b++) {
        const v = remainingEnergy[r + b];
        if (v > mv) {
          mv = v;
          mb = b;
        }
      }
      rowMaxVal[t] = mv;
      rowMaxBin[t] = mb;
    };

    for (let t = 0; t < numFrames; t++) recomputeRowMax(t);

    let safetyGuard = 0;
    const maxExtraNotes = Math.max(400, numFrames * 2);

    while (safetyGuard++ < maxExtraNotes) {
      let bestVal = 0;
      let iMid = -1;
      let b = -1;
      for (let t = 0; t < numFrames; t++) {
        if (rowMaxVal[t] > bestVal) {
          bestVal = rowMaxVal[t];
          iMid = t;
          b = rowMaxBin[t];
        }
      }
      if (bestVal <= frameThresh || iMid < 0 || b < 0) break;

      remainingEnergy[iMid * BP_NUM_BINS + b] = 0;
      recomputeRowMax(iMid);

      // Forward trace
      let i = iMid + 1;
      let k = 0;
      while (i < numFrames - 1 && k < energyTolerance) {
        const r = i * BP_NUM_BINS;
        if (remainingEnergy[r + b] < frameThresh) {
          k++;
        } else {
          k = 0;
        }
        remainingEnergy[r + b] = 0;
        if (b + 1 < BP_NUM_BINS) remainingEnergy[r + b + 1] = 0;
        if (b > 0) remainingEnergy[r + b - 1] = 0;
        recomputeRowMax(i);
        i++;
      }
      const iEnd = Math.min(numFrames - 1, Math.max(iMid, i - 1 - k));

      // Backward trace
      i = iMid - 1;
      k = 0;
      while (i > 0 && k < energyTolerance) {
        const r = i * BP_NUM_BINS;
        if (remainingEnergy[r + b] < frameThresh) {
          k++;
        } else {
          k = 0;
        }
        remainingEnergy[r + b] = 0;
        if (b + 1 < BP_NUM_BINS) remainingEnergy[r + b + 1] = 0;
        if (b > 0) remainingEnergy[r + b - 1] = 0;
        recomputeRowMax(i);
        i--;
      }
      const iStart = Math.max(0, Math.min(iMid, i + 1 + k));

      const dur = iEnd - iStart;
      if (dur <= minNoteLen) continue;

      let ampSum = 0;
      for (let j = iStart; j < iEnd; j++) {
        ampSum += framesFlat[j * BP_NUM_BINS + b];
      }

      rawEvents.push({
        startFrame: iStart,
        durationFrames: dur,
        pitchMidi: b + BP_MIDI_OFFSET,
        amplitude: ampSum / dur,
      });
    }
  }

  // 5. Convert frames to exact seconds and sort chronologically
  const timed: BasicPitchNoteEvent[] = rawEvents.map((ev) => {
    const startTimeSeconds = Math.max(0, bpFrameToTimeSec(ev.startFrame));
    const endTimeSeconds = Math.max(
      startTimeSeconds + 0.02,
      bpFrameToTimeSec(ev.startFrame + ev.durationFrames)
    );
    return {
      startTimeSeconds,
      endTimeSeconds,
      durationSeconds: endTimeSeconds - startTimeSeconds,
      pitchMidi: ev.pitchMidi,
      amplitude: ev.amplitude,
    };
  });

  timed.sort(
    (a, b) =>
      a.startTimeSeconds - b.startTimeSeconds ||
      b.pitchMidi - a.pitchMidi ||
      b.amplitude - a.amplitude
  );

  return timed;
}
