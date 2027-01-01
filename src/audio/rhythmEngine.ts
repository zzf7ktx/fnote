// Pure Web Audio synthesizer & drift-free lookahead scheduler for FNote's
// 3D/2D/Digital Metronome and interactive 3D/2D Drum Kit.

export type MetronomeSound = "woodblock" | "mechanical" | "rimshot" | "digital";

export type DrumPiece =
  | "kick"
  | "snare"
  | "hihat"
  | "openhat"
  | "tomHi"
  | "tomFloor"
  | "crash"
  | "ride";

export type DrumPresetId =
  | "ballad"
  | "folk"
  | "rock"
  | "bossa"
  | "lofi"
  | "waltz"
  | "jig68"
  | "off";

export type SequencerRowId = "kick" | "snare" | "hihat" | "accent";

export interface DrumPattern {
  id: DrumPresetId;
  name: string;
  beatsPerBar: number;
  stepsPerBeat: number;
  tracks: Record<SequencerRowId, boolean[]>;
  accentPiece: "crash" | "ride" | "tomHi";
}

export interface RhythmStepEvent {
  stepIndex: number;
  beatIndex: number;
  beatsPerBar: number;
  isDownbeat: boolean;
  isSubdivision: boolean;
  hits: DrumPiece[];
}

export interface RhythmConfig {
  bpm: number;
  beatsPerBar: number;
  metroEnabled: boolean;
  drumsEnabled: boolean;
  metroSound: MetronomeSound;
  metroVol: number; // 0..1
  drumVol: number; // 0..1
  subdivision: boolean; // eighth-note click
  pattern: DrumPattern;
}

export interface VisualBeatState {
  isPlaying: boolean;
  beatFloat: number;
  beatIndex: number;
  beatsPerBar: number;
  beatPulse: number; // 1.0 on click decaying to 0
}

export const DRUM_PRESETS: Record<DrumPresetId, DrumPattern> = {
  ballad: {
    id: "ballad",
    name: "Pop Ballad",
    beatsPerBar: 4,
    stepsPerBeat: 2,
    accentPiece: "ride",
    tracks: {
      kick:   [true, false, false, false, false, true, false, false],
      snare:  [false, false, true, false, false, false, true, false],
      hihat:  [true, true, true, true, true, true, true, true],
      accent: [true, false, false, false, false, false, false, false],
    },
  },
  folk: {
    id: "folk",
    name: "Acoustic Folk",
    beatsPerBar: 4,
    stepsPerBeat: 2,
    accentPiece: "tomHi",
    tracks: {
      kick:   [true, false, false, false, true, false, false, true],
      snare:  [false, false, true, false, false, false, true, false],
      hihat:  [true, false, true, true, true, false, true, true],
      accent: [false, false, false, false, false, false, false, true],
    },
  },
  rock: {
    id: "rock",
    name: "Rock Beat",
    beatsPerBar: 4,
    stepsPerBeat: 2,
    accentPiece: "crash",
    tracks: {
      kick:   [true, false, false, true, true, false, false, false],
      snare:  [false, false, true, false, false, false, true, false],
      hihat:  [true, true, true, true, true, true, true, true],
      accent: [true, false, false, false, false, false, false, false],
    },
  },
  bossa: {
    id: "bossa",
    name: "Bossa Nova",
    beatsPerBar: 4,
    stepsPerBeat: 4,
    accentPiece: "ride",
    tracks: {
      kick:   [true, false, false, true, true, false, false, false, true, false, false, true, true, false, false, false],
      snare:  [true, false, false, true, false, false, true, false, false, false, true, false, false, true, false, false],
      hihat:  [true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false],
      accent: [false, false, false, false, false, false, false, false, true, false, false, false, false, false, false, false],
    },
  },
  lofi: {
    id: "lofi",
    name: "Lo-Fi Chill",
    beatsPerBar: 4,
    stepsPerBeat: 2,
    accentPiece: "ride",
    tracks: {
      kick:   [true, false, false, true, false, false, true, false],
      snare:  [false, false, true, false, false, false, true, false],
      hihat:  [true, true, true, false, true, true, true, true],
      accent: [false, false, false, false, true, false, false, false],
    },
  },
  waltz: {
    id: "waltz",
    name: "Waltz 3/4",
    beatsPerBar: 3,
    stepsPerBeat: 2,
    accentPiece: "ride",
    tracks: {
      kick:   [true, false, false, false, false, false],
      snare:  [false, false, true, false, true, false],
      hihat:  [true, false, true, false, true, false],
      accent: [true, false, false, false, false, false],
    },
  },
  jig68: {
    id: "jig68",
    name: "6/8 Jig",
    beatsPerBar: 2,
    stepsPerBeat: 3,
    accentPiece: "tomHi",
    tracks: {
      kick:   [true, false, false, false, false, true],
      snare:  [false, false, false, true, false, false],
      hihat:  [true, true, true, true, true, true],
      accent: [false, false, true, false, false, false],
    },
  },
  off: {
    id: "off",
    name: "Free Play",
    beatsPerBar: 4,
    stepsPerBeat: 2,
    accentPiece: "crash",
    tracks: {
      kick:   [false, false, false, false, false, false, false, false],
      snare:  [false, false, false, false, false, false, false, false],
      hihat:  [false, false, false, false, false, false, false, false],
      accent: [false, false, false, false, false, false, false, false],
    },
  },
};

