import {
  ArticulationType,
  BackingConfig,
  BackingInstrument,
  InstrumentKey,
  InstrumentType,
  NotationMode,
  OrnamentType,
  ScoreDocument,
} from "../types/music";
import { getEffectiveAudioOffset, getSoundingMidi } from "../music/fingerings";
import {
  expandPlaybackOrder,
  getDiatonicNeighbor,
  getDynamicVelocity,
  getEventBeats,
  midiToFrequency,
} from "../music/theory";
import { DEFAULT_BACKING_CONFIG, parseMeasureChords } from "../music/chords";

export type ExternalAudioMixMode =
  | "original"
  | "karaoke"
  | "warm-backing"
  | "lead-focus";

export interface ExternalAudioTrackState {
  name: string;
  url: string;
  durationSec: number;
  volume: number; // 0..1
  offsetSec: number; // seconds into audio file corresponding to Bar 1 beat 1
  muted: boolean;
  /** Real-time Web Audio studio processing mode for uploaded audio */
  mixMode?: ExternalAudioMixMode;
  /** Optional playback rate multiplier (synced to Let's Play speed) */
  playbackRate?: number;
  /** Optional detected metadata from Audio Auto-Recognize */
  detectedBpm?: number;
  detectedKeyLabel?: string;
}

export type ReviewMixMode = "solo" | "with-backing" | "with-lead" | "with-both";

export interface RenderedMixAudio {
  blob: Blob;
  url: string;
  durationSec: number;
  fileName: string;
}

function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: "audio/wav" });
}

type ScheduledEvent =
  | {
      kind: "lead";
      timeSec: number;
      durationSec: number;
      midi: number;
      instrumentOverride?: InstrumentType;
      volume: number;
    }
  | {
      kind: "backing";
      timeSec: number;
      durationSec: number;
      soundingMidi: number;
      instrument: BackingInstrument;
      volume: number;
    }
  | {
      kind: "click";
      timeSec: number;
      accent: boolean;
      isCountIn?: boolean;
    }
  | {
      kind: "cursor";
      timeSec: number;
      noteId: string;
      track: "lead" | "backing";
    };

class WindSynthEngine {
  private ctx: AudioContext | null = null;
  private masterBus: GainNode | null = null;
  private liveMetronomeEnabled: boolean = false;

  public setLiveMetronome(enabled: boolean): void {
    this.liveMetronomeEnabled = enabled;
  }
  private guitarReverbByCtx: WeakMap<BaseAudioContext, GainNode> = new WeakMap();
  private pluckBufferCache: WeakMap<
    BaseAudioContext,
    Map<string, { buffer: AudioBuffer; pitchRatio: number }>
  > = new WeakMap();
  private noiseBuffer: AudioBuffer | null = null;
  private schedulerInterval: number | null = null;
  private timers: number[] = [];
  private activeVoiceGains: Set<GainNode> = new Set();
  private isPlayingFlag = false;
  private isPausedFlag = false;
  private pausedAtSec = 0;
  private baseAudioTime = 0;
  private lastPlayScore: ScoreDocument | null = null;
  private lastPlayOptions: {
    startMeasureIndex?: number;
    metronome?: boolean;
    loop?: boolean;
    externalAudio?: ExternalAudioTrackState | null;
    onNoteChange?: (noteId: string | null, track?: "lead" | "backing") => void;
    onComplete?: () => void;
  } | null = null;
  private playGeneration = 0;
  private audioEl: HTMLAudioElement | null = null;
  private extAudioNodes: {
    source: MediaElementAudioSourceNode;
    outGain: GainNode;
    origGain: GainNode;
    karaokeGain: GainNode;
    warmGain: GainNode;
    leadGain: GainNode;
    cleanup: () => void;
  } | null = null;

