import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);
const outDir = process.env.FNOTE_TEST_OUT || path.resolve("node_modules/.cache/fnote-tests");

const {
  expandPlaybackOrder,
  getDurationBeats,
  getStaffPosition,
  spellMidiNote,
} = require(path.join(outDir, "music", "theory.js"));
const {
  collapseRepeats,
  expandRepeats,
  hasRepeatStructures,
} = require(path.join(outDir, "music", "repeats.js"));
const {
  countOutOfRangeNotes,
  findBestAutoFitShift,
  transposeScore,
} = require(path.join(outDir, "music", "transpose.js"));
const {
  formatSolfegeLabel,
  midiToJianpu,
  resolveNoteLabelMode,
} = require(path.join(outDir, "music", "jianpu.js"));
const { getFingering, getPlayableRange } = require(path.join(outDir, "music", "fingerings.js"));
const { looksLikeAbcNotation, parseAbcToScore } = require(path.join(outDir, "music", "abcImporter.js"));
const { parseMidiFile } = require(path.join(outDir, "music", "midiImporter.js"));

const bar = (id, midi, extra = {}) => ({
  id,
  notes: [{ id: `${id}n`, midi, isRest: midi === null, duration: "whole" }],
  ...extra,
});

const baseScore = (measures, overrides = {}) => ({
  id: "test-score",
  title: "Test Score",
  subtitle: "",
  composer: "",
  instrument: "ocarina-12",
  instrumentKey: "AC",
  notationMode: "transposing",
  tempo: 100,
  timeSignature: { beats: 4, beatValue: 4 },
  keyFifths: 0,
  showStaff: true,
  showFingeringTabs: true,
  measuresPerRow: 4,
  measures,
  ...overrides,
});

describe("theory.ts", () => {
  it("spells MIDI notes accurately with sharps and flats", () => {
    assert.equal(spellMidiNote(60, 0).label, "C4");
    assert.equal(spellMidiNote(61, 1).label, "C#4");
    assert.equal(spellMidiNote(61, -2).label, "Db4");
    assert.equal(spellMidiNote(70, -1).label, "Bb4");
  });

  it("computes treble staff positions and duration beats", () => {
    assert.equal(getStaffPosition(spellMidiNote(64, 0).diatonicStep, "treble"), 0); // E4 bottom line
    assert.equal(getStaffPosition(spellMidiNote(77, 0).diatonicStep, "treble"), 8); // F5 top line
    assert.equal(getDurationBeats("quarter"), 1);
    assert.equal(getDurationBeats("quarter", true), 1.5);
    assert.equal(getDurationBeats("eighth"), 0.5);
  });

  it("expands repeats, volta endings, repeatCount, and D.S. al Coda", () => {
    const m2x = [
      bar("a", 60, { repeatStart: true }),
      bar("b", 62, { repeatEnd: true }),
    ];
    assert.deepEqual(expandPlaybackOrder(m2x, 0), [0, 1, 0, 1]);

    const m3x = [
      bar("a", 60, { repeatStart: true }),
      bar("b", 62, { repeatEnd: true, repeatCount: 3 }),
    ];
    assert.deepEqual(expandPlaybackOrder(m3x, 0), [0, 1, 0, 1, 0, 1]);

    const mVolta = [
      bar("a", 60, { repeatStart: true }),
      bar("e1", 64, { ending: 1, repeatEnd: true }),
      bar("e2", 67, { ending: 2 }),
    ];
    assert.deepEqual(expandPlaybackOrder(mVolta, 0), [0, 1, 0, 2]);

    const mDs = [
      bar("intro", 60),
      bar("segno", 62, { marker: "segno" }),
      bar("tc", 64, { jump: "to-coda" }),
      bar("ds", 65, { jump: "ds-coda" }),
      bar("coda", 67, { marker: "coda" }),
    ];
    assert.deepEqual(expandPlaybackOrder(mDs, 0), [0, 1, 2, 3, 1, 2, 4]);
  });
});

