import { detectPitchYIN } from "./practiceCoach";

const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export interface LiveTunerReading {
  freqHz: number;
  midi: number;
  midiFloat: number;
  noteLabel: string;
  centsOff: number;
  clarity: number;
  rms: number;
  inTune: boolean;
}

export function midiToNoteLabel(midi: number): string {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

class LiveTunerEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;
  private smoothedMidi: number | null = null;
  private running = false;

  public async start(onReading: (reading: LiveTunerReading | null) => void): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access is not supported on this device/browser.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const ctx = new AudioContext();
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // ignore
      }
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    source.connect(analyser);

    this.stream = stream;
    this.ctx = ctx;
    this.analyser = analyser;
    this.buf = new Float32Array(analyser.fftSize) as Float32Array<ArrayBuffer>;
    this.smoothedMidi = null;
    this.running = true;

    const tick = () => {
      if (!this.running || !this.analyser || !this.buf || !this.ctx) return;
      this.analyser.getFloatTimeDomainData(this.buf);
      const hit = detectPitchYIN(this.buf, this.ctx.sampleRate, {
        minFreq: 75,
        maxFreq: 2400,
        rmsThreshold: 0.012,
        threshold: 0.16,
      });

      if (!hit || hit.clarity < 0.72) {
        this.smoothedMidi = null;
        onReading(null);
      } else {
        // Smooth tiny jitter without sluggish lag
        if (this.smoothedMidi !== null && Math.abs(hit.midiFloat - this.smoothedMidi) < 1.2) {
          this.smoothedMidi = this.smoothedMidi * 0.55 + hit.midiFloat * 0.45;
        } else {
          this.smoothedMidi = hit.midiFloat;
        }
        const midiFloat = this.smoothedMidi;
        const midi = Math.round(midiFloat);
        const centsOff = Math.round((midiFloat - midi) * 100);
        onReading({
          freqHz: hit.freqHz,
          midi,
          midiFloat,
          noteLabel: midiToNoteLabel(midi),
          centsOff,
          clarity: hit.clarity,
          rms: hit.rms,
          inTune: Math.abs(centsOff) <= 15,
        });
      }

      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  public stop(): void {
    this.running = false;
    this.smoothedMidi = null;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
    this.analyser = null;
    this.buf = null;
  }
}

export const liveTuner = new LiveTunerEngine();
