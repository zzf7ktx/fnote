import { getPlayableRange, INSTRUMENTS } from "./fingerings";
import { createId, getMeasureCapacityBeats } from "./theory";
import {
  InstrumentKey,
  InstrumentType,
  Measure,
  NoteDuration,
  NoteEvent,
  ScoreDocument,
  TimeSignature,
} from "../types/music";

export interface MidiNoteEvent {
  midi: number;
  startTick: number;
  endTick: number;
  velocity: number;
  channel: number;
}

export interface ParsedMidiTrack {
  index: number;
  name: string;
  channel: number;
  program: number;
  instrumentName: string;
  noteCount: number;
  minMidi: number;
  maxMidi: number;
  isPercussion: boolean;
  notes: MidiNoteEvent[];
}

export interface ParsedMidiInfo {
  fileName: string;
  ticksPerQuarter: number;
  bpm: number;
  timeSignature: TimeSignature;
  keyFifths: number;
  durationSec: number;
  tracks: ParsedMidiTrack[];
}

const GM_FAMILIES: Array<[number, number, string]> = [
  [0, 7, "Piano"],
  [8, 15, "Chromatic Perc"],
  [16, 23, "Organ"],
  [24, 31, "Guitar"],
  [32, 39, "Bass"],
  [40, 47, "Strings"],
  [48, 55, "Ensemble"],
  [56, 63, "Brass"],
  [64, 71, "Reed"],
  [72, 79, "Flute / Pipe"],
  [80, 87, "Synth Lead"],
  [88, 95, "Synth Pad"],
  [96, 103, "Synth FX"],
  [104, 111, "Ethnic"],
  [112, 119, "Percussive"],
  [120, 127, "Sound FX"],
];

function gmInstrumentLabel(program: number, isPercussion: boolean): string {
  if (isPercussion) return "Drums / Percussion";
  for (const [lo, hi, name] of GM_FAMILIES) {
    if (program >= lo && program <= hi) return name;
  }
  return `Program ${program}`;
}

function readU16BE(view: DataView, pos: number): number {
  return view.getUint16(pos, false);
}

function readU32BE(view: DataView, pos: number): number {
  return view.getUint32(pos, false);
}

function readVarLen(bytes: Uint8Array, state: { pos: number }, end: number): number {
  let value = 0;
  for (let i = 0; i < 4 && state.pos < end; i++) {
    const b = bytes[state.pos++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return value;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let s = "";
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    s += String.fromCharCode(bytes[start + i]);
  }
  return s;
}

function readUtf8(bytes: Uint8Array, start: number, len: number): string {
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(
      bytes.subarray(start, Math.min(bytes.length, start + len))
    );
  } catch {
    return readAscii(bytes, start, len);
  }
}

/**
 * Pure TypeScript Standard MIDI File (SMF Format 0 & 1) binary parser.
 */