describe("repeats.ts", () => {
  it("collapses and expands 2x exact repeats losslessly", () => {
    const src = baseScore([bar("a1", 60), bar("a2", 62), bar("b1", 60), bar("b2", 62)]);
    const col = collapseRepeats(src);
    assert.equal(col.afterBars, 2);
    assert.equal(col.score.measures[0].repeatStart, true);
    assert.equal(col.score.measures[1].repeatEnd, true);
    assert.equal(hasRepeatStructures(col.score.measures), true);

    const exp = expandRepeats(col.score);
    assert.equal(exp.afterBars, 4);
    assert.deepEqual(
      exp.score.measures.map((m) => m.notes[0].midi),
      [60, 62, 60, 62]
    );
    assert.equal(new Set(exp.score.measures.map((m) => m.id)).size, 4);
  });

  it("collapses 3x repeats with repeatCount and volta endings", () => {
    const s3 = baseScore([
      bar("a1", 60),
      bar("a2", 64),
      bar("b1", 60),
      bar("b2", 64),
      bar("c1", 60),
      bar("c2", 64),
    ]);
    const c3 = collapseRepeats(s3);
    assert.equal(c3.afterBars, 2);
    assert.equal(c3.score.measures[1].repeatCount, 3);

    const sv = baseScore([
      bar("a1", 60),
      bar("a2", 62),
      bar("a3", 64),
      bar("e1", 65),
      bar("b1", 60),
      bar("b2", 62),
      bar("b3", 64),
      bar("e2", 67),
    ]);
    const cv = collapseRepeats(sv);
    assert.equal(cv.afterBars, 5);
    assert.equal(cv.voltaBlocks, 1);
    assert.equal(cv.score.measures[3].ending, 1);
    assert.equal(cv.score.measures[3].repeatEnd, true);
    assert.equal(cv.score.measures[4].ending, 2);
    assert.deepEqual(
      expandRepeats(cv.score).score.measures.map((m) => m.notes[0].midi),
      [60, 62, 64, 65, 60, 62, 64, 67]
    );
  });

  it("preserves lyrics and skips rest-only spans", () => {
    const restOnly = baseScore([bar("r1", null), bar("r2", null), bar("r3", null), bar("r4", null)]);
    assert.equal(collapseRepeats(restOnly).savedBars, 0);

    const diffLyric = baseScore([
      { id: "a1", notes: [{ id: "n1", midi: 60, isRest: false, duration: "whole", lyric: "la" }] },
      { id: "a2", notes: [{ id: "n2", midi: 62, isRest: false, duration: "whole", lyric: "ti" }] },
      { id: "b1", notes: [{ id: "n3", midi: 60, isRest: false, duration: "whole", lyric: "do" }] },
      { id: "b2", notes: [{ id: "n4", midi: 62, isRest: false, duration: "whole", lyric: "re" }] },
    ]);
    assert.equal(collapseRepeats(diffLyric).savedBars, 0);
  });

  it("refuses unsafe repeats across outgoing cross-barline ties", () => {
    const tied = baseScore([
      { id: "a1", notes: [{ id: "n1", midi: 60, isRest: false, duration: "whole" }] },
      { id: "a2", notes: [{ id: "n2", midi: 62, isRest: false, duration: "whole", tied: true }] },
      { id: "b1", notes: [{ id: "n3", midi: 60, isRest: false, duration: "whole" }] },
      { id: "b2", notes: [{ id: "n4", midi: 62, isRest: false, duration: "whole", tied: true }] },
    ]);
    assert.equal(collapseRepeats(tied).savedBars, 0);
  });
});

describe("transpose.ts & jianpu.ts", () => {
  it("transposes notes and auto-fits out-of-range scores", () => {
    const low = baseScore([bar("m1", 60), bar("m2", 64), bar("m3", 67)]);
    assert.equal(countOutOfRangeNotes(low), 3);
    const shifted = transposeScore(low, 12, false);
    assert.equal(countOutOfRangeNotes(shifted), 0);
    assert.deepEqual(shifted.measures.map((m) => m.notes[0].midi), [72, 76, 79]);
    const fit = findBestAutoFitShift(low);
    assert.equal(fit.shift, 12);
    assert.equal(fit.inRangeCount, 3);
  });

  it("converts MIDI to Jianpu, solfège, and resolves label modes", () => {
    assert.deepEqual(midiToJianpu(60, 0), { digit: "1", accidental: "", octaveOffset: 0 });
    assert.deepEqual(midiToJianpu(74, 2), { digit: "1", accidental: "", octaveOffset: 1 });
    assert.equal(formatSolfegeLabel("F", "#"), "Fa♯");
    assert.equal(formatSolfegeLabel("B", "b"), "Si♭");
    assert.equal(resolveNoteLabelMode({ noteLabelMode: "solfege" }), "solfege");
    assert.equal(resolveNoteLabelMode({ showJianpu: true }), "jianpu");
    assert.equal(resolveNoteLabelMode({ showNoteNames: false }), "off");
    assert.equal(resolveNoteLabelMode({}), "abc");
  });
});