  private createAcousticRoomImpulse(ctx: BaseAudioContext): AudioBuffer {
    const sr = ctx.sampleRate;
    const durationSec = 1.25;
    const len = Math.floor(sr * durationSec);
    const buf = ctx.createBuffer(2, len, sr);

    // Warm wooden acoustic studio room: early reflections (8-38ms) + silky high-damped stereo tail
    const earlyMs = [9, 14, 21, 29, 37];
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      const damp = ch === 0 ? 0.68 : 0.71;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env = Math.pow(1 - i / len, 2.6) * Math.exp(-t * 3.1);
        const white = Math.random() * 2 - 1;
        // Progressive high-frequency absorption like a real wood-walled room
        lp = lp * damp + white * (1 - damp);
        data[i] = lp * env * 0.55;
      }
      // Subtle stereo early body/room reflections
      earlyMs.forEach((ms, idx) => {
        const sampleIdx = Math.floor(((ms + ch * 2.3) / 1000) * sr);
        if (sampleIdx > 0 && sampleIdx < len - 16) {
          const amp = (0.34 / (idx + 1)) * (idx % 2 === 0 ? 1 : -0.85);
          data[sampleIdx] += amp;
          data[sampleIdx + 1] += amp * 0.5;
        }
      });
    }
    return buf;
  }

  private getOrCreateGuitarReverbBus(ctx: BaseAudioContext, bus: GainNode): GainNode {
    const existing = this.guitarReverbByCtx.get(ctx);
    if (existing) return existing;

    const sendBus = ctx.createGain();
    sendBus.gain.value = 1.0;

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createAcousticRoomImpulse(ctx);

    const wetFilter = ctx.createBiquadFilter();
    wetFilter.type = "lowpass";
    wetFilter.frequency.value = 3400;

    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.34;

    sendBus.connect(convolver);
    convolver.connect(wetFilter);
    wetFilter.connect(wetGain);
    wetGain.connect(bus);

    this.guitarReverbByCtx.set(ctx, sendBus);
    return sendBus;
  }

  private createSoftClipper(ctx: BaseAudioContext): WaveShaperNode {
    const shaper = ctx.createWaveShaper();
    const samples = 4096;
    const curve = new Float32Array(samples);
    const drive = 1.15;
    const norm = Math.tanh(drive);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = (Math.tanh(x * drive) / norm) * 0.95;
    }
    shaper.curve = curve;
    shaper.oversample = "2x";
    return shaper;
  }

  private ensureContextSync(): { ctx: AudioContext; bus: GainNode } {
    if (!this.ctx || this.ctx.state === "closed") {
      try {
        this.ctx = new AudioContext({ latencyHint: "playback" });
      } catch {
        this.ctx = new AudioContext();
      }
      this.masterBus = null;
      this.noiseBuffer = null;
    }
    if (!this.masterBus) {
      const glueComp = this.ctx.createDynamicsCompressor();
      glueComp.threshold.value = -14;
      glueComp.knee.value = 14;
      glueComp.ratio.value = 3.5;
      glueComp.attack.value = 0.006;
      glueComp.release.value = 0.16;

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -2.0;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.06;

      const softClipper = this.createSoftClipper(this.ctx);

      const bus = this.ctx.createGain();
      bus.gain.value = 0.8;
      bus.connect(glueComp);
      glueComp.connect(limiter);
      limiter.connect(softClipper);
      softClipper.connect(this.ctx.destination);
      this.masterBus = bus;
    }
    if (!this.noiseBuffer) {
      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr * 1, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    return { ctx: this.ctx, bus: this.masterBus };
  }

  private async ensureContextReady(): Promise<{ ctx: AudioContext; bus: GainNode }> {
    const res = this.ensureContextSync();
    if (res.ctx.state === "suspended") {
      try {
        await res.ctx.resume();
      } catch {
        // ignore autoplay resume failures
      }
    }
    return res;
  }

  private registerVoice(gain: GainNode, oscToWatch: OscillatorNode): void {
    this.activeVoiceGains.add(gain);
    oscToWatch.onended = () => {
      this.activeVoiceGains.delete(gain);
      try {
        gain.disconnect();
      } catch {
        // already disconnected
      }
    };
  }

  /**
   * Schedule a highly distinct synthesized lead wind note:
   * - Ocarina: Pure rounded Helmholtz clay-vessel tone, soft breath onset scoop, velvety low harmonics
   * - Tin Whistle: Crisp silvery metal fipple pipe, bright transient chiff pop, strong 2nd/3rd/4th harmonics
   * - Vietnamese Sáo Trúc: Woody singing bamboo flute with transverse air jet, subtle membrane buzz,
   *   expressive onset scoop, and dual pitch+amplitude breath vibrato (rung hơi)
   */
  private triggerLeadAt(
    ctx: BaseAudioContext,
    bus: GainNode,
    absStartTime: number,
    writtenMidi: number,
    instrument: InstrumentType,
    instrumentKey: InstrumentKey,
    durationSec: number,
    volume: number,
    notationMode: NotationMode = "transposing",
    noiseBuf?: AudioBuffer | null,
    trackLiveVoice: boolean = true
  ): void {
    const safeVol = Math.max(0.001, Math.min(0.6, volume));
    const safeDur = Math.max(0.06, durationSec);
    const t0 = trackLiveVoice ? Math.max(ctx.currentTime + 0.004, absStartTime) : Math.max(0.002, absStartTime);
    const soundingMidi = getSoundingMidi(writtenMidi, instrument, instrumentKey, notationMode);

    // Acoustic Guitar Lead: dedicated resonant concert/dreadnought fingerstyle synthesizer
    if (instrument === "guitar") {
      this.triggerGuitarLeadAt(
        ctx,
        bus,
        absStartTime,
        soundingMidi,
        safeDur,
        safeVol,
        trackLiveVoice
      );
      return;
    }

    // Vietnamese Sáo Trúc (6-Hole & 10-Hole): dedicated open-pipe transverse bamboo flute synthesizer
    if (instrument === "sao-truc-6" || instrument === "sao-truc-10") {
      this.triggerBambooFluteAt(
        ctx,
        bus,
        absStartTime,
        soundingMidi,
        safeDur,
        safeVol,
        noiseBuf,
        trackLiveVoice
      );
      return;
    }

    const freq = midiToFrequency(soundingMidi);

    // Kalimba 17-key: plucked metallic tine (sine fundamental + inharmonic bell partials)
    if (instrument === "kalimba-17") {
      const decay = Math.max(0.45, Math.min(2.1, safeDur + 0.65));
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(safeVol * 1.05, t0 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      gain.connect(bus);

      const partials: Array<[number, number, number]> = [
        [1, 0.85, decay],
        [2.76, 0.16, decay * 0.28],
        [5.4, 0.06, decay * 0.12],
      ];
      for (const [mult, amp, pDecay] of partials) {
        const osc = ctx.createOscillator();
        const pg = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq * mult, t0);
        pg.gain.setValueAtTime(amp, t0);
        pg.gain.exponentialRampToValueAtTime(0.0001, t0 + pDecay);
        osc.connect(pg);
        pg.connect(gain);
        this.registerVoice(gain, osc);
        osc.start(t0);
        osc.stop(t0 + pDecay + 0.03);
      }
      return;
    }

    const isWhistle = instrument === "tin-whistle";
    const isRecorder = instrument === "recorder";
    const isHulusi = instrument === "hulusi";

    const attack = Math.min(isWhistle ? 0.014 : isRecorder ? 0.028 : isHulusi ? 0.06 : 0.048, safeDur * 0.28);
    const release = Math.min(isWhistle ? 0.05 : isRecorder ? 0.065 : isHulusi ? 0.11 : 0.085, safeDur * 0.3);
    const tAttack = t0 + attack;
    const tSustainEnd = Math.max(tAttack + 0.01, t0 + safeDur - release);
    const tEnd = Math.max(tSustainEnd + 0.028, t0 + safeDur + 0.025);

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 0;
    voiceGain.gain.setValueAtTime(0, t0);
    voiceGain.gain.linearRampToValueAtTime(safeVol, tAttack);
    voiceGain.gain.linearRampToValueAtTime(safeVol * (isWhistle ? 0.94 : isRecorder ? 0.93 : 0.92), tSustainEnd);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
    voiceGain.gain.linearRampToValueAtTime(0, tEnd + 0.008);

    const tremoloGain = ctx.createGain();
    tremoloGain.gain.setValueAtTime(1.0, t0);
    tremoloGain.connect(voiceGain);
    voiceGain.connect(bus);

    // Instrument-specific resonant tone shaping bus
    const toneBus = ctx.createBiquadFilter();
    if (isWhistle) {
      // Silvery metallic high-shelf presence for tin whistle
      toneBus.type = "highshelf";
      toneBus.frequency.setValueAtTime(Math.min(5000, freq * 2.2), t0);
      toneBus.gain.setValueAtTime(5.5, t0);
      toneBus.connect(tremoloGain);
    } else if (isRecorder) {
      // Warm wooden Baroque recorder: gentle lowpass removing harsh overtones
      toneBus.type = "lowpass";
      toneBus.frequency.setValueAtTime(Math.min(5200, Math.max(1400, freq * 3.1)), t0);
      toneBus.Q.setValueAtTime(0.75, t0);
      toneBus.connect(tremoloGain);
    } else if (isHulusi) {
      // Hulusi: warm free-reed gourd resonance (gentle bandpass warmth)
      toneBus.type = "lowpass";
      toneBus.frequency.setValueAtTime(Math.min(2800, Math.max(850, freq * 2.6)), t0);
      toneBus.Q.setValueAtTime(1.8, t0);
      toneBus.connect(tremoloGain);
    } else {
      // Ocarina: smooth Helmholtz clay lowpass keeping tone velvety & hollow
      toneBus.type = "lowpass";
      toneBus.frequency.setValueAtTime(Math.min(4200, Math.max(900, freq * 2.4)), t0);
      toneBus.Q.setValueAtTime(0.9, t0);
      toneBus.connect(tremoloGain);
    }

    // Fundamental + pure sine harmonic partials
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = isHulusi ? "triangle" : "sine";
    osc2.type = isHulusi ? "sawtooth" : "sine";

    // Upper harmonics (3rd & 4th) for Tin Whistle brilliance & Recorder woody odd-harmonic warmth
    let osc3: OscillatorNode | null = null;
    let osc4: OscillatorNode | null = null;
    if (isWhistle || isRecorder) {
      osc3 = ctx.createOscillator();
      osc3.type = "sine";
      const g3 = ctx.createGain();
      g3.gain.setValueAtTime(isWhistle ? 0.17 : 0.11, t0);
      osc3.connect(g3);
      g3.connect(toneBus);

      if (isWhistle) {
        osc4 = ctx.createOscillator();
        osc4.type = "sine";
        const g4 = ctx.createGain();
        g4.gain.setValueAtTime(0.075, t0);
        osc4.connect(g4);
        g4.connect(toneBus);
      }
    }

    // Helper to apply coherent pitch gesture across ALL active partials simultaneously
    const setCoherentPitch = (ratioStart: number, glideSec: number) => {
      const partials: Array<[OscillatorNode | null, number]> = [
        [osc1, 1],
        [osc2, 2],
        [osc3, 3],
        [osc4, 4],
      ];
      for (const [osc, mult] of partials) {
        if (!osc) continue;
        if (glideSec > 0 && ratioStart !== 1) {
          osc.frequency.setValueAtTime(freq * mult * ratioStart, t0);
          osc.frequency.exponentialRampToValueAtTime(freq * mult, t0 + glideSec);
        } else {
          osc.frequency.setValueAtTime(freq * mult, t0);
        }
      }
    };

    // Characteristic pitch onset gestures
    if (isWhistle) {
      // Tiny crisp upward fipple pop settling immediately onto pitch
      setCoherentPitch(1.009, 0.016);
    } else if (isRecorder) {
      // Soft wooden fipple articulation settling gently
      setCoherentPitch(1.004, 0.022);
    } else if (safeDur > 0.18) {
      // Soft clay ocarina breath-pressure rise
      setCoherentPitch(0.991, Math.min(0.036, safeDur * 0.2));
    } else {
      setCoherentPitch(1, 0);
    }

    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    g1.gain.setValueAtTime(isWhistle ? 0.78 : isRecorder ? 0.9 : 1.0, t0);
    g2.gain.setValueAtTime(isWhistle ? 0.36 : isRecorder ? 0.14 : 0.045, t0);
    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(toneBus);
    g2.connect(toneBus);

    // Expressive vibrato (coherent harmonic pitch vibrato)
    let lfo: OscillatorNode | null = null;
    if (safeDur > 0.28) {
      lfo = ctx.createOscillator();
      const vibRate = isWhistle ? 6.2 : 4.7;
      const vibDepth = isWhistle ? 0.003 : 0.004;
      const vibDelay = t0 + 0.08;
      const vibRampEnd = Math.min(tSustainEnd, t0 + 0.36);

      lfo.frequency.setValueAtTime(vibRate, t0);

      const vibTargets: Array<[OscillatorNode | null, number]> = [
        [osc1, 1],
        [osc2, 2],
        [osc3, 3],
        [osc4, 4],
      ];
      for (const [osc, mult] of vibTargets) {
        if (!osc) continue;
        const pGain = ctx.createGain();
        pGain.gain.value = 0;
        pGain.gain.setValueAtTime(0, t0);
        if (vibDelay < vibRampEnd) {
          pGain.gain.setValueAtTime(0, vibDelay);
        }
        pGain.gain.linearRampToValueAtTime(freq * mult * vibDepth, vibRampEnd);
        pGain.gain.linearRampToValueAtTime(0, tEnd);
        lfo.connect(pGain);
        pGain.connect(osc.frequency);
      }
    }

    // Distinct breath / chiff noise signature per instrument
    let noise: AudioBufferSourceNode | null = null;
    const activeNoiseBuf = noiseBuf !== undefined ? noiseBuf : this.noiseBuffer;
    if (activeNoiseBuf) {
      noise = ctx.createBufferSource();
      noise.buffer = activeNoiseBuf;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(
        isWhistle
          ? Math.min(7800, Math.max(2400, freq * 3.4))
          : Math.min(3400, Math.max(500, freq * 1.4)),
        t0
      );
      filter.Q.setValueAtTime(isWhistle ? 2.6 : 4.2, t0);

      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0;
      const chiffPeak = isWhistle ? 0.24 : 0.032;
      const breathSteady = isWhistle ? 0.032 : 0.015;
      const tChiffPeak = t0 + Math.min(0.012, attack * 0.7);
      const chiffEnd = Math.max(
        tChiffPeak + 0.01,
        Math.min(tSustainEnd, t0 + (isWhistle ? 0.032 : 0.075))
      );

      noiseGain.gain.setValueAtTime(0, t0);
      noiseGain.gain.linearRampToValueAtTime(chiffPeak, tChiffPeak);
      noiseGain.gain.exponentialRampToValueAtTime(breathSteady, chiffEnd);
      if (tSustainEnd > chiffEnd + 0.002) {
        noiseGain.gain.setValueAtTime(breathSteady, tSustainEnd);
      }
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
      noiseGain.gain.linearRampToValueAtTime(0, tEnd + 0.008);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(voiceGain);
    }

    const stopAt = tEnd + 0.025;
    if (trackLiveVoice) this.registerVoice(voiceGain, osc1);

    osc1.start(t0);
    osc2.start(t0);
    osc3?.start(t0);
    osc4?.start(t0);
    lfo?.start(t0);
    if (noise && activeNoiseBuf) {
      const startOffset = trackLiveVoice
        ? Math.random() * Math.max(0.1, activeNoiseBuf.duration - 0.1)
        : 0;
      noise.start(t0, startOffset);
    }

    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3?.stop(stopAt);
    osc4?.stop(stopAt);
    lfo?.stop(stopAt);
    noise?.stop(stopAt);
  }

  /**
   * Dedicated Vietnamese Sáo Trúc (Transverse Bamboo Flute) synthesizer:
   * - Open-pipe harmonic balance (rich 2nd octave harmonic, restrained 3rd so it never sounds clarinet/cornet-like)
   * - Natural embouchure air-jet bloom on attack ("thổi hơi") + silky high-band bamboo breath
   * - Smooth singing flute swell envelope + coherent pitch & breath-pressure vibrato ("rung hơi")
   * - Subtle warm acoustic room reverb send so the bamboo tone breathes naturally
   */
  private triggerBambooFluteAt(
    ctx: BaseAudioContext,
    bus: GainNode,
    absStartTime: number,
    soundingMidi: number,
    durationSec: number,
    volume: number,
    noiseBuf?: AudioBuffer | null,
    trackLiveVoice: boolean = true
  ): void {
    const safeVol = Math.max(0.001, Math.min(0.6, volume));
    const safeDur = Math.max(0.06, durationSec);
    const t0 = trackLiveVoice
      ? Math.max(ctx.currentTime + 0.006, absStartTime)
      : Math.max(0.002, absStartTime);
    const freq = midiToFrequency(soundingMidi);

    // Silky transverse flute swell (softer & more lyrical than a reed/brass attack)
    const attack = Math.min(0.058, safeDur * 0.3);
    const release = Math.min(0.11, safeDur * 0.34);
    const tAttack = t0 + attack;
    const tSustainEnd = Math.max(tAttack + 0.01, t0 + safeDur - release);
    const tEnd = Math.max(tSustainEnd + 0.032, t0 + safeDur + 0.035);

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 0;
    voiceGain.gain.setValueAtTime(0, t0);
    voiceGain.gain.linearRampToValueAtTime(safeVol * 0.96, tAttack);
    // Gentle lyrical breath taper across sustain (zero step click)
    voiceGain.gain.linearRampToValueAtTime(safeVol * 0.88, tSustainEnd);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
    voiceGain.gain.linearRampToValueAtTime(0, tEnd + 0.008);

    const tremoloGain = ctx.createGain();
    tremoloGain.gain.setValueAtTime(1.0, t0);
    tremoloGain.connect(voiceGain);
    voiceGain.connect(bus);

    // Subtle warm acoustic room ambience so the bamboo flute floats instead of sounding boxy/dry
    const reverbBus = this.getOrCreateGuitarReverbBus(ctx, bus);
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.28;
    voiceGain.connect(reverbSend);
    reverbSend.connect(reverbBus);

    // Open-pipe bamboo flute tone shaping (NO nasal 1180 Hz clarinet peak!)
    const toneLp = ctx.createBiquadFilter();
    toneLp.type = "lowpass";
    toneLp.frequency.setValueAtTime(Math.min(6800, Math.max(2400, freq * 4.4)), t0);
    toneLp.Q.setValueAtTime(0.6, t0);

    // Gentle airy sheen around 2.8 kHz for crisp bamboo edge clarity
    const airShelf = ctx.createBiquadFilter();
    airShelf.type = "highshelf";
    airShelf.frequency.setValueAtTime(2800, t0);
    airShelf.gain.setValueAtTime(1.8, t0);

    // Slight dip around 1.1 kHz to keep it open & flutey rather than honky/clarinet-like
    const openDip = ctx.createBiquadFilter();
    openDip.type = "peaking";
    openDip.frequency.setValueAtTime(1100, t0);
    openDip.Q.setValueAtTime(1.2, t0);
    openDip.gain.setValueAtTime(-2.2, t0);

    toneLp.connect(openDip);
    openDip.connect(airShelf);
    airShelf.connect(tremoloGain);

    // Register-aware OPEN-PIPE harmonic recipe:
    // Quãng 1 (low/mid): strong singing 2nd harmonic (octave air bloom), restrained 3rd (non-clarinet!)
    // Quãng 2/3 (high): purer, sweeter, soaring silver-bamboo fundamental
    const regNorm = Math.max(0, Math.min(1, (soundingMidi - 72) / 22));
    const g1Val = 0.92;
    const g2Val = 0.42 - regNorm * 0.20; // 0.42 low -> 0.22 high (classic open bamboo pipe!)
    const g3Val = 0.068 - regNorm * 0.042; // kept gentle so it never sounds reedy/clarinet
    const g4Val = 0.026 - regNorm * 0.018;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const osc3 = ctx.createOscillator();
    const osc4 = ctx.createOscillator();
    osc1.type = "sine";
    osc2.type = "sine";
    osc3.type = "sine";
    osc4.type = "sine";

    // Coherent gentle embouchure onset pitch-scoop (~12 cents rise on singing notes)
    const doScoop = safeDur > 0.2;
    const scoopSec = Math.min(0.042, safeDur * 0.18);
    const partials: Array<[OscillatorNode, number]> = [
      [osc1, 1],
      [osc2, 2],
      [osc3, 3],
      [osc4, 4],
    ];
    for (const [osc, mult] of partials) {
      if (doScoop) {
        osc.frequency.setValueAtTime(freq * mult * 0.993, t0);
        osc.frequency.exponentialRampToValueAtTime(freq * mult, t0 + scoopSec);
      } else {
        osc.frequency.setValueAtTime(freq * mult, t0);
      }
    }

    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const g3 = ctx.createGain();
    const g4 = ctx.createGain();

    g1.gain.setValueAtTime(g1Val, t0);
    // Natural flute embouchure transient: 2nd harmonic blooms briefly on attack ("tú") then settles smoothly
    const bloomEnd = Math.min(tSustainEnd, t0 + Math.min(0.075, safeDur * 0.35));
    g2.gain.setValueAtTime(g2Val * 1.28, t0);
    if (bloomEnd > t0 + 0.01) {
      g2.gain.linearRampToValueAtTime(g2Val, bloomEnd);
    }
    g3.gain.setValueAtTime(g3Val, t0);
    g4.gain.setValueAtTime(g4Val, t0);

    osc1.connect(g1);
    osc2.connect(g2);
    osc3.connect(g3);
    osc4.connect(g4);
    g1.connect(toneLp);
    g2.connect(toneLp);
    g3.connect(toneLp);
    g4.connect(toneLp);

    // Authentic lyrical Vietnamese "rung hơi" (coherent pitch + breath-pressure vibrato)
    let lfo: OscillatorNode | null = null;
    if (safeDur > 0.26) {
      lfo = ctx.createOscillator();
      const vibRate = 5.2;
      const vibDepth = 0.0042;
      const vibDelay = t0 + 0.12;
      const vibRampEnd = Math.min(tSustainEnd, t0 + 0.36);

      lfo.frequency.setValueAtTime(vibRate, t0);

      for (const [osc, mult] of partials) {
        const pGain = ctx.createGain();
        pGain.gain.value = 0;
        pGain.gain.setValueAtTime(0, t0);
        if (vibDelay < vibRampEnd) {
          pGain.gain.setValueAtTime(0, vibDelay);
        }
        pGain.gain.linearRampToValueAtTime(freq * mult * vibDepth, vibRampEnd);
        lfo.connect(pGain);
        pGain.connect(osc.frequency);
      }

      const ampLfoGain = ctx.createGain();
      ampLfoGain.gain.value = 0;
      ampLfoGain.gain.setValueAtTime(0, t0);
      if (vibDelay < vibRampEnd) {
        ampLfoGain.gain.setValueAtTime(0, vibDelay);
      }
      ampLfoGain.gain.linearRampToValueAtTime(0.085, vibRampEnd);
      if (tSustainEnd > vibRampEnd + 0.002) {
        ampLfoGain.gain.setValueAtTime(0.085, tSustainEnd);
      }
      ampLfoGain.gain.linearRampToValueAtTime(0, tEnd);
      lfo.connect(ampLfoGain);
      ampLfoGain.connect(tremoloGain.gain);
    }

    // Silky transverse bamboo air-jet breath ("hơi sáo" — high airy edge whisper, NOT muddy midrange fuzz)
    let noise: AudioBufferSourceNode | null = null;
    const activeNoiseBuf = noiseBuf !== undefined ? noiseBuf : this.noiseBuffer;
    if (activeNoiseBuf) {
      noise = ctx.createBufferSource();
      noise.buffer = activeNoiseBuf;
      noise.loop = true;

      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(1600, t0);

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(Math.min(4800, Math.max(2200, freq * 2.5)), t0);
      bp.Q.setValueAtTime(1.5, t0);

      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0;
      const chiffPeak = 0.052;
      const breathSteady = 0.015;
      const tChiffPeak = t0 + Math.min(0.022, attack * 0.7);
      const chiffEnd = Math.max(
        tChiffPeak + 0.012,
        Math.min(tSustainEnd, t0 + 0.075)
      );

      noiseGain.gain.setValueAtTime(0, t0);
      noiseGain.gain.linearRampToValueAtTime(chiffPeak, tChiffPeak);
      noiseGain.gain.exponentialRampToValueAtTime(breathSteady, chiffEnd);
      if (tSustainEnd > chiffEnd + 0.002) {
        noiseGain.gain.setValueAtTime(breathSteady, tSustainEnd);
      }
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
      noiseGain.gain.linearRampToValueAtTime(0, tEnd + 0.006);

      noise.connect(hp);
      hp.connect(bp);
      bp.connect(noiseGain);
      noiseGain.connect(tremoloGain);
    }

    const stopAt = tEnd + 0.025;
    if (trackLiveVoice) {
      this.activeVoiceGains.add(voiceGain);
      osc1.onended = () => {
        this.activeVoiceGains.delete(voiceGain);
        try {
          voiceGain.disconnect();
          reverbSend.disconnect();
        } catch {
          // ignore
        }
      };
    }

    osc1.start(t0);
    osc2.start(t0);
    osc3.start(t0);
    osc4.start(t0);
    lfo?.start(t0);
    if (noise && activeNoiseBuf) {
      const startOffset = trackLiveVoice
        ? Math.random() * Math.max(0.1, activeNoiseBuf.duration - 0.1)
        : 0;
      noise.start(t0, startOffset);
    }

    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(stopAt);
    osc4.stop(stopAt);
    lfo?.stop(stopAt);
    noise?.stop(stopAt);
  }

  /**
   * Generate a frequency-compensated Karplus-Strong physical plucked string buffer.
   * Properly scales per-period damping to `freq` so high notes ring out naturally instead
   * of decaying in a few milliseconds, and uses authentic pluck-position comb filtering
   * (1/5 string length for warm Acoustic Guitar, 1/9 near-bridge for sparkling Guzheng).
   */
  private createPluckedStringBuffer(
    ctx: BaseAudioContext,
    freq: number,
    durationSec: number,
    kind: "guitar" | "guitar-lead" | "guzheng"
  ): { buffer: AudioBuffer; pitchRatio: number } {
    const sr = ctx.sampleRate;
    const safeFreq = Math.max(65, Math.min(2600, freq));
    const freqBucket = Math.max(65, Math.round(safeFreq * 4) / 4);
    const durBucket = Math.max(0.25, Math.round(durationSec * 4) / 4);
    const cacheKey = `${kind}:${Math.round(freqBucket * 4)}:${durBucket.toFixed(2)}`;

    let ctxCache = this.pluckBufferCache.get(ctx);
    if (!ctxCache) {
      ctxCache = new Map();
      this.pluckBufferCache.set(ctx, ctxCache);
    }
    const cached = ctxCache.get(cacheKey);
    if (cached) {
      // Refresh LRU order
      ctxCache.delete(cacheKey);
      ctxCache.set(cacheKey, cached);
      return {
        buffer: cached.buffer,
        pitchRatio: cached.pitchRatio * (safeFreq / freqBucket),
      };
    }

    const maxSec = kind === "guitar-lead" ? 5.5 : 3.2;
    const len = Math.max(4096, Math.min(Math.floor(sr * maxSec), Math.floor(sr * durBucket)));
    const buf = ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);

    const exactPeriod = sr / freqBucket;
    const period = Math.max(12, Math.round(exactPeriod));
    const pitchRatio = period / exactPeriod;

    // Step 1: Build realistic excitation burst (finger/pick pluck)
    const raw = new Float32Array(period);
    for (let i = 0; i < period; i++) {
      raw[i] = Math.random() * 2 - 1;
    }

    // Smooth noise differently: backing guitar warm (3), solo guitar-lead crisp & resonant (2), guzheng sparkling (1)
    const ring = new Float32Array(period);
    const passes = kind === "guitar" ? 3 : kind === "guitar-lead" ? 2 : 1;
    let srcArr = raw;
    for (let p = 0; p < passes; p++) {
      const nextArr = new Float32Array(period);
      for (let i = 0; i < period; i++) {
        const a = srcArr[(i - 1 + period) % period];
        const b = srcArr[i];
        const c = srcArr[(i + 1) % period];
        nextArr[i] = a * 0.25 + b * 0.5 + c * 0.25;
      }
      srcArr = nextArr;
    }

    // Apply physical pluck-position comb filter: y[i] = x[i] - x[i - beta*N]
    // Guitar plucked ~1/5 from bridge (warm, woody); solo lead ~1/6 (clear & singing); Guzheng ~1/9 (bright)
    const beta = kind === "guzheng" ? 0.11 : kind === "guitar-lead" ? 0.17 : 0.21;
    const combDelay = Math.max(1, Math.round(period * beta));
    let mean = 0;
    for (let i = 0; i < period; i++) {
      const val = srcArr[i] - 0.72 * srcArr[(i - combDelay + period) % period];
      ring[i] = val;
      mean += val;
    }
    mean /= period;
    // Normalize & remove DC offset
    let peak = 0.001;
    for (let i = 0; i < period; i++) {
      ring[i] -= mean;
      const a = Math.abs(ring[i]);
      if (a > peak) peak = a;
    }
    const norm = 0.85 / peak;
    for (let i = 0; i < period; i++) ring[i] *= norm;

    // Step 2: Frequency-compensated Karplus-Strong waveguide decay
    // Real steel/nylon guitar strings decay gently (~3.5 dB/sec -> ~0.66/sec) and ring 3.5-5+ seconds
    const highNorm = Math.max(0, Math.min(1, (freqBucket - 110) / 700));
    const targetPerSec =
      kind === "guitar-lead"
        ? 0.68 - highNorm * 0.12 // 0.68 low strings -> 0.56 high frets (long natural sustain)
        : kind === "guzheng"
        ? 0.42
        : 0.30; // Guitar backing: warm, natural sustain
    const decayPerPeriod = Math.pow(targetPerSec, 1 / freqBucket);
    // Higher stretch preserves upper harmonics longer so the plucked string sings instead of dulling out
    const stretch =
      kind === "guitar-lead"
        ? 0.84 + highNorm * 0.08 // 0.84..0.92: rich singing harmonic sustain
        : kind === "guzheng"
        ? 0.82
        : 0.68;

    let ptr = 0;
    let prevOut = 0;
    for (let n = 0; n < len; n++) {
      const nextPtr = (ptr + 1) % period;
      const cur = ring[ptr];
      out[n] = cur;
      const filtered = cur * stretch + ring[nextPtr] * (1 - stretch);
      if (kind === "guitar") {
        // Gentle extra warmth for backing chords so they sit behind lead wind melodies
        prevOut = filtered * 0.92 + prevOut * 0.08;
        ring[ptr] = decayPerPeriod * prevOut;
      } else {
        // Pure Karplus-Strong feedback loop without extra 1-pole loss -> long, singing string ring!
        ring[ptr] = decayPerPeriod * filtered;
      }
      ptr = nextPtr;
    }

    // Smooth 1.2ms fade-in at sample 0 & 80ms fade-out at buffer end
    const fadeInSamples = Math.min(Math.floor(sr * 0.0012), period, Math.floor(len * 0.05));
    for (let i = 0; i < fadeInSamples; i++) {
      out[i] *= i / fadeInSamples;
    }
    const fadeSamples = Math.min(Math.floor(sr * 0.08), Math.floor(len * 0.25));
    for (let i = 0; i < fadeSamples; i++) {
      out[len - 1 - i] *= i / fadeSamples;
    }

    if (ctxCache.size >= 96) {
      const oldestKey = ctxCache.keys().next().value;
      if (oldestKey !== undefined) ctxCache.delete(oldestKey);
    }
    ctxCache.set(cacheKey, { buffer: buf, pitchRatio });

    return { buffer: buf, pitchRatio: pitchRatio * (safeFreq / freqBucket) };
  }

  /**
   * Dedicated solo Acoustic Guitar Lead voice with natural concert-body resonance:
   * - Exact-tuned singing Karplus-Strong string waveguide with long natural sustain (3-5s)
   * - 3-mode wooden body resonance (108 Hz soundhole air, 220 Hz spruce top-plate, 480 Hz upper bout)
   * - Physically accurate exponential soundboard sustain (`setTargetAtTime`)
   * - Shared warm stereo acoustic room reverb send
   */
  private triggerGuitarLeadAt(
    ctx: BaseAudioContext,
    bus: GainNode,
    absStartTime: number,
    soundingMidi: number,
    durationSec: number,
    volume: number,
    trackLiveVoice: boolean = true
  ): void {
    const safeVol = Math.max(0.001, Math.min(0.6, volume));
    const safeDur = Math.max(0.12, durationSec);
    const t0 = trackLiveVoice
      ? Math.max(ctx.currentTime + 0.006, absStartTime)
      : Math.max(0.002, absStartTime);

    // Keep within authentic 20-fret acoustic guitar sounding range (D2..E6, MIDI 38..88)
    let effectiveMidi = soundingMidi;
    while (effectiveMidi > 88) effectiveMidi -= 12;
    while (effectiveMidi < 38) effectiveMidi += 12;
    const freq = midiToFrequency(effectiveMidi);

    // Natural acoustic strings ring freely 3.0-5.2s (longer on bass/open strings)
    const lowBonus = Math.max(0, (68 - effectiveMidi) / 28) * 1.35;
    const ringSec = Math.min(5.2, Math.max(safeDur * 2.6, 3.1) + lowBonus);

    const { buffer: pluckBuf, pitchRatio } = this.createPluckedStringBuffer(
      ctx,
      freq,
      ringSec,
      "guitar-lead"
    );
    const src = ctx.createBufferSource();
    src.buffer = pluckBuf;
    // Exact fractional-period tuning + tiny natural string tension settle on attack
    src.playbackRate.setValueAtTime(pitchRatio * 1.0025, t0);
    src.playbackRate.exponentialRampToValueAtTime(pitchRatio, t0 + 0.024);

    // 3-mode acoustic guitar wooden body resonance
    const airHole = ctx.createBiquadFilter();
    airHole.type = "peaking";
    airHole.frequency.setValueAtTime(108, t0);
    airHole.Q.setValueAtTime(2.0, t0);
    airHole.gain.setValueAtTime(3.0, t0);

    const topPlate = ctx.createBiquadFilter();
    topPlate.type = "peaking";
    topPlate.frequency.setValueAtTime(220, t0);
    topPlate.Q.setValueAtTime(1.6, t0);
    topPlate.gain.setValueAtTime(3.8, t0);

    const upperBout = ctx.createBiquadFilter();
    upperBout.type = "peaking";
    upperBout.frequency.setValueAtTime(480, t0);
    upperBout.Q.setValueAtTime(1.4, t0);
    upperBout.gain.setValueAtTime(1.8, t0);

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = "lowpass";
    toneFilter.frequency.setValueAtTime(Math.min(5800, Math.max(3200, freq * 8.0)), t0);
    toneFilter.frequency.exponentialRampToValueAtTime(
      Math.min(2800, Math.max(1500, freq * 3.6)),
      t0 + ringSec
    );
    toneFilter.Q.setValueAtTime(0.65, t0);

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 0;
    const peakGain = safeVol * 1.18;
    voiceGain.gain.setValueAtTime(0, t0);
    voiceGain.gain.linearRampToValueAtTime(peakGain, t0 + 0.0025);
    // Let the Karplus-Strong waveguide provide the natural acoustic decay, fading cleanly only at tail
    voiceGain.gain.setValueAtTime(peakGain, t0 + ringSec * 0.85);
    voiceGain.gain.linearRampToValueAtTime(0, t0 + ringSec);

    // Physically accurate exponential soundboard fundamental sustain (true e^(-t/tau) decay!)
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = "sine";
    bodyOsc.frequency.setValueAtTime(freq, t0);
    const bodyOscGain = ctx.createGain();
    bodyOscGain.gain.value = 0;
    const bodyPeak = safeVol * 0.28;
    const bodyTau = 1.05 + lowBonus * 0.45; // 1.05s..1.65s natural wood sustain time constant
    bodyOscGain.gain.setValueAtTime(0, t0);
    bodyOscGain.gain.linearRampToValueAtTime(bodyPeak, t0 + 0.02);
    bodyOscGain.gain.setTargetAtTime(0, t0 + 0.022, bodyTau);
    bodyOscGain.gain.setValueAtTime(
      bodyPeak * Math.exp(-Math.max(0, ringSec * 0.88 - 0.022) / bodyTau),
      t0 + ringSec * 0.88
    );
    bodyOscGain.gain.linearRampToValueAtTime(0, t0 + ringSec);

    src.connect(airHole);
    airHole.connect(topPlate);
    topPlate.connect(upperBout);
    upperBout.connect(toneFilter);
    toneFilter.connect(voiceGain);

    bodyOsc.connect(bodyOscGain);
    bodyOscGain.connect(bus);
    voiceGain.connect(bus);

    // Send a lush portion of the resonant guitar signal into the warm acoustic room convolver
    const reverbBus = this.getOrCreateGuitarReverbBus(ctx, bus);
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.55;
    voiceGain.connect(reverbSend);
    bodyOscGain.connect(reverbSend);
    reverbSend.connect(reverbBus);

    if (trackLiveVoice) {
      this.activeVoiceGains.add(voiceGain);
      this.activeVoiceGains.add(bodyOscGain);
      src.onended = () => {
        this.activeVoiceGains.delete(voiceGain);
        this.activeVoiceGains.delete(bodyOscGain);
        try {
          voiceGain.disconnect();
          bodyOscGain.disconnect();
          reverbSend.disconnect();
        } catch {
          // ignore
        }
      };
    }

    src.start(t0);
    bodyOsc.start(t0);
    bodyOsc.stop(t0 + ringSec + 0.02);
  }

  /**
   * Schedule a distinct synthesized backing note:
   * - Piano: Warm hammered felt strings with harmonic decay rates + 3-string chorus
   * - Guitar: Frequency-compensated Karplus-Strong acoustic guitar in authentic fretboard register + dreadnought body EQ
   * - Guzheng: Bridge-plucked Karplus-Strong zither with sparkling ring & bridge pitch-settle
   */
  private triggerBackingAt(
    ctx: BaseAudioContext,
    bus: GainNode,
    absStartTime: number,
    soundingMidi: number,
    backingInst: BackingInstrument,
    durationSec: number,
    volume: number,
    noiseBuf?: AudioBuffer | null,
    trackLiveVoice: boolean = true
  ): void {
    const safeVol = Math.max(0.001, Math.min(0.45, volume));
    const safeDur = Math.max(0.1, durationSec);
    const t0 = trackLiveVoice ? Math.max(ctx.currentTime + 0.004, absStartTime) : Math.max(0.002, absStartTime);

    // Keep acoustic guitar inside authentic guitar register (E2..G5) when playing high cue lines
    let effectiveMidi = soundingMidi;
    if (backingInst === "guitar") {
      while (effectiveMidi > 79) effectiveMidi -= 12;
      while (effectiveMidi < 40) effectiveMidi += 12;
    }
    const freq = midiToFrequency(effectiveMidi);

    if (backingInst === "piano") {
      // --- ACOUSTIC GRAND PIANO ---
      const decayTime = Math.min(2.4, Math.max(safeDur * 1.2, 0.65));
      const tAttack = t0 + 0.006;
      const tHold = Math.max(tAttack + 0.04, t0 + safeDur * 0.8);
      const tEnd = Math.max(tHold + 0.16, t0 + decayTime);

      const voiceGain = ctx.createGain();
      voiceGain.gain.value = 0;
      voiceGain.gain.setValueAtTime(0, t0);
      voiceGain.gain.linearRampToValueAtTime(safeVol * 0.95, tAttack);
      voiceGain.gain.exponentialRampToValueAtTime(Math.max(0.0003, safeVol * 0.52), tHold);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
      voiceGain.gain.linearRampToValueAtTime(0, tEnd + 0.008);

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(Math.min(4600, Math.max(700, freq * 6.5)), t0);
      lp.frequency.exponentialRampToValueAtTime(Math.min(1250, Math.max(360, freq * 2.0)), tEnd);
      lp.Q.setValueAtTime(0.55, t0);

      lp.connect(voiceGain);
      voiceGain.connect(bus);

      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const osc3 = ctx.createOscillator();
      oscA.type = "sine";
      oscB.type = "triangle";
      osc2.type = "sine";
      osc3.type = "sine";

      oscA.frequency.setValueAtTime(freq, t0);
      oscB.frequency.setValueAtTime(freq, t0);
      oscA.detune.setValueAtTime(-2.2, t0);
      oscB.detune.setValueAtTime(2.2, t0);
      osc2.frequency.setValueAtTime(freq * 2, t0);
      osc3.frequency.setValueAtTime(freq * 3, t0);

      const gA = ctx.createGain();
      const gB = ctx.createGain();
      const g2 = ctx.createGain();
      const g3 = ctx.createGain();
      gA.gain.setValueAtTime(0.62, t0);
      gB.gain.setValueAtTime(0.3, t0);
      g2.gain.setValueAtTime(0.32, t0);
      g2.gain.exponentialRampToValueAtTime(0.05, tEnd);
      g3.gain.setValueAtTime(0.12, t0);
      g3.gain.exponentialRampToValueAtTime(0.008, Math.min(tEnd, t0 + 0.32));

      oscA.connect(gA);
      oscB.connect(gB);
      osc2.connect(g2);
      osc3.connect(g3);
      gA.connect(lp);
      gB.connect(lp);
      g2.connect(lp);
      g3.connect(lp);

      // Soft felt hammer knock
      let hammer: AudioBufferSourceNode | null = null;
      const activeNoiseBuf = noiseBuf !== undefined ? noiseBuf : this.noiseBuffer;
      if (activeNoiseBuf) {
        hammer = ctx.createBufferSource();
        hammer.buffer = activeNoiseBuf;
        const hFilter = ctx.createBiquadFilter();
        hFilter.type = "lowpass";
        hFilter.frequency.setValueAtTime(750, t0);
        const hGain = ctx.createGain();
        hGain.gain.value = 0;
        hGain.gain.setValueAtTime(0, t0);
        hGain.gain.linearRampToValueAtTime(safeVol * 0.14, t0 + 0.002);
        hGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.016);
        hGain.gain.linearRampToValueAtTime(0, t0 + 0.02);
        hammer.connect(hFilter);
        hFilter.connect(hGain);
        hGain.connect(voiceGain);
      }

      const stopAt = tEnd + 0.03;
      if (trackLiveVoice) this.registerVoice(voiceGain, oscA);
      oscA.start(t0);
      oscB.start(t0);
      osc2.start(t0);
      osc3.start(t0);
      if (hammer && activeNoiseBuf) {
        const hOffset = trackLiveVoice
          ? Math.random() * Math.max(0.1, activeNoiseBuf.duration - 0.1)
          : 0;
        hammer.start(t0, hOffset);
      }
      oscA.stop(stopAt);
      oscB.stop(stopAt);
      osc2.stop(stopAt);
      osc3.stop(stopAt);
      hammer?.stop(t0 + 0.024);
      return;
    }

    // --- ACOUSTIC GUITAR vs. GUZHENG (Frequency-Compensated Karplus-Strong) ---
    const isGuzheng = backingInst === "guzheng";
    const ringSec = isGuzheng
      ? Math.min(2.8, Math.max(safeDur * 1.7, 1.55))
      : Math.min(2.8, Math.max(safeDur * 1.75, 1.65));

    const { buffer: pluckBuf, pitchRatio } = this.createPluckedStringBuffer(
      ctx,
      freq,
      ringSec,
      backingInst
    );
    const src = ctx.createBufferSource();
    src.buffer = pluckBuf;

    if (isGuzheng) {
      // Authentic Guzheng bridge pitch-settle (with exact period pitch correction)
      src.playbackRate.setValueAtTime(pitchRatio * 1.008, t0);
      src.playbackRate.exponentialRampToValueAtTime(pitchRatio, t0 + 0.038);
    } else {
      src.playbackRate.setValueAtTime(pitchRatio, t0);
    }

    const voiceGain = ctx.createGain();
    const peak = safeVol * (isGuzheng ? 1.05 : 1.18);
    voiceGain.gain.value = 0;
    voiceGain.gain.setValueAtTime(0, t0);
    voiceGain.gain.linearRampToValueAtTime(peak, t0 + 0.003);
    voiceGain.gain.linearRampToValueAtTime(peak * 0.88, t0 + ringSec * 0.78);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, t0 + ringSec);
    voiceGain.gain.linearRampToValueAtTime(0, t0 + ringSec + 0.008);

    // Dreadnought wooden guitar body EQ vs. paulownia Guzheng soundboard
    const bodyLow = ctx.createBiquadFilter();
    bodyLow.type = "peaking";
    bodyLow.frequency.setValueAtTime(isGuzheng ? 480 : 185, t0);
    bodyLow.Q.setValueAtTime(isGuzheng ? 1.5 : 1.0, t0);
    bodyLow.gain.setValueAtTime(isGuzheng ? 3.5 : 3.5, t0);

    const toneFilter = ctx.createBiquadFilter();
    if (isGuzheng) {
      toneFilter.type = "highshelf";
      toneFilter.frequency.setValueAtTime(2200, t0);
      toneFilter.gain.setValueAtTime(5.5, t0);
    } else {
      toneFilter.type = "lowpass";
      toneFilter.frequency.setValueAtTime(2700, t0);
      toneFilter.Q.setValueAtTime(0.65, t0);
    }

    src.connect(bodyLow);
    bodyLow.connect(toneFilter);
    toneFilter.connect(voiceGain);
    voiceGain.connect(bus);

    let shimmerOsc: OscillatorNode | null = null;
    let shimmerGain: GainNode | null = null;
    const shimmerEnd = t0 + Math.min(ringSec * 0.7, 0.9);
    if (isGuzheng) {
      shimmerOsc = ctx.createOscillator();
      shimmerOsc.type = "sine";
      shimmerOsc.frequency.setValueAtTime(freq * 2, t0);
      const sGain = ctx.createGain();
      sGain.gain.value = 0;
      sGain.gain.setValueAtTime(0, t0);
      sGain.gain.linearRampToValueAtTime(safeVol * 0.16, t0 + 0.004);
      sGain.gain.exponentialRampToValueAtTime(0.0001, shimmerEnd);
      sGain.gain.linearRampToValueAtTime(0, shimmerEnd + 0.008);
      shimmerOsc.connect(sGain);
      sGain.connect(bus);
      shimmerGain = sGain;
    }

    if (trackLiveVoice) {
      this.activeVoiceGains.add(voiceGain);
      src.onended = () => {
        this.activeVoiceGains.delete(voiceGain);
        try {
          voiceGain.disconnect();
        } catch {
          // ignore
        }
      };
      if (shimmerOsc && shimmerGain) {
        const sGainRef = shimmerGain;
        this.activeVoiceGains.add(sGainRef);
        shimmerOsc.onended = () => {
          this.activeVoiceGains.delete(sGainRef);
          try {
            sGainRef.disconnect();
          } catch {
            // ignore
          }
        };
      }
    }

    src.start(t0);
    if (shimmerOsc) {
      shimmerOsc.start(t0);
      shimmerOsc.stop(shimmerEnd + 0.02);
    }
  }

  private triggerClickAt(
    ctx: AudioContext,
    bus: GainNode,
    absStartTime: number,
    accent: boolean
  ): void {
    const t0 = Math.max(ctx.currentTime + 0.004, absStartTime);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(accent ? 1320 : 880, t0);
    osc.frequency.exponentialRampToValueAtTime(accent ? 660 : 440, t0 + 0.032);

    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(accent ? 0.22 : 0.13, t0 + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.042);
    gain.gain.linearRampToValueAtTime(0, t0 + 0.045);

    osc.connect(gain);
    gain.connect(bus);
    this.registerVoice(gain, osc);

    osc.start(t0);
    osc.stop(t0 + 0.048);
  }

  /**
   * Public one-shot preview for clicking a note on the sheet / keyboard / pad.
   */
  public playNote(
    writtenMidi: number,
    instrument: InstrumentType,
    instrumentKey: InstrumentKey,
    durationSec: number = 0.45,
    startOffsetSec: number = 0,
    volume: number = 0.28,
    notationMode: NotationMode = "transposing"
  ): void {
    void this.ensureContextReady().then(({ ctx, bus }) => {
      this.triggerLeadAt(
        ctx,
        bus,
        ctx.currentTime + Math.max(0, startOffsetSec),
        writtenMidi,
        instrument,
        instrumentKey,
        durationSec,
        volume,
        notationMode
      );
    });
  }

  /**
   * Public one-shot preview for backing cue notes.
   */
  public playBackingNote(
    soundingMidi: number,
    backingInst: BackingInstrument,
    durationSec: number = 0.65,
    startOffsetSec: number = 0,
    volume: number = 0.18
  ): void {
    void this.ensureContextReady().then(({ ctx, bus }) => {
      this.triggerBackingAt(
        ctx,
        bus,
        ctx.currentTime + Math.max(0, startOffsetSec),
        soundingMidi,
        backingInst,
        durationSec,
        volume
      );
    });
  }

  /**
   * Play a short 3-note phrase preview when switching lead wind instrument.
   */
  public previewLeadVoice(
    instrument: InstrumentType,
    instrumentKey: InstrumentKey,
    notationMode: NotationMode = "transposing"
  ): void {
    const phrase =
      instrument === "tin-whistle"
        ? [74, 78, 81] // D5 F#5 A5
        : instrument === "recorder"
        ? [72, 76, 79] // C5 E5 G5
        : instrument === "guitar"
        ? [52, 59, 64] // E3 B3 E4 open guitar arpeggio
        : [72, 76, 79]; // C5 E5 G5
    void this.ensureContextReady().then(({ ctx, bus }) => {
      const base = ctx.currentTime + 0.01;
      phrase.forEach((m, i) => {
        this.triggerLeadAt(
          ctx,
          bus,
          base + i * 0.18,
          m,
          instrument,
          instrumentKey,
          i === 2 ? 0.55 : 0.17,
          0.26,
          notationMode
        );
      });
    });
  }

  /**
   * Public one-shot preview chord when user switches Piano / Guitar / Guzheng voice.
   */
  public previewBackingVoice(backingInst: BackingInstrument): void {
    const notes = backingInst === "guzheng" ? [57, 64, 69, 72, 76] : [57, 60, 64, 69];
    const spacing = backingInst === "guzheng" ? 0.065 : backingInst === "guitar" ? 0.035 : 0.09;
    void this.ensureContextReady().then(({ ctx, bus }) => {
      const base = ctx.currentTime + 0.01;
      notes.forEach((m, i) => {
        this.triggerBackingAt(ctx, bus, base + i * spacing, m, backingInst, 0.9, 0.2);
      });
    });
  }

  /**
   * Public one-shot metronome click (used for recording count-in).
   */
  public playClick(accent: boolean = false): void {
    void this.ensureContextReady().then(({ ctx, bus }) => {
      this.triggerClickAt(ctx, bus, ctx.currentTime + 0.005, accent);
    });
  }

  private haltActiveAudio(): void {
    this.playGeneration++;
    this.isPlayingFlag = false;

    if (this.schedulerInterval !== null) {
      window.clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
    }
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers = [];

    const gainsToStop = Array.from(this.activeVoiceGains);
    this.activeVoiceGains.clear();
    const now = this.ctx?.currentTime;
    if (gainsToStop.length > 0 && now !== undefined) {
      for (const gain of gainsToStop) {
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0, now + 0.012);
        } catch {
          // ignore
        }
      }
      window.setTimeout(() => {
        for (const gain of gainsToStop) {
          try {
            gain.disconnect();
          } catch {
            // ignore
          }
        }
      }, 24);
    } else {
      for (const gain of gainsToStop) {
        try {
          gain.disconnect();
        } catch {
          // ignore
        }
      }
    }

    if (this.extAudioNodes) {
      try {
        this.extAudioNodes.cleanup();
      } catch {
        // ignore
      }
      this.extAudioNodes = null;
    }

    if (this.audioEl) {
      try {
        this.audioEl.pause();
      } catch {
        // ignore
      }
      this.audioEl = null;
    }
  }

  /**
   * Build a zero-latency parallel Web Audio processing graph for uploaded MP3/WAV tracks:
   * - original: unmodified stereo
   * - karaoke: mid-side center-lead cancellation above 210 Hz while preserving warm mono bass < 210 Hz
   * - warm-backing: scoops 1.8 kHz lead presence band (-10 dB) so live wind instruments cut through
   * - lead-focus: mono-summed center emphasis (180..4500 Hz) for learning melodies by ear
   */
  private attachExternalAudioGraph(
    ctx: AudioContext,
    bus: GainNode,
    el: HTMLAudioElement,
    ext: ExternalAudioTrackState
  ): void {
    const source = ctx.createMediaElementSource(el);
    const outGain = ctx.createGain();
    outGain.connect(bus);

    // 1. Original stereo path
    const origGain = ctx.createGain();
    source.connect(origGain);
    origGain.connect(outGain);

    // 2. Karaoke path (L-R above 210 Hz + intact warm bass < 210 Hz + subtle scooped mid glue)
    const karaokeGain = ctx.createGain();
    const splitter = ctx.createChannelSplitter(2);
    source.connect(splitter);

    const bassSum = ctx.createGain();
    bassSum.gain.value = 0.55;
    const bassLp = ctx.createBiquadFilter();
    bassLp.type = "lowpass";
    bassLp.frequency.value = 210;
    bassLp.Q.value = 0.7;
    splitter.connect(bassSum, 0);
    splitter.connect(bassSum, 1);
    bassSum.connect(bassLp);
    bassLp.connect(karaokeGain);

    const sideL = ctx.createGain();
    sideL.gain.value = 0.92;
    const sideR = ctx.createGain();
    sideR.gain.value = -0.92;
    const sideHp = ctx.createBiquadFilter();
    sideHp.type = "highpass";
    sideHp.frequency.value = 210;
    sideHp.Q.value = 0.7;
    splitter.connect(sideL, 0);
    splitter.connect(sideR, 1);
    sideL.connect(sideHp);
    sideR.connect(sideHp);
    sideHp.connect(karaokeGain);

    // Subtle scooped stereo glue so mono-ish backing instruments don't vanish completely
    const glueGain = ctx.createGain();
    glueGain.gain.value = 0.16;
    const glueNotch = ctx.createBiquadFilter();
    glueNotch.type = "peaking";
    glueNotch.frequency.value = 1400;
    glueNotch.Q.value = 0.7;
    glueNotch.gain.value = -10;
    source.connect(glueNotch);
    glueNotch.connect(glueGain);
    glueGain.connect(karaokeGain);
    karaokeGain.connect(outGain);

    // 3. Warm Backing path (tucks lead presence band so live flute/ocarina shines over any mix)
    const warmGain = ctx.createGain();
    const warmScoop = ctx.createBiquadFilter();
    warmScoop.type = "peaking";
    warmScoop.frequency.value = 1850;
    warmScoop.Q.value = 0.65;
    warmScoop.gain.value = -10.5;
    const warmLp = ctx.createBiquadFilter();
    warmLp.type = "lowpass";
    warmLp.frequency.value = 5600;
    source.connect(warmScoop);
    warmScoop.connect(warmLp);
    warmLp.connect(warmGain);
    warmGain.connect(outGain);

    // 4. Focus Lead path (mono center sum + vocal/melody clarity band)
    const leadGain = ctx.createGain();
    const monoSum = ctx.createGain();
    monoSum.gain.value = 0.65;
    splitter.connect(monoSum, 0);
    splitter.connect(monoSum, 1);
    const leadHp = ctx.createBiquadFilter();
    leadHp.type = "highpass";
    leadHp.frequency.value = 180;
    const leadBoost = ctx.createBiquadFilter();
    leadBoost.type = "peaking";
    leadBoost.frequency.value = 1450;
    leadBoost.Q.value = 0.8;
    leadBoost.gain.value = 4.5;
    const leadLp = ctx.createBiquadFilter();
    leadLp.type = "lowpass";
    leadLp.frequency.value = 4800;
    monoSum.connect(leadHp);
    leadHp.connect(leadBoost);
    leadBoost.connect(leadLp);
    leadLp.connect(leadGain);
    leadGain.connect(outGain);

    this.extAudioNodes = {
      source,
      outGain,
      origGain,
      karaokeGain,
      warmGain,
      leadGain,
      cleanup: () => {
        try {
          source.disconnect();
          outGain.disconnect();
        } catch {
          // ignore
        }
      },
    };

    this.applyExternalAudioParams(ext);
  }

  private applyExternalAudioParams(ext: ExternalAudioTrackState): void {
    const nodes = this.extAudioNodes;
    const ctx = this.ctx;
    if (!nodes || !ctx) return;
    const now = ctx.currentTime;
    const mode = ext.mixMode ?? "original";
    const vol = ext.muted ? 0 : Math.max(0, Math.min(1.2, ext.volume));

    nodes.outGain.gain.setTargetAtTime(vol, now, 0.02);
    nodes.origGain.gain.setTargetAtTime(mode === "original" ? 1 : 0, now, 0.025);
    nodes.karaokeGain.gain.setTargetAtTime(mode === "karaoke" ? 1 : 0, now, 0.025);
    nodes.warmGain.gain.setTargetAtTime(mode === "warm-backing" ? 1 : 0, now, 0.025);
    nodes.leadGain.gain.setTargetAtTime(mode === "lead-focus" ? 1 : 0, now, 0.025);

    if (this.audioEl && ext.playbackRate && Number.isFinite(ext.playbackRate)) {
      this.audioEl.playbackRate = Math.max(0.5, Math.min(2.0, ext.playbackRate));
    }
  }

  /**
   * Update live volume, mute, or Karaoke/Warm-Backing/Focus-Lead mix mode without restarting playback!
   */
  public updateExternalAudioLive(ext: ExternalAudioTrackState | null): void {
    if (!ext) return;
    if (this.extAudioNodes) {
      this.applyExternalAudioParams(ext);
    } else if (this.audioEl) {
      this.audioEl.volume = ext.muted ? 0 : Math.max(0, Math.min(1, ext.volume));
    }
  }

  public pause(): void {
    if (!this.isPlayingFlag) return;
    if (this.ctx) {
      this.pausedAtSec = Math.max(0, this.ctx.currentTime - this.baseAudioTime);
    }
    this.haltActiveAudio();
    this.isPausedFlag = true;
  }

  public resume(
    overrideScore?: ScoreDocument,
    overrideOptions?: Partial<{
      metronome: boolean;
      loop: boolean;
      externalAudio: ExternalAudioTrackState | null;
    }>
  ): boolean {
    if (!this.isPausedFlag || !this.lastPlayScore) return false;
    const targetScore = overrideScore ?? this.lastPlayScore;
    const opts = { ...(this.lastPlayOptions ?? {}), ...(overrideOptions ?? {}) };
    this.liveMetronomeEnabled = Boolean(opts.metronome);
    const resumeFrom = this.pausedAtSec;
    this.playScoreInternal(targetScore, opts, resumeFrom);
    return true;
  }

  public stop(): void {
    this.haltActiveAudio();
    this.isPausedFlag = false;
    this.pausedAtSec = 0;
  }

  public isPlaying(): boolean {
    return this.isPlayingFlag;
  }

  public isPaused(): boolean {
    return this.isPausedFlag;
  }

  /**
   * Build lightweight pure-JS timeline of all playback events (zero Web Audio nodes created upfront!).
   */
  private buildScoreEvents(
    score: ScoreDocument,
    startMeasureIndex: number,
    metronome: boolean,
    backing: BackingConfig,
    endMeasureIndex?: number,
    countInBeats: number = 0
  ): { events: ScheduledEvent[]; totalDurationSec: number; skippedSec: number; countInSec: number } {
    const mode = score.notationMode ?? "transposing";
    const keyOffset = getEffectiveAudioOffset(score.instrumentKey, mode);

    let initTempo = score.tempo;
    let initTimeSig = score.timeSignature;
    let initKeyFifths = score.keyFifths;
    let skippedSec = 0;

    for (let mi = 0; mi < startMeasureIndex && mi < score.measures.length; mi++) {
      const m = score.measures[mi];
      if (m.tempo) initTempo = m.tempo;
      if (m.timeSignature) initTimeSig = m.timeSignature;
      if (m.keyFifths !== undefined) initKeyFifths = m.keyFifths;
      const mSecPerBeat = 60 / Math.max(30, Math.min(260, initTempo));
      const mCap = initTimeSig.beats * (4 / initTimeSig.beatValue);
      if (m.multiRest && m.multiRest > 1) {
        skippedSec += m.multiRest * mCap * mSecPerBeat;
      } else {
        const leadB = m.notes.reduce((sum, ev) => sum + getEventBeats(ev) * (ev.fermata ? 1.65 : 1), 0);
        const backB = (m.backingNotes ?? []).reduce(
          (sum, ev) => sum + getEventBeats(ev) * (ev.fermata ? 1.65 : 1),
          0
        );
        const mb = leadB > 0 || backB > 0 ? Math.max(leadB, backB) : mCap;
        skippedSec += mb * mSecPerBeat;
      }
    }

    interface FlatNote {
      id: string;
      midi: number | null;
      isRest: boolean;
      isCue: boolean;
      tied?: boolean;
      graceNotes?: number[];
      harmonyMidis?: number[];
      arpeggio?: boolean;
      articulation?: ArticulationType;
      ornament?: OrnamentType;
      dynamicVel: number;
      keyFifths: number;
      durationSec: number;
      startSec: number;
    }

    const flatNotes: FlatNote[] = [];
    const flatTrack2Notes: FlatNote[] = [];
    const events: ScheduledEvent[] = [];
    const safeCountIn = Math.max(0, Math.min(8, Math.round(countInBeats)));
    const initSecPerBeat = 60 / Math.max(30, Math.min(260, initTempo));
    const countInSec = safeCountIn * initSecPerBeat;
    let cursorSec = 0.04 + countInSec;

    if (safeCountIn > 0) {
      for (let ci = 0; ci < safeCountIn; ci++) {
        events.push({
          kind: "click",
          timeSec: 0.04 + ci * initSecPerBeat,
          accent: ci === 0,
          isCountIn: true,
        });
      }
    }

    let activeTempo = initTempo;
    let activeTimeSig = initTimeSig;
    let activeKeyFifths = initKeyFifths;
    let tempoMod = 1.0;
    let activeDynVel = 1.0;
    let hairpinMode: "none" | "cresc" | "dim" = "none";
    let hairpinOffset = 0;

    const playbackOrder =
      endMeasureIndex !== undefined && score.measures.length > 0
        ? (() => {
            const lo = Math.max(0, Math.min(score.measures.length - 1, startMeasureIndex));
            const hi = Math.max(lo, Math.min(score.measures.length - 1, endMeasureIndex));
            const list: number[] = [];
            for (let idx = lo; idx <= hi; idx++) list.push(idx);
            return list;
          })()
        : expandPlaybackOrder(score.measures, startMeasureIndex);

    for (const mi of playbackOrder) {
      const m = score.measures[mi];
      if (m.tempo) {
        activeTempo = m.tempo;
        tempoMod = 1.0;
      }
      if (m.timeSignature) activeTimeSig = m.timeSignature;
      if (m.keyFifths !== undefined) activeKeyFifths = m.keyFifths;

      const measureStartSec = cursorSec;
      const capBeats = activeTimeSig.beats * (4 / activeTimeSig.beatValue);
      const beatUnitBeats = 4 / activeTimeSig.beatValue;

      // Multi-measure rest block
      if (m.multiRest && m.multiRest > 1) {
        const secPerBeat = 60 / Math.max(30, Math.min(260, activeTempo * tempoMod));
        const totalRestBeats = m.multiRest * capBeats;
        const restDurSec = totalRestBeats * secPerBeat;
        if (m.notes[0]) {
          events.push({ kind: "cursor", timeSec: measureStartSec, noteId: m.notes[0].id, track: "lead" });
        }
        const totalClicks = Math.max(1, Math.round(totalRestBeats / beatUnitBeats));
        for (let ci = 0; ci < totalClicks; ci++) {
          events.push({
            kind: "click",
            timeSec: measureStartSec + ci * beatUnitBeats * secPerBeat,
            accent: ci % activeTimeSig.beats === 0,
          });
        }
        cursorSec = measureStartSec + restDurSec;
        continue;
      }

      let leadBeats = 0;
      let leadT = measureStartSec;
      for (const ev of m.notes) {
        // Expression tempo modifiers
        const expr = ev.expression?.trim().toLowerCase() ?? "";
        if (expr.includes("a tempo")) {
          tempoMod = 1.0;
        } else if (expr.includes("rit") || expr.includes("rall")) {
          tempoMod = Math.max(0.74, tempoMod * 0.9);
        } else if (expr.includes("accel")) {
          tempoMod = Math.min(1.22, tempoMod * 1.07);
        }

        // Dynamics & hairpins
        if (ev.dynamic) {
          activeDynVel = getDynamicVelocity(ev.dynamic);
          hairpinOffset = 0;
        }
        if (ev.hairpin === "cresc-start") {
          hairpinMode = "cresc";
          hairpinOffset = 0;
        } else if (ev.hairpin === "dim-start") {
          hairpinMode = "dim";
          hairpinOffset = 0;
        } else if (ev.hairpin === "cresc-end" || ev.hairpin === "dim-end") {
          hairpinMode = "none";
        }
        if (hairpinMode === "cresc") {
          hairpinOffset = Math.min(0.24, hairpinOffset + 0.045);
        } else if (hairpinMode === "dim") {
          hairpinOffset = Math.max(-0.24, hairpinOffset - 0.045);
        }

        const effectiveDyn = Math.max(0.32, Math.min(1.32, activeDynVel + hairpinOffset));
        const secPerBeat = 60 / Math.max(30, Math.min(260, activeTempo * tempoMod));
        const b = getEventBeats(ev);
        const durSec = b * secPerBeat * (ev.fermata ? 1.65 : 1);

        flatNotes.push({
          id: ev.id,
          midi: ev.midi,
          isRest: ev.isRest,
          isCue: Boolean(m.isBackingOnly || ev.isCue),
          tied: ev.tied,
          graceNotes: ev.graceNotes,
          harmonyMidis: ev.harmonyMidis,
          arpeggio: ev.arpeggio,
          articulation: ev.articulation,
          ornament: ev.ornament,
          dynamicVel: effectiveDyn,
          keyFifths: activeKeyFifths,
          durationSec: durSec,
          startSec: leadT,
        });
        leadT += durSec;
        leadBeats += b;
      }

      const measureSecPerBeat = 60 / Math.max(30, Math.min(260, activeTempo * tempoMod));
      let backBeats = 0;
      let backT = measureStartSec;
      for (const ev of m.backingNotes ?? []) {
        const b = getEventBeats(ev);
        const durSec = b * measureSecPerBeat * (ev.fermata ? 1.65 : 1);
        flatTrack2Notes.push({
          id: ev.id,
          midi: ev.midi,
          isRest: ev.isRest,
          isCue: true,
          tied: ev.tied,
          graceNotes: ev.graceNotes,
          harmonyMidis: ev.harmonyMidis,
          arpeggio: ev.arpeggio,
          articulation: ev.articulation,
          ornament: ev.ornament,
          dynamicVel: ev.dynamic ? getDynamicVelocity(ev.dynamic) : activeDynVel,
          keyFifths: activeKeyFifths,
          durationSec: durSec,
          startSec: backT,
        });
        backT += durSec;
        backBeats += b;
      }

      const measureBeats =
        leadBeats > 0 || backBeats > 0 ? Math.max(leadBeats, backBeats) : capBeats;
      const measureEndSec =
        leadBeats > 0 || backBeats > 0
          ? Math.max(leadT, backT)
          : measureStartSec + capBeats * measureSecPerBeat;
      const measureDurSec = Math.max(0.05, measureEndSec - measureStartSec);
      const effSecPerBeat = measureDurSec / Math.max(0.25, measureBeats);
      cursorSec = measureEndSec;

      // Metronome clicks synced to this measure's exact meter & tempo (gated live at dispatch)
      const clicksInBar = Math.max(1, Math.round(measureBeats / beatUnitBeats));
      for (let ci = 0; ci < clicksInBar; ci++) {
        events.push({
          kind: "click",
          timeSec: measureStartSec + ci * beatUnitBeats * effSecPerBeat,
          accent: ci === 0,
        });
      }

      // Queue chord backing events
      const chords = parseMeasureChords(m.chord);
      if (chords.length > 0 && !backing.muteBacking && backing.style !== "off" && backing.volume > 0.01) {
        const segBeats = measureBeats / chords.length;
        const baseVol = 0.14 * backing.volume * Math.max(0.55, Math.min(1.18, activeDynVel));

        chords.forEach((ch, ci) => {
          const soundingChord = ch.midiNotes.map((mn) => mn + keyOffset);
          const segStart = measureStartSec + ci * segBeats * effSecPerBeat;

          if (backing.style === "block") {
            soundingChord.forEach((mn, idx) => {
              events.push({
                kind: "backing",
                timeSec: segStart + idx * 0.008,
                durationSec: segBeats * effSecPerBeat * 0.9,
                soundingMidi: mn,
                instrument: backing.instrument,
                volume: baseVol * (idx === 0 ? 1.0 : 0.68),
              });
            });
          } else if (backing.style === "strum") {
            for (let b = 0; b < segBeats - 0.01; b += 1) {
              const downT = segStart + b * effSecPerBeat;
              soundingChord.forEach((mn, idx) => {
                events.push({
                  kind: "backing",
                  timeSec: downT + idx * 0.014,
                  durationSec: effSecPerBeat * 1.05,
                  soundingMidi: mn,
                  instrument: backing.instrument,
                  volume: baseVol * (b === 0 ? 0.72 : 0.52),
                });
              });
              if (b + 0.5 < segBeats - 0.01 && b % 2 === 1) {
                const upT = segStart + (b + 0.5) * effSecPerBeat;
                [...soundingChord].reverse().forEach((mn, idx) => {
                  events.push({
                    kind: "backing",
                    timeSec: upT + idx * 0.014,
                    durationSec: effSecPerBeat * 0.8,
                    soundingMidi: mn,
                    instrument: backing.instrument,
                    volume: baseVol * 0.38,
                  });
                });
              }
            }
          } else if (backing.style === "ballad") {
            // Flowing Guzheng / Piano Ballad: resonant bass + fifth + expressive upper shimmer
            const bass = soundingChord[0];
            const fifth = soundingChord[2] ?? soundingChord[1] ?? bass + 7;
            const third = soundingChord[1] ?? bass + 4;
            const high = soundingChord[3] ?? bass + 12;
            const balladSteps: Array<{ beat: number; midi: number; dur: number; vel: number }> = [
              { beat: 0, midi: bass, dur: Math.min(segBeats, 2.2), vel: 1.05 },
              { beat: 0.5, midi: fifth, dur: 1.4, vel: 0.62 },
              { beat: 1.0, midi: high, dur: 1.5, vel: 0.72 },
              { beat: 1.5, midi: third, dur: 1.1, vel: 0.56 },
              { beat: 2.0, midi: bass, dur: Math.min(segBeats - 2, 1.8), vel: 0.78 },
              { beat: 2.5, midi: fifth, dur: 1.1, vel: 0.58 },
              { beat: 3.0, midi: high, dur: 1.2, vel: 0.68 },
              { beat: 3.5, midi: third, dur: 0.8, vel: 0.5 },
            ];
            for (const step of balladSteps) {
              if (step.beat >= segBeats - 0.05) break;
              events.push({
                kind: "backing",
                timeSec: segStart + step.beat * effSecPerBeat,
                durationSec: Math.max(0.25, step.dur * effSecPerBeat),
                soundingMidi: step.midi,
                instrument: backing.instrument,
                volume: baseVol * step.vel,
              });
            }
          } else {
            // Arpeggio: flowing 8th-note broken chord
            const pattern =
              soundingChord.length >= 4
                ? [0, 1, 2, 3, 2, 1, 2, 3]
                : [0, 1, 2, 1, 2, 1, 2, 1];
            const steps = Math.max(1, Math.round(segBeats / 0.5));
            for (let s = 0; s < steps; s++) {
              const noteIdx = pattern[s % pattern.length];
              const mn = soundingChord[noteIdx % soundingChord.length];
              const isBass = noteIdx === 0;
              events.push({
                kind: "backing",
                timeSec: segStart + s * 0.5 * effSecPerBeat,
                durationSec: effSecPerBeat * (isBass ? 1.6 : 0.9),
                soundingMidi: mn,
                instrument: backing.instrument,
                volume: baseVol * (isBass ? 0.95 : 0.68),
              });
            }
          }
        });
      }
    }

    // Helper to emit a pitched note with ornaments, articulations, grace notes, and vertical harmony
    const emitPitchedItem = (
      item: FlatNote,
      totalDur: number,
      target: "lead" | "backing",
      baseVolume: number,
      instOverride?: InstrumentType,
      backingInst?: BackingInstrument
    ) => {
      if (item.midi === null) return;
      const artVel =
        item.articulation === "marcato"
          ? 1.32
          : item.articulation === "accent"
          ? 1.22
          : item.ornament === "vibrato"
          ? 1.05
          : 1.0;
      const artGate =
        item.articulation === "staccato"
          ? 0.48
          : item.articulation === "marcato"
          ? 0.72
          : item.articulation === "tenuto" || item.ornament === "vibrato"
          ? 1.02
          : 0.96;

      const finalVol = baseVolume * item.dynamicVel * artVel;

      const pushSingle = (midiVal: number, tSec: number, dSec: number, vol: number) => {
        if (target === "lead") {
          events.push({
            kind: "lead",
            timeSec: tSec,
            durationSec: Math.max(0.045, dSec),
            midi: midiVal,
            ...(instOverride ? { instrumentOverride: instOverride } : {}),
            volume: vol,
          });
        } else {
          const soundingMidi = getSoundingMidi(midiVal, score.instrument, score.instrumentKey, mode);
          events.push({
            kind: "backing",
            timeSec: tSec,
            durationSec: Math.max(0.05, dSec),
            soundingMidi,
            instrument: backingInst ?? backing.instrument,
            volume: vol,
          });
        }
      };

      const graceList = item.graceNotes?.length ? item.graceNotes : [];
      const graceDur =
        graceList.length > 0
          ? Math.max(0.042, Math.min(0.072, (totalDur * 0.24) / graceList.length))
          : 0;
      const totalGraceDur = graceDur * graceList.length;
      const mainStart = item.startSec + totalGraceDur;
      const mainDur = Math.max(0.06, totalDur - totalGraceDur);

      graceList.forEach((gMidi, gIdx) => {
        pushSingle(gMidi, item.startSec + gIdx * graceDur, graceDur * 1.14, finalVol * 0.78);
      });

      // Handle melodic ornaments (trill, mordent, turn, tongue, slide)
      const up = getDiatonicNeighbor(item.midi, item.keyFifths, 1);
      const down = getDiatonicNeighbor(item.midi, item.keyFifths, -1);

      if (item.ornament === "trill" && mainDur >= 0.16) {
        const step = Math.max(0.068, Math.min(0.095, mainDur / 6));
        const count = Math.max(2, Math.floor(mainDur / step));
        for (let s = 0; s < count; s++) {
          const p = s % 2 === 0 ? item.midi : up;
          const isLast = s === count - 1;
          const sd = isLast ? Math.max(step, mainDur - s * step) : step * 1.08;
          pushSingle(p, mainStart + s * step, sd, finalVol * (s === 0 ? 1.0 : 0.88));
        }
      } else if (item.ornament === "mordent" && mainDur >= 0.14) {
        const step = Math.min(0.06, mainDur * 0.2);
        pushSingle(item.midi, mainStart, step * 1.05, finalVol * 0.92);
        pushSingle(up, mainStart + step, step * 1.05, finalVol * 0.86);
        pushSingle(item.midi, mainStart + step * 2, (mainDur - step * 2) * artGate, finalVol);
      } else if (item.ornament === "turn" && mainDur >= 0.18) {
        const step = Math.min(0.07, mainDur * 0.18);
        pushSingle(up, mainStart, step * 1.05, finalVol * 0.86);
        pushSingle(item.midi, mainStart + step, step * 1.05, finalVol * 0.92);
        pushSingle(down, mainStart + step * 2, step * 1.05, finalVol * 0.86);
        pushSingle(item.midi, mainStart + step * 3, (mainDur - step * 3) * artGate, finalVol);
      } else if (item.ornament === "tongue" && mainDur >= 0.12) {
        const step = Math.min(0.065, mainDur * 0.26);
        pushSingle(item.midi, mainStart, step * 0.72, finalVol * 0.94);
        pushSingle(item.midi, mainStart + step, (mainDur - step) * artGate, finalVol * 1.04);
      } else if (item.ornament === "slide" && mainDur >= 0.12) {
        const step = Math.min(0.05, mainDur * 0.16);
        pushSingle(Math.max(36, item.midi - 2), mainStart, step * 1.1, finalVol * 0.72);
        pushSingle(Math.max(36, item.midi - 1), mainStart + step, step * 1.1, finalVol * 0.82);
        pushSingle(item.midi, mainStart + step * 2, (mainDur - step * 2) * artGate, finalVol);
      } else {
        pushSingle(item.midi, mainStart, mainDur * artGate, finalVol);
      }

      // Vertical chord harmony notes (+ optional arpeggio roll)
      if (item.harmonyMidis?.length) {
        const rollStep = item.arpeggio ? 0.028 : 0.004;
        item.harmonyMidis.forEach((hMidi, hIdx) => {
          const offset = (hIdx + 1) * rollStep;
          pushSingle(
            hMidi,
            mainStart + offset,
            Math.max(0.06, (mainDur - offset) * artGate),
            finalVol * 0.8
          );
        });
      }
    };

    // Queue Track 1 (Lead / Cue) notes & UI cursor highlights
    let skipTiedContinuation = false;
    for (let i = 0; i < flatNotes.length; i++) {
      const item = flatNotes[i];
      events.push({ kind: "cursor", timeSec: item.startSec, noteId: item.id, track: "lead" });

      if (skipTiedContinuation) {
        skipTiedContinuation = Boolean(
          item.tied &&
            flatNotes[i + 1] &&
            !flatNotes[i + 1].isRest &&
            flatNotes[i + 1].midi === item.midi
        );
        continue;
      }

      if (!item.isRest && item.midi !== null) {
        let totalDur = item.durationSec;
        let k = i;
        while (
          flatNotes[k].tied &&
          flatNotes[k + 1] &&
          !flatNotes[k + 1].isRest &&
          flatNotes[k + 1].midi === item.midi
        ) {
          k++;
          totalDur += flatNotes[k].durationSec;
        }
        if (k > i) skipTiedContinuation = true;

        if (item.isCue) {
          if (!backing.muteBacking && backing.volume > 0.01) {
            emitPitchedItem(item, totalDur, "backing", 0.22 * backing.volume, undefined, backing.instrument);
          }
        } else if (!backing.muteLead && backing.leadVolume > 0.01) {
          emitPitchedItem(item, totalDur, "lead", 0.3 * backing.leadVolume);
        }
      }
    }

    // Queue Track 2 (Backing / Duet) notes in parallel
    const track2Voice = score.backingTrackVoice ?? backing.instrument;
    const isTrack2Wind =
      track2Voice === "ocarina-12" ||
      track2Voice === "tin-whistle" ||
      track2Voice === "recorder" ||
      track2Voice === "sao-truc-6" ||
      track2Voice === "kalimba-17" ||
      track2Voice === "hulusi";
    let skipTrack2Tied = false;
    for (let i = 0; i < flatTrack2Notes.length; i++) {
      const item = flatTrack2Notes[i];
      events.push({ kind: "cursor", timeSec: item.startSec, noteId: item.id, track: "backing" });

      if (skipTrack2Tied) {
        skipTrack2Tied = Boolean(
          item.tied &&
            flatTrack2Notes[i + 1] &&
            !flatTrack2Notes[i + 1].isRest &&
            flatTrack2Notes[i + 1].midi === item.midi
        );
        continue;
      }

      if (!item.isRest && item.midi !== null && !backing.muteBacking && backing.volume > 0.01) {
        let totalDur = item.durationSec;
        let k = i;
        while (
          flatTrack2Notes[k].tied &&
          flatTrack2Notes[k + 1] &&
          !flatTrack2Notes[k + 1].isRest &&
          flatTrack2Notes[k + 1].midi === item.midi
        ) {
          k++;
          totalDur += flatTrack2Notes[k].durationSec;
        }
        if (k > i) skipTrack2Tied = true;

        if (isTrack2Wind) {
          emitPitchedItem(item, totalDur, "lead", 0.24 * backing.volume, track2Voice);
        } else {
          emitPitchedItem(item, totalDur, "backing", 0.22 * backing.volume, undefined, track2Voice);
        }
      }
    }

    events.sort((a, b) => a.timeSec - b.timeSec);
    return { events, totalDurationSec: cursorSec + 0.12, skippedSec, countInSec };
  }

  /**
   * Compute the exact [startSec, durationSec] playback window for a single measure at score tempo.
   */
  public getMeasureTimeWindow(
    score: ScoreDocument,
    measureIndex: number
  ): { startSec: number; durationSec: number } {
    const safeIdx = Math.max(0, Math.min(score.measures.length - 1, measureIndex));
    const backing: BackingConfig = {
      ...DEFAULT_BACKING_CONFIG,
      ...(score.backing ?? {}),
    };
    const { totalDurationSec, skippedSec } = this.buildScoreEvents(
      score,
      safeIdx,
      false,
      backing,
      safeIdx,
      0
    );
    return {
      startSec: skippedSec,
      durationSec: Math.max(0.25, totalDurationSec - 0.12),
    };
  }

  /**
   * Play a single measure using synthesized lead & backing voices (no external MP3).
   */
  public playSingleMeasure(
    score: ScoreDocument,
    measureIndex: number,
    onNoteChange?: (noteId: string | null, track?: "lead" | "backing") => void,
    onComplete?: () => void
  ): void {
    const safeIdx = Math.max(0, Math.min(score.measures.length - 1, measureIndex));
    this.playScore(score, {
      startMeasureIndex: safeIdx,
      endMeasureIndex: safeIdx,
      metronome: false,
      loop: false,
      externalAudio: null,
      onNoteChange,
      onComplete,
    });
  }

  /**
   * Play only the slice of an attached external MP3/WAV matching a single measure.
   */
  public playBarAudioSlice(
    score: ScoreDocument,
    measureIndex: number,
    externalAudio: ExternalAudioTrackState,
    onComplete?: () => void
  ): void {
    this.haltActiveAudio();
    this.isPausedFlag = false;
    this.pausedAtSec = 0;
    const gen = this.playGeneration;
    this.isPlayingFlag = true;

    const { startSec, durationSec } = this.getMeasureTimeWindow(score, measureIndex);
    const rate = Math.max(0.5, Math.min(2.0, externalAudio.playbackRate ?? 1.0));
    const fileStart = Math.max(0, externalAudio.offsetSec + startSec * rate);
    const slicePlayMs = Math.max(200, Math.round(durationSec * 1000));

    void this.ensureContextReady().then(({ ctx, bus }) => {
      if (!this.isPlayingFlag || this.playGeneration !== gen) return;
      if (!externalAudio.url) {
        this.stop();
        onComplete?.();
        return;
      }

      const el = new Audio(externalAudio.url);
      el.crossOrigin = "anonymous";
      el.volume = 1.0;
      el.playbackRate = rate;
      if ("preservesPitch" in el) {
        (el as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
      }
      this.audioEl = el;

      try {
        this.attachExternalAudioGraph(ctx, bus, el, {
          ...externalAudio,
          muted: false,
          volume: Math.max(0.35, externalAudio.volume),
        });
      } catch {
        el.volume = Math.max(0.35, Math.min(1, externalAudio.volume));
      }

      el.currentTime = Math.min(externalAudio.durationSec || 9999, fileStart);
      el.play().catch(() => {});

      const stopTimer = window.setTimeout(() => {
        if (!this.isPlayingFlag || this.playGeneration !== gen) return;
        this.stop();
        onComplete?.();
      }, slicePlayMs);
      this.timers.push(stopTimer);
    });
  }

  /**
   * Play the full score using a rock-solid 50ms Web Audio lookahead scheduler
   * with seamless pause/resume and optional A-B bar loop + count-in support.
   */
  public playScore(
    score: ScoreDocument,
    options: {
      startMeasureIndex?: number;
      endMeasureIndex?: number;
      countInBeats?: number;
      metronome?: boolean;
      loop?: boolean;
      externalAudio?: ExternalAudioTrackState | null;
      onNoteChange?: (noteId: string | null, track?: "lead" | "backing") => void;
      onComplete?: () => void;
    } = {}
  ): void {
    this.playScoreInternal(score, options, 0);
  }

  private playScoreInternal(
    score: ScoreDocument,
    options: {
      startMeasureIndex?: number;
      endMeasureIndex?: number;
      countInBeats?: number;
      metronome?: boolean;
      loop?: boolean;
      externalAudio?: ExternalAudioTrackState | null;
      onNoteChange?: (noteId: string | null, track?: "lead" | "backing") => void;
      onComplete?: () => void;
    },
    resumeOffsetSec: number
  ): void {
    this.haltActiveAudio();
    this.isPausedFlag = false;
    this.pausedAtSec = Math.max(0, resumeOffsetSec);
    this.lastPlayScore = score;
    this.lastPlayOptions = options;
    const gen = this.playGeneration;
    this.isPlayingFlag = true;

    const {
      startMeasureIndex = 0,
      endMeasureIndex,
      countInBeats = 0,
      metronome = false,
      loop = false,
      externalAudio = null,
      onNoteChange,
      onComplete,
    } = options;
    this.liveMetronomeEnabled = Boolean(metronome);

    const backing: BackingConfig = {
      ...DEFAULT_BACKING_CONFIG,
      ...(score.backing ?? {}),
    };

    const { events, totalDurationSec, skippedSec, countInSec } = this.buildScoreEvents(
      score,
      startMeasureIndex,
      metronome,
      backing,
      endMeasureIndex,
      resumeOffsetSec > 0.01 ? 0 : countInBeats
    );

    if (events.length === 0) {
      this.isPlayingFlag = false;
      onComplete?.();
      return;
    }

    void this.ensureContextReady().then(({ ctx, bus }) => {
      if (!this.isPlayingFlag || this.playGeneration !== gen) return;

      const baseAudioTime = ctx.currentTime + 0.03 - resumeOffsetSec;
      this.baseAudioTime = baseAudioTime;

      let nextIdx = 0;
      if (resumeOffsetSec > 0.01) {
        while (nextIdx < events.length && events[nextIdx].timeSec < resumeOffsetSec - 0.015) {
          nextIdx++;
        }
      }
      const LOOKAHEAD_SEC = 0.36;
      const TICK_MS = 50;

      // Start optional external MP3 / WAV backing track through Web Audio studio processor
      if (externalAudio && externalAudio.url) {
        const el = new Audio(externalAudio.url);
        el.crossOrigin = "anonymous";
        el.volume = 1.0; // Gain controlled cleanly via Web Audio outGain
        const rate = externalAudio.playbackRate ?? 1.0;
        el.playbackRate = Math.max(0.5, Math.min(2.0, rate));
        if ("preservesPitch" in el) {
          (el as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
        }
        this.audioEl = el;

        try {
          this.attachExternalAudioGraph(ctx, bus, el, externalAudio);
        } catch {
          // Fallback to plain element volume if MediaElementSource cannot attach
          el.volume = externalAudio.muted ? 0 : Math.max(0, Math.min(1, externalAudio.volume));
        }

        // Convert score playback time to original audio file seconds (accounting for practiceSpeed rate and count-in)
        const targetPos = externalAudio.offsetSec + (skippedSec + resumeOffsetSec - countInSec) * rate;

        if (targetPos >= 0) {
          el.currentTime = Math.min(externalAudio.durationSec || 9999, targetPos);
          const id = window.setTimeout(() => {
            if (this.isPlayingFlag && this.playGeneration === gen && this.audioEl === el) {
              el.play().catch(() => {});
            }
          }, 30);
          this.timers.push(id);
        } else {
          const delayMs = Math.max(0, Math.round((0.03 - targetPos / Math.max(0.5, rate)) * 1000));
          const id = window.setTimeout(() => {
            if (this.isPlayingFlag && this.playGeneration === gen && this.audioEl === el) {
              el.currentTime = 0;
              el.play().catch(() => {});
            }
          }, delayMs);
          this.timers.push(id);
        }
      }

      const pump = () => {
        if (!this.isPlayingFlag || this.playGeneration !== gen) return;
        const elapsed = ctx.currentTime - baseAudioTime;
        const horizon = elapsed + LOOKAHEAD_SEC;

        while (nextIdx < events.length && events[nextIdx].timeSec <= horizon) {
          const ev = events[nextIdx++];
          const absTime = baseAudioTime + ev.timeSec;

          if (ev.kind === "lead") {
            this.triggerLeadAt(
              ctx,
              bus,
              absTime,
              ev.midi,
              ev.instrumentOverride ?? score.instrument,
              score.instrumentKey,
              ev.durationSec,
              ev.volume,
              score.notationMode ?? "transposing"
            );
          } else if (ev.kind === "backing") {
            this.triggerBackingAt(
              ctx,
              bus,
              absTime,
              ev.soundingMidi,
              ev.instrument,
              ev.durationSec,
              ev.volume
            );
          } else if (ev.kind === "click") {
            if (ev.isCountIn || this.liveMetronomeEnabled) {
              this.triggerClickAt(ctx, bus, absTime, ev.accent);
            }
          } else if (ev.kind === "cursor") {
            const delayMs = Math.max(0, Math.round((absTime - ctx.currentTime) * 1000));
            const tid = window.setTimeout(() => {
              if (this.isPlayingFlag && this.playGeneration === gen) {
                onNoteChange?.(ev.noteId, ev.track);
              }
            }, delayMs);
            this.timers.push(tid);
          }
        }

        if (elapsed >= totalDurationSec) {
          if (loop) {
            this.playScore(score, options);
          } else {
            this.stop();
            onNoteChange?.(null);
            onComplete?.();
          }
        }
      };

      // Schedule first window immediately, then tick every 55ms
      pump();
      this.schedulerInterval = window.setInterval(pump, TICK_MS);
    });
  }

  /**
   * Render a studio-synced WAV mixdown combining the player's recorded microphone take
   * with the score's Backing Track, Lead Melody (great for Guitar Mode!), or Both.
   */
  public async renderTakeMixdownWav(params: {
    takeBlob: Blob;
    score: ScoreDocument;
    startMeasureIndex?: number;
    durationSec: number;
    mixMode: ReviewMixMode;
    takeVolume?: number;
    accompVolume?: number;
    syncOffsetMs?: number;
    externalAudio?: ExternalAudioTrackState | null;
  }): Promise<RenderedMixAudio> {
    const {
      takeBlob,
      score,
      startMeasureIndex = 0,
      durationSec,
      mixMode,
      takeVolume = 1.0,
      accompVolume = 0.82,
      syncOffsetMs = 0,
      externalAudio = null,
    } = params;

    const sampleRate = 44100;
    const rawBuf = await takeBlob.arrayBuffer();

    // Decode the user's recorded take using a temporary context
    const decodeCtx = new OfflineAudioContext(2, sampleRate, sampleRate);
    const takeAudioBuffer = await decodeCtx.decodeAudioData(rawBuf.slice(0));

    const effectiveDurSec = Math.max(
      1.0,
      Math.min(360, Math.max(durationSec, takeAudioBuffer.duration) + 0.65)
    );
    const totalFrames = Math.ceil(effectiveDurSec * sampleRate);
    const offline = new OfflineAudioContext(2, totalFrames, sampleRate);

    // Master 2-stage glue compressor + brickwall limiter + soft clipper bus
    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 14;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.006;
    comp.release.value = 0.16;

    const limiter = offline.createDynamicsCompressor();
    limiter.threshold.value = -2.0;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.06;

    const softClipper = this.createSoftClipper(offline);
    comp.connect(limiter);
    limiter.connect(softClipper);
    softClipper.connect(offline.destination);

    // Offline noise buffer for breath/chiff & piano hammer
    const noiseBuf = offline.createBuffer(1, sampleRate, sampleRate);
    const noiseData = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseData.length; i++) {
      noiseData[i] = Math.random() * 2 - 1;
    }

    // 1. Place the user's recorded take (compensated by syncOffsetMs)
    const takeSrc = offline.createBufferSource();
    takeSrc.buffer = takeAudioBuffer;
    const takeGain = offline.createGain();
    takeGain.gain.value = Math.max(0, Math.min(1.6, takeVolume));
    takeSrc.connect(takeGain);
    takeGain.connect(comp);

    // syncOffsetMs > 0 means recording was late by N ms -> trim N ms from start of recording
    // syncOffsetMs < 0 means recording was early -> delay recording start by |N| ms
    const shiftSec = syncOffsetMs / 1000;
    if (shiftSec >= 0) {
      takeSrc.start(0, Math.min(Math.max(0, takeAudioBuffer.duration - 0.05), shiftSec));
    } else {
      takeSrc.start(Math.abs(shiftSec), 0);
    }

    // 2. Render synchronized synth Backing and/or Lead accompaniment
    if (mixMode !== "solo") {
      const baseBacking: BackingConfig = {
        ...DEFAULT_BACKING_CONFIG,
        ...(score.backing ?? {}),
      };
      const wantBacking = mixMode === "with-backing" || mixMode === "with-both";
      const wantLead = mixMode === "with-lead" || mixMode === "with-both";

      const renderBackingCfg: BackingConfig = {
        ...baseBacking,
        muteBacking: !wantBacking,
        muteLead: !wantLead,
        volume: Math.max(0.72, baseBacking.volume),
        leadVolume: Math.max(0.85, baseBacking.leadVolume),
        style: baseBacking.style === "off" && wantBacking ? "arpeggio" : baseBacking.style,
      };

      const accompBus = offline.createGain();
      accompBus.gain.value = Math.max(0, Math.min(1.4, accompVolume));
      accompBus.connect(comp);

      const { events, skippedSec } = this.buildScoreEvents(
        score,
        startMeasureIndex,
        false,
        renderBackingCfg
      );

      const maxEventTime = Math.max(durationSec, takeAudioBuffer.duration) + 0.05;
      for (const ev of events) {
        if (ev.timeSec > maxEventTime) break;
        if (ev.kind === "lead") {
          this.triggerLeadAt(
            offline,
            accompBus,
            ev.timeSec,
            ev.midi,
            ev.instrumentOverride ?? score.instrument,
            score.instrumentKey,
            ev.durationSec,
            ev.volume,
            score.notationMode ?? "transposing",
            noiseBuf,
            false
          );
        } else if (ev.kind === "backing") {
          this.triggerBackingAt(
            offline,
            accompBus,
            ev.timeSec,
            ev.soundingMidi,
            ev.instrument,
            ev.durationSec,
            ev.volume,
            noiseBuf,
            false
          );
        }
      }

      // 3. Optionally include loaded external MP3/WAV backing track
      if (wantBacking && externalAudio && externalAudio.url && !externalAudio.muted) {
        try {
          const resp = await fetch(externalAudio.url);
          const extArr = await resp.arrayBuffer();
          const extBuf = await offline.decodeAudioData(extArr);
          const extSrc = offline.createBufferSource();
          extSrc.buffer = extBuf;
          const extGain = offline.createGain();
          extGain.gain.value = Math.max(0, Math.min(1.2, externalAudio.volume * accompVolume));
          extSrc.connect(extGain);
          extGain.connect(comp);

          const startPos = externalAudio.offsetSec + skippedSec;
          if (startPos >= 0) {
            if (startPos < extBuf.duration) {
              extSrc.start(0, startPos);
            }
          } else {
            extSrc.start(Math.abs(startPos), 0);
          }
        } catch {
          // ignore if external audio cannot be decoded
        }
      }
    }

    const rendered = await offline.startRendering();
    const wavBlob = encodeAudioBufferToWav(rendered);
    const url = URL.createObjectURL(wavBlob);

    const safeTitle = (score.title || "practice-take")
      .trim()
      .replace(/[<>:"/\\|?*]+/g, "")
      .replace(/\s+/g, "-")
      .toLowerCase();
    const suffix =
      mixMode === "with-backing"
        ? "with-backing"
        : mixMode === "with-lead"
        ? "with-lead"
        : mixMode === "with-both"
        ? "full-mix"
        : "solo";

    return {
      blob: wavBlob,
      url,
      durationSec: rendered.duration,
      fileName: `${safeTitle}-${suffix}.wav`,
    };
  }
}

export const synth = new WindSynthEngine();