export function parseMidiFile(buffer: ArrayBuffer, fileName: string): ParsedMidiInfo {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < 14 || readAscii(bytes, 0, 4) !== "MThd") {
    throw new Error("Invalid MIDI file (missing MThd header).");
  }

  const headerLen = readU32BE(view, 4);
  const numTracks = readU16BE(view, 10);
  const division = readU16BE(view, 12);
  if ((division & 0x8000) !== 0) {
    throw new Error("SMPTE timecode MIDI files are not supported.");
  }
  const ticksPerQuarter = Math.max(24, division);

  let bpm = 110;
  let timeSignature: TimeSignature = { beats: 4, beatValue: 4 };
  let keyFifths = 0;
  let foundTempo = false;
  let foundTs = false;
  let foundKey = false;
  let maxTick = 0;

  const tracks: ParsedMidiTrack[] = [];
  let offset = 8 + headerLen;

  for (let t = 0; t < numTracks && offset + 8 <= bytes.length; t++) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkLen = readU32BE(view, offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(bytes.length, chunkStart + chunkLen);
    offset = chunkEnd;
    if (chunkId !== "MTrk") continue;

    const state = { pos: chunkStart };
    let tick = 0;
    let runningStatus = 0;
    let trackName = "";
    let primaryProgram = 0;
    let primaryChannel = 0;
    let sawChannel = false;
    const active = new Map<string, { startTick: number; velocity: number }>();
    const notes: MidiNoteEvent[] = [];

    while (state.pos < chunkEnd) {
      const delta = readVarLen(bytes, state, chunkEnd);
      tick += delta;
      if (state.pos >= chunkEnd) break;

      let status = bytes[state.pos];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        state.pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        if (state.pos >= chunkEnd) break;
        const metaType = bytes[state.pos++];
        const len = readVarLen(bytes, state, chunkEnd);
        const dataStart = state.pos;
        state.pos = Math.min(chunkEnd, dataStart + len);

        if (metaType === 0x03 && !trackName) {
          trackName = readUtf8(bytes, dataStart, len).trim();
        } else if (metaType === 0x51 && len >= 3 && !foundTempo) {
          const usPerQ =
            (bytes[dataStart] << 16) |
            (bytes[dataStart + 1] << 8) |
            bytes[dataStart + 2];
          if (usPerQ > 0) {
            bpm = Math.max(30, Math.min(240, Math.round(60_000_000 / usPerQ)));
            foundTempo = true;
          }
        } else if (metaType === 0x58 && len >= 2 && !foundTs) {
          const num = bytes[dataStart];
          const denPow = bytes[dataStart + 1];
          const den = Math.pow(2, denPow);
          if (num >= 1 && num <= 12 && [2, 4, 8, 16].includes(den)) {
            timeSignature = { beats: num, beatValue: den };
            foundTs = true;
          }
        } else if (metaType === 0x59 && len >= 1 && !foundKey) {
          const rawSf = bytes[dataStart];
          const sf = rawSf > 127 ? rawSf - 256 : rawSf;
          keyFifths = Math.max(-7, Math.min(7, sf));
          foundKey = true;
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen(bytes, state, chunkEnd);
        state.pos = Math.min(chunkEnd, state.pos + len);
      } else {
        const cmd = status & 0xf0;
        const ch = status & 0x0f;
        if (!sawChannel) {
          primaryChannel = ch;
          sawChannel = true;
        }
        const needTwo = cmd !== 0xc0 && cmd !== 0xd0;
        const d1 = state.pos < chunkEnd ? bytes[state.pos++] : 0;
        const d2 = needTwo && state.pos < chunkEnd ? bytes[state.pos++] : 0;

        if (cmd === 0x90 && d2 > 0) {
          const key = `${ch}:${d1}`;
          if (active.has(key)) {
            const prev = active.get(key)!;
            if (tick > prev.startTick) {
              notes.push({
                midi: d1,
                startTick: prev.startTick,
                endTick: tick,
                velocity: prev.velocity,
                channel: ch,
              });
            }
          }
          active.set(key, { startTick: tick, velocity: d2 });
        } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
          const key = `${ch}:${d1}`;
          const prev = active.get(key);
          if (prev) {
            active.delete(key);
            if (tick > prev.startTick) {
              notes.push({
                midi: d1,
                startTick: prev.startTick,
                endTick: tick,
                velocity: prev.velocity,
                channel: ch,
              });
            }
          }
        } else if (cmd === 0xc0) {
          primaryProgram = d1;
        }
      }
    }

    if (tick > maxTick) maxTick = tick;
    for (const [key, prev] of active.entries()) {
      const [chStr, midiStr] = key.split(":");
      if (maxTick > prev.startTick) {
        notes.push({
          midi: Number(midiStr),
          startTick: prev.startTick,
          endTick: maxTick,
          velocity: prev.velocity,
          channel: Number(chStr),
        });
      }
    }

    if (notes.length === 0) continue;
    notes.sort((a, b) => a.startTick - b.startTick || b.midi - a.midi);
    let minMidi = 127;
    let maxMidi = 0;
    for (const n of notes) {
      if (n.midi < minMidi) minMidi = n.midi;
      if (n.midi > maxMidi) maxMidi = n.midi;
    }
    const isPercussion = primaryChannel === 9;
    tracks.push({
      index: tracks.length,
      name: trackName || `Track ${tracks.length + 1}`,
      channel: primaryChannel,
      program: primaryProgram,
      instrumentName: gmInstrumentLabel(primaryProgram, isPercussion),
      noteCount: notes.length,
      minMidi,
      maxMidi,
      isPercussion,
      notes,
    });
  }

  if (tracks.length === 0) {
    throw new Error("No playable note tracks found in this MIDI file.");
  }

  const totalBeats = maxTick / ticksPerQuarter;
  const durationSec = (totalBeats * 60) / Math.max(30, bpm);

  return {
    fileName,
    ticksPerQuarter,
    bpm,
    timeSignature,
    keyFifths,
    durationSec,
    tracks,
  };
}

function decomposeBeats(beats: number): Array<{ duration: NoteDuration; dotted?: boolean }> {
  const chunks: Array<{ duration: NoteDuration; dotted?: boolean }> = [];
  let rem = Math.round(beats * 4) / 4; // quarter-beat = 16th note precision
  const table: Array<[number, NoteDuration, boolean]> = [
    [4, "whole", false],
    [3, "half", true],
    [2, "half", false],
    [1.5, "quarter", true],
    [1, "quarter", false],
    [0.75, "eighth", true],
    [0.5, "eighth", false],
    [0.25, "sixteenth", false],
  ];
  while (rem >= 0.24) {
    const match = table.find(([val]) => val <= rem + 0.01);
    if (!match) break;
    chunks.push(match[2] ? { duration: match[1], dotted: true } : { duration: match[1] });
    rem = Math.round((rem - match[0]) * 4) / 4;
  }
  return chunks;
}