describe("fingerings.ts", () => {
  it("provides valid specs across all wind, string, kalimba, and hulusi instruments", () => {
    assert.ok(getFingering(72, "ocarina-12", "AC"));
    assert.ok(getFingering(74, "sao-truc-6", "SaoC"));
    assert.ok(getFingering(74, "tin-whistle", "D"));
    assert.ok(getFingering(72, "recorder", "RecSoprano"));
    assert.ok(getFingering(72, "recorder", "RecAlto"));
    assert.ok(getFingering(64, "guitar", "Standard"));

    // 17-key Kalimba: diatonic tines valid, chromatic sharp returns null
    const kC4 = getFingering(60, "kalimba-17", "KalimbaC");
    assert.ok(kC4);
    assert.equal(kC4.tineIndex, 8);
    assert.equal(getFingering(61, "kalimba-17", "KalimbaC"), null);

    // 7-hole Hulusi: natural & half-hole notes valid
    assert.ok(getFingering(67, "hulusi", "HulusiBb"));
    assert.ok(getFingering(73, "hulusi", "HulusiBb"));
    assert.ok(getFingering(79, "hulusi", "HulusiBb"));
    assert.equal(getPlayableRange("hulusi", "HulusiBb").minMidi, 67);
  });
});

describe("abcImporter.ts", () => {
  it("detects and parses ABC headers, chords, repeats, volta endings, and lyrics", () => {
    const sample = [
      "X:1",
      "T:Unit Jig",
      "C:Trad",
      "M:6/8",
      "L:1/8",
      "Q:1/4=120",
      "K:D",
      '|: "D"FGA d2e | f2d A3 |1 "A7"e2c A2B :|2 "D"d3- d2 z |]',
      "w: Hel-lo jig time play a tune end-ing one two end",
    ].join("\n");

    assert.equal(looksLikeAbcNotation(sample), true);
    assert.equal(looksLikeAbcNotation("C5 D5 E5 | G5:2"), false);

    const sc = parseAbcToScore(sample, baseScore([]));
    assert.equal(sc.title, "Unit Jig");
    assert.equal(sc.composer, "Trad");
    assert.deepEqual(sc.timeSignature, { beats: 6, beatValue: 8 });
    assert.equal(sc.keyFifths, 2);
    assert.equal(sc.tempo, 120);
    assert.equal(sc.measures.length, 4);
    assert.equal(sc.measures[0].repeatStart, true);
    assert.equal(sc.measures[0].chord, "D");
    assert.equal(sc.measures[0].notes[0].midi, 66); // F#4 in D major
    assert.equal(sc.measures[0].notes[0].lyric, "Hel");
    assert.equal(sc.measures[2].ending, 1);
    assert.equal(sc.measures[2].repeatEnd, true);
    assert.equal(sc.measures[3].ending, 2);
  });
});

describe("midiImporter.ts", () => {
  it("parses a synthetic minimal SMF Type-0 MIDI file", () => {
    // Header: MThd, len=6, format=0, ntrks=1, division=480
    // Track: MTrk, tempo=500000 (120 BPM), NoteOn C5 (72, vel 100), +480 NoteOff C5, EndOfTrack
    const trackBytes = [
      0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // tempo 120 BPM
      0x00, 0x90, 0x48, 0x64, // delta 0, Note On ch0 C5 vel 100
      0x83, 0x60, 0x80, 0x48, 0x00, // delta 480, Note Off ch0 C5
      0x00, 0xff, 0x2f, 0x00, // end of track
    ];
    const bytes = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06,
      0x00, 0x00, 0x00, 0x01, 0x01, 0xe0,
      0x4d, 0x54, 0x72, 0x6b,
      0x00, 0x00, 0x00, trackBytes.length,
      ...trackBytes,
    ]);
    const parsed = parseMidiFile(bytes.buffer, "tiny.mid");
    assert.equal(parsed.ticksPerQuarter, 480);
    assert.equal(parsed.bpm, 120);
    assert.equal(parsed.tracks.length, 1);
    assert.equal(parsed.tracks[0].notes.length, 1);
    assert.equal(parsed.tracks[0].notes[0].midi, 72);
  });
});