class RhythmEngine {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private playing = false;
  private timerId: number | null = null;
  private uiTimers: number[] = [];

  private nextStepTime = 0;
  private stepIndex = 0;
  private currentBeatCount = 0;
  private lastBeatAudioTime = 0;
  private lastBeatDurSec = 0.75;

  private config: RhythmConfig = {
    bpm: 80,
    beatsPerBar: 4,
    metroEnabled: true,
    drumsEnabled: false,
    metroSound: "woodblock",
    metroVol: 0.75,
    drumVol: 0.78,
    subdivision: false,
    pattern: DRUM_PRESETS.ballad,
  };

  private onStep: ((ev: RhythmStepEvent) => void) | null = null;

  private ensureAudio(): { ctx: AudioContext; bus: GainNode } {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: "interactive" });
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      const master = this.ctx.createGain();
      master.gain.value = 0.85;
      master.connect(comp);
      comp.connect(this.ctx.destination);
      this.bus = master;

      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * 1.2);
      const buf = this.ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = buf;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return { ctx: this.ctx, bus: this.bus! };
  }

  public updateConfig(patch: Partial<RhythmConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public getVisualBeatState(): VisualBeatState {
    const beatsPerBar = Math.max(1, this.config.beatsPerBar);
    if (!this.playing || !this.ctx) {
      return {
        isPlaying: false,
        beatFloat: 0,
        beatIndex: 0,
        beatsPerBar,
        beatPulse: 0,
      };
    }
    const now = this.ctx.currentTime;
    const elapsed = Math.max(0, now - this.lastBeatAudioTime);
    const frac = Math.min(1, elapsed / Math.max(0.1, this.lastBeatDurSec));
    const beatFloat = this.currentBeatCount + frac;
    const beatIndex = this.currentBeatCount % beatsPerBar;
    const beatPulse = Math.max(0, Math.pow(1 - frac, 3.2));
    return {
      isPlaying: true,
      beatFloat,
      beatIndex,
      beatsPerBar,
      beatPulse,
    };
  }

  public start(onStep?: (ev: RhythmStepEvent) => void): void {
    this.onStep = onStep ?? this.onStep;
    const { ctx } = this.ensureAudio();
    this.clearTimers();
    this.playing = true;
    this.stepIndex = 0;
    this.currentBeatCount = -1;
    this.nextStepTime = ctx.currentTime + 0.03;
    this.lastBeatAudioTime = this.nextStepTime;
    this.lastBeatDurSec = 60 / Math.max(30, Math.min(240, this.config.bpm));

    this.scheduler();
    this.timerId = window.setInterval(() => this.scheduler(), 25);
  }

  public stop(): void {
    this.playing = false;
    this.clearTimers();
  }

  private clearTimers(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const id of this.uiTimers) {
      window.clearTimeout(id);
    }
    this.uiTimers = [];
  }

  private scheduler(): void {
    if (!this.playing || !this.ctx) return;
    const lookaheadSec = 0.11;
    while (this.nextStepTime < this.ctx.currentTime + lookaheadSec) {
      this.scheduleStep(this.stepIndex, this.nextStepTime);
      const bpm = Math.max(30, Math.min(240, this.config.bpm));
      const pat = this.config.pattern;
      const stepsPerBeat = Math.max(1, pat.stepsPerBeat);
      const stepDur = 60 / bpm / stepsPerBeat;
      this.nextStepTime += stepDur;
      this.stepIndex++;
    }
  }

  private scheduleStep(absStep: number, time: number): void {
    const cfg = this.config;
    const pat = cfg.pattern;
    const stepsPerBeat = Math.max(1, pat.stepsPerBeat);
    const totalSteps = Math.max(1, pat.tracks.kick.length);
    const stepInBar = absStep % totalSteps;
    const isBeatBoundary = absStep % stepsPerBeat === 0;
    const beatIndex = Math.floor(absStep / stepsPerBeat) % Math.max(1, cfg.beatsPerBar);
    const isDownbeat = isBeatBoundary && beatIndex === 0;
    const isSubdivision = !isBeatBoundary && stepsPerBeat === 2;
    const bpm = Math.max(30, Math.min(240, cfg.bpm));
    const beatDur = 60 / bpm;

    if (isBeatBoundary) {
      const delayMs = Math.max(0, Math.round((time - this.ctx!.currentTime) * 1000));
      const tid = window.setTimeout(() => {
        if (!this.playing) return;
        this.currentBeatCount++;
        this.lastBeatAudioTime = time;
        this.lastBeatDurSec = beatDur;
      }, delayMs);
      this.uiTimers.push(tid);
    }

    if (cfg.metroEnabled && cfg.metroVol > 0.01) {
      if (isBeatBoundary) {
        this.triggerClick(time, isDownbeat, false, cfg.metroSound, cfg.metroVol);
      } else if (cfg.subdivision && isSubdivision) {
        this.triggerClick(time, false, true, cfg.metroSound, cfg.metroVol * 0.52);
      }
    }

    const hits: DrumPiece[] = [];
    if (cfg.drumsEnabled && cfg.drumVol > 0.01) {
      if (pat.tracks.kick[stepInBar]) {
        hits.push("kick");
        this.triggerDrum("kick", time, cfg.drumVol);
      }
      if (pat.tracks.snare[stepInBar]) {
        hits.push("snare");
        this.triggerDrum("snare", time, cfg.drumVol * 0.85);
      }
      if (pat.tracks.hihat[stepInBar]) {
        hits.push("hihat");
        this.triggerDrum("hihat", time, cfg.drumVol * (isBeatBoundary ? 0.62 : 0.44));
      }
      if (pat.tracks.accent[stepInBar]) {
        hits.push(pat.accentPiece);
        this.triggerDrum(pat.accentPiece, time, cfg.drumVol * 0.65);
      }
    }

    if (this.onStep) {
      const delayMs = Math.max(0, Math.round((time - this.ctx!.currentTime) * 1000));
      const ev: RhythmStepEvent = {
        stepIndex: stepInBar,
        beatIndex,
        beatsPerBar: cfg.beatsPerBar,
        isDownbeat,
        isSubdivision,
        hits,
      };
      const tid = window.setTimeout(() => {
        if (!this.playing) return;
        this.onStep?.(ev);
      }, delayMs);
      this.uiTimers.push(tid);
    }
  }

  public triggerClick(
    time: number | undefined,
    isDownbeat: boolean,
    isSub: boolean,
    sound: MetronomeSound,
    volume: number
  ): void {
    const { ctx, bus } = this.ensureAudio();
    const t = time ?? ctx.currentTime + 0.005;
    const gVal = Math.max(0.001, Math.min(1, volume));

    if (sound === "woodblock") {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      const base = isDownbeat ? 1180 : isSub ? 760 : 900;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 0.62, t + 0.045);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gVal * 0.65, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.065);
      return;
    }

    if (sound === "mechanical") {
      // Short filtered wooden tick transient like a vintage pyramid metronome
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(isDownbeat ? 2600 : isSub ? 1500 : 1950, t);
        bp.Q.setValueAtTime(3.2, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(gVal * 1.1, t + 0.0015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.022);
        src.connect(bp);
        bp.connect(g);
        g.connect(bus);
        src.start(t);
        src.stop(t + 0.028);
      }
      const osc = ctx.createOscillator();
      const g2 = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(isDownbeat ? 1620 : 1040, t);
      osc.frequency.exponentialRampToValueAtTime(isDownbeat ? 900 : 620, t + 0.018);
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.linearRampToValueAtTime(gVal * 0.4, t + 0.001);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.024);
      osc.connect(g2);
      g2.connect(bus);
      osc.start(t);
      osc.stop(t + 0.03);
      return;
    }

    if (sound === "rimshot") {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(isDownbeat ? 1650 : 1220, t);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.03);
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(600, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gVal * 0.25, t + 0.0015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
      osc.connect(hp);
      hp.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.045);
      return;
    }

    // digital beep
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(isDownbeat ? 1760 : isSub ? 880 : 1175, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gVal * 0.45, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    osc.connect(g);
    g.connect(bus);
    osc.start(t);
    osc.stop(t + 0.065);
  }

  public triggerDrum(piece: DrumPiece, time?: number, volume: number = 0.8): void {
    const { ctx, bus } = this.ensureAudio();
    const t = time ?? ctx.currentTime + 0.004;
    const v = Math.max(0.01, Math.min(1, volume));

    if (piece === "kick") {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(155, t);
      osc.frequency.exponentialRampToValueAtTime(46, t + 0.14);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v * 0.95, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.3);
      return;
    }

    if (piece === "snare") {
      if (this.noiseBuf) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.setValueAtTime(1250, t);
        const gn = ctx.createGain();
        gn.gain.setValueAtTime(0.0001, t);
        gn.gain.linearRampToValueAtTime(v * 0.58, t + 0.002);
        gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
        noise.connect(hp);
        hp.connect(gn);
        gn.connect(bus);
        noise.start(t);
        noise.stop(t + 0.19);
      }
      const osc = ctx.createOscillator();
      const go = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(215, t);
      osc.frequency.exponentialRampToValueAtTime(115, t + 0.08);
      go.gain.setValueAtTime(0.0001, t);
      go.gain.linearRampToValueAtTime(v * 0.45, t + 0.002);
      go.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      osc.connect(go);
      go.connect(bus);
      osc.start(t);
      osc.stop(t + 0.12);
      return;
    }

    if (piece === "hihat" || piece === "openhat") {
      if (!this.noiseBuf) return;
      const isOpen = piece === "openhat";
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(6800, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v * (isOpen ? 0.32 : 0.28), t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (isOpen ? 0.32 : 0.058));
      src.connect(hp);
      hp.connect(g);
      g.connect(bus);
      src.start(t);
      src.stop(t + (isOpen ? 0.35 : 0.07));
      return;
    }

    if (piece === "tomHi" || piece === "tomFloor") {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      const startHz = piece === "tomHi" ? 210 : 125;
      const endHz = piece === "tomHi" ? 112 : 68;
      osc.frequency.setValueAtTime(startHz, t);
      osc.frequency.exponentialRampToValueAtTime(endHz, t + 0.19);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v * 0.72, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.3);
      return;
    }

    if (piece === "crash" || piece === "ride") {
      if (!this.noiseBuf) return;
      const isCrash = piece === "crash";
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(isCrash ? 5200 : 7800, t);
      bp.Q.setValueAtTime(isCrash ? 0.75 : 2.1, t);
      const g = ctx.createGain();
      const dur = isCrash ? 0.85 : 0.42;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(v * (isCrash ? 0.36 : 0.26), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(bp);
      bp.connect(g);
      g.connect(bus);
      src.start(t);
      src.stop(t + dur + 0.05);
    }
  }
}

export const rhythmEngine = new RhythmEngine();