function quantizeBarEvents(
  rawSlices: Array<{ startBeat: number; endBeat: number; midi: number | null; harmony?: number[]; tiedOut?: boolean }>,
  barCap: number
): NoteEvent[] {
  const notes: NoteEvent[] = [];
  let cursor = 0;
  for (const sl of rawSlices) {
    const s = Math.max(cursor, Math.min(barCap, sl.startBeat));
    const e = Math.max(s, Math.min(barCap, sl.endBeat));
    if (s > cursor + 0.1) {
      for (const part of decomposeBeats(s - cursor)) {
        notes.push({
          id: createId(),
          midi: null,
          isRest: true,
          duration: part.duration,
          ...(part.dotted ? { dotted: true } : {}),
        });
      }
      cursor = s;
    }
    if (e - s >= 0.1) {
      const parts = decomposeBeats(e - s);
      parts.forEach((part, idx) => {
        const isLast = idx === parts.length - 1;
        const ev: NoteEvent = {
          id: createId(),
          midi: sl.midi,
          isRest: sl.midi === null,
          duration: part.duration,
          ...(part.dotted ? { dotted: true } : {}),
          ...(sl.midi !== null && (!isLast || sl.tiedOut) ? { tied: true } : {}),
          ...(sl.midi !== null && idx === 0 && sl.harmony?.length ? { harmonyMidis: sl.harmony } : {}),
        };
        notes.push(ev);
      });
      cursor = e;
    }
  }
  if (barCap - cursor >= 0.1) {
    for (const part of decomposeBeats(barCap - cursor)) {
      notes.push({
        id: createId(),
        midi: null,
        isRest: true,
        duration: part.duration,
        ...(part.dotted ? { dotted: true } : {}),
      });
    }
  }
  if (notes.length === 0) {
    for (const part of decomposeBeats(barCap)) {
      notes.push({
        id: createId(),
        midi: null,
        isRest: true,
        duration: part.duration,
        ...(part.dotted ? { dotted: true } : {}),
      });
    }
  }
  return notes;
}

function findBestOctaveShift(midis: number[], instrument: InstrumentType, instrumentKey: InstrumentKey): number {
  if (midis.length === 0) return 0;
  const range = getPlayableRange(instrument, instrumentKey, "transposing");
  let bestShift = 0;
  let bestCount = -1;
  for (let oct = -3; oct <= 3; oct++) {
    const shift = oct * 12;
    let inRange = 0;
    for (const m of midis) {
      const v = m + shift;
      if (v >= range.minMidi && v <= range.maxMidi) inRange++;
    }
    if (inRange > bestCount || (inRange === bestCount && Math.abs(shift) < Math.abs(bestShift))) {
      bestCount = inRange;
      bestShift = shift;
    }
  }
  return bestShift;
}

