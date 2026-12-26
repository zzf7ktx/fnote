export interface RecordedTake {
  blob: Blob;
  url: string;
  durationSec: number;
  mimeType: string;
  fileName: string;
}

/**
 * Live Microphone / Audio Interface Recorder tuned for acoustic instruments (guitar, piano, etc.).
 * Disables voice-call DSP (echoCancellation / noiseSuppression / autoGainControl) so guitar sustain stays natural.
 */
class GuitarAudioRecorder {
  private stream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private meterCtx: AudioContext | null = null;
  private meterRaf: number | null = null;
  private startTimeMs = 0;

  public async requestMicrophone(): Promise<void> {
    if (this.stream && this.stream.active) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone recording is not supported in this browser/webview.");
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

  public startRecording(onLevel?: (level0to1: number) => void): void {
    if (!this.stream) {
      throw new Error("Microphone not initialized");
    }
    this.chunks = [];
    const mimeType = this.pickMimeType();
    const rec = mimeType
      ? new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: 192000 })
      : new MediaRecorder(this.stream);

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.mediaRecorder = rec;
    this.startTimeMs = performance.now();
    rec.start(250);

    // Live input level meter
    if (onLevel) {
      try {
        const ctx = new AudioContext();
        const src = ctx.createMediaStreamSource(this.stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        this.meterCtx = ctx;

        const tick = () => {
          if (!this.meterCtx) return;
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          onLevel(Math.min(1, rms * 3.5));
          this.meterRaf = window.requestAnimationFrame(tick);
        };
        tick();
      } catch {
        // ignore meter failures
      }
    }
  }

  public stopRecording(titleSlug: string): Promise<RecordedTake | null> {
    return new Promise((resolve) => {
      this.stopMeter();
      const rec = this.mediaRecorder;
      if (!rec || rec.state === "inactive") {
        this.releaseStream();
        resolve(null);
        return;
      }

      const elapsedSec = Math.max(0.2, (performance.now() - this.startTimeMs) / 1000);
      const mimeType = rec.mimeType || "audio/webm";

      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: mimeType });
        this.chunks = [];
        this.mediaRecorder = null;
        this.releaseStream();
        if (blob.size === 0) {
          resolve(null);
          return;
        }
        const ext = mimeType.includes("mp4")
          ? "m4a"
          : mimeType.includes("ogg")
          ? "ogg"
          : "webm";
        const safe = (titleSlug || "guitar-take")
          .trim()
          .replace(/[<>:"/\\|?*]+/g, "")
          .replace(/\s+/g, "-")
          .toLowerCase();
        const url = URL.createObjectURL(blob);
        resolve({
          blob,
          url,
          durationSec: elapsedSec,
          mimeType,
          fileName: `${safe}-guitar.${ext}`,
        });
      };

      rec.stop();
    });
  }

  public cancel(): void {
    this.stopMeter();
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.mediaRecorder = null;
    this.chunks = [];
    this.releaseStream();
  }

  private stopMeter(): void {
    if (this.meterRaf !== null) {
      window.cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    if (this.meterCtx) {
      try {
        void this.meterCtx.close();
      } catch {
        // ignore
      }
      this.meterCtx = null;
    }
  }

  private releaseStream(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}

export const guitarRecorder = new GuitarAudioRecorder();
