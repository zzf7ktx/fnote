import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createLibraryMiddleware } from "../server/libraryBackend.mjs";

const require = createRequire(import.meta.url);
const outDir = process.env.FNOTE_TEST_OUT || path.resolve("node_modules/.cache/fnote-tests");

const {
  estimateMeasureMinWidthPx,
  expandPlaybackOrder,
  getDurationBeats,
  getEventBeats,
  getStaffPosition,
  packMeasuresIntoRows,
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
const {
  buildMeasureFingeringPrescription,
  buildTipPrescription,
  buildWeakNotePrescription,
  getSortedWeakMidis,
  mergeReportIntoWeakNotes,
  recordTrainerHit,
} = require(path.join(outDir, "music", "practiceDrills.js"));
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

    // Standard 3-ending volta: ||: A |1 E1 :|2 E2 :|3 E3
    const mVolta3 = [
      bar("a", 60, { repeatStart: true }),
      bar("e1", 62, { ending: 1, repeatEnd: true }),
      bar("e2", 64, { ending: 2, repeatEnd: true }),
      bar("e3", 67, { ending: 3 }),
    ];
    assert.deepEqual(expandPlaybackOrder(mVolta3, 0), [0, 1, 0, 2, 0, 3]);

    // Segno + 3-ending volta: ||: V | Segno C |1 E1 :|2 E2 :| D.S. |3 E3
    const mSegnoVolta3 = [
      bar("v", 60, { repeatStart: true }),
      bar("c", 62, { marker: "segno" }),
      bar("e1", 64, { ending: 1, repeatEnd: true }),
      bar("e2", 65, { ending: 2, repeatEnd: true, jump: "ds" }),
      bar("e3", 67, { ending: 3 }),
    ];
    assert.deepEqual(expandPlaybackOrder(mSegnoVolta3, 0), [0, 1, 2, 0, 1, 3, 1, 4]);
  });

  it("validates Ban Hu Sha v2 structure, beats, playability, and 69-bar playback expansion", () => {
    const score = JSON.parse(fs.readFileSync(path.resolve("scores", "ban-hu-sha-v2.fnote.json"), "utf8"));
    assert.equal(score.measures.length, 47);

    // Every measure ID and note ID is unique
    const mIds = new Set();
    const nIds = new Set();
    for (let idx = 0; idx < score.measures.length; idx++) {
      const m = score.measures[idx];
      assert.ok(!mIds.has(m.id), `Duplicate measure id: ${m.id}`);
      mIds.add(m.id);

      const beats = m.notes.reduce(
        (sum, ev) => sum + getDurationBeats(ev.duration, Boolean(ev.dotted)),
        0
      );
      const expectedBeats = idx === 0 ? 2 : 4;
      assert.equal(beats, expectedBeats, `Bar ${idx + 1} expected ${expectedBeats} beats, got ${beats}`);

      for (const ev of m.notes) {
        assert.ok(!nIds.has(ev.id), `Duplicate note id: ${ev.id}`);
        nIds.add(ev.id);
        if (!m.isBackingOnly && !ev.isCue && !ev.isRest && ev.midi !== null) {
          assert.ok(
            getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
            `Bar ${idx + 1}: MIDI ${ev.midi} is not playable on ${score.instrument} ${score.instrumentKey} (${score.notationMode})`
          );
        }
      }
    }

    const order = expandPlaybackOrder(score.measures, 0);
    assert.equal(order.length, 69);
    assert.equal(expandRepeats(score).afterBars, 69);
  });

  it("validates Big Fish Double AG and 12-Hole AC scores (beats, IDs, playability, repeats)", () => {
    const specs = [
      {
        file: "da-yu-big-fish-double-ag.fnote.json",
        bars: 46,
        pickupBars: new Set([37]), // 0-based B38
        expandedBars: 70,
        checkMultiRestBar: { idx: 36, count: 7 }, // B37
      },
      {
        file: "da-yu-big-fish-12ac.fnote.json",
        bars: 47,
        pickupBars: new Set([36]), // 0-based B37
        expandedBars: 71,
        checkMultiRestBar: null,
      },
    ];

    for (const spec of specs) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", spec.file), "utf8"));
      assert.equal(score.measures.length, spec.bars, `${spec.file}: bar count`);

      if (spec.checkMultiRestBar) {
        assert.equal(
          score.measures[spec.checkMultiRestBar.idx].multiRest,
          spec.checkMultiRestBar.count,
          `${spec.file}: multiRest`
        );
      }

      const mIds = new Set();
      const nIds = new Set();
      for (let idx = 0; idx < score.measures.length; idx++) {
        const m = score.measures[idx];
        assert.ok(!mIds.has(m.id), `${spec.file}: duplicate measure id ${m.id}`);
        mIds.add(m.id);

        const expectedBeats = spec.pickupBars.has(idx) ? 2 : 4;
        const leadBeats = m.notes.reduce(
          (sum, ev) => sum + getDurationBeats(ev.duration, Boolean(ev.dotted)),
          0
        );
        assert.equal(leadBeats, expectedBeats, `${spec.file} B${idx + 1} lead beats`);

        if (m.backingNotes && m.backingNotes.length > 0) {
          const bkBeats = m.backingNotes.reduce(
            (sum, ev) => sum + getDurationBeats(ev.duration, Boolean(ev.dotted)),
            0
          );
          assert.equal(bkBeats, expectedBeats, `${spec.file} B${idx + 1} track2 beats`);
          for (const ev of m.backingNotes) {
            assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate backing note id ${ev.id}`);
            nIds.add(ev.id);
          }
        }

        for (const ev of m.notes) {
          assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate note id ${ev.id}`);
          nIds.add(ev.id);
          if (!m.isBackingOnly && !ev.isCue && !ev.isRest && ev.midi !== null) {
            assert.ok(
              getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
              `${spec.file} B${idx + 1}: MIDI ${ev.midi} not playable on ${score.instrument} ${score.instrumentKey} (${score.notationMode})`
            );
          }
        }
      }

      assert.equal(
        expandPlaybackOrder(score.measures, 0).length,
        spec.expandedBars,
        `${spec.file}: expanded bar count`
      );
    }
  });

  it("packs dense lyric bars proportionally to avoid text overlap", () => {
    const score = JSON.parse(
      fs.readFileSync(path.resolve("scores", "da-yu-big-fish-12ac.fnote.json"), "utf8")
    );
    const bar9 = score.measures[8]; // dense 8-note lyric bar: hǎi làng wú shēng jiāng yè mù shēn
    const bar10 = score.measures[9]; // sparse 3-note bar: shēn yān mò
    const w9 = estimateMeasureMinWidthPx(bar9, score, false);
    const w10 = estimateMeasureMinWidthPx(bar10, score, false);
    assert.ok(w9 > w10 + 120, `Expected Bar 9 (${w9}px) to require far more width than Bar 10 (${w10}px)`);

    const items = score.measures.map((measure, idx) => ({ measure, barNumber: idx + 1 }));
    const desktopRows = packMeasuresIntoRows(items, score, 4, 760, 790);
    const b9DesktopRow = desktopRows.find((r) => r.items.some((x) => x.barNumber === 9));
    assert.ok(b9DesktopRow);
    const b9Idx = b9DesktopRow.items.findIndex((x) => x.barNumber === 9);
    assert.ok(
      b9DesktopRow.widths[b9Idx] >= 280,
      `Expected Bar 9 desktop width >= 280px, got ${b9DesktopRow.widths[b9Idx]}`
    );

    const mobileRows = packMeasuresIntoRows(items, score, 2, 330, 360);
    const b9MobileRow = mobileRows.find((r) => r.items.some((x) => x.barNumber === 9));
    assert.ok(b9MobileRow);
    assert.equal(b9MobileRow.widths.length, 1, "Dense Bar 9 should wrap onto its own mobile row");
  });

  it("validates 999 Roses (12-SF), Moon Represents My Heart (Double AC) & Autumn Chill (Triple AG)", () => {
    const specs = [
      {
        file: "999-roses-12sf.fnote.json",
        instrument: "ocarina-12",
        key: "SF",
        mode: "transposing",
        bars: 28,
        expandedBars: 35,
        checkFn: (score) => {
          assert.equal(score.keyFifths, 0);
        },
      },
      {
        file: "the-moon-represents-my-heart-double-ac.fnote.json",
        instrument: "ocarina-double",
        key: "AC",
        mode: "transposing",
        bars: 65,
        expandedBars: 65,
        checkFn: (score) => {
          assert.equal(score.keyFifths, -1);
          assert.equal(score.measures[33].multiRest, 4);
          let hasCh2 = false;
          let hasTuplet3 = false;
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (ev.tuplet === 3) hasTuplet3 = true;
              if (!ev.isRest && ev.midi !== null) {
                const f = getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode);
                if (f?.chamber === 2) hasCh2 = true;
              }
            }
          }
          assert.ok(hasCh2, "Moon Represents My Heart should use Double AC Chamber 2");
          assert.ok(hasTuplet3, "Moon Represents My Heart should include triplet embellishments");
        },
      },
      {
        file: "qiu-yi-nong-triple-ag.fnote.json",
        instrument: "ocarina-triple",
        key: "AG",
        mode: "concert",
        bars: 83,
        expandedBars: 83,
        checkFn: (score) => {
          assert.equal(score.keyFifths, 0);
          assert.equal(score.measures[67].multiRest, 14);
          let hasCh3 = false;
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (!ev.isRest && ev.midi !== null) {
                const f = getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode);
                if (f?.chamber === 3) hasCh3 = true;
              }
            }
          }
          assert.ok(hasCh3, "Autumn Chill should use Triple AG Chamber 3");
        },
      },
    ];

    for (const spec of specs) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", spec.file), "utf8"));
      assert.equal(score.instrument, spec.instrument, `${spec.file}: instrument`);
      assert.equal(score.instrumentKey, spec.key, `${spec.file}: instrumentKey`);
      assert.equal(score.notationMode, spec.mode, `${spec.file}: notationMode`);
      assert.equal(score.measures.length, spec.bars, `${spec.file}: bar count`);
      assert.ok(score.arranger.includes("FNote Studio"), `${spec.file}: arranger credits FNote Studio`);

      const mIds = new Set();
      const nIds = new Set();
      for (let idx = 0; idx < score.measures.length; idx++) {
        const m = score.measures[idx];
        assert.ok(!mIds.has(m.id), `${spec.file}: duplicate measure id ${m.id}`);
        mIds.add(m.id);

        const leadBeats = m.notes.reduce((sum, ev) => sum + getEventBeats(ev), 0);
        assert.ok(
          Math.abs(leadBeats - 4) < 1e-6,
          `${spec.file} B${idx + 1}: expected 4 beats, got ${leadBeats}`
        );

        for (const ev of m.notes) {
          assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate note id ${ev.id}`);
          nIds.add(ev.id);
          if (!m.isBackingOnly && !ev.isCue && !ev.isRest && ev.midi !== null) {
            assert.ok(
              getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
              `${spec.file} B${idx + 1}: MIDI ${ev.midi} not playable on ${score.instrument} ${score.instrumentKey} (${score.notationMode})`
            );
          }
        }
      }

      assert.equal(
        expandPlaybackOrder(score.measures, 0).length,
        spec.expandedBars,
        `${spec.file}: expanded bar count`
      );
      spec.checkFn(score);
    }
  });

  it("validates CHA LA HEAD CHA LA (Triple AG), Carrying You 12-AC, My Neighbor Totoro, Daughter's Love & Become the Wind", () => {
    const specs = [
      {
        file: "cha-la-head-cha-la-triple-ag.fnote.json",
        instrument: "ocarina-triple",
        key: "AG",
        mode: "concert",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: 3,
        bars: 98,
        checkFn: (score) => {
          const mods = new Set(score.measures.map((m) => m.keyFifths).filter((k) => k !== undefined));
          assert.ok(mods.has(2) && mods.has(3), "CHA LA should modulate between 1=D (2) and 1=A (3)");
          let hasCh3 = false;
          let hasHarmony = false;
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (ev.harmonyMidis?.length) hasHarmony = true;
              if (!ev.isRest && ev.midi !== null) {
                const f = getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode);
                if (f?.chamber === 3) hasCh3 = true;
              }
            }
          }
          assert.ok(hasCh3, "CHA LA should use Triple AG Chamber 3");
          assert.ok(hasHarmony, "CHA LA should include stacked octave dyads");
        },
      },
      {
        file: "carrying-you-12ac.fnote.json",
        instrument: "ocarina-12",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: 1,
        bars: 51,
        checkFn: (score) => {
          assert.equal(expandPlaybackOrder(score.measures, 0).length, 66);
          const orig = JSON.parse(fs.readFileSync(path.resolve("scores", "carrying-you.fnote.json"), "utf8"));
          assert.equal(orig.id, "carrying-you-12ac");
          assert.notEqual(score.id, orig.id, "New Carrying You 12-AC must use a distinct score id");
        },
      },
      {
        file: "my-neighbor-totoro-12ac.fnote.json",
        instrument: "ocarina-12",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: -1,
        bars: 48,
        checkFn: (score) => {
          assert.ok(score.measures.some((m) => m.isBackingOnly), "Totoro should have intro backing-only bars");
          assert.ok(
            score.measures.some((m) => m.notes.some((ev) => ev.breathMark)),
            "Totoro should include breath marks"
          );
        },
      },
      {
        file: "nv-er-qing-12ac.fnote.json",
        instrument: "ocarina-12",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 2, beatValue: 4 },
        keyFifths: -1,
        bars: 41,
        checkFn: (score) => {
          let hasGrace = false;
          let hasMordent = false;
          let hasSlide = false;
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (ev.graceNotes?.length) hasGrace = true;
              if (ev.ornament === "mordent") hasMordent = true;
              if (ev.ornament === "slide") hasSlide = true;
            }
          }
          assert.ok(hasGrace, "Daughter's Love should include grace notes");
          assert.ok(hasMordent, "Daughter's Love should include mordent ornaments");
          assert.ok(hasSlide, "Daughter's Love should include slide ornaments");
        },
      },
      {
        file: "kaze-ni-naru-12ac.fnote.json",
        instrument: "ocarina-12",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: -1,
        bars: 46,
        checkFn: (score) => {
          const midis = new Set();
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (!ev.isRest && ev.midi !== null) midis.add(ev.midi);
            }
          }
          assert.ok(midis.has(78), "Become the Wind should contain chromatic #1 (78)");
          assert.ok(midis.has(83), "Become the Wind should contain chromatic #4 (83)");
          assert.ok(midis.has(89), "Become the Wind should contain high 1' (89)");
        },
      },
    ];

    for (const spec of specs) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", spec.file), "utf8"));
      assert.equal(score.instrument, spec.instrument, `${spec.file}: instrument`);
      assert.equal(score.instrumentKey, spec.key, `${spec.file}: instrumentKey`);
      assert.equal(score.notationMode, spec.mode, `${spec.file}: notationMode`);
      assert.deepEqual(score.timeSignature, spec.timeSignature, `${spec.file}: timeSignature`);
      assert.equal(score.keyFifths, spec.keyFifths, `${spec.file}: keyFifths`);
      assert.equal(score.measures.length, spec.bars, `${spec.file}: bar count`);
      assert.ok(score.arranger.includes("FNote Studio"), `${spec.file}: arranger credits FNote Studio`);

      const mIds = new Set();
      const nIds = new Set();
      for (let idx = 0; idx < score.measures.length; idx++) {
        const m = score.measures[idx];
        assert.ok(!mIds.has(m.id), `${spec.file}: duplicate measure id ${m.id}`);
        mIds.add(m.id);

        const leadBeats = m.notes.reduce((sum, ev) => sum + getEventBeats(ev), 0);
        assert.ok(
          Math.abs(leadBeats - spec.timeSignature.beats) < 1e-6,
          `${spec.file} B${idx + 1}: expected ${spec.timeSignature.beats} beats, got ${leadBeats}`
        );

        for (const ev of m.notes) {
          assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate note id ${ev.id}`);
          nIds.add(ev.id);
          if (!m.isBackingOnly && !ev.isCue && !ev.isRest && ev.midi !== null) {
            assert.ok(
              getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
              `${spec.file} B${idx + 1}: MIDI ${ev.midi} not playable on ${score.instrument} ${score.instrumentKey} (${score.notationMode})`
            );
            for (const hm of ev.harmonyMidis ?? []) {
              assert.ok(
                getFingering(hm, score.instrument, score.instrumentKey, score.notationMode),
                `${spec.file} B${idx + 1}: harmony MIDI ${hm} not playable`
              );
            }
            for (const gm of ev.graceNotes ?? []) {
              assert.ok(
                getFingering(gm, score.instrument, score.instrumentKey, score.notationMode),
                `${spec.file} B${idx + 1}: grace MIDI ${gm} not playable`
              );
            }
          }
        }
      }

      spec.checkFn(score);
    }
  });

  it("validates Qian Qian Que Ge (Double AC), Laughing at the Mortal World (Triple AG) & Always With Me Sojiro (12-AC/SC)", () => {
    const specs = [
      {
        file: "qian-qian-que-ge-double-ac.fnote.json",
        instrument: "ocarina-double",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: 0,
        bars: 40,
        checkFn: (score) => {
          assert.equal(score.measures[0].isPickup, true);
          let hasCh2 = false;
          let hasTuplet3 = false;
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (ev.tuplet === 3) hasTuplet3 = true;
              if (!ev.isRest && ev.midi !== null) {
                const f = getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode);
                if (f?.chamber === 2) hasCh2 = true;
              }
            }
          }
          assert.ok(hasCh2, "Qian Qian Que Ge should use Double AC Chamber 2");
          assert.ok(hasTuplet3, "Qian Qian Que Ge should include triplet embellishments");
        },
      },
      {
        file: "xiao-hong-chen-triple-ag.fnote.json",
        instrument: "ocarina-triple",
        key: "AG",
        mode: "concert",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: 0,
        bars: 59,
        checkFn: (score) => {
          assert.equal(expandPlaybackOrder(score.measures, 0).length, 80);
          assert.equal(score.measures[31].multiRest, 4);
          let hasCh2 = false;
          let hasGrace = false;
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (ev.graceNotes?.length) hasGrace = true;
              if (!ev.isRest && ev.midi !== null) {
                const f = getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode);
                if (f?.chamber === 2) hasCh2 = true;
              }
            }
          }
          assert.ok(hasCh2, "Laughing at the Mortal World should use Triple AG Chamber 2");
          assert.ok(hasGrace, "Laughing at the Mortal World should include grace notes");
        },
      },
      {
        file: "always-with-me-sojiro-12ac.fnote.json",
        instrument: "ocarina-12",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 3, beatValue: 4 },
        keyFifths: -1,
        bars: 47,
        checkFn: (score) => {
          assert.equal(expandPlaybackOrder(score.measures, 0).length, 77);
          assert.ok(
            score.measures.some((m) => m.notes.some((ev) => ev.breathMark)),
            "Always With Me Sojiro should include breath marks"
          );
          const orig = JSON.parse(fs.readFileSync(path.resolve("scores", "always-with-me.fnote.json"), "utf8"));
          assert.equal(orig.id, "always-with-me-12ac");
          assert.notEqual(score.id, orig.id, "Sojiro version must have a distinct score id");
        },
      },
    ];

    for (const spec of specs) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", spec.file), "utf8"));
      assert.equal(score.instrument, spec.instrument, `${spec.file}: instrument`);
      assert.equal(score.instrumentKey, spec.key, `${spec.file}: instrumentKey`);
      assert.equal(score.notationMode, spec.mode, `${spec.file}: notationMode`);
      assert.deepEqual(score.timeSignature, spec.timeSignature, `${spec.file}: timeSignature`);
      assert.equal(score.keyFifths, spec.keyFifths, `${spec.file}: keyFifths`);
      assert.equal(score.measures.length, spec.bars, `${spec.file}: bar count`);
      assert.ok(score.arranger.includes("FNote Studio"), `${spec.file}: arranger credits FNote Studio`);

      const mIds = new Set();
      const nIds = new Set();
      for (let idx = 0; idx < score.measures.length; idx++) {
        const m = score.measures[idx];
        assert.ok(!mIds.has(m.id), `${spec.file}: duplicate measure id ${m.id}`);
        mIds.add(m.id);

        const expectedBeats = m.isPickup && idx === 0 ? 1 : spec.timeSignature.beats;
        const leadBeats = m.notes.reduce((sum, ev) => sum + getEventBeats(ev), 0);
        assert.ok(
          Math.abs(leadBeats - expectedBeats) < 1e-6,
          `${spec.file} B${idx + 1}: expected ${expectedBeats} beats, got ${leadBeats}`
        );

        for (const ev of m.notes) {
          assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate note id ${ev.id}`);
          nIds.add(ev.id);
          if (!m.isBackingOnly && !ev.isCue && !ev.isRest && ev.midi !== null) {
            assert.ok(
              getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
              `${spec.file} B${idx + 1}: MIDI ${ev.midi} not playable on ${score.instrument} ${score.instrumentKey} (${score.notationMode})`
            );
            for (const gm of ev.graceNotes ?? []) {
              assert.ok(
                getFingering(gm, score.instrument, score.instrumentKey, score.notationMode),
                `${spec.file} B${idx + 1}: grace MIDI ${gm} not playable`
              );
            }
          }
        }
      }

      spec.checkFn(score);
    }

    // All score IDs across scores/ must remain globally unique (31 total)
    const ids = new Map();
    const scoreFiles = fs.readdirSync(path.resolve("scores")).filter((f) => f.endsWith(".fnote.json"));
    assert.equal(scoreFiles.length, 31);
    for (const f of scoreFiles) {
      const id = JSON.parse(fs.readFileSync(path.resolve("scores", f), "utf8")).id;
      assert.ok(!ids.has(id), `Duplicate score id "${id}" in ${ids.get(id)} and ${f}`);
      ids.set(id, f);
    }
  });

  it("validates Iron Blood Loyal Heart (12-AC Duet) & Butter-Fly (Triple AA)", () => {
    const specs = [
      {
        file: "tie-xue-dan-xin-12ac.fnote.json",
        instrument: "ocarina-12",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: 1,
        bars: 33,
        checkFn: (score) => {
          assert.equal(score.showBackingTrack, true);
          let duetBars = 0;
          let minMidi = 127;
          let hasGrace = false;
          for (const m of score.measures) {
            if (m.backingNotes?.length) duetBars++;
            for (const ev of m.notes) {
              if (ev.graceNotes?.length) hasGrace = true;
              if (!ev.isRest && ev.midi !== null) minMidi = Math.min(minMidi, ev.midi);
            }
          }
          assert.equal(duetBars, 12);
          assert.equal(minMidi, 69);
          assert.ok(hasGrace, "Tie Xue Dan Xin should include grace notes");
        },
      },
      {
        file: "butter-fly-triple-aa.fnote.json",
        instrument: "ocarina-triple",
        key: "AA",
        mode: "concert",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: 4,
        bars: 64,
        checkFn: (score) => {
          assert.equal(expandPlaybackOrder(score.measures, 0).length, 114);
          let hasCh3 = false;
          let hasHarmony = false;
          let hasTuplet3 = false;
          const ch3Midis = new Set();
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (ev.tuplet === 3) hasTuplet3 = true;
              if (ev.harmonyMidis?.length) hasHarmony = true;
              if (!ev.isRest && ev.midi !== null) {
                const f = getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode);
                if (f?.chamber === 3) {
                  hasCh3 = true;
                  ch3Midis.add(ev.midi);
                }
              }
            }
          }
          assert.ok(hasCh3 && ch3Midis.has(95) && ch3Midis.has(97) && ch3Midis.has(98));
          assert.ok(hasHarmony, "Butter-Fly should include stacked harmony dyads");
          assert.ok(hasTuplet3, "Butter-Fly should include triplet embellishments");
        },
      },
    ];

    for (const spec of specs) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", spec.file), "utf8"));
      assert.equal(score.instrument, spec.instrument, `${spec.file}: instrument`);
      assert.equal(score.instrumentKey, spec.key, `${spec.file}: instrumentKey`);
      assert.equal(score.notationMode, spec.mode, `${spec.file}: notationMode`);
      assert.deepEqual(score.timeSignature, spec.timeSignature, `${spec.file}: timeSignature`);
      assert.equal(score.keyFifths, spec.keyFifths, `${spec.file}: keyFifths`);
      assert.equal(score.measures.length, spec.bars, `${spec.file}: bar count`);
      assert.ok(score.arranger.includes("FNote Studio"), `${spec.file}: arranger credits FNote Studio`);

      const mIds = new Set();
      const nIds = new Set();
      for (let idx = 0; idx < score.measures.length; idx++) {
        const m = score.measures[idx];
        assert.ok(!mIds.has(m.id), `${spec.file}: duplicate measure id ${m.id}`);
        mIds.add(m.id);

        const leadBeats = m.notes.reduce((sum, ev) => sum + getEventBeats(ev), 0);
        assert.ok(
          Math.abs(leadBeats - spec.timeSignature.beats) < 1e-6,
          `${spec.file} B${idx + 1}: expected ${spec.timeSignature.beats} beats, got ${leadBeats}`
        );

        if (m.backingNotes?.length) {
          const bkBeats = m.backingNotes.reduce((sum, ev) => sum + getEventBeats(ev), 0);
          assert.ok(
            Math.abs(bkBeats - spec.timeSignature.beats) < 1e-6,
            `${spec.file} B${idx + 1} track2: expected ${spec.timeSignature.beats} beats, got ${bkBeats}`
          );
          for (const ev of m.backingNotes) {
            assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate backing note id ${ev.id}`);
            nIds.add(ev.id);
            if (!ev.isRest && ev.midi !== null) {
              assert.ok(
                getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
                `${spec.file} B${idx + 1} track2: MIDI ${ev.midi} not playable`
              );
              for (const gm of ev.graceNotes ?? []) {
                assert.ok(
                  getFingering(gm, score.instrument, score.instrumentKey, score.notationMode),
                  `${spec.file} B${idx + 1} track2: grace MIDI ${gm} not playable`
                );
              }
            }
          }
        }

        for (const ev of m.notes) {
          assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate note id ${ev.id}`);
          nIds.add(ev.id);
          if (!m.isBackingOnly && !ev.isCue && !ev.isRest && ev.midi !== null) {
            assert.ok(
              getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
              `${spec.file} B${idx + 1}: MIDI ${ev.midi} not playable`
            );
            for (const hm of ev.harmonyMidis ?? []) {
              assert.ok(
                getFingering(hm, score.instrument, score.instrumentKey, score.notationMode),
                `${spec.file} B${idx + 1}: harmony MIDI ${hm} not playable`
              );
            }
            for (const gm of ev.graceNotes ?? []) {
              assert.ok(
                getFingering(gm, score.instrument, score.instrumentKey, score.notationMode),
                `${spec.file} B${idx + 1}: grace MIDI ${gm} not playable`
              );
            }
          }
        }
      }

      spec.checkFn(score);
    }
  });

  it("enforces valid ties and zero same-pitch slurs across all 13 scores from 999 Roses onward", () => {
    const tieFiles = [
      "999-roses-12sf.fnote.json",
      "the-moon-represents-my-heart-double-ac.fnote.json",
      "qiu-yi-nong-triple-ag.fnote.json",
      "cha-la-head-cha-la-triple-ag.fnote.json",
      "carrying-you-12ac.fnote.json",
      "my-neighbor-totoro-12ac.fnote.json",
      "nv-er-qing-12ac.fnote.json",
      "kaze-ni-naru-12ac.fnote.json",
      "qian-qian-que-ge-double-ac.fnote.json",
      "xiao-hong-chen-triple-ag.fnote.json",
      "always-with-me-sojiro-12ac.fnote.json",
      "tie-xue-dan-xin-12ac.fnote.json",
      "butter-fly-triple-aa.fnote.json",
    ];
    const minTies = {
      "999-roses-12sf.fnote.json": 10,
      "the-moon-represents-my-heart-double-ac.fnote.json": 20,
      "qiu-yi-nong-triple-ag.fnote.json": 35,
      "kaze-ni-naru-12ac.fnote.json": 35,
      "butter-fly-triple-aa.fnote.json": 20,
    };

    for (const file of tieFiles) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", file), "utf8"));
      let ties = 0;
      for (let mi = 0; mi < score.measures.length; mi++) {
        const m = score.measures[mi];
        for (let ni = 0; ni < m.notes.length; ni++) {
          const ev = m.notes[ni];
          const next = ni + 1 < m.notes.length ? m.notes[ni + 1] : score.measures[mi + 1]?.notes?.[0];
          if (ev.tied) {
            ties++;
            assert.ok(
              next && !ev.isRest && !next.isRest && ev.midi === next.midi,
              `${file} B${mi + 1}[${ni}]: dangling tie (midi=${ev.midi}, next=${next?.midi})`
            );
          }
          if (ni + 1 < m.notes.length) {
            const nextInBar = m.notes[ni + 1];
            assert.ok(
              !(ev.slurStart && nextInBar.slurEnd && !ev.isRest && !nextInBar.isRest && ev.midi === nextInBar.midi),
              `${file} B${mi + 1}[${ni}]: same-pitch slur should be a tie or cleared`
            );
          }
        }
      }
      if (minTies[file]) {
        assert.ok(ties >= minTies[file], `${file}: expected >= ${minTies[file]} ties, got ${ties}`);
      }
    }
  });

  it("validates Remembering Yu'er (12-BC) & Snow Flower (Triple AC)", () => {
    const specs = [
      {
        file: "ru-yi-yu-er-qu-12bc.fnote.json",
        instrument: "ocarina-12",
        key: "BC",
        mode: "transposing",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: 1,
        bars: 30,
        checkFn: (score) => {
          assert.equal(score.measures[0].multiRest, 4);
          assert.equal(score.measures[17].multiRest, 4);
          assert.ok(score.measures.some((m) => m.notes.some((ev) => ev.graceNotes?.length)));
          assert.ok(score.measures.some((m) => m.notes.some((ev) => ev.fermata)));
        },
      },
      {
        file: "snow-flower-triple-ac.fnote.json",
        instrument: "ocarina-triple",
        key: "AC",
        mode: "transposing",
        timeSignature: { beats: 4, beatValue: 4 },
        keyFifths: -1,
        bars: 61,
        checkFn: (score) => {
          assert.equal(expandPlaybackOrder(score.measures, 0).length, 96);
          assert.deepEqual(score.measures[17].timeSignature, { beats: 2, beatValue: 4 });
          assert.ok(score.measures.some((m) => m.marker === "segno"));
          assert.ok(score.measures.some((m) => m.jump === "to-coda"));
          assert.ok(score.measures.some((m) => m.jump === "ds-coda"));
          assert.ok(score.measures.some((m) => m.marker === "coda"));
          const ch2Midis = new Set();
          let hasTuplet3 = false;
          for (const m of score.measures) {
            for (const ev of m.notes) {
              if (ev.tuplet === 3) hasTuplet3 = true;
              if (!ev.isRest && ev.midi !== null) {
                const f = getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode);
                if (f?.chamber === 2) ch2Midis.add(ev.midi);
              }
            }
          }
          assert.ok(hasTuplet3, "Snow Flower should include triplet embellishments");
          assert.ok(ch2Midis.has(89) && ch2Midis.has(91) && ch2Midis.has(93));
        },
      },
    ];

    for (const spec of specs) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", spec.file), "utf8"));
      assert.equal(score.instrument, spec.instrument, `${spec.file}: instrument`);
      assert.equal(score.instrumentKey, spec.key, `${spec.file}: instrumentKey`);
      assert.equal(score.notationMode, spec.mode, `${spec.file}: notationMode`);
      assert.deepEqual(score.timeSignature, spec.timeSignature, `${spec.file}: timeSignature`);
      assert.equal(score.keyFifths, spec.keyFifths, `${spec.file}: keyFifths`);
      assert.equal(score.measures.length, spec.bars, `${spec.file}: bar count`);
      assert.ok(score.arranger.includes("FNote Studio"), `${spec.file}: arranger credits FNote Studio`);

      const mIds = new Set();
      const nIds = new Set();
      let activeBeats = spec.timeSignature.beats;
      for (let idx = 0; idx < score.measures.length; idx++) {
        const m = score.measures[idx];
        assert.ok(!mIds.has(m.id), `${spec.file}: duplicate measure id ${m.id}`);
        mIds.add(m.id);
        if (m.timeSignature) activeBeats = m.timeSignature.beats;

        const leadBeats = m.notes.reduce((sum, ev) => sum + getEventBeats(ev), 0);
        assert.ok(
          Math.abs(leadBeats - activeBeats) < 1e-6,
          `${spec.file} B${idx + 1}: expected ${activeBeats} beats, got ${leadBeats}`
        );

        for (let ni = 0; ni < m.notes.length; ni++) {
          const ev = m.notes[ni];
          assert.ok(!nIds.has(ev.id), `${spec.file}: duplicate note id ${ev.id}`);
          nIds.add(ev.id);
          if (!m.isBackingOnly && !ev.isCue && !ev.isRest && ev.midi !== null) {
            assert.ok(
              getFingering(ev.midi, score.instrument, score.instrumentKey, score.notationMode),
              `${spec.file} B${idx + 1}: MIDI ${ev.midi} not playable`
            );
            for (const gm of ev.graceNotes ?? []) {
              assert.ok(
                getFingering(gm, score.instrument, score.instrumentKey, score.notationMode),
                `${spec.file} B${idx + 1}: grace MIDI ${gm} not playable`
              );
            }
          }
          const next = ni + 1 < m.notes.length ? m.notes[ni + 1] : score.measures[idx + 1]?.notes?.[0];
          if (ev.tied) {
            assert.ok(
              next && !ev.isRest && !next.isRest && ev.midi === next.midi,
              `${spec.file} B${idx + 1}[${ni}]: dangling tie`
            );
          }
          if (ni + 1 < m.notes.length) {
            const nextInBar = m.notes[ni + 1];
            assert.ok(
              !(ev.slurStart && nextInBar.slurEnd && !ev.isRest && !nextInBar.isRest && ev.midi === nextInBar.midi),
              `${spec.file} B${idx + 1}[${ni}]: same-pitch slur found`
            );
          }
        }
      }

      spec.checkFn(score);
    }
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

  it("collapses asymmetric multi-bar volta endings (4-bar A + 4-bar E1 + 4-bar A + 3-bar E2)", () => {
    const A1 = [bar("a1", 64), bar("a2", 66), bar("a3", 67), bar("a4", 71)];
    const E1 = [bar("e1_1", 60), bar("e1_2", 64), bar("e1_3", 66), bar("e1_4", 63)];
    const A2 = [bar("a2_1", 64), bar("a2_2", 66), bar("a2_3", 67), bar("a2_4", 71)];
    const E2 = [bar("e2_1", 61), bar("e2_2", 69), bar("e2_3", 64)];
    const src = baseScore([...A1, ...E1, ...A2, ...E2]);

    const col = collapseRepeats(src);
    assert.equal(col.voltaBlocks, 1);
    assert.equal(col.savedBars, 4);
    assert.equal(col.afterBars, 11);
    assert.equal(col.score.measures[0].repeatStart, true);
    for (let k = 4; k < 8; k++) {
      assert.equal(col.score.measures[k].ending, 1);
    }
    assert.equal(col.score.measures[7].repeatEnd, true);
    assert.equal(col.score.measures[8].ending, 2);

    const exp = expandRepeats(col.score);
    assert.equal(exp.afterBars, 15);
    assert.deepEqual(
      exp.score.measures.map((m) => m.notes[0].midi),
      src.measures.map((m) => m.notes[0].midi)
    );
  });

  it("selects optimal DP repeat over an earlier overlapping greedy repeat", () => {
    // Prefix: A(2) + E(2) -> greedy would fold 2 bars? Better: exact 4-bar repeat at 0..7 vs 10-bar repeat starting at 4..23
    const p = [60, 62, 64, 65];
    const q = [67, 69, 71, 72, 74, 76];
    // 0..3 == 4..7 (saves 4), AND 4..13 == 14..23 (saves 10)
    const seq = [...p, ...p, ...q, ...p, ...q];
    const src = baseScore(seq.map((midi, i) => bar(`b${i}`, midi)));
    const col = collapseRepeats(src);
    assert.equal(col.savedBars, 10);
    assert.equal(col.afterBars, seq.length - 10);
    assert.deepEqual(
      expandRepeats(col.score).score.measures.map((m) => m.notes[0].midi),
      seq
    );
  });

  it("collapses non-adjacent section repeats with D.S. al Coda losslessly", () => {
    const intro = [55, 57];
    const chorus = [60, 62, 64, 65, 67, 69, 71, 72];
    const bridge = [74, 75, 76, 77, 78, 79, 80, 81, 82, 83];
    const coda = [84, 86, 88];
    const seq = [...intro, ...chorus, ...bridge, ...chorus, ...coda];
    const src = baseScore(seq.map((midi, i) => bar(`m${i}`, midi)));

    const col = collapseRepeats(src);
    assert.equal(col.dsBlocks, 1);
    assert.equal(col.savedBars, 8);
    assert.ok(col.score.measures.some((m) => m.marker === "segno"));
    assert.ok(col.score.measures.some((m) => m.jump === "to-coda"));
    assert.ok(col.score.measures.some((m) => m.jump === "ds-coda"));
    assert.ok(col.score.measures.some((m) => m.marker === "coda"));

    const exp = expandRepeats(col.score);
    assert.equal(exp.afterBars, seq.length);
    assert.deepEqual(
      exp.score.measures.map((m) => m.notes[0].midi),
      seq
    );
  });

  it("treats empty backingNotes array identically to undefined", () => {
    const src = baseScore([
      bar("a1", 60, { backingNotes: [] }),
      bar("a2", 62),
      bar("b1", 60),
      bar("b2", 62, { backingNotes: [] }),
    ]);
    const col = collapseRepeats(src);
    assert.equal(col.savedBars, 2);
    assert.equal(col.afterBars, 2);
  });

  it("collapses real songbook scores losslessly", () => {
    const checks = [
      { file: "carrying-you.fnote.json", minSaved: 20 },
      { file: "always-with-me.fnote.json", minSaved: 15 },
      { file: "da-yu-big-fish.fnote.json", minSaved: 15 },
      { file: "than-thoai.fnote.json", minSaved: 16 },
    ];
    for (const { file, minSaved } of checks) {
      const score = JSON.parse(fs.readFileSync(path.resolve("scores", file), "utf8"));
      const origMidis = score.measures.map((m) => m.notes.map((n) => (n.isRest ? null : n.midi)));
      const col = collapseRepeats(score);
      assert.ok(
        col.savedBars >= minSaved,
        `${file}: expected savedBars >= ${minSaved}, got ${col.savedBars}`
      );
      const exp = expandRepeats(col.score);
      assert.equal(exp.afterBars, score.measures.length, `${file}: expanded bar count mismatch`);
      assert.deepEqual(
        exp.score.measures.map((m) => m.notes.map((n) => (n.isRest ? null : n.midi))),
        origMidis,
        `${file}: expanded lead MIDI mismatch`
      );
    }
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

    // Ocarina SF (Soprano F, +5), Double AC transposing, and Triple AG concert
    assert.ok(getFingering(72, "ocarina-12", "SF", "transposing"));
    assert.ok(getFingering(88, "ocarina-12", "SF", "transposing"));
    assert.equal(getPlayableRange("ocarina-12", "SF", "transposing").minMidi, 69);

    assert.equal(getFingering(81, "ocarina-double", "AC", "transposing")?.chamber, 1);
    assert.equal(getFingering(89, "ocarina-double", "AC", "transposing")?.chamber, 2);
    assert.equal(getFingering(93, "ocarina-double", "AC", "transposing")?.chamber, 2);

    assert.equal(getFingering(64, "ocarina-triple", "AG", "concert")?.chamber, 1);
    assert.equal(getFingering(88, "ocarina-triple", "AG", "concert")?.chamber, 2);
    assert.equal(getFingering(93, "ocarina-triple", "AG", "concert")?.chamber, 3);
    assert.equal(getFingering(98, "ocarina-triple", "AG", "concert")?.chamber, 3);
    assert.equal(getPlayableRange("ocarina-triple", "AG", "concert").minMidi, 64);
    assert.equal(getPlayableRange("ocarina-triple", "AG", "concert").maxMidi, 98);

    // Ocarina AA (Alto A, -3)
    assert.equal(getFingering(66, "ocarina-triple", "AA", "concert")?.chamber, 1);
    assert.equal(getFingering(88, "ocarina-triple", "AA", "concert")?.chamber, 2);
    assert.equal(getFingering(98, "ocarina-triple", "AA", "concert")?.chamber, 3);
    assert.equal(getPlayableRange("ocarina-triple", "AA", "concert").minMidi, 66);
    assert.equal(getPlayableRange("ocarina-triple", "AA", "concert").maxMidi, 100);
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

describe("practiceDrills.ts", () => {
  const sampleReport = (overrides = {}) => ({
    mode: "lead",
    scoreTitle: "Carrying You",
    scoreSnapshot: baseScore([]),
    startMeasureIndex: 0,
    instrumentLabel: "12-Hole Ocarina",
    tempoBpm: 92,
    practiceSpeed: 1,
    durationSec: 12,
    barsCovered: 2,
    totalBars: 20,
    overallScore: 68,
    grade: "C",
    pitchScore: 65,
    timingScore: 78,
    steadinessScore: 66,
    completionRate: 80,
    avgCentsBias: 22,
    avgTimingOffsetMs: 10,
    estimatedLatencyMs: 0,
    perfectCount: 2,
    goodCount: 1,
    issueCount: 3,
    missedCount: 1,
    totalEvaluatedNotes: 7,
    measures: [
      {
        measureId: "m10",
        barNumber: 10,
        score: 58,
        status: "needs-work",
        notes: [
          {
            noteId: "n1",
            measureId: "m10",
            barNumber: 10,
            label: "F#5",
            expectedMidi: 78,
            detectedMidi: 77,
            detectedLabel: "F5",
            pitchErrorCents: -100,
            stabilityCents: 30,
            onsetOffsetMs: 20,
            status: "wrong-note",
            score: 30,
          },
          {
            noteId: "n2",
            measureId: "m10",
            barNumber: 10,
            label: "F#5",
            expectedMidi: 78,
            detectedMidi: 78,
            detectedLabel: "F#5",
            pitchErrorCents: 2,
            stabilityCents: 8,
            onsetOffsetMs: 0,
            status: "perfect",
            score: 100,
          },
          {
            noteId: "n3",
            measureId: "m10",
            barNumber: 10,
            label: "B4",
            expectedMidi: 71,
            detectedMidi: null,
            detectedLabel: null,
            pitchErrorCents: null,
            stabilityCents: null,
            onsetOffsetMs: null,
            status: "missed",
            score: 0,
          },
        ],
      },
      {
        measureId: "m11",
        barNumber: 11,
        score: 79,
        status: "ok",
        notes: [
          {
            noteId: "n4",
            measureId: "m11",
            barNumber: 11,
            label: "C#5",
            expectedMidi: 73,
            detectedMidi: 73,
            detectedLabel: "C#5",
            pitchErrorCents: 26,
            stabilityCents: 24,
            onsetOffsetMs: 12,
            status: "sharp",
            score: 70,
          },
        ],
      },
    ],
    tips: [],
    take: null,
    createdAt: "12:00",
    ...overrides,
  });

  it("merges report weak notes, skips guitar/low-pickup takes, and graduates after 3 clean hits", () => {
    const rep = sampleReport();
    const afterTake = mergeReportIntoWeakNotes({}, rep);
    assert.ok(afterTake[78]); // wrong-note (+2) then perfect (streak=1)
    assert.equal(afterTake[78].streakCleared, 1);
    assert.equal(afterTake[71].misses, 2); // missed (+2)
    assert.equal(afterTake[73].misses, 1); // sharp (+1)
    assert.deepEqual(getSortedWeakMidis(afterTake), [78, 71, 73]);

    // Guitar mode and low pickup (<25%) must be ignored
    assert.deepEqual(mergeReportIntoWeakNotes({}, sampleReport({ mode: "guitar" })), {});
    assert.deepEqual(mergeReportIntoWeakNotes({}, sampleReport({ completionRate: 18 })), {});

    // 2 more clean hits graduate midi 78
    let state = recordTrainerHit(afterTake, 78, true);
    assert.equal(state[78].streakCleared, 2);
    state = recordTrainerHit(state, 78, true);
    assert.equal(state[78], undefined);

    // Miss resets streak and adds to weak notes
    state = recordTrainerHit(state, 73, true);
    assert.equal(state[73].streakCleared, 1);
    state = recordTrainerHit(state, 73, false);
    assert.equal(state[73].streakCleared, 0);
    assert.equal(state[73].misses, 2);
  });

  it("builds weak-note, measure fingering, and per-tip drill prescriptions", () => {
    const rep = sampleReport();
    const weak = buildWeakNotePrescription(rep);
    assert.ok(weak);
    assert.equal(weak.kind, "long-tone"); // steadinessScore 66 & avgCentsBias 22
    assert.deepEqual(weak.midis, [71, 78, 73]);
    assert.equal(weak.focusBar, 10);

    const steadyRep = sampleReport({ steadinessScore: 88, avgCentsBias: 4 });
    assert.equal(buildWeakNotePrescription(steadyRep).kind, "fingering");

    const barRx = buildMeasureFingeringPrescription(rep, "m10");
    assert.ok(barRx);
    assert.equal(barRx.kind, "fingering");
    assert.deepEqual(barRx.midis, [78, 71]); // consecutive 78 collapsed

    const focusTipRx = buildTipPrescription(rep, {
      kind: "focus",
      title: "Priority drill",
      detail: "Bar 10",
      focusBar: 10,
      focusMeasureId: "m10",
    });
    assert.equal(focusTipRx.kind, "fingering");
    assert.equal(focusTipRx.focusBar, 10);

    const pitchTipRx = buildTipPrescription(rep, {
      kind: "pitch",
      title: "Sharp",
      detail: "Relax breath",
    });
    assert.equal(pitchTipRx.kind, "long-tone");
    assert.ok(pitchTipRx.midis.includes(78));
    assert.ok(pitchTipRx.midis.includes(73));

    const breathTipRx = buildTipPrescription(rep, {
      kind: "breath",
      title: "Steadiness",
      detail: "Hold long tones",
    });
    assert.equal(breathTipRx.kind, "long-tone");
    assert.ok(breathTipRx.midis.includes(78));

    assert.equal(
      buildTipPrescription(rep, { kind: "strength", title: "Great", detail: "Nice" }),
      null
    );
    assert.equal(
      buildTipPrescription(rep, { kind: "rhythm", title: "Behind", detail: "Slow down" }),
      null
    );
    assert.equal(buildWeakNotePrescription(sampleReport({ mode: "guitar" })), null);
  });
});

describe("libraryBackend.mjs", () => {
  const makeScoreJson = (id, title) =>
    JSON.stringify({
      version: 1,
      id,
      title,
      subtitle: "",
      composer: "",
      arranger: "FNote Studio",
      instrument: "ocarina-12",
      instrumentKey: "AC",
      tempo: 100,
      timeSignature: { beats: 4, beatValue: 4 },
      keyFifths: 0,
      measures: [
        {
          id: `${id}-m1`,
          notes: [{ id: `${id}-n1`, midi: 72, isRest: false, duration: "whole" }],
        },
      ],
    });

  async function callMiddleware(mw, method, url, { body, token } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const req = { method, url, headers, body };
    let statusCode = 200;
    const resHeaders = {};
    let rawOut = "";
    const res = {
      set statusCode(v) { statusCode = v; },
      get statusCode() { return statusCode; },
      setHeader(k, v) { resHeaders[String(k).toLowerCase()] = v; },
      end(chunk = "") { rawOut += String(chunk); },
    };
    await mw(req, res, () => {
      statusCode = 404;
      rawOut = JSON.stringify({ error: "next" });
    });
    return {
      status: statusCode,
      headers: resHeaders,
      json: rawOut ? JSON.parse(rawOut) : null,
    };
  }

  it("handles local-disk batch uploads with partial validation errors and no-store headers", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fnote-lib-local-"));
    try {
      const mw = createLibraryMiddleware({
        rootDir: tmpDir,
        sharedLibraryDir: path.join(tmpDir, "shared"),
        enableLocalLibraryApi: false,
      });

      const login = await callMiddleware(mw, "POST", "/api/admin/login", {
        body: { password: "fnote-admin" },
      });
      assert.equal(login.status, 200);
      assert.equal(login.headers["cache-control"], "no-store");
      const token = login.json.token;

      const batch = [
        { fileName: "song-1.fnote.json", content: makeScoreJson("s1", "Song 1") },
        { fileName: "song-2.fnote.json", content: makeScoreJson("s2", "Song 2") },
        { fileName: "song-3.fnote.json", content: makeScoreJson("s3", "Song 3") },
        { fileName: "song-4.fnote.json", content: makeScoreJson("s4", "Song 4") },
        { fileName: "song-5.fnote.json", content: makeScoreJson("s5", "Song 5") },
        { fileName: "bad.fnote.json", content: "{not json" },
      ];
      const up = await callMiddleware(mw, "POST", "/api/admin/upload", {
        token,
        body: { files: batch },
      });
      assert.equal(up.status, 200);
      assert.equal(up.headers["cache-control"], "no-store");
      assert.equal(up.json.items.length, 5);
      assert.equal(up.json.errors.length, 1);
      assert.equal(up.json.errors[0].fileName, "bad.fnote.json");

      const list = await callMiddleware(mw, "GET", "/api/shared-library/list");
      assert.equal(list.status, 200);
      assert.equal(list.headers["cache-control"], "no-store");
      const names = list.json.items.map((x) => x.fileName);
      for (let i = 1; i <= 5; i++) {
        assert.ok(names.includes(`song-${i}.fnote.json`), `missing song-${i}.fnote.json`);
      }

      // Backward-compatible single-file upload
      const single = await callMiddleware(mw, "POST", "/api/admin/upload", {
        token,
        body: { fileName: "single.fnote.json", content: makeScoreJson("single", "Single") },
      });
      assert.equal(single.status, 200);
      assert.equal(single.json.item.fileName, "single.fnote.json");
      assert.ok(single.json.catalog.some((x) => x.fileName === "single.fnote.json"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves all sheets on Vercel Blob under stale CDN caching, concurrency & rebuild-catalog", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fnote-lib-blob-"));
    const realFetch = globalThis.fetch;
    try {
      const blobs = new Map(); // pathname -> { pathname, url, size, uploadedAt, content }
      const cdnCache = new Map(); // url (without query) -> first-ever written content (simulates stale CDN!)
      let tick = Date.now();

      const mockBlobSdk = {
        async put(pathname, content) {
          tick += 10;
          const url = `https://blob.test/${pathname}`;
          const buf = Buffer.from(String(content), "utf-8");
          blobs.set(pathname, {
            pathname,
            url,
            size: buf.length,
            uploadedAt: new Date(tick).toISOString(),
            content: String(content),
          });
          // Simulate stale edge CDN caching on overwritten URLs!
          if (!cdnCache.has(url)) {
            cdnCache.set(url, String(content));
          }
          return { pathname, url };
        },
        async list({ prefix = "" } = {}) {
          const matched = Array.from(blobs.values())
            .filter((b) => b.pathname.startsWith(prefix))
            .map(({ content: _omit, ...meta }) => meta);
          return { blobs: matched, hasMore: false };
        },
        async del(urls) {
          const arr = Array.isArray(urls) ? urls : [urls];
          for (const u of arr) {
            for (const [k, v] of blobs.entries()) {
              if (v.url === u) blobs.delete(k);
            }
          }
        },
      };

      globalThis.fetch = async (urlStr) => {
        const cleanUrl = String(urlStr).split("?")[0];
        if (cleanUrl.startsWith("https://blob.test/")) {
          const text = cdnCache.get(cleanUrl);
          if (text === undefined) return new Response("Not Found", { status: 404 });
          return new Response(text, { status: 200 });
        }
        return realFetch(urlStr);
      };

      const mw = createLibraryMiddleware({
        rootDir: tmpDir,
        sharedLibraryDir: path.join(tmpDir, "empty-shared"),
        enableLocalLibraryApi: false,
        blobSdk: mockBlobSdk,
      });

      const login = await callMiddleware(mw, "POST", "/api/admin/login", {
        body: { password: "fnote-admin" },
      });
      const token = login.json.token;

      // Upload 2 sequentially, 2 concurrently, and 3 in one batch = 7 sheets total
      await callMiddleware(mw, "POST", "/api/admin/upload", {
        token,
        body: { fileName: "seq-1.fnote.json", content: makeScoreJson("seq1", "Seq 1") },
      });
      await callMiddleware(mw, "POST", "/api/admin/upload", {
        token,
        body: { fileName: "seq-2.fnote.json", content: makeScoreJson("seq2", "Seq 2") },
      });
      await Promise.all([
        callMiddleware(mw, "POST", "/api/admin/upload", {
          token,
          body: { fileName: "par-1.fnote.json", content: makeScoreJson("par1", "Par 1") },
        }),
        callMiddleware(mw, "POST", "/api/admin/upload", {
          token,
          body: { fileName: "par-2.fnote.json", content: makeScoreJson("par2", "Par 2") },
        }),
      ]);
      const batchRes = await callMiddleware(mw, "POST", "/api/admin/upload", {
        token,
        body: {
          files: [
            { fileName: "bat-1.fnote.json", content: makeScoreJson("bat1", "Bat 1") },
            { fileName: "bat-2.fnote.json", content: makeScoreJson("bat2", "Bat 2") },
            { fileName: "bat-3.fnote.json", content: makeScoreJson("bat3", "Bat 3") },
          ],
        },
      });
      assert.equal(batchRes.status, 200);
      assert.equal(batchRes.json.items.length, 3);
      assert.equal(batchRes.json.errors.length, 0);

      const list1 = await callMiddleware(mw, "GET", "/api/shared-library/list");
      const names1 = new Set(list1.json.items.map((x) => x.fileName));
      for (const expected of [
        "seq-1.fnote.json",
        "seq-2.fnote.json",
        "par-1.fnote.json",
        "par-2.fnote.json",
        "bat-1.fnote.json",
        "bat-2.fnote.json",
        "bat-3.fnote.json",
      ]) {
        assert.ok(names1.has(expected), `missing ${expected} in catalog`);
      }

      // Add an orphaned sheet blob directly (outside catalog) and verify rebuild-catalog recovers it
      await mockBlobSdk.put("fnote-sheets/orphan.fnote.json", makeScoreJson("orphan", "Orphan"));
      const rebuilt = await callMiddleware(mw, "POST", "/api/admin/rebuild-catalog", { token });
      assert.equal(rebuilt.status, 200);
      assert.equal(rebuilt.json.rebuilt, true);
      assert.ok(rebuilt.json.items.some((x) => x.fileName === "orphan.fnote.json"));
      assert.equal(rebuilt.json.items.length, 8);
    } finally {
      globalThis.fetch = realFetch;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