export function convertMidiToScore(
  parsed: ParsedMidiInfo,
  options: {
    leadTrackIndex: number;
    backingTrackIndex: number | null;
    instrument: InstrumentType;
    instrumentKey: InstrumentKey;
    quantizeSubdiv: 0.5 | 0.25;
    autoFitOctave: boolean;
    title?: string;
  }
): ScoreDocument {
  const leadTrack = parsed.tracks[options.leadTrackIndex] ?? parsed.tracks[0];
  const backingTrack =
    options.backingTrackIndex !== null && options.backingTrackIndex !== options.leadTrackIndex
      ? parsed.tracks[options.backingTrackIndex] ?? null
      : null;

  const q = options.quantizeSubdiv;
  const snap = (beats: number) => Math.round(beats / q) * q;
  const barCap = getMeasureCapacityBeats(parsed.timeSignature);
  const tpq = parsed.ticksPerQuarter;

  const leadShift = options.autoFitOctave
    ? findBestOctaveShift(
        leadTrack.notes.map((n) => n.midi),
        options.instrument,
        options.instrumentKey
      )
    : 0;

  // Monophonic skyline for Lead track
  const leadQuantized = leadTrack.notes
    .map((n) => {
      const s = snap(n.startTick / tpq);
      const e = Math.max(s + q, snap(n.endTick / tpq));
      return { startBeat: s, endBeat: e, midi: Math.max(24, Math.min(108, n.midi + leadShift)) };
    })
    .sort((a, b) => a.startBeat - b.startBeat || b.midi - a.midi);

  const monoLead: Array<{ startBeat: number; endBeat: number; midi: number }> = [];
  for (const n of leadQuantized) {
    const prev = monoLead[monoLead.length - 1];
    if (!prev) {
      monoLead.push({ ...n });
      continue;
    }
    if (Math.abs(n.startBeat - prev.startBeat) < 0.01) {
      // Simultaneous note: keep highest (melody skyline)
      if (n.midi > prev.midi) {
        prev.midi = n.midi;
        prev.endBeat = Math.max(prev.endBeat, n.endBeat);
      }
      continue;
    }
    if (prev.endBeat > n.startBeat) {
      prev.endBeat = n.startBeat;
    }
    if (prev.endBeat - prev.startBeat < 0.05) {
      monoLead.pop();
    }
    monoLead.push({ ...n });
  }

  // Group Track 2 Backing simultaneous notes into chords (midi + harmonyMidis)
  const backingChords: Array<{ startBeat: number; endBeat: number; midi: number; harmony: number[] }> = [];
  if (backingTrack) {
    const groups = new Map<number, { startBeat: number; endBeat: number; midis: number[] }>();
    for (const n of backingTrack.notes) {
      const s = snap(n.startTick / tpq);
      const e = Math.max(s + q, snap(n.endTick / tpq));
      const key = Math.round(s * 100);
      const existing = groups.get(key);
      if (existing) {
        if (!existing.midis.includes(n.midi)) existing.midis.push(n.midi);
        existing.endBeat = Math.max(existing.endBeat, e);
      } else {
        groups.set(key, { startBeat: s, endBeat: e, midis: [n.midi] });
      }
    }
    const sorted = Array.from(groups.values()).sort((a, b) => a.startBeat - b.startBeat);
    for (let i = 0; i < sorted.length; i++) {
      const g = sorted[i];
      g.midis.sort((a, b) => a - b);
      const endBeat =
        i + 1 < sorted.length ? Math.min(g.endBeat, sorted[i + 1].startBeat) : g.endBeat;
      if (endBeat - g.startBeat < 0.05) continue;
      backingChords.push({
        startBeat: g.startBeat,
        endBeat,
        midi: g.midis[0],
        harmony: g.midis.slice(1, 5),
      });
    }
  }

  const maxBeat = Math.max(
    monoLead.length > 0 ? monoLead[monoLead.length - 1].endBeat : 0,
    backingChords.length > 0 ? backingChords[backingChords.length - 1].endBeat : 0,
    barCap
  );
  const measureCount = Math.max(1, Math.ceil(maxBeat / barCap));

  const measures: Measure[] = [];
  for (let mi = 0; mi < measureCount; mi++) {
    const b0 = mi * barCap;
    const b1 = b0 + barCap;

    const leadSlices = monoLead
      .filter((n) => n.endBeat > b0 + 0.01 && n.startBeat < b1 - 0.01)
      .map((n) => ({
        startBeat: Math.max(0, n.startBeat - b0),
        endBeat: Math.min(barCap, n.endBeat - b0),
        midi: n.midi,
        tiedOut: n.endBeat > b1 + 0.01,
      }));

    const backSlices = backingChords
      .filter((n) => n.endBeat > b0 + 0.01 && n.startBeat < b1 - 0.01)
      .map((n) => ({
        startBeat: Math.max(0, n.startBeat - b0),
        endBeat: Math.min(barCap, n.endBeat - b0),
        midi: n.midi,
        harmony: n.startBeat >= b0 - 0.01 ? n.harmony : undefined,
        tiedOut: n.endBeat > b1 + 0.01,
      }));

    const m: Measure = {
      id: createId(),
      notes: quantizeBarEvents(leadSlices, barCap),
      ...(backingTrack ? { backingNotes: quantizeBarEvents(backSlices, barCap) } : {}),
    };
    measures.push(m);
  }

  const baseTitle =
    options.title?.trim() ||
    parsed.fileName.replace(/\.(mid|midi)$/i, "").replace(/[_-]+/g, " ").trim() ||
    "Imported MIDI";

  const instDef = INSTRUMENTS[options.instrument];

  return {
    version: 1,
    id: createId(),
    title: baseTitle,
    subtitle: `Imported from MIDI (${instDef.shortName})`,
    composer: "",
    arranger: "",
    instrument: options.instrument,
    instrumentKey: options.instrumentKey,
    notationMode: "transposing",
    tempo: parsed.bpm,
    timeSignature: parsed.timeSignature,
    keyFifths: parsed.keyFifths,
    measures,
    showNoteNames: true,
    showFingeringTabs: true,
    showLyrics: false,
    showStaff: true,
    showChords: false,
    showBackingTrack: Boolean(backingTrack),
    backingTrackVoice: "piano",
    measuresPerRow: 4,
    backing: {
      instrument: "piano",
      style: "off",
      volume: 0.68,
      leadVolume: 0.92,
      muteLead: false,
      muteBacking: false,
    },
  };
}
