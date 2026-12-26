import { NoteEvent, ScoreDocument } from "../types/music";
import { createId } from "./theory";

function n(
  midi: number,
  duration: NoteEvent["duration"] = "quarter",
  opts: Partial<NoteEvent> = {}
): NoteEvent {
  return {
    id: createId(),
    midi,
    isRest: false,
    duration,
    ...opts,
  };
}

function r(duration: NoteEvent["duration"] = "quarter", dotted?: boolean): NoteEvent {
  return {
    id: createId(),
    midi: null,
    isRest: true,
    duration,
    dotted,
  };
}

export interface PresetSong {
  id: string;
  name: string;
  badge: string;
  create: () => ScoreDocument;
}

export const PRESET_SONGS: PresetSong[] = [
  {
    id: "meadow-lullaby",
    name: "Meadow Lullaby (12-Hole AC)",
    badge: "12-Hole",
    create: () => ({
      version: 1,
      id: createId(),
      title: "Meadow Lullaby",
      subtitle: "Original Study for 12-Hole Ocarina",
      composer: "Traditional Style",
      arranger: "FNote Studio",
      instrument: "ocarina-12",
      instrumentKey: "AC",
      tempo: 96,
      timeSignature: { beats: 3, beatValue: 4 },
      keyFifths: 0,
      showNoteNames: true,
      showFingeringTabs: true,
      showLyrics: true,
      showStaff: true,
      showChords: true,
      measuresPerRow: 4,
      backing: {
        instrument: "piano",
        style: "arpeggio",
        volume: 0.6,
        leadVolume: 0.85,
        muteLead: false,
        muteBacking: false,
      },
      measures: [
        {
          id: createId(),
          sectionLabel: "A",
          chord: "C",
          notes: [
            n(76, "half", { lyric: "Soft" }),
            n(79, "quarter", { lyric: "the" }),
          ],
        },
        {
          id: createId(),
          chord: "F",
          notes: [
            n(81, "half", { lyric: "wind" }),
            n(79, "quarter", { lyric: "goes" }),
          ],
        },
        {
          id: createId(),
          chord: "Am",
          notes: [
            n(76, "quarter", { lyric: "o-" }),
            n(74, "quarter", { lyric: "ver" }),
            n(72, "quarter", { lyric: "the" }),
          ],
        },
        {
          id: createId(),
          chord: "G",
          notes: [n(74, "half", { dotted: true, lyric: "hill," })],
        },
        {
          id: createId(),
          chord: "C",
          notes: [
            n(76, "half", { lyric: "clear" }),
            n(79, "quarter", { lyric: "and" }),
          ],
        },
        {
          id: createId(),
          chord: "F",
          notes: [
            n(84, "half", { lyric: "bright" }),
            n(83, "quarter", { lyric: "the" }),
          ],
        },
        {
          id: createId(),
          chord: "G",
          notes: [
            n(81, "quarter", { lyric: "eve-" }),
            n(79, "quarter", { lyric: "ning" }),
            n(76, "quarter", { lyric: "is" }),
          ],
        },
        {
          id: createId(),
          chord: "C",
          notes: [n(72, "half", { dotted: true, lyric: "still." })],
        },
      ],
    }),
  },
  {
    id: "trong-com-sao-truc",
    name: "Trống Cơm (Sáo Trúc C5)",
    badge: "Sáo Trúc",
    create: () => ({
      version: 1,
      id: createId(),
      title: "Trống Cơm",
      subtitle: "Dân Ca Quan Họ Bắc Ninh — Sáo Trúc 6 Lỗ (C5)",
      composer: "Vietnamese Folk",
      arranger: "FNote Studio",
      instrument: "sao-truc-6",
      instrumentKey: "SaoC",
      tempo: 104,
      timeSignature: { beats: 4, beatValue: 4 },
      keyFifths: 0,
      showNoteNames: true,
      showFingeringTabs: true,
      showLyrics: true,
      showStaff: true,
      showChords: true,
      measuresPerRow: 4,
      backing: {
        instrument: "guzheng",
        style: "arpeggio",
        volume: 0.62,
        leadVolume: 0.88,
        muteLead: false,
        muteBacking: false,
      },
      measures: [
        {
          id: createId(),
          sectionLabel: "A",
          chord: "C",
          notes: [
            n(79, "quarter", { lyric: "Tình" }),
            n(81, "eighth", { lyric: "bằng" }),
            n(79, "eighth", { lyric: "có" }),
            n(76, "quarter", { lyric: "cái" }),
            n(74, "quarter", { lyric: "trống" }),
          ],
        },
        {
          id: createId(),
          chord: "G",
          notes: [
            n(79, "half", { lyric: "cơm," }),
            n(84, "quarter", { lyric: "khen" }),
            n(81, "quarter", { lyric: "ai" }),
          ],
        },
        {
          id: createId(),
          chord: "Am F",
          notes: [
            n(79, "quarter", { lyric: "khéo" }),
            n(76, "quarter", { lyric: "vỗ" }),
            n(74, "quarter", { lyric: "ấy" }),
            n(72, "quarter", { lyric: "bông" }),
          ],
        },
        {
          id: createId(),
          chord: "C",
          notes: [
            n(74, "half", { lyric: "mà" }),
            n(79, "half", { lyric: "nên" }),
          ],
        },
        {
          id: createId(),
          chord: "F C",
          notes: [
            n(81, "quarter", { lyric: "bông," }),
            n(84, "quarter", { lyric: "ấy" }),
            n(86, "quarter", { lyric: "bông" }),
            n(84, "quarter", { lyric: "mà" }),
          ],
        },
        {
          id: createId(),
          chord: "G",
          notes: [
            n(81, "half", { lyric: "nên" }),
            n(79, "half", { lyric: "bông." }),
          ],
        },
        {
          id: createId(),
          chord: "Am G",
          notes: [
            n(76, "quarter", { lyric: "Một" }),
            n(79, "quarter", { lyric: "đàn" }),
            n(81, "quarter", { lyric: "con" }),
            n(79, "quarter", { lyric: "ít" }),
          ],
        },
        {
          id: createId(),
          chord: "C",
          notes: [n(72, "whole", { lyric: "lội." })],
        },
      ],
    }),
  },
  {
    id: "irish-whistle-air",
    name: "Green Glen Air (Tin Whistle D)",
    badge: "Tin Whistle",
    create: () => ({
      version: 1,
      id: createId(),
      title: "Green Glen Air",
      subtitle: "Irish Session Melody in D Major",
      composer: "Celtic Air",
      arranger: "FNote Studio",
      instrument: "tin-whistle",
      instrumentKey: "D",
      tempo: 112,
      timeSignature: { beats: 4, beatValue: 4 },
      keyFifths: 2,
      showNoteNames: true,
      showFingeringTabs: true,
      showLyrics: true,
      showStaff: true,
      showChords: true,
      measuresPerRow: 4,
      backing: {
        instrument: "guitar",
        style: "strum",
        volume: 0.62,
        leadVolume: 0.85,
        muteLead: false,
        muteBacking: false,
      },
      measures: [
        {
          id: createId(),
          sectionLabel: "Part 1",
          chord: "D",
          notes: [
            n(74, "quarter", { lyric: "Down" }),
            n(78, "quarter", { lyric: "by" }),
            n(81, "quarter", { lyric: "the" }),
            n(83, "quarter", { lyric: "green" }),
          ],
        },
        {
          id: createId(),
          chord: "G",
          notes: [
            n(86, "half", { lyric: "glen" }),
            n(83, "quarter", { lyric: "where" }),
            n(81, "quarter", { lyric: "the" }),
          ],
        },
        {
          id: createId(),
          chord: "Em A",
          notes: [
            n(79, "quarter", { lyric: "wa-" }),
            n(78, "quarter", { lyric: "ters" }),
            n(76, "quarter", { lyric: "run" }),
            n(78, "quarter", { lyric: "so" }),
          ],
        },
        {
          id: createId(),
          chord: "A",
          notes: [
            n(81, "half", { dotted: true, lyric: "clear," }),
            r("quarter"),
          ],
        },
        {
          id: createId(),
          chord: "D",
          notes: [
            n(86, "quarter", { lyric: "high" }),
            n(88, "quarter", { lyric: "sings" }),
            n(90, "quarter", { lyric: "the" }),
            n(88, "quarter", { lyric: "lark" }),
          ],
        },
        {
          id: createId(),
          chord: "Bm",
          notes: [
            n(86, "half", { lyric: "in" }),
            n(83, "quarter", { lyric: "the" }),
            n(81, "quarter", { lyric: "morn-" }),
          ],
        },
        {
          id: createId(),
          chord: "G A",
          notes: [
            n(79, "quarter", { lyric: "ing" }),
            n(78, "quarter", { lyric: "air" }),
            n(76, "quarter", { lyric: "so" }),
            n(73 + 12, "quarter", { lyric: "bright" }),
          ],
        },
        {
          id: createId(),
          chord: "D",
          notes: [n(86, "whole", { lyric: "here." })],
        },
      ],
    }),
  },
  {
    id: "double-sky-flight",
    name: "Sky Flight (Double Ocarina)",
    badge: "Multi-Chamber",
    create: () => ({
      version: 1,
      id: createId(),
      title: "Sky Flight",
      subtitle: "Two-Chamber Ocarina Showcase",
      composer: "FNote Etude",
      arranger: "FNote Studio",
      instrument: "ocarina-double",
      instrumentKey: "AC",
      tempo: 108,
      timeSignature: { beats: 4, beatValue: 4 },
      keyFifths: 0,
      showNoteNames: true,
      showFingeringTabs: true,
      showLyrics: false,
      showStaff: true,
      measuresPerRow: 4,
      measures: [
        {
          id: createId(),
          sectionLabel: "Ch. 1",
          notes: [n(72, "quarter"), n(76, "quarter"), n(79, "quarter"), n(84, "quarter")],
        },
        {
          id: createId(),
          notes: [n(86, "quarter"), n(88, "quarter"), n(89, "half")],
        },
        {
          id: createId(),
          sectionLabel: "Ch. 2",
          notes: [n(91, "quarter"), n(93, "quarter"), n(95, "quarter"), n(96, "quarter")],
        },
        {
          id: createId(),
          notes: [n(93, "half"), n(91, "half")],
        },
      ],
    }),
  },
  {
    id: "pendant-folk",
    name: "Cottage Tune (6-Hole Pendant)",
    badge: "6-Hole",
    create: () => ({
      version: 1,
      id: createId(),
      title: "Cottage Tune",
      subtitle: "Simple Folk Melody for 6-Hole Pendant",
      composer: "Traditional Style",
      arranger: "FNote Studio",
      instrument: "ocarina-6",
      instrumentKey: "AC",
      tempo: 100,
      timeSignature: { beats: 4, beatValue: 4 },
      keyFifths: 0,
      showNoteNames: true,
      showFingeringTabs: true,
      showLyrics: true,
      showStaff: true,
      measuresPerRow: 4,
      measures: [
        {
          id: createId(),
          notes: [
            n(72, "quarter", { lyric: "Ring" }),
            n(74, "quarter", { lyric: "out" }),
            n(76, "quarter", { lyric: "the" }),
            n(79, "quarter", { lyric: "bells" }),
          ],
        },
        {
          id: createId(),
          notes: [
            n(81, "half", { lyric: "at" }),
            n(79, "half", { lyric: "noon," }),
          ],
        },
        {
          id: createId(),
          notes: [
            n(84, "quarter", { lyric: "dance" }),
            n(83, "quarter", { lyric: "to" }),
            n(81, "quarter", { lyric: "a" }),
            n(79, "quarter", { lyric: "mer-" }),
          ],
        },
        {
          id: createId(),
          notes: [
            n(76, "half", { lyric: "ry" }),
            n(72, "half", { lyric: "tune." }),
          ],
        },
      ],
    }),
  },
  {
    id: "blank",
    name: "Blank Score (12-Hole AC)",
    badge: "New",
    create: () => ({
      version: 1,
      id: createId(),
      title: "Untitled Melody",
      subtitle: "",
      composer: "",
      arranger: "",
      instrument: "ocarina-12",
      instrumentKey: "AC",
      tempo: 100,
      timeSignature: { beats: 4, beatValue: 4 },
      keyFifths: 0,
      showNoteNames: true,
      showFingeringTabs: true,
      showLyrics: true,
      showStaff: true,
      measuresPerRow: 4,
      measures: [
        { id: createId(), notes: [] },
        { id: createId(), notes: [] },
        { id: createId(), notes: [] },
        { id: createId(), notes: [] },
      ],
    }),
  },
];
