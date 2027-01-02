import React, { useEffect, useRef, useState } from "react";
import { ClefType, Measure, NoteEvent, ScoreDocument } from "../types/music";
import {
  diatonicStepToStaffPos,
  estimateMeasureMinWidthPx,
  estimateNoteSlotPx,
  estimateTextWidthPx,
  getDisplayedAccidental,
  getEventBeats,
  getKeySignatureInfo,
  getMaxBarsPerRow,
  getMeasureCapacityBeats,
  getStaffPosition,
  packMeasuresIntoRows,
  spellMidiNote,
} from "../music/theory";
import { getGuitarStringFret, INSTRUMENT_KEYS, INSTRUMENTS } from "../music/fingerings";
import { parseMeasureChords } from "../music/chords";
import { applyCapoToChord, getUniqueScoreChords } from "../music/guitarChords";
import {
  formatSolfegeLabel,
  getJianpuDurationDecor,
  midiToJianpu,
  resolveNoteLabelMode,
} from "../music/jianpu";
import { FingeringDiagram } from "./FingeringDiagram";
import { GuitarChordDiagram } from "./GuitarChordDiagram";

export interface SelectionState {
  measureId: string | null;
  noteId: string | null;
  track: "lead" | "backing";
}

interface SheetCanvasProps {
  score: ScoreDocument;
  selection: SelectionState;
  playingNoteId: string | null;
  playingBackingNoteId?: string | null;
  followPlayback?: boolean;
  loopRange?: { startIdx: number; endIdx: number } | null;
  readOnly?: boolean;
  zoom: number;
  svgRef?: React.RefObject<SVGSVGElement>;
  onSelectNote: (measureId: string, noteId: string, track: "lead" | "backing") => void;
  onSelectMeasure: (measureId: string, track: "lead" | "backing") => void;
  onStaffClickInsert: (
    measureId: string,
    midi: number,
    track: "lead" | "backing",
    insertIndex?: number
  ) => void;
  onDeleteMeasure?: (measureId: string) => void;
}

const DESKTOP_SHEET_W = 960;
const DESKTOP_MARGIN_X = 50;
const LINE_GAP = 10;
const HALF_SPACE = LINE_GAP / 2;

const DIATONIC_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const DIATONIC_LETTERS = ["C", "D", "E", "F", "G", "A", "B"];

function staffPosToMidi(
  staffPos: number,
  keyFifths: number,
  clef: ClefType = "treble"
): number {
  const diatonicStep =
    clef === "bass"
      ? staffPos - 10
      : clef === "alto"
      ? staffPos - 4
      : clef === "tenor"
      ? staffPos - 6
      : staffPos + 2;
  const octaveOffset = Math.floor(diatonicStep / 7);
  const letterIdx = ((diatonicStep % 7) + 7) % 7;
  const octave = 4 + octaveOffset;
  let midi = (octave + 1) * 12 + DIATONIC_SEMITONES[letterIdx];

  const letter = DIATONIC_LETTERS[letterIdx];
  const keyInfo = getKeySignatureInfo(keyFifths);
  const acc = keyInfo.accidentals.find((a) => a.letter === letter);
  if (acc?.type === "sharp") midi += 1;
  if (acc?.type === "flat") midi -= 1;

  return Math.max(36, Math.min(103, midi));
}

function keyAccOctaveForClef(
  acc: { letter: string; octave: number; type: "sharp" | "flat" },
  clef: ClefType
): number {
  if (clef === "bass") return acc.octave - 2;
  if (clef === "alto") return acc.octave - 1;
  if (clef === "tenor") {
    if (acc.type === "sharp" && (acc.letter === "F" || acc.letter === "G")) {
      return acc.octave - 2;
    }
    return acc.octave - 1;
  }
  return acc.octave;
}

function ClefGlyph({ clef, x, y }: { clef: ClefType; x: number; y: number }) {
  if (clef === "bass") {
    return (
      <text
        x={x}
        y={y + 34}
        fontSize={44}
        fontFamily="'Bravura', 'Segoe UI Symbol', 'Apple Symbols', 'Times New Roman', serif"
        fill="#1c1714"
        style={{ userSelect: "none" }}
      >
        𝄢
      </text>
    );
  }
  if (clef === "alto" || clef === "tenor") {
    const shiftY = clef === "tenor" ? -10 : 0;
    return (
      <text
        x={x + 1}
        y={y + 36 + shiftY}
        fontSize={44}
        fontFamily="'Bravura', 'Segoe UI Symbol', 'Apple Symbols', 'Times New Roman', serif"
        fill="#1c1714"
        style={{ userSelect: "none" }}
      >
        𝄡
      </text>
    );
  }
  return (
    <text
      x={x}
      y={y + 39}
      fontSize={56}
      fontFamily="'Bravura', 'Segoe UI Symbol', 'Apple Symbols', 'Times New Roman', serif"
      fill="#1c1714"
      style={{ userSelect: "none" }}
    >
      𝄞
    </text>
  );
}

function AccidentalGlyph({
  type,
  x,
  y,
  color = "#1c1714",
  size = 16,
}: {
  type: "#" | "b" | "n";
  x: number;
  y: number;
  color?: string;
  size?: number;
}) {
  const glyph = type === "#" ? "♯" : type === "b" ? "♭" : "♮";
  return (
    <text
      x={x}
      y={y + 5}
      fontSize={size}
      fontWeight={600}
      fontFamily="'Segoe UI Symbol', 'Times New Roman', serif"
      fill={color}
      textAnchor="middle"
      style={{ userSelect: "none" }}
    >
      {glyph}
    </text>
  );
}

function RestGlyph({
  duration,
  dotted,
  doubleDotted,
  x,
  staffTopY,
  color,
}: {
  duration: NoteEvent["duration"];
  dotted?: boolean;
  doubleDotted?: boolean;
  x: number;
  staffTopY: number;
  color: string;
}) {
  const midY = staffTopY + LINE_GAP * 2;
  return (
    <g>
      {duration === "whole" && (
        <rect x={x - 6.5} y={staffTopY + LINE_GAP} width={13} height={5} rx={0.8} fill={color} />
      )}
      {duration === "half" && (
        <rect x={x - 6.5} y={staffTopY + LINE_GAP * 2 - 5} width={13} height={5} rx={0.8} fill={color} />
      )}
      {duration === "quarter" && (
        <path
          d={`M ${x - 2} ${midY - 12} L ${x + 4} ${midY - 4} L ${x - 3} ${midY + 2} L ${x + 3} ${midY + 9} C ${x - 2} ${midY + 8}, ${x - 4} ${midY + 12}, ${x + 1} ${midY + 15}`}
          fill="none"
          stroke={color}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {duration === "eighth" && (
        <g>
          <circle cx={x - 3} cy={midY - 4} r={2.4} fill={color} />
          <path
            d={`M ${x - 1} ${midY - 3} Q ${x + 4} ${midY - 2} ${x + 5} ${midY - 7} L ${x - 1} ${midY + 11}`}
            fill="none"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
        </g>
      )}
      {duration === "sixteenth" && (
        <g>
          <circle cx={x - 4} cy={midY - 6} r={2.2} fill={color} />
          <circle cx={x - 6} cy={midY + 1} r={2.2} fill={color} />
          <path
            d={`M ${x - 2} ${midY - 5} Q ${x + 3} ${midY - 4} ${x + 5} ${midY - 9} L ${x - 2} ${midY + 13}`}
            fill="none"
            stroke={color}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
        </g>
      )}
      {duration === "thirty-second" && (
        <g>
          <circle cx={x - 3} cy={midY - 9} r={2.0} fill={color} />
          <circle cx={x - 5} cy={midY - 2} r={2.0} fill={color} />
          <circle cx={x - 7} cy={midY + 5} r={2.0} fill={color} />
          <path
            d={`M ${x - 1} ${midY - 8} Q ${x + 4} ${midY - 7} ${x + 6} ${midY - 12} L ${x - 3} ${midY + 15}`}
            fill="none"
            stroke={color}
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </g>
      )}
      {(dotted || doubleDotted) && <circle cx={x + 10} cy={midY - 3} r={2} fill={color} />}
      {doubleDotted && <circle cx={x + 15} cy={midY - 3} r={2} fill={color} />}
    </g>
  );
}

/**
 * Calligraphic engraved single flag for standalone unbeamed 8th / 16th / 32nd notes.
 */
function SingleFlag({
  stemX,
  tipY,
  stemDown,
  count,
  color,
}: {
  stemX: number;
  tipY: number;
  stemDown: boolean;
  count: 1 | 2 | 3;
  color: string;
}) {
  if (stemDown) {
    return (
      <g>
        <path
          d={`M ${stemX} ${tipY} C ${stemX + 3} ${tipY - 4}, ${stemX + 10} ${tipY - 7}, ${stemX + 8.5} ${tipY - 16} C ${stemX + 8} ${tipY - 11}, ${stemX + 4} ${tipY - 7.5}, ${stemX} ${tipY - 4.5} Z`}
          fill={color}
        />
        {count >= 2 && (
          <path
            d={`M ${stemX} ${tipY - 6} C ${stemX + 3} ${tipY - 10}, ${stemX + 10} ${tipY - 13}, ${stemX + 8.5} ${tipY - 22} C ${stemX + 8} ${tipY - 17}, ${stemX + 4} ${tipY - 13.5}, ${stemX} ${tipY - 10.5} Z`}
            fill={color}
          />
        )}
        {count === 3 && (
          <path
            d={`M ${stemX} ${tipY - 11.5} C ${stemX + 3} ${tipY - 15.5}, ${stemX + 10} ${tipY - 18.5}, ${stemX + 8.5} ${tipY - 27} C ${stemX + 8} ${tipY - 22.5}, ${stemX + 4} ${tipY - 19}, ${stemX} ${tipY - 16} Z`}
            fill={color}
          />
        )}
      </g>
    );
  }
  return (
    <g>
      <path
        d={`M ${stemX} ${tipY} C ${stemX + 3} ${tipY + 4}, ${stemX + 10} ${tipY + 7}, ${stemX + 8.5} ${tipY + 16} C ${stemX + 8} ${tipY + 11}, ${stemX + 4} ${tipY + 7.5}, ${stemX} ${tipY + 4.5} Z`}
        fill={color}
      />
      {count >= 2 && (
        <path
          d={`M ${stemX} ${tipY + 6} C ${stemX + 3} ${tipY + 10}, ${stemX + 10} ${tipY + 13}, ${stemX + 8.5} ${tipY + 22} C ${stemX + 8} ${tipY + 17}, ${stemX + 4} ${tipY + 13.5}, ${stemX} ${tipY + 10.5} Z`}
          fill={color}
        />
      )}
      {count === 3 && (
        <path
          d={`M ${stemX} ${tipY + 11.5} C ${stemX + 3} ${tipY + 15.5}, ${stemX + 10} ${tipY + 18.5}, ${stemX + 8.5} ${tipY + 27} C ${stemX + 8} ${tipY + 22.5}, ${stemX + 4} ${tipY + 19}, ${stemX} ${tipY + 16} Z`}
          fill={color}
        />
      )}
    </g>
  );
}

/**
 * Engraved decorative grace notes (acciaccatura / láy) rendered cleanly to the left of a host note.
 */
function GraceNotesGlyph({
  graceMidis,
  hostX,
  hostY,
  hostHasAccidental,
  staffBottomY,
  keyFifths,
  clef = "treble",
  color,
}: {
  graceMidis: number[];
  hostX: number;
  hostY: number;
  hostHasAccidental: boolean;
  staffBottomY: number;
  keyFifths: number;
  clef?: ClefType;
  color: string;
}) {
  if (!graceMidis.length) return null;
  const count = graceMidis.length;
  const stepX = 9.5;
  const rightMostX = hostX - (hostHasAccidental ? 22 : 14);
  const gStemLen = 17;

  const items = graceMidis.map((gMidi, gi) => {
    const sp = spellMidiNote(gMidi, keyFifths);
    const pos = getStaffPosition(sp.diatonicStep, clef);
    const gx = rightMostX - (count - 1 - gi) * stepX;
    const gy = staffBottomY - pos * HALF_SPACE;
    const gAcc = getDisplayedAccidental(gMidi, keyFifths);
    const ledgers: number[] = [];
    if (pos <= -2) {
      for (let p = -2; p >= pos; p -= 2) ledgers.push(p);
    } else if (pos >= 10) {
      for (let p = 10; p <= pos; p += 2) ledgers.push(p);
    }
    return { gMidi, pos, gx, gy, gAcc, ledgers };
  });

  const minTopY = Math.min(...items.map((it) => it.gy)) - gStemLen;
  const first = items[0];
  const last = items[items.length - 1];
  const slurDir = first.gy > hostY ? 1 : -1;
  const slurStartX = first.gx + 1.5;
  const slurStartY = first.gy + (slurDir > 0 ? 4.5 : -4.5);
  const slurEndX = hostX - 4.5;
  const slurEndY = hostY + (slurDir > 0 ? 5.5 : -5.5);
  const slurCtrlX = (slurStartX + slurEndX) / 2;
  const slurCtrlY =
    (slurStartY + slurEndY) / 2 + (slurDir > 0 ? 5.5 : -5.5);

  return (
    <g>
      {items.map((it, gi) => {
        const sx = it.gx + 3.0;
        const tipY = count > 1 ? minTopY : it.gy - gStemLen;
        return (
          <g key={`gn-${gi}`}>
            {it.ledgers.map((lp) => {
              const ly = staffBottomY - lp * HALF_SPACE;
              return (
                <line
                  key={lp}
                  x1={it.gx - 6.2}
                  y1={ly}
                  x2={it.gx + 6.2}
                  y2={ly}
                  stroke="#5c5146"
                  strokeWidth={0.9}
                />
              );
            })}
            {it.gAcc && (
              <AccidentalGlyph
                type={it.gAcc}
                x={it.gx - 7.8}
                y={it.gy}
                color={color}
                size={11}
              />
            )}
            <ellipse
              cx={it.gx}
              cy={it.gy}
              rx={3.45}
              ry={2.45}
              transform={`rotate(-22 ${it.gx} ${it.gy})`}
              fill={color}
            />
            <line
              x1={sx}
              y1={it.gy - 0.5}
              x2={sx}
              y2={tipY}
              stroke={color}
              strokeWidth={1.05}
            />
            {count === 1 && (
              <>
                {/* Crisp small 8th flag */}
                <path
                  d={`M ${sx} ${tipY} C ${sx + 2} ${tipY + 3}, ${sx + 6.8} ${tipY + 5}, ${sx + 5.8} ${tipY + 11.5} C ${sx + 5.2} ${tipY + 8}, ${sx + 2.6} ${tipY + 5.2}, ${sx} ${tipY + 3.4} Z`}
                  fill={color}
                />
                {/* Classic acciaccatura diagonal slash */}
                <line
                  x1={sx - 3.6}
                  y1={tipY + 8.5}
                  x2={sx + 5.4}
                  y2={tipY + 1.5}
                  stroke={color}
                  strokeWidth={1.05}
                  strokeLinecap="round"
                />
              </>
            )}
          </g>
        );
      })}

      {/* Beamed 16th bars + slash for multi-note decorative turns */}
      {count > 1 && (
        <>
          <line
            x1={first.gx + 3.0}
            y1={minTopY + 1}
            x2={last.gx + 3.0}
            y2={minTopY + 1}
            stroke={color}
            strokeWidth={2.3}
          />
          <line
            x1={first.gx + 3.0}
            y1={minTopY + 4.4}
            x2={last.gx + 3.0}
            y2={minTopY + 4.4}
            stroke={color}
            strokeWidth={2.0}
          />
          <line
            x1={first.gx - 0.6}
            y1={minTopY + 9}
            x2={first.gx + 8.5}
            y2={minTopY + 2}
            stroke={color}
            strokeWidth={1.0}
            strokeLinecap="round"
          />
        </>
      )}

      {/* Subtle curved slur connecting grace ornament into main notehead */}
      <path
        d={`M ${slurStartX} ${slurStartY} Q ${slurCtrlX} ${slurCtrlY} ${slurEndX} ${slurEndY}`}
        fill="none"
        stroke={color}
        strokeWidth={0.95}
        opacity={0.78}
      />
    </g>
  );
}

interface BeamGroup {
  indices: number[];
  stemDown: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Group consecutive beamable 8th/16th notes within each beat into classic engraved musical beam groups.
 */
function computeBeamGroups(
  notes: NoteEvent[],
  noteXs: number[],
  noteYs: number[],
  staffPositions: number[],
  stemLen: number
): { groups: BeamGroup[]; noteToGroup: Map<number, BeamGroup> } {
  const groups: BeamGroup[] = [];
  const noteToGroup = new Map<number, BeamGroup>();

  let beatCursor = 0;
  let current: number[] = [];
  let currentBeatBucket = -1;

  const flush = () => {
    if (current.length >= 2) {
      const avgPos =
        current.reduce((sum, i) => sum + staffPositions[i], 0) / current.length;
      const stemDown = avgPos >= 4;
      const dxStem = stemDown ? -5.1 : 5.1;

      const firstIdx = current[0];
      const lastIdx = current[current.length - 1];
      const x1 = noteXs[firstIdx] + dxStem;
      const x2 = noteXs[lastIdx] + dxStem;

      // Compute gentle musical slope clamped to +/- 9px across the beam
      const rawDy = noteYs[lastIdx] - noteYs[firstIdx];
      const dy = Math.max(-9, Math.min(9, rawDy * 0.45));
      const slope = x2 > x1 ? dy / (x2 - x1) : 0;

      // Guarantee every note in the group has at least 22px stem clearance to the beam
      let baseY1 = stemDown
        ? noteYs[firstIdx] + stemLen
        : noteYs[firstIdx] - stemLen;

      for (const idx of current) {
        const sx = noteXs[idx] + dxStem;
        const beamYAtNote = baseY1 + slope * (sx - x1);
        if (stemDown) {
          const minBeamY = noteYs[idx] + 22;
          if (beamYAtNote < minBeamY) baseY1 += minBeamY - beamYAtNote;
        } else {
          const maxBeamY = noteYs[idx] - 22;
          if (beamYAtNote > maxBeamY) baseY1 -= beamYAtNote - maxBeamY;
        }
      }

      const grp: BeamGroup = {
        indices: [...current],
        stemDown,
        x1,
        y1: baseY1,
        x2,
        y2: baseY1 + slope * (x2 - x1),
      };
      groups.push(grp);
      for (const idx of current) noteToGroup.set(idx, grp);
    }
    current = [];
  };

  for (let i = 0; i < notes.length; i++) {
    const ev = notes[i];
    const beats = getEventBeats(ev);
    const beatBucket = Math.floor(beatCursor + 0.001);
    const beamable =
      !ev.isRest &&
      (ev.duration === "eighth" ||
        ev.duration === "sixteenth" ||
        ev.duration === "thirty-second");

    if (!beamable) {
      flush();
    } else {
      if (current.length > 0 && beatBucket !== currentBeatBucket) {
        flush();
      }
      current.push(i);
      currentBeatBucket = beatBucket;
    }
    beatCursor += beats;
  }
  flush();

  return { groups, noteToGroup };
}

function renderBeamsForGroup(
  grp: BeamGroup,
  notes: NoteEvent[],
  noteXs: number[],
  color: string,
  keyPrefix: string
) {
  const dxStem = grp.stemDown ? -5.1 : 5.1;
  const slope = grp.x2 > grp.x1 ? (grp.y2 - grp.y1) / (grp.x2 - grp.x1) : 0;
  const beamYAt = (x: number) => grp.y1 + slope * (x - grp.x1);
  const beamThick = 4.2;
  const subOffset = grp.stemDown ? -6.2 : 6.2;

  // Primary 8th-note beam polygon
  const p1 = `${grp.x1 - 0.6},${grp.y1} ${grp.x2 + 0.6},${grp.y2} ${grp.x2 + 0.6},${grp.y2 + (grp.stemDown ? -beamThick : beamThick)} ${grp.x1 - 0.6},${grp.y1 + (grp.stemDown ? -beamThick : beamThick)}`;

  // Secondary 16th-note & tertiary 32nd-note beams & partial hooks
  const subBeams: React.ReactNode[] = [];
  const idxs = grp.indices;
  const drawSubBeamLevel = (
    matches: (d: NoteEvent["duration"]) => boolean,
    offset: number,
    thick: number,
    tag: string
  ) => {
    let k = 0;
    while (k < idxs.length) {
      const idx = idxs[k];
      if (!matches(notes[idx].duration)) {
        k++;
        continue;
      }
      let end = k;
      while (end + 1 < idxs.length && matches(notes[idxs[end + 1]].duration)) {
        end++;
      }
      if (end > k) {
        const sx1 = noteXs[idxs[k]] + dxStem;
        const sx2 = noteXs[idxs[end]] + dxStem;
        const sy1 = beamYAt(sx1) + offset;
        const sy2 = beamYAt(sx2) + offset;
        const pts = `${sx1 - 0.5},${sy1} ${sx2 + 0.5},${sy2} ${sx2 + 0.5},${sy2 + (grp.stemDown ? -thick : thick)} ${sx1 - 0.5},${sy1 + (grp.stemDown ? -thick : thick)}`;
        subBeams.push(<polygon key={`${keyPrefix}-${tag}-${k}`} points={pts} fill={color} />);
      } else {
        const sx = noteXs[idx] + dxStem;
        const hookDir = k === idxs.length - 1 ? -1 : 1;
        const hx2 = sx + hookDir * 9;
        const sy1 = beamYAt(sx) + offset;
        const sy2 = beamYAt(hx2) + offset;
        const pts = `${sx},${sy1} ${hx2},${sy2} ${hx2},${sy2 + (grp.stemDown ? -thick : thick)} ${sx},${sy1 + (grp.stemDown ? -thick : thick)}`;
        subBeams.push(<polygon key={`${keyPrefix}-${tag}-hook-${k}`} points={pts} fill={color} />);
      }
      k = end + 1;
    }
  };

  drawSubBeamLevel((d) => d === "sixteenth" || d === "thirty-second", subOffset, 3.3, "sub16");
  drawSubBeamLevel((d) => d === "thirty-second", subOffset * 1.9, 2.8, "sub32");

  return (
    <g key={keyPrefix}>
      <polygon points={p1} fill={color} />
      {subBeams}
    </g>
  );
}

export const SheetCanvas: React.FC<SheetCanvasProps> = ({
  score,
  selection,
  playingNoteId,
  playingBackingNoteId = null,
  followPlayback = true,
  loopRange = null,
  readOnly = false,
  zoom,
  svgRef,
  onSelectNote,
  onSelectMeasure,
  onStaffClickInsert,
}) => {
  const localSvgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1200
  );

  // Measure available stage width so phones engrave 2 bars/row (almost 2x larger & readable!)
  // and tablets engrave 3 bars/row, while desktop stays 4 bars/row.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setStageWidth((prev) => (Math.abs(prev - w) > 8 ? w : prev));
      }
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const isPhoneLayout = stageWidth < 600;
  const isTabletLayout = stageWidth >= 600 && stageWidth < 860;
  const SHEET_W = isPhoneLayout ? 520 : isTabletLayout ? 730 : DESKTOP_SHEET_W;
  const MARGIN_X = isPhoneLayout ? 20 : isTabletLayout ? 34 : DESKTOP_MARGIN_X;
  const CONTENT_W = SHEET_W - MARGIN_X * 2;
  const horizontalPad = isPhoneLayout ? 12 : isTabletLayout ? 24 : 64;
  const fitScale = Math.min(1, Math.max(0.45, (stageWidth - horizontalPad) / SHEET_W));

  const effectiveZoom = zoom * fitScale;
  const lastScrolledRowRef = useRef<number | null>(null);
  const activeSvgRef = svgRef ?? localSvgRef;

  const keyInfo = getKeySignatureInfo(score.keyFifths);
  const instDef = INSTRUMENTS[score.instrument];
  const keyCfg = INSTRUMENT_KEYS[score.instrumentKey];
  const defaultClef: ClefType = score.clef ?? "treble";
  const defaultTrack2Clef: ClefType = score.track2Clef ?? "treble";
  const showMeasureNumbers = score.showMeasureNumbers !== false;

  // Running musical context per measure (supports mid-score key, time signature, clef changes & cross-barline ties)
  const measureCtxById = new Map<
    string,
    {
      keyFifths: number;
      timeSignature: ScoreDocument["timeSignature"];
      clef: ClefType;
      prevMeasure: Measure | null;
      nextMeasure: Measure | null;
    }
  >();
  {
    let runKey = score.keyFifths;
    let runTs = score.timeSignature;
    let runClef: ClefType = defaultClef;
    score.measures.forEach((m, idx) => {
      if (m.keyFifths !== undefined) runKey = m.keyFifths;
      if (m.timeSignature) runTs = m.timeSignature;
      if (m.clef) runClef = m.clef;
      measureCtxById.set(m.id, {
        keyFifths: runKey,
        timeSignature: runTs,
        clef: runClef,
        prevMeasure: idx > 0 ? score.measures[idx - 1] : null,
        nextMeasure: idx + 1 < score.measures.length ? score.measures[idx + 1] : null,
      });
    });
  }

  const hideBacking = Boolean(score.hideBackingOnSheet);

  const visibleItems = score.measures
    .map((measure, idx) => ({ measure, barNumber: idx + 1 }))
    .filter(({ measure }) => !(hideBacking && measure.isBackingOnly));

  const basePerRow = Math.max(1, Math.min(6, score.measuresPerRow || 4));
  const maxSafePerRow = getMaxBarsPerRow(score, stageWidth);
  const perRow = Math.max(1, Math.min(basePerRow, maxSafePerRow));
  const baseClefW = score.showStaff ? 36 : 8;
  const baseKeySigW = score.showStaff
    ? keyInfo.accidentals.length * 11 + (keyInfo.accidentals.length ? 8 : 0)
    : 0;
  const firstRowUsableW = Math.max(
    180,
    CONTENT_W - (baseClefW + baseKeySigW + (score.showStaff ? 28 : 0) + 6)
  );
  const otherRowUsableW = Math.max(180, CONTENT_W - (baseClefW + baseKeySigW + 6));
  const packedRows = packMeasuresIntoRows(
    visibleItems,
    score,
    perRow,
    firstRowUsableW,
    otherRowUsableW
  );
  const rows =
    packedRows.length > 0 ? packedRows : [{ items: [], minWidths: [], widths: [] }];

  const showChords = !hideBacking && score.showChords !== false;
  const capoFret = Math.max(0, Math.min(7, score.guitarCapo ?? 0));
  const uniqueGuitarChords =
    !hideBacking && score.showGuitarChords
      ? getUniqueScoreChords(score, capoFret).slice(0, isPhoneLayout ? 7 : 12)
      : [];
  const guitarStripH = uniqueGuitarChords.length > 0 ? 86 : 0;
  const hasAnyChords =
    showChords && visibleItems.some(({ measure }) => Boolean(measure.chord?.trim()));
  const showTrack2 = !hideBacking && Boolean(score.showBackingTrack);

  // Cue label reflects Chord/Cue Backing Voice (Piano/Guitar/Guzheng); Track 2 label reflects Track 2 voice
  const cueBackingInst = score.backing?.instrument ?? "piano";
  const cueVoiceLabel =
    cueBackingInst === "guitar"
      ? "Guitar"
      : cueBackingInst === "guzheng"
      ? "Guzheng"
      : "Piano";

  const track2Voice = score.backingTrackVoice ?? cueBackingInst;
  const isTrack2Wind =
    track2Voice === "ocarina-12" ||
    track2Voice === "tin-whistle" ||
    track2Voice === "recorder" ||
    track2Voice === "sao-truc-6" ||
    track2Voice === "kalimba-17" ||
    track2Voice === "hulusi";
  const track2Label =
    track2Voice === "guitar"
      ? "Guitar"
      : track2Voice === "guzheng"
      ? "Guzheng"
      : track2Voice === "ocarina-12"
      ? "12-Hole Duet"
      : track2Voice === "tin-whistle"
      ? "Whistle Duet"
      : track2Voice === "recorder"
      ? "Recorder Duet"
      : track2Voice === "sao-truc-6"
      ? "Sáo Trúc Duet"
      : track2Voice === "kalimba-17"
      ? "Kalimba Duet"
      : track2Voice === "hulusi"
      ? "Hulusi Duet"
      : "Piano";

  // Dynamic per-row vertical layout so high ledger lines NEVER collide with headers/chords!
  const baseHeaderH = score.subtitle ? 124 : 106;
  const headerH = baseHeaderH + guitarStripH;
  const staffH = score.showStaff ? 40 : 0;
  const postStaffPad = score.showStaff ? 26 : 6;
  const isTallWindLead =
    score.instrument === "sao-truc-6" ||
    score.instrument === "sao-truc-10" ||
    score.instrument === "tin-whistle" ||
    score.instrument === "recorder";
  const isGuitarLead = score.instrument === "guitar";
  const labelMode = resolveNoteLabelMode(score);
  const noteNameH = labelMode === "abc" || labelMode === "solfege" ? 20 : 0;
  const jianpuH = labelMode === "jianpu" ? 30 : 0;
  const tabH = score.showFingeringTabs ? (isTallWindLead ? 66 : isGuitarLead ? 52 : 54) : 0;
  const lyricH = score.showLyrics ? 22 : 0;

  const track2StaffH = 40;
  const track2PostPad = 24;
  const track2NameH = labelMode !== "off" ? 18 : 0;
  const track2TabH = isTrack2Wind && score.showFingeringTabs ? 50 : 0;
  const rowGap = 24;

  const rowLayouts = rows.map((row) => {
    // Find highest staffPos in Lead and Track 2 for this row
    let maxLeadPos = 8; // F5 top line
    let maxT2Pos = 8;
    let hasTopAnnotations = false;
    let hasBottomAnnotations = false;
    for (const { measure } of row.items) {
      const mCtx = measureCtxById.get(measure.id);
      const mKey = mCtx?.keyFifths ?? score.keyFifths;
      const mClef = mCtx?.clef ?? defaultClef;
      if (
        measure.ending ||
        measure.marker ||
        measure.jump ||
        measure.tempo ||
        (measure.repeatEnd && (measure.repeatCount ?? 2) > 2)
      ) {
        hasTopAnnotations = true;
      }
      for (const n of measure.notes) {
        if (n.fermata || n.ornament || n.octaveShift === 8 || n.tuplet === 3) {
          hasTopAnnotations = true;
        }
        if (n.dynamic || n.hairpin || n.expression || n.octaveShift === -8) {
          hasBottomAnnotations = true;
        }
        if (!n.isRest && n.midi !== null) {
          const sp = spellMidiNote(n.midi, mKey, n.accidentalPref);
          const pos = getStaffPosition(sp.diatonicStep, mClef);
          if (pos > maxLeadPos) maxLeadPos = pos;
          for (const hm of n.harmonyMidis ?? []) {
            const hsp = spellMidiNote(hm, mKey);
            const hpos = getStaffPosition(hsp.diatonicStep, mClef);
            if (hpos > maxLeadPos) maxLeadPos = hpos;
          }
        }
      }
      for (const n of measure.backingNotes ?? []) {
        if (!n.isRest && n.midi !== null) {
          const sp = spellMidiNote(n.midi, mKey, n.accidentalPref);
          const pos = getStaffPosition(sp.diatonicStep, defaultTrack2Clef);
          if (pos > maxT2Pos) maxT2Pos = pos;
        }
      }
    }

    const hasSectionInRow = row.items.some(({ measure }) => Boolean(measure.sectionLabel));
    const extraLeadAbove =
      score.showStaff
        ? Math.max(0, (maxLeadPos - 9) * HALF_SPACE) + (hasTopAnnotations ? 16 : 0)
        : 0;
    const extraPostStaff = score.showStaff && hasBottomAnnotations ? 12 : 0;
    const topPad =
      (score.showStaff
        ? (hasAnyChords ? 54 : 40) + (hasSectionInRow ? 22 : 0)
        : (hasAnyChords ? 28 : 14) + (hasSectionInRow ? 22 : 0)) + extraLeadAbove;
    const leadSectionH = topPad + staffH + postStaffPad + extraPostStaff + noteNameH + jianpuH + tabH + lyricH;

    const extraT2Above = Math.max(0, (maxT2Pos - 9) * HALF_SPACE);
    const track2TopPad = 26 + extraT2Above;
    const track2SectionH = showTrack2
      ? track2TopPad + track2StaffH + track2PostPad + track2NameH + track2TabH
      : 0;

    return {
      topPad,
      extraPostStaff,
      leadSectionH,
      track2TopPad,
      track2SectionH,
      hasSectionInRow,
      rowTotalH: leadSectionH + track2SectionH + rowGap,
      rowY: 0,
    };
  });

  let runningY = headerH;
  for (const rl of rowLayouts) {
    rl.rowY = runningY;
    runningY += rl.rowTotalH;
  }
  const totalHeight = Math.max(440, runningY + 34);

  // Smooth Follow-Mode auto-scroll during playback
  useEffect(() => {
    const activeId = playingNoteId || playingBackingNoteId;
    if (!followPlayback || !activeId) {
      if (!activeId) lastScrolledRowRef.current = null;
      return;
    }

    let foundRowIdx = -1;
    for (let r = 0; r < rows.length; r++) {
      const hit = rows[r].items.some(
        ({ measure: m }) =>
          m.notes.some((n) => n.id === activeId) ||
          (m.backingNotes ?? []).some((n) => n.id === activeId)
      );
      if (hit) {
        foundRowIdx = r;
        break;
      }
    }

    if (foundRowIdx < 0 || lastScrolledRowRef.current === foundRowIdx) return;
    lastScrolledRowRef.current = foundRowIdx;

    const stage = stageRef.current;
    if (!stage) return;

    const rl = rowLayouts[foundRowIdx];
    const stagePadTop = stage.clientWidth < 640 ? 12 : 26;
    const rowTopPx = stagePadTop + rl.rowY * effectiveZoom;
    const rowHeightPx = rl.rowTotalH * effectiveZoom;
    const viewTop = stage.scrollTop;
    const viewH = stage.clientHeight;

    const needsScroll =
      rowTopPx < viewTop + 16 ||
      rowTopPx + rowHeightPx > viewTop + viewH * 0.78 ||
      foundRowIdx === 0;

    if (needsScroll) {
      const targetTop =
        foundRowIdx === 0 ? 0 : Math.max(0, rowTopPx - Math.min(110, viewH * 0.18));
      stage.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [effectiveZoom, followPlayback, playingBackingNoteId, playingNoteId, rowLayouts, rows]);

  const handleMeasureStaffClick = (
    e: React.MouseEvent<SVGRectElement>,
    measureId: string,
    staffBottomY: number,
    track: "lead" | "backing",
    noteXs: number[] = []
  ) => {
    e.stopPropagation();
    if (readOnly) {
      onSelectMeasure(measureId, track);
      return;
    }
    const svg = activeSvgRef.current;
    if (!svg) {
      onSelectMeasure(measureId, track);
      return;
    }
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) {
      onSelectMeasure(measureId, track);
      return;
    }
    const localPt = pt.matrixTransform(ctm.inverse());
    const staffPos = Math.round((staffBottomY - localPt.y) / HALF_SPACE);
    const mCtx = measureCtxById.get(measureId);
    const activeClef = track === "backing" ? defaultTrack2Clef : mCtx?.clef ?? defaultClef;
    const activeKey = mCtx?.keyFifths ?? score.keyFifths;
    const midi = staffPosToMidi(staffPos, activeKey, activeClef);

    // Determine exact horizontal slot so clicking between two notes inserts right between them!
    let insertIndex = noteXs.length;
    for (let i = 0; i < noteXs.length; i++) {
      if (localPt.x < noteXs[i]) {
        insertIndex = i;
        break;
      }
    }
    onStaffClickInsert(measureId, midi, track, insertIndex);
  };

  return (
    <div className="sheet-stage" ref={stageRef}>
      <div
        className="sheet-paper"
        style={{
          width: `${Math.round(SHEET_W * effectiveZoom)}px`,
        }}
      >
        <svg
          ref={activeSvgRef}
          id="fnote-sheet-svg"
          xmlns="http://www.w3.org/2000/svg"
          viewBox={`0 0 ${SHEET_W} ${totalHeight}`}
          width={Math.round(SHEET_W * effectiveZoom)}
          height={Math.round(totalHeight * effectiveZoom)}
          style={{ display: "block", background: "#fffdf7" }}
        >
          {/* Warm archival vellum background + subtle engraved folio margin rule */}
          <rect x={0} y={0} width={SHEET_W} height={totalHeight} fill="#fffdf7" />
          <rect
            x={isPhoneLayout ? 9 : 18}
            y={isPhoneLayout ? 9 : 14}
            width={SHEET_W - (isPhoneLayout ? 18 : 36)}
            height={totalHeight - (isPhoneLayout ? 18 : 28)}
            rx={3}
            fill="none"
            stroke="#e8dfd0"
            strokeWidth={1}
          />

          {/* Score Header */}
          <g className="sheet-header">
            <text
              x={SHEET_W / 2}
              y={isPhoneLayout ? 40 : 46}
              textAnchor="middle"
              fontSize={isPhoneLayout ? 24 : 32}
              fontWeight={700}
              fontFamily="'Cormorant Garamond', Georgia, 'Times New Roman', serif"
              fill="#1c1714"
            >
              {score.title || "Untitled Melody"}
            </text>
            {score.subtitle && (
              <text
                x={SHEET_W / 2}
                y={isPhoneLayout ? 59 : 67}
                textAnchor="middle"
                fontSize={isPhoneLayout ? 11.5 : 14.5}
                fontStyle="italic"
                fontFamily="'Cormorant Garamond', Georgia, 'Times New Roman', serif"
                fill="#5c4f42"
              >
                {score.subtitle}
              </text>
            )}

            {/* Left metadata: Instrument & Tempo */}
            <text
              x={MARGIN_X}
              y={baseHeaderH - 22}
              fontSize={isPhoneLayout ? 10.5 : 12.5}
              fontWeight={600}
              fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
              fill="#2b221b"
            >
              {isPhoneLayout
                ? `${instDef.shortName} · ${keyCfg?.shortLabel ?? score.instrumentKey}${
                    score.notationMode === "concert" ? " (Concert)" : ""
                  }${capoFret > 0 && showChords ? ` · Capo ${capoFret}` : ""}`
                : `${instDef.name} · ${keyCfg?.label ?? score.instrumentKey}${
                    score.notationMode === "concert" ? " (Concert Pitch)" : ""
                  }${capoFret > 0 && showChords ? ` · Guitar Capo ${capoFret}` : ""}`}
            </text>
            <text
              x={MARGIN_X}
              y={baseHeaderH - 6}
              fontSize={isPhoneLayout ? 10.5 : 12}
              fontWeight={600}
              fontFamily="Georgia, serif"
              fill="#4a3f35"
            >
              ♩ = {score.tempo}  ·  Key of {keyInfo.name}
            </text>

            {/* Right metadata: Composer & Arranger */}
            {score.composer && (
              <text
                x={SHEET_W - MARGIN_X}
                y={baseHeaderH - 22}
                textAnchor="end"
                fontSize={isPhoneLayout ? 11 : 13.5}
                fontStyle="italic"
                fontFamily="'Cormorant Garamond', Georgia, serif"
                fill="#2b221b"
              >
                {score.composer}
              </text>
            )}
            {score.arranger && (
              <text
                x={SHEET_W - MARGIN_X}
                y={baseHeaderH - 6}
                textAnchor="end"
                fontSize={isPhoneLayout ? 10 : 11.5}
                fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                fill="#76685a"
              >
                Arr. {score.arranger}
              </text>
            )}

            {/* Guitar Chord Reference Strip */}
            {uniqueGuitarChords.length > 0 && (
              <g transform={`translate(${MARGIN_X}, ${baseHeaderH + 4})`}>
                <rect
                  x={0}
                  y={0}
                  width={CONTENT_W}
                  height={76}
                  rx={8}
                  fill="#faf5eb"
                  stroke="#dfd3be"
                  strokeWidth={1}
                />
                {uniqueGuitarChords.map((sym, idx) => {
                  const slotW = Math.min(72, (CONTENT_W - 16) / uniqueGuitarChords.length);
                  const startX = (CONTENT_W - slotW * uniqueGuitarChords.length) / 2;
                  return (
                    <GuitarChordDiagram
                      key={sym}
                      symbol={sym}
                      x={startX + idx * slotW + (slotW - 56) / 2}
                      y={4}
                      width={56}
                      height={68}
                      asSvgGroup
                    />
                  );
                })}
              </g>
            )}
          </g>

          {/* Systems */}
          {rows.map((row, rowIdx) => {
            const rl = rowLayouts[rowIdx];
            const rowY = rl.rowY;
            const staffTopY = rowY + rl.topPad;
            const staffBottomY = staffTopY + staffH;

            const isFirstRow = rowIdx === 0;
            const clefW = score.showStaff ? 36 : 8;
            const keySigW = score.showStaff
              ? keyInfo.accidentals.length * 11 + (keyInfo.accidentals.length ? 8 : 0)
              : 0;
            const timeSigW = score.showStaff && isFirstRow ? 28 : 0;
            const preambleW = clefW + keySigW + timeSigW + 6;

            const usableW = CONTENT_W - preambleW;
            const plannedTotalW = row.widths.reduce((a, b) => a + b, 0) || usableW;
            const scaleW = plannedTotalW > usableW ? usableW / plannedTotalW : 1;
            const rowMeasureWidths = row.widths.map((w) => w * scaleW);
            const rowMeasureXs: number[] = [];
            let curMx = MARGIN_X + preambleW;
            for (const w of rowMeasureWidths) {
              rowMeasureXs.push(curMx);
              curMx += w;
            }
            const rowDrawnW = preambleW + rowMeasureWidths.reduce((a, b) => a + b, 0);

            const noteNameY = staffBottomY + postStaffPad + rl.extraPostStaff + 12;
            const jianpuY = staffBottomY + postStaffPad + rl.extraPostStaff + noteNameH + 15;
            const tabY = staffBottomY + postStaffPad + rl.extraPostStaff + noteNameH + jianpuH + 2;
            const lyricY = staffBottomY + postStaffPad + rl.extraPostStaff + noteNameH + jianpuH + tabH + 14;

            const track2StaffTopY = rowY + rl.leadSectionH + rl.track2TopPad;
            const track2StaffBottomY = track2StaffTopY + track2StaffH;
            const track2NameY = track2StaffBottomY + track2PostPad + 10;
            const track2TabY = track2StaffBottomY + track2PostPad + track2NameH + 2;

            return (
              <g key={`row-${rowIdx}`}>
                {/* System bracket linking Lead + Track 2 */}
                {showTrack2 && score.showStaff && (
                  <g>
                    <path
                      d={`M ${MARGIN_X - 4} ${staffTopY - 2} L ${MARGIN_X - 11} ${staffTopY - 2} L ${MARGIN_X - 11} ${track2StaffBottomY + 2} L ${MARGIN_X - 4} ${track2StaffBottomY + 2}`}
                      fill="none"
                      stroke="#2b221b"
                      strokeWidth={2}
                      strokeLinecap="round"
                    />
                    <text
                      x={MARGIN_X + 2}
                      y={track2StaffTopY - 10}
                      fontSize={10}
                      fontWeight={700}
                      fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                      fill="#5c4f42"
                    >
                      {track2Label}
                    </text>
                  </g>
                )}

                {/* Measure number at left edge of system */}
                {showMeasureNumbers && (
                  <text
                    x={MARGIN_X}
                    y={score.showStaff ? staffTopY - 11 : staffTopY + 14}
                    fontSize={10}
                    fontWeight={600}
                    fontStyle="italic"
                    fill="#7c6d5d"
                    fontFamily="Georgia, serif"
                  >
                    {row.items[0]?.barNumber ?? 1}
                  </text>
                )}

                {/* 5 Staff lines for Lead */}
                {score.showStaff && (() => {
                  const firstRowMeasure = row.items[0]?.measure;
                  const rowCtx = firstRowMeasure ? measureCtxById.get(firstRowMeasure.id) : undefined;
                  const rowClef: ClefType = rowCtx?.clef ?? defaultClef;
                  const rowKeyInfo = getKeySignatureInfo(rowCtx?.keyFifths ?? score.keyFifths);
                  return (
                  <g>
                    {[0, 1, 2, 3, 4].map((lineIdx) => (
                      <line
                        key={lineIdx}
                        x1={MARGIN_X}
                        y1={staffTopY + lineIdx * LINE_GAP}
                        x2={MARGIN_X + rowDrawnW}
                        y2={staffTopY + lineIdx * LINE_GAP}
                        stroke="#4c4238"
                        strokeWidth={1.0}
                      />
                    ))}
                    <line
                      x1={MARGIN_X}
                      y1={staffTopY}
                      x2={MARGIN_X}
                      y2={staffBottomY}
                      stroke="#1c1714"
                      strokeWidth={1.5}
                    />
                    <ClefGlyph clef={rowClef} x={MARGIN_X + 2} y={staffTopY} />
                    {rowKeyInfo.accidentals.map((acc, accIdx) => {
                      const oct = keyAccOctaveForClef(acc, rowClef);
                      const pos = diatonicStepToStaffPos(acc.letter, oct, rowClef);
                      const ay = staffBottomY - pos * HALF_SPACE;
                      return (
                        <AccidentalGlyph
                          key={`${acc.letter}-${accIdx}`}
                          type={acc.type === "sharp" ? "#" : "b"}
                          x={MARGIN_X + clefW + accIdx * 11 + 4}
                          y={ay}
                          size={15}
                        />
                      );
                    })}
                    {isFirstRow && (
                      <g>
                        <text
                          x={MARGIN_X + clefW + keySigW + 14}
                          y={staffTopY + 17}
                          textAnchor="middle"
                          fontSize={19}
                          fontWeight={700}
                          fontFamily="Georgia, serif"
                          fill="#1c1714"
                        >
                          {score.timeSignature.beats}
                        </text>
                        <text
                          x={MARGIN_X + clefW + keySigW + 14}
                          y={staffTopY + 37}
                          textAnchor="middle"
                          fontSize={19}
                          fontWeight={700}
                          fontFamily="Georgia, serif"
                          fill="#1c1714"
                        >
                          {score.timeSignature.beatValue}
                        </text>
                      </g>
                    )}
                  </g>
                  );
                })()}

                {/* Continuous 6-String Guitar TAB Staff (when Lead instrument is Guitar) */}
                {isGuitarLead && score.showFingeringTabs && (() => {
                  const tabStaffTopY = tabY + 8;
                  const tabGap = 7;
                  const tabStaffBotY = tabStaffTopY + tabGap * 5;
                  return (
                    <g>
                      {[0, 1, 2, 3, 4, 5].map((sIdx) => (
                        <line
                          key={`gtab-l-${sIdx}`}
                          x1={MARGIN_X}
                          y1={tabStaffTopY + sIdx * tabGap}
                          x2={MARGIN_X + rowDrawnW}
                          y2={tabStaffTopY + sIdx * tabGap}
                          stroke="#7d6e5e"
                          strokeWidth={0.85 + sIdx * 0.08}
                        />
                      ))}
                      <line
                        x1={MARGIN_X}
                        y1={tabStaffTopY}
                        x2={MARGIN_X}
                        y2={tabStaffBotY}
                        stroke="#2b221b"
                        strokeWidth={1.4}
                      />
                      {["T", "A", "B"].map((ch, ci) => (
                        <text
                          key={ch}
                          x={MARGIN_X + 12}
                          y={tabStaffTopY + 10.5 + ci * 10.5}
                          textAnchor="middle"
                          fontSize={10.5}
                          fontWeight={800}
                          fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                          fill="#4a3f35"
                          style={{ userSelect: "none" }}
                        >
                          {ch}
                        </text>
                      ))}
                    </g>
                  );
                })()}

                {/* Lead Measures */}
                {(() => {
                  const rowMeasureLayouts = row.items.map(({ measure }, li) => {
                    const mW =
                      rowMeasureWidths[li] ?? usableW / Math.max(1, row.items.length);
                    const mX = rowMeasureXs[li] ?? MARGIN_X + preambleW;
                    const hasMK = score.showStaff && li > 0 && measure.keyFifths !== undefined;
                    const mKI = hasMK ? getKeySignatureInfo(measure.keyFifths!) : null;
                    const mKW = mKI ? mKI.accidentals.length * 9 + 6 : 0;
                    const hasMT =
                      score.showStaff && Boolean(measure.timeSignature) && !(isFirstRow && li === 0);
                    const mTW = hasMT ? 20 : 0;
                    const rSW = measure.repeatStart ? 12 : 0;
                    const rEW = measure.repeatEnd ? 12 : 0;
                    const iPL =
                      (measure.notes[0]?.graceNotes?.length ? 26 : 16) + rSW + mKW + mTW;
                    const iPR = 14 + rEW;
                    const iW = Math.max(36, mW - iPL - iPR);
                    const nSlotPxs = measure.notes.map((ev) =>
                      estimateNoteSlotPx(ev, score, Boolean(measure.isBackingOnly))
                    );
                    const wts = measure.notes.map((ev, ni) => {
                      const durW =
                        Math.max(0.85, Math.sqrt(getEventBeats(ev))) +
                        (ev.graceNotes?.length ? 0.28 * ev.graceNotes.length : 0);
                      const contentW = nSlotPxs[ni] / 24;
                      return Math.max(durW, contentW);
                    });
                    const tWt = wts.reduce((a, b) => a + b, 0) || 1;
                    let minLR = 1;
                    if (score.showLyrics) {
                      measure.notes.forEach((ev, ni) => {
                        if (!ev.lyric) return;
                        const needW = estimateTextWidthPx(ev.lyric.trim(), 13.5) + 4;
                        const allocW = (wts[ni] / tWt) * iW;
                        if (needW > allocW && allocW > 0) {
                          minLR = Math.min(minLR, allocW / needW);
                        }
                      });
                    }
                    const lFS =
                      minLR < 1 ? Math.max(10, Math.round(13.5 * minLR * 10) / 10) : 13.5;
                    let run = 0;
                    const nXs = measure.notes.map((_, ni) => {
                      const cx = mX + iPL + ((run + wts[ni] * 0.5) / tWt) * iW;
                      run += wts[ni];
                      return cx;
                    });
                    return {
                      measureW: mW,
                      mx: mX,
                      hasMidKey: hasMK,
                      midKeyInfo: mKI,
                      midKeyW: mKW,
                      hasMidTs: hasMT,
                      midTsW: mTW,
                      repeatStartW: rSW,
                      repeatEndW: rEW,
                      innerPadL: iPL,
                      innerPadR: iPR,
                      innerW: iW,
                      weights: wts,
                      totalWeight: tWt,
                      lyricFontSize: lFS,
                      noteXs: nXs,
                    };
                  });

                  return row.items.map(({ measure, barNumber }, mIdx) => {
                  const isLastMeasure =
                    barNumber === visibleItems[visibleItems.length - 1]?.barNumber;
                  const {
                    measureW,
                    mx,
                    hasMidKey,
                    midKeyInfo,
                    midKeyW,
                    hasMidTs,
                    midTsW,
                    repeatStartW,
                    repeatEndW,
                    innerPadL,
                    innerPadR,
                    innerW,
                    lyricFontSize,
                    noteXs,
                  } = rowMeasureLayouts[mIdx];
                  const isSelectedMeasure =
                    selection.measureId === measure.id && selection.track === "lead";
                  const zeroIdx = barNumber - 1;
                  const inLoopRange = Boolean(
                    loopRange && zeroIdx >= loopRange.startIdx && zeroIdx <= loopRange.endIdx
                  );
                  const isLoopStart = Boolean(loopRange && zeroIdx === loopRange.startIdx);
                  const isLoopEnd = Boolean(loopRange && zeroIdx === loopRange.endIdx);

                  const mCtx = measureCtxById.get(measure.id);
                  const activeKeyFifths = mCtx?.keyFifths ?? score.keyFifths;
                  const activeTimeSig = mCtx?.timeSignature ?? score.timeSignature;
                  const activeClef: ClefType = mCtx?.clef ?? defaultClef;
                  const mCapBeats = getMeasureCapacityBeats(activeTimeSig);

                  const usedBeats = measure.notes.reduce(
                    (sum, ev) => sum + getEventBeats(ev),
                    0
                  );
                  const isOverfilled = !measure.isPickup && usedBeats > mCapBeats + 0.01;
                  const noteCount = measure.notes.length;
                  const sameRowNext =
                    mIdx + 1 < row.items.length && row.items[mIdx + 1].measure === mCtx?.nextMeasure;
                  const sameRowPrev =
                    mIdx > 0 && row.items[mIdx - 1].measure === mCtx?.prevMeasure;
                  const nextBarFirstX = sameRowNext
                    ? rowMeasureLayouts[mIdx + 1]?.noteXs?.[0]
                    : undefined;

                  const spelledList = measure.notes.map((ev) =>
                    !ev.isRest && ev.midi !== null
                      ? spellMidiNote(ev.midi, activeKeyFifths, ev.accidentalPref)
                      : null
                  );
                  const staffPositions = spelledList.map((sp) =>
                    sp ? getStaffPosition(sp.diatonicStep, activeClef) : 4
                  );
                  const noteYs = staffPositions.map((pos) => staffBottomY - pos * HALF_SPACE);

                  const barMaxPos = staffPositions.reduce((m, p) => Math.max(m, p), 8);
                  const chordAnchorY = Math.min(
                    staffTopY - 16,
                    staffBottomY - barMaxPos * HALF_SPACE - 14
                  );
                  const chordDrawY = score.showStaff
                    ? Math.max(rowY + (rl.hasSectionInRow ? 40 : 20), chordAnchorY)
                    : rowY + (rl.hasSectionInRow ? 36 : 16);
                  const rehearsalY = score.showStaff
                    ? Math.max(rowY + 4, chordDrawY - (hasAnyChords ? 36 : 16))
                    : rowY + 2;

                  const stemLen = 30;
                  const { groups: beamGroups, noteToGroup } = score.showStaff
                    ? computeBeamGroups(measure.notes, noteXs, noteYs, staffPositions, stemLen)
                    : { groups: [], noteToGroup: new Map<number, BeamGroup>() };

                  // Triplet groups (runs of 3 consecutive tuplet===3 notes)
                  const tripletRuns: { start: number; end: number }[] = [];
                  {
                    let ti = 0;
                    while (ti < measure.notes.length) {
                      if (measure.notes[ti].tuplet === 3) {
                        let tj = ti;
                        while (
                          tj + 1 < measure.notes.length &&
                          measure.notes[tj + 1].tuplet === 3 &&
                          tj - ti + 1 < 3
                        ) {
                          tj++;
                        }
                        if (tj > ti) tripletRuns.push({ start: ti, end: tj });
                        ti = tj + 1;
                      } else {
                        ti++;
                      }
                    }
                  }

                  // Phrasing slurs (slurStart -> slurEnd within measure)
                  const slurSpans: { start: number; end: number }[] = [];
                  {
                    let openIdx = -1;
                    measure.notes.forEach((ev, idx) => {
                      if (ev.slurStart) openIdx = idx;
                      if (ev.slurEnd && openIdx >= 0 && idx > openIdx) {
                        slurSpans.push({ start: openIdx, end: idx });
                        openIdx = -1;
                      }
                    });
                    if (openIdx >= 0 && openIdx < measure.notes.length - 1) {
                      slurSpans.push({ start: openIdx, end: measure.notes.length - 1 });
                    }
                  }

                  // Hairpin wedges (cresc-start -> cresc-end / dim-start -> dim-end within measure)
                  const hairpinSpans: { kind: "cresc" | "dim"; x1: number; x2: number }[] = [];
                  {
                    let openKind: "cresc" | "dim" | null = null;
                    let openX = 0;
                    measure.notes.forEach((ev, idx) => {
                      if (ev.hairpin === "cresc-start") {
                        openKind = "cresc";
                        openX = noteXs[idx] - 6;
                      } else if (ev.hairpin === "dim-start") {
                        openKind = "dim";
                        openX = noteXs[idx] - 6;
                      } else if (
                        (ev.hairpin === "cresc-end" || ev.hairpin === "dim-end") &&
                        openKind
                      ) {
                        hairpinSpans.push({ kind: openKind, x1: openX, x2: noteXs[idx] + 8 });
                        openKind = null;
                      }
                    });
                    if (openKind) {
                      hairpinSpans.push({
                        kind: openKind,
                        x1: openX,
                        x2: mx + measureW - 8,
                      });
                    }
                  }

                  // 8va / 8vb octave shift spans
                  const octaveSpans: { shift: 8 | -8; x1: number; x2: number }[] = [];
                  {
                    let oi = 0;
                    while (oi < measure.notes.length) {
                      const sh = measure.notes[oi].octaveShift;
                      if (sh) {
                        let oj = oi;
                        while (oj + 1 < measure.notes.length && measure.notes[oj + 1].octaveShift === sh) {
                          oj++;
                        }
                        octaveSpans.push({ shift: sh, x1: noteXs[oi] - 8, x2: noteXs[oj] + 10 });
                        oi = oj + 1;
                      } else {
                        oi++;
                      }
                    }
                  }

                  const prevLastNote = mCtx?.prevMeasure?.notes?.[mCtx.prevMeasure.notes.length - 1];
                  const nextFirstNote = mCtx?.nextMeasure?.notes?.[0];
                  const isMultiRest = Boolean(measure.multiRest && measure.multiRest > 1);
                  const jumpLabelMap: Record<string, string> = {
                    dc: "D.C.",
                    "dc-fine": "D.C. al Fine",
                    ds: "D.S.",
                    "ds-coda": "D.S. al Coda",
                    fine: "Fine",
                    "to-coda": "To Coda 𝄌",
                  };

                  const tabWidth = isTallWindLead
                    ? Math.min(82, Math.max(60, innerW / Math.max(noteCount, 1) + 18))
                    : Math.min(64, Math.max(26, innerW / Math.max(noteCount, 1) - 3));
                  const tabHeight = Math.round((tabWidth / 88) * 58);

                  return (
                    <g key={measure.id}>
                      {inLoopRange && (
                        <g style={{ pointerEvents: "none" }} data-editor-only="true">
                          <rect
                            x={mx + 1}
                            y={rowY + 3}
                            width={measureW - 2}
                            height={rl.leadSectionH - 3}
                            rx={4}
                            fill="rgba(15, 118, 110, 0.065)"
                          />
                          <line
                            x1={mx + 1}
                            y1={rowY + 3}
                            x2={mx + measureW - 1}
                            y2={rowY + 3}
                            stroke="#0f766e"
                            strokeWidth={2.5}
                          />
                          {isLoopStart && (
                            <>
                              <line
                                x1={mx + 1}
                                y1={rowY + 3}
                                x2={mx + 1}
                                y2={rowY + 18}
                                stroke="#0f766e"
                                strokeWidth={2.5}
                              />
                              <rect x={mx + 4} y={rowY + 5} width={14} height={13} rx={3} fill="#0f766e" />
                              <text
                                x={mx + 11}
                                y={rowY + 14.5}
                                textAnchor="middle"
                                fontSize={8.5}
                                fontWeight={800}
                                fill="#ffffff"
                                fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                              >
                                A
                              </text>
                            </>
                          )}
                          {isLoopEnd && (
                            <>
                              <line
                                x1={mx + measureW - 1}
                                y1={rowY + 3}
                                x2={mx + measureW - 1}
                                y2={rowY + 18}
                                stroke="#0f766e"
                                strokeWidth={2.5}
                              />
                              <rect
                                x={mx + measureW - 18}
                                y={rowY + 5}
                                width={14}
                                height={13}
                                rx={3}
                                fill="#0f766e"
                              />
                              <text
                                x={mx + measureW - 11}
                                y={rowY + 14.5}
                                textAnchor="middle"
                                fontSize={8.5}
                                fontWeight={800}
                                fill="#ffffff"
                                fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                              >
                                B
                              </text>
                            </>
                          )}
                        </g>
                      )}

                      {isSelectedMeasure && !readOnly && (
                        <rect
                          data-editor-only="true"
                          x={mx + 1}
                          y={rowY + 4}
                          width={measureW - 2}
                          height={rl.leadSectionH - 4}
                          rx={6}
                          fill="rgba(180, 83, 9, 0.055)"
                          stroke="rgba(180, 83, 9, 0.38)"
                          strokeWidth={1}
                          strokeDasharray="4 3"
                        />
                      )}

                      {measure.isBackingOnly && (
                        <rect
                          x={mx + 1}
                          y={staffTopY - 6}
                          width={measureW - 2}
                          height={rl.leadSectionH - rl.topPad + 6}
                          rx={4}
                          fill="rgba(196, 178, 148, 0.1)"
                          style={{ pointerEvents: "none" }}
                        />
                      )}

                      {/* Section Rehearsal Box */}
                      {measure.sectionLabel && (
                        <g transform={`translate(${mx + 4}, ${rehearsalY})`}>
                          <rect
                            x={0}
                            y={0}
                            width={Math.max(24, measure.sectionLabel.length * 7.2 + 12)}
                            height={16}
                            rx={3}
                            fill={measure.isBackingOnly ? "#f4ecdc" : "#fff9ec"}
                            stroke={measure.isBackingOnly ? "#9e8c74" : "#8c5319"}
                            strokeWidth={1}
                          />
                          <text
                            x={Math.max(24, measure.sectionLabel.length * 7.2 + 12) / 2}
                            y={11.5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={700}
                            fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                            fill={measure.isBackingOnly ? "#5c4f42" : "#7c2d12"}
                          >
                            {measure.sectionLabel}
                          </text>
                        </g>
                      )}

                      {/* Chord Symbols above staff */}
                      {showChords && measure.chord && (() => {
                        const displayChord = applyCapoToChord(measure.chord, capoFret);
                        const chords = parseMeasureChords(displayChord);
                        const tokens =
                          chords.length > 0
                            ? chords.map((c) => c.symbol)
                            : displayChord.trim().split(/\s+/);
                        return tokens.map((sym, ci) => {
                          const cx =
                            mx + 12 + (ci / Math.max(1, tokens.length)) * (measureW - 20);
                          return (
                            <text
                              key={`${sym}-${ci}`}
                              x={cx}
                              y={chordDrawY}
                              fontSize={13}
                              fontWeight={700}
                              fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                              fill={capoFret > 0 ? "#0f766e" : "#9a3412"}
                            >
                              {sym}
                            </text>
                          );
                        });
                      })()}

                      {/* Clickable staff hit area */}
                      {score.showStaff ? (
                        <rect
                          data-editor-only="true"
                          x={mx}
                          y={staffTopY - 24}
                          width={measureW}
                          height={staffH + 46}
                          fill="transparent"
                          style={{ cursor: readOnly ? "pointer" : "crosshair" }}
                          onClick={(e) => handleMeasureStaffClick(e, measure.id, staffBottomY, "lead", noteXs)}
                        />
                      ) : (
                        <rect
                          data-editor-only="true"
                          x={mx}
                          y={rowY + 6}
                          width={measureW}
                          height={rl.leadSectionH - 8}
                          fill="transparent"
                          style={{ cursor: "pointer" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectMeasure(measure.id, "lead");
                          }}
                        />
                      )}

                      {!readOnly && measure.notes.length === 0 && (
                        <text
                          data-editor-only="true"
                          x={mx + measureW / 2}
                          y={score.showStaff ? staffBottomY + 18 : rowY + 46}
                          textAnchor="middle"
                          fontSize={10}
                          fontStyle="italic"
                          fill="#9c8d7a"
                          fontFamily="Georgia, serif"
                          style={{ pointerEvents: "none" }}
                        >
                          Click staff to add note
                        </text>
                      )}

                      {!readOnly && (isSelectedMeasure || isOverfilled) && (
                        <text
                          data-editor-only="true"
                          x={mx + measureW - 6}
                          y={staffTopY - 10}
                          textAnchor="end"
                          fontSize={9.5}
                          fontWeight={600}
                          fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                          fill={isOverfilled ? "#b91c1c" : "#9a3412"}
                        >
                          {Number(usedBeats.toFixed(2))}/{mCapBeats} beats
                        </text>
                      )}

                      {/* Backing-only measure cue badge in tab lane */}
                      {score.showFingeringTabs && measure.isBackingOnly && (
                        <g style={{ pointerEvents: "none" }}>
                          <rect
                            x={mx + measureW / 2 - 50}
                            y={tabY + 13}
                            width={100}
                            height={21}
                            rx={10.5}
                            fill="#f4ecdc"
                            stroke="#d4c4a8"
                            strokeWidth={1}
                          />
                          <text
                            x={mx + measureW / 2}
                            y={tabY + 27}
                            textAnchor="middle"
                            fontSize={10.5}
                            fontWeight={600}
                            fontStyle="italic"
                            fontFamily="'Cormorant Garamond', Georgia, serif"
                            fill="#5c4c3c"
                          >
                            ♪ {cueVoiceLabel} Cue
                          </text>
                        </g>
                      )}

                      {/* Repeat Start Barline (|:) */}
                      {score.showStaff && measure.repeatStart && (
                        <g>
                          <line x1={mx + 2} y1={staffTopY} x2={mx + 2} y2={staffBottomY} stroke="#1c1714" strokeWidth={3.0} />
                          <line x1={mx + 6.5} y1={staffTopY} x2={mx + 6.5} y2={staffBottomY} stroke="#1c1714" strokeWidth={1.1} />
                          <circle cx={mx + 10.5} cy={staffTopY + 15} r={1.8} fill="#1c1714" />
                          <circle cx={mx + 10.5} cy={staffTopY + 25} r={1.8} fill="#1c1714" />
                        </g>
                      )}

                      {/* Mid-score Key Signature Modulation */}
                      {hasMidKey && midKeyInfo && (
                        <g>
                          {midKeyInfo.accidentals.map((acc, accIdx) => {
                            const oct = keyAccOctaveForClef(acc, activeClef);
                            const pos = diatonicStepToStaffPos(acc.letter, oct, activeClef);
                            return (
                              <AccidentalGlyph
                                key={`mk-${accIdx}`}
                                type={acc.type === "sharp" ? "#" : "b"}
                                x={mx + repeatStartW + 8 + accIdx * 9}
                                y={staffBottomY - pos * HALF_SPACE}
                                size={13.5}
                              />
                            );
                          })}
                        </g>
                      )}

                      {/* Mid-score Time Signature Change */}
                      {hasMidTs && measure.timeSignature && (
                        <g>
                          <text
                            x={mx + repeatStartW + midKeyW + 10}
                            y={staffTopY + 17}
                            textAnchor="middle"
                            fontSize={17}
                            fontWeight={700}
                            fontFamily="Georgia, serif"
                            fill="#1c1714"
                          >
                            {measure.timeSignature.beats}
                          </text>
                          <text
                            x={mx + repeatStartW + midKeyW + 10}
                            y={staffTopY + 37}
                            textAnchor="middle"
                            fontSize={17}
                            fontWeight={700}
                            fontFamily="Georgia, serif"
                            fill="#1c1714"
                          >
                            {measure.timeSignature.beatValue}
                          </text>
                        </g>
                      )}

                      {/* Volta Ending Bracket (1. / 2. / 3., multi-bar aware) */}
                      {score.showStaff &&
                        (measure.ending === 1 || measure.ending === 2 || measure.ending === 3) &&
                        (() => {
                          const prevInRow = mIdx > 0 ? row.items[mIdx - 1]?.measure : undefined;
                          const nextInRow =
                            mIdx + 1 < row.items.length ? row.items[mIdx + 1]?.measure : undefined;
                          const prevGlobal =
                            barNumber > 1 ? visibleItems[barNumber - 2]?.measure : undefined;
                          const nextGlobal =
                            barNumber < visibleItems.length ? visibleItems[barNumber]?.measure : undefined;
                          const continuesFromPrevInRow = prevInRow?.ending === measure.ending;
                          const continuesFromPrevGlobal = prevGlobal?.ending === measure.ending;
                          const nextEnding = nextGlobal?.ending;
                          const endsHere =
                            Boolean(measure.repeatEnd) ||
                            (nextInRow?.ending !== measure.ending &&
                              nextEnding !== measure.ending &&
                              nextEnding !== undefined &&
                              nextEnding > measure.ending) ||
                            (measure.ending === 1 &&
                              nextInRow?.ending !== 1 &&
                              nextEnding !== 1);
                          const x0 = continuesFromPrevInRow ? mx : mx + 2;
                          const x1 = nextInRow?.ending === measure.ending ? mx + measureW : mx + measureW - 2;
                          const topY = staffTopY - 24;
                          const hookY = staffTopY - 12;
                          const dParts: string[] = [];
                          if (!continuesFromPrevGlobal && !continuesFromPrevInRow) {
                            dParts.push(`M ${x0} ${hookY} L ${x0} ${topY}`);
                          } else {
                            dParts.push(`M ${x0} ${topY}`);
                          }
                          dParts.push(`L ${x1} ${topY}`);
                          if (endsHere) {
                            dParts.push(`L ${x1} ${hookY}`);
                          }
                          return (
                            <g>
                              <path
                                d={dParts.join(" ")}
                                fill="none"
                                stroke="#1c1714"
                                strokeWidth={1.25}
                              />
                              {!continuesFromPrevInRow && (
                                <text
                                  x={mx + 7}
                                  y={staffTopY - 14}
                                  fontSize={11}
                                  fontWeight={700}
                                  fontFamily="Georgia, serif"
                                  fill="#1c1714"
                                >
                                  {measure.ending}.
                                </text>
                              )}
                            </g>
                          );
                        })()}

                      {/* Segno / Coda Markers & Mid-Score Tempo */}
                      {score.showStaff && measure.marker === "segno" && (
                        <text
                          x={mx + 6}
                          y={staffTopY - 14}
                          fontSize={18}
                          fontWeight={700}
                          fontFamily="'Segoe UI Symbol', Georgia, serif"
                          fill="#9a3412"
                        >
                          𝄋
                        </text>
                      )}
                      {score.showStaff && measure.marker === "coda" && (
                        <text
                          x={mx + 6}
                          y={staffTopY - 14}
                          fontSize={18}
                          fontWeight={700}
                          fontFamily="'Segoe UI Symbol', Georgia, serif"
                          fill="#9a3412"
                        >
                          𝄌
                        </text>
                      )}
                      {measure.tempo && (
                        <text
                          x={mx + (measure.marker ? 26 : 6)}
                          y={score.showStaff ? staffTopY - 15 : rowY + 14}
                          fontSize={10.5}
                          fontWeight={700}
                          fontFamily="Georgia, serif"
                          fill="#4a3f35"
                        >
                          ♩={measure.tempo}
                        </text>
                      )}
                      {measure.jump && jumpLabelMap[measure.jump] && (
                        <text
                          x={mx + measureW - 5}
                          y={score.showStaff ? staffTopY - 14 : rowY + 14}
                          textAnchor="end"
                          fontSize={10.5}
                          fontWeight={700}
                          fontStyle="italic"
                          fontFamily="Georgia, serif"
                          fill="#9a3412"
                        >
                          {jumpLabelMap[measure.jump]}
                        </text>
                      )}

                      {/* Multi-Measure Rest Block (e.g. 4-bar rest) */}
                      {score.showStaff && isMultiRest && (
                        <g
                          style={{ cursor: "pointer" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectMeasure(measure.id, "lead");
                          }}
                        >
                          <line
                            x1={mx + 22}
                            y1={staffTopY + 14}
                            x2={mx + 22}
                            y2={staffTopY + 26}
                            stroke="#1c1714"
                            strokeWidth={1.8}
                          />
                          <line
                            x1={mx + measureW - 22}
                            y1={staffTopY + 14}
                            x2={mx + measureW - 22}
                            y2={staffTopY + 26}
                            stroke="#1c1714"
                            strokeWidth={1.8}
                          />
                          <rect
                            x={mx + 22}
                            y={staffTopY + 17.5}
                            width={Math.max(16, measureW - 44)}
                            height={5}
                            fill="#1c1714"
                          />
                          <text
                            x={mx + measureW / 2}
                            y={staffTopY - 5}
                            textAnchor="middle"
                            fontSize={13}
                            fontWeight={700}
                            fontFamily="Georgia, serif"
                            fill="#1c1714"
                          >
                            {measure.multiRest}
                          </text>
                        </g>
                      )}

                      {/* Engraved Beams for Lead */}
                      {score.showStaff &&
                        !isMultiRest &&
                        beamGroups.map((grp, gi) =>
                          renderBeamsForGroup(
                            grp,
                            measure.notes,
                            noteXs,
                            measure.isBackingOnly ? "#6d6052" : "#1c1714",
                            `lead-b-${measure.id}-${gi}`
                          )
                        )}

                      {/* Triplet ("3") Brackets */}
                      {score.showStaff &&
                        !isMultiRest &&
                        tripletRuns.map((tr, tri) => {
                          const x1 = noteXs[tr.start] - 5;
                          const x2 = noteXs[tr.end] + 5;
                          const midX = (x1 + x2) / 2;
                          const topY =
                            Math.min(
                              staffTopY - 10,
                              ...measure.notes.slice(tr.start, tr.end + 1).map((_, k) => noteYs[tr.start + k] - 18)
                            ) - 4;
                          return (
                            <g key={`trip-${measure.id}-${tri}`}>
                              <path
                                d={`M ${x1} ${topY + 5} L ${x1} ${topY} L ${midX - 7} ${topY} M ${midX + 7} ${topY} L ${x2} ${topY} L ${x2} ${topY + 5}`}
                                fill="none"
                                stroke="#2b221b"
                                strokeWidth={1.0}
                              />
                              <text
                                x={midX}
                                y={topY + 3.5}
                                textAnchor="middle"
                                fontSize={10.5}
                                fontWeight={700}
                                fontStyle="italic"
                                fontFamily="Georgia, serif"
                                fill="#2b221b"
                              >
                                3
                              </text>
                            </g>
                          );
                        })}

                      {/* Phrasing Slur Arcs */}
                      {score.showStaff &&
                        !isMultiRest &&
                        slurSpans.map((sl, si) => {
                          const x1 = noteXs[sl.start];
                          const x2 = noteXs[sl.end];
                          const y1 = noteYs[sl.start];
                          const y2 = noteYs[sl.end];
                          const above = (staffPositions[sl.start] + staffPositions[sl.end]) / 2 >= 4;
                          const sy1 = above ? y1 - 10 : y1 + 10;
                          const sy2 = above ? y2 - 10 : y2 + 10;
                          const cy = (above ? Math.min(sy1, sy2) - 13 : Math.max(sy1, sy2) + 13);
                          return (
                            <path
                              key={`slur-${measure.id}-${si}`}
                              d={`M ${x1} ${sy1} Q ${(x1 + x2) / 2} ${cy} ${x2} ${sy2}`}
                              fill="none"
                              stroke="#2b221b"
                              strokeWidth={1.35}
                            />
                          );
                        })}

                      {/* Crescendo / Decrescendo Hairpins */}
                      {score.showStaff &&
                        !isMultiRest &&
                        hairpinSpans.map((hp, hi) => {
                          const hy = staffBottomY + 15;
                          return hp.kind === "cresc" ? (
                            <path
                              key={`hp-${measure.id}-${hi}`}
                              d={`M ${hp.x2} ${hy - 4} L ${hp.x1} ${hy} L ${hp.x2} ${hy + 4}`}
                              fill="none"
                              stroke="#3b3127"
                              strokeWidth={1.15}
                            />
                          ) : (
                            <path
                              key={`hp-${measure.id}-${hi}`}
                              d={`M ${hp.x1} ${hy - 4} L ${hp.x2} ${hy} L ${hp.x1} ${hy + 4}`}
                              fill="none"
                              stroke="#3b3127"
                              strokeWidth={1.15}
                            />
                          );
                        })}

                      {/* 8va / 8vb Octave Brackets */}
                      {score.showStaff &&
                        !isMultiRest &&
                        octaveSpans.map((os, oi) => {
                          const isUp = os.shift === 8;
                          const oy = isUp ? staffTopY - 18 : staffBottomY + 22;
                          return (
                            <g key={`oct-${measure.id}-${oi}`}>
                              <text
                                x={os.x1}
                                y={oy + 3}
                                fontSize={9.5}
                                fontWeight={700}
                                fontStyle="italic"
                                fontFamily="Georgia, serif"
                                fill="#4a3f35"
                              >
                                {isUp ? "8va" : "8vb"}
                              </text>
                              <line
                                x1={os.x1 + 19}
                                y1={oy}
                                x2={os.x2}
                                y2={oy}
                                stroke="#4a3f35"
                                strokeWidth={1.0}
                                strokeDasharray="3 2.5"
                              />
                              <line
                                x1={os.x2}
                                y1={oy}
                                x2={os.x2}
                                y2={oy + (isUp ? 5 : -5)}
                                stroke="#4a3f35"
                                strokeWidth={1.0}
                              />
                            </g>
                          );
                        })}

                      {/* Lead Notes */}
                      {!isMultiRest && measure.notes.map((ev, ni) => {
                        const nx = noteXs[ni];
                        const ny = noteYs[ni];
                        const staffPos = staffPositions[ni];
                        const spelled = spelledList[ni];
                        const isSelected =
                          selection.noteId === ev.id && selection.track === "lead";
                        const isPlaying = playingNoteId === ev.id;
                        const isCueNote = Boolean(measure.isBackingOnly || ev.isCue);
                        const activeColor = isPlaying
                          ? "#0f766e"
                          : isSelected
                          ? "#b45309"
                          : isCueNote
                          ? "#6d6052"
                          : "#1c1714";

                        const accSymbol =
                          !ev.isRest && ev.midi !== null
                            ? getDisplayedAccidental(ev.midi, activeKeyFifths, ev.accidentalPref)
                            : "";

                        const beamGrp = noteToGroup.get(ni);
                        const stemDown = beamGrp ? beamGrp.stemDown : staffPos >= 4;
                        const isHollow = ev.duration === "whole" || ev.duration === "half";
                        const hasStem = ev.duration !== "whole";
                        const flagCount: 0 | 1 | 2 | 3 =
                          !beamGrp && ev.duration === "thirty-second"
                            ? 3
                            : !beamGrp && ev.duration === "sixteenth"
                            ? 2
                            : !beamGrp && ev.duration === "eighth"
                            ? 1
                            : 0;

                        const stemX = stemDown ? nx - 5.1 : nx + 5.1;
                        let stemTipY = stemDown ? ny + stemLen : ny - stemLen;
                        if (beamGrp) {
                          const slope =
                            beamGrp.x2 > beamGrp.x1
                              ? (beamGrp.y2 - beamGrp.y1) / (beamGrp.x2 - beamGrp.x1)
                              : 0;
                          stemTipY = beamGrp.y1 + slope * (stemX - beamGrp.x1);
                        }

                        // Vertical harmony chord stack (optional polyphony)
                        const harmonySpecs =
                          !ev.isRest && ev.harmonyMidis?.length
                            ? ev.harmonyMidis.map((hm) => {
                                const hsp = spellMidiNote(hm, activeKeyFifths);
                                const hPos = getStaffPosition(hsp.diatonicStep, activeClef);
                                const hy = staffBottomY - hPos * HALF_SPACE;
                                const hAcc = getDisplayedAccidental(hm, activeKeyFifths);
                                const offsetX = Math.abs(hPos - staffPos) === 1 ? (stemDown ? -10 : 10) : 0;
                                return { hm, hPos, hy, hAcc, offsetX };
                              })
                            : [];
                        const allNoteYs = [ny, ...harmonySpecs.map((h) => h.hy)];
                        const stemStartY = stemDown ? Math.min(...allNoteYs) + 1 : Math.max(...allNoteYs) - 1;
                        if (harmonySpecs.length > 0 && !beamGrp) {
                          stemTipY = stemDown
                            ? Math.max(...allNoteYs) + stemLen
                            : Math.min(...allNoteYs) - stemLen;
                        }

                        const ledgerPositions: number[] = [];
                        if (spelled && score.showStaff) {
                          const allPositions = [staffPos, ...harmonySpecs.map((h) => h.hPos)];
                          const minPos = Math.min(...allPositions);
                          const maxPos = Math.max(...allPositions);
                          if (minPos <= -2) {
                            for (let p = -2; p >= minPos; p -= 2) ledgerPositions.push(p);
                          }
                          if (maxPos >= 10) {
                            for (let p = 10; p <= maxPos; p += 2) ledgerPositions.push(p);
                          }
                        }

                        const nextEv = measure.notes[ni + 1];
                        const drawTie =
                          ev.tied &&
                          !ev.isRest &&
                          nextEv &&
                          !nextEv.isRest &&
                          nextEv.midi === ev.midi;
                        const drawCrossBarOutTie =
                          ev.tied &&
                          !ev.isRest &&
                          ni === measure.notes.length - 1 &&
                          nextFirstNote &&
                          !nextFirstNote.isRest &&
                          nextFirstNote.midi === ev.midi;
                        const drawCrossBarInTie =
                          ni === 0 &&
                          !ev.isRest &&
                          prevLastNote &&
                          prevLastNote.tied &&
                          !prevLastNote.isRest &&
                          prevLastNote.midi === ev.midi;

                        return (
                          <g
                            key={ev.id}
                            style={{ cursor: "pointer" }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectNote(measure.id, ev.id, "lead");
                            }}
                          >
                            {(isSelected || isPlaying) && (() => {
                              const hlY = score.showStaff
                                ? Math.min(staffTopY - 12, ny - 12)
                                : Math.max(rowY + 4, staffTopY - 2);
                              const hlH = Math.max(24, rl.leadSectionH - (hlY - rowY));
                              return (
                                <rect
                                  data-editor-only="true"
                                  x={nx - 21}
                                  y={hlY}
                                  width={42}
                                  height={hlH}
                                  rx={6}
                                  fill={
                                    isPlaying
                                      ? "rgba(15, 118, 110, 0.14)"
                                      : "rgba(180, 83, 9, 0.11)"
                                  }
                                />
                              );
                            })()}

                            {score.showStaff && (
                              <g>
                                {ev.isRest ? (
                                  <RestGlyph
                                    duration={ev.duration}
                                    dotted={ev.dotted}
                                    doubleDotted={ev.doubleDotted}
                                    x={nx}
                                    staffTopY={staffTopY}
                                    color={activeColor}
                                  />
                                ) : (
                                  <g>
                                    {ledgerPositions.map((lp) => {
                                      const ly = staffBottomY - lp * HALF_SPACE;
                                      return (
                                        <line
                                          key={lp}
                                          x1={nx - 10}
                                          y1={ly}
                                          x2={nx + 10}
                                          y2={ly}
                                          stroke="#5c5146"
                                          strokeWidth={1.05}
                                        />
                                      );
                                    })}

                                    {ev.graceNotes && ev.graceNotes.length > 0 && (
                                      <GraceNotesGlyph
                                        graceMidis={ev.graceNotes}
                                        hostX={nx}
                                        hostY={ny}
                                        hostHasAccidental={Boolean(accSymbol)}
                                        staffBottomY={staffBottomY}
                                        keyFifths={activeKeyFifths}
                                        clef={activeClef}
                                        color={activeColor}
                                      />
                                    )}

                                    {/* Arpeggio roll (𝆃) for vertical chords */}
                                    {ev.arpeggio && harmonySpecs.length > 0 && (() => {
                                      const topY = Math.min(...allNoteYs) - 5;
                                      const botY = Math.max(...allNoteYs) + 5;
                                      const ax = nx - (accSymbol ? 22 : 13);
                                      let d = `M ${ax} ${botY}`;
                                      for (let y = botY; y > topY; y -= 6) {
                                        d += ` Q ${ax - 2.4} ${y - 1.5} ${ax} ${y - 3} Q ${ax + 2.4} ${y - 4.5} ${ax} ${Math.max(topY, y - 6)}`;
                                      }
                                      return (
                                        <path
                                          d={d}
                                          fill="none"
                                          stroke={activeColor}
                                          strokeWidth={1.3}
                                          strokeLinecap="round"
                                        />
                                      );
                                    })()}

                                    {/* Slide / Glissando (Vuốt ngón) approach line */}
                                    {ev.ornament === "slide" && (
                                      <line
                                        x1={nx - 16}
                                        y1={ny + 8}
                                        x2={nx - 6.5}
                                        y2={ny + 1}
                                        stroke={activeColor}
                                        strokeWidth={1.45}
                                        strokeLinecap="round"
                                      />
                                    )}

                                    {accSymbol && (
                                      <AccidentalGlyph
                                        type={accSymbol}
                                        x={nx - 13.5}
                                        y={ny}
                                        color={activeColor}
                                        size={15}
                                      />
                                    )}

                                    {/* Vertical Chord Harmony Noteheads */}
                                    {harmonySpecs.map((hs, hi) => (
                                      <g key={`hm-${hi}`}>
                                        {hs.hAcc && (
                                          <AccidentalGlyph
                                            type={hs.hAcc}
                                            x={nx + hs.offsetX - 13.5}
                                            y={hs.hy}
                                            color={activeColor}
                                            size={14}
                                          />
                                        )}
                                        <ellipse
                                          cx={nx + hs.offsetX}
                                          cy={hs.hy}
                                          rx={ev.duration === "whole" ? 6.6 : 5.7}
                                          ry={4.1}
                                          transform={
                                            ev.duration === "whole"
                                              ? undefined
                                              : `rotate(-22 ${nx + hs.offsetX} ${hs.hy})`
                                          }
                                          fill={isHollow ? "#fffdf7" : activeColor}
                                          stroke={activeColor}
                                          strokeWidth={isHollow ? 2.0 : 1.0}
                                        />
                                      </g>
                                    ))}

                                    {/* Calligraphic tilted oval notehead */}
                                    <ellipse
                                      cx={nx}
                                      cy={ny}
                                      rx={ev.duration === "whole" ? 6.8 : 5.9}
                                      ry={4.25}
                                      transform={
                                        ev.duration === "whole"
                                          ? undefined
                                          : `rotate(-22 ${nx} ${ny})`
                                      }
                                      fill={isHollow ? "#fffdf7" : activeColor}
                                      stroke={activeColor}
                                      strokeWidth={isHollow ? 2.0 : 1.0}
                                    />

                                    {/* Stem & single calligraphic flag (when not beamed) */}
                                    {hasStem && (
                                      <g>
                                        <line
                                          x1={stemX}
                                          y1={stemStartY}
                                          x2={stemX}
                                          y2={stemTipY}
                                          stroke={activeColor}
                                          strokeWidth={1.4}
                                        />
                                        {(flagCount === 1 || flagCount === 2 || flagCount === 3) && (
                                          <SingleFlag
                                            stemX={stemX}
                                            tipY={stemTipY}
                                            stemDown={stemDown}
                                            count={flagCount}
                                            color={activeColor}
                                          />
                                        )}
                                      </g>
                                    )}

                                    {(ev.dotted || ev.doubleDotted) && (
                                      <circle
                                        cx={nx + 10.5}
                                        cy={staffPos % 2 === 0 ? ny - 3 : ny}
                                        r={2.1}
                                        fill={activeColor}
                                      />
                                    )}
                                    {ev.doubleDotted && (
                                      <circle
                                        cx={nx + 15.5}
                                        cy={staffPos % 2 === 0 ? ny - 3 : ny}
                                        r={2.1}
                                        fill={activeColor}
                                      />
                                    )}

                                    {/* Articulation Marks (notehead side, opposite stem) */}
                                    {ev.articulation && (() => {
                                      const artY = stemDown ? ny - 10.5 : ny + 11.5;
                                      if (ev.articulation === "staccato") {
                                        return <circle cx={nx} cy={artY} r={1.85} fill={activeColor} />;
                                      }
                                      if (ev.articulation === "tenuto") {
                                        return (
                                          <line
                                            x1={nx - 5}
                                            y1={artY}
                                            x2={nx + 5}
                                            y2={artY}
                                            stroke={activeColor}
                                            strokeWidth={1.7}
                                            strokeLinecap="round"
                                          />
                                        );
                                      }
                                      if (ev.articulation === "accent") {
                                        return (
                                          <path
                                            d={`M ${nx - 5.5} ${artY - 3} L ${nx + 5.5} ${artY} L ${nx - 5.5} ${artY + 3}`}
                                            fill="none"
                                            stroke={activeColor}
                                            strokeWidth={1.45}
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                          />
                                        );
                                      }
                                      return (
                                        <path
                                          d={`M ${nx - 3.8} ${artY + 3} L ${nx} ${artY - 4.5} L ${nx + 3.8} ${artY + 3}`}
                                          fill="none"
                                          stroke={activeColor}
                                          strokeWidth={1.6}
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                        />
                                      );
                                    })()}

                                    {/* Ornaments (Trill, Mordent, Turn, Rung hơi R, Đánh lưỡi X) */}
                                    {ev.ornament && ev.ornament !== "slide" && (() => {
                                      const ornY = Math.min(staffTopY - 8, ny - 15);
                                      if (ev.ornament === "trill") {
                                        return (
                                          <g>
                                            <text
                                              x={nx - 5}
                                              y={ornY}
                                              fontSize={11.5}
                                              fontWeight={700}
                                              fontStyle="italic"
                                              fontFamily="Georgia, serif"
                                              fill="#1c1714"
                                            >
                                              tr
                                            </text>
                                            <path
                                              d={`M ${nx + 5} ${ornY - 3} q 2.2 -2.6 4.4 0 t 4.4 0 t 4.4 0`}
                                              fill="none"
                                              stroke="#1c1714"
                                              strokeWidth={1.15}
                                            />
                                          </g>
                                        );
                                      }
                                      if (ev.ornament === "mordent") {
                                        return (
                                          <path
                                            d={`M ${nx - 7} ${ornY - 2} l 3 -3.5 l 2.5 3.5 l 3 -3.5 l 2.5 3.5`}
                                            fill="none"
                                            stroke="#1c1714"
                                            strokeWidth={1.3}
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                          />
                                        );
                                      }
                                      if (ev.ornament === "turn") {
                                        return (
                                          <text
                                            x={nx}
                                            y={ornY + 1}
                                            textAnchor="middle"
                                            fontSize={14}
                                            fontWeight={700}
                                            fontFamily="'Segoe UI Symbol', Georgia, serif"
                                            fill="#1c1714"
                                          >
                                            ∽
                                          </text>
                                        );
                                      }
                                      if (ev.ornament === "vibrato") {
                                        return (
                                          <text
                                            x={nx}
                                            y={ornY}
                                            textAnchor="middle"
                                            fontSize={10.5}
                                            fontWeight={700}
                                            fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                            fill="#9a3412"
                                          >
                                            R~
                                          </text>
                                        );
                                      }
                                      return (
                                        <text
                                          x={nx}
                                          y={ornY}
                                          textAnchor="middle"
                                          fontSize={10.5}
                                          fontWeight={700}
                                          fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                          fill="#9a3412"
                                        >
                                          X
                                        </text>
                                      );
                                    })()}

                                    {/* Fermata (𝄐) */}
                                    {ev.fermata && (() => {
                                      const fy = Math.min(staffTopY - 12, ny - 16) - (ev.ornament ? 10 : 0);
                                      return (
                                        <g>
                                          <path
                                            d={`M ${nx - 8.5} ${fy + 3} Q ${nx} ${fy - 8.5} ${nx + 8.5} ${fy + 3}`}
                                            fill="none"
                                            stroke={activeColor}
                                            strokeWidth={1.6}
                                            strokeLinecap="round"
                                          />
                                          <circle cx={nx} cy={fy + 1.2} r={1.6} fill={activeColor} />
                                        </g>
                                      );
                                    })()}

                                    {/* Same-measure Tie */}
                                    {drawTie && (
                                      <path
                                        d={`M ${nx + 5} ${ny + (stemDown ? -7 : 7)} Q ${(nx + noteXs[ni + 1]) / 2} ${ny + (stemDown ? -16 : 16)} ${noteXs[ni + 1] - 5} ${ny + (stemDown ? -7 : 7)}`}
                                        fill="none"
                                        stroke={activeColor}
                                        strokeWidth={1.5}
                                      />
                                    )}

                                    {/* Cross-barline Outgoing Tie (single continuous arc on same row) */}
                                    {drawCrossBarOutTie &&
                                      (sameRowNext && nextBarFirstX !== undefined ? (
                                        <path
                                          d={`M ${nx + 5} ${ny + (stemDown ? -7 : 7)} Q ${(nx + nextBarFirstX) / 2} ${ny + (stemDown ? -16 : 16)} ${nextBarFirstX - 5} ${ny + (stemDown ? -7 : 7)}`}
                                          fill="none"
                                          stroke={activeColor}
                                          strokeWidth={1.5}
                                        />
                                      ) : (
                                        <path
                                          d={`M ${nx + 5} ${ny + (stemDown ? -7 : 7)} Q ${(nx + mx + measureW) / 2} ${ny + (stemDown ? -13 : 13)} ${mx + measureW + 2} ${ny + (stemDown ? -10 : 10)}`}
                                          fill="none"
                                          stroke={activeColor}
                                          strokeWidth={1.5}
                                        />
                                      ))}

                                    {/* Cross-barline Incoming Tie (only after row break / non-adjacent bar) */}
                                    {drawCrossBarInTie && !sameRowPrev && (
                                      <path
                                        d={`M ${mx - 2} ${ny + (stemDown ? -10 : 10)} Q ${(mx + nx) / 2} ${ny + (stemDown ? -13 : 13)} ${nx - 5} ${ny + (stemDown ? -7 : 7)}`}
                                        fill="none"
                                        stroke={activeColor}
                                        strokeWidth={1.5}
                                      />
                                    )}

                                    {ev.breathMark && (
                                      <text
                                        x={nx + 15}
                                        y={staffTopY - 8}
                                        fontSize={16}
                                        fontWeight={700}
                                        fontFamily="Georgia, serif"
                                        fill="#1c1714"
                                      >
                                        ’
                                      </text>
                                    )}

                                    {/* Dynamic Marking (pp..ff) */}
                                    {ev.dynamic && (
                                      <text
                                        x={nx}
                                        y={staffBottomY + 17}
                                        textAnchor="middle"
                                        fontSize={12.5}
                                        fontWeight={700}
                                        fontStyle="italic"
                                        fontFamily="'Cormorant Garamond', Georgia, serif"
                                        fill="#2b221b"
                                      >
                                        {ev.dynamic}
                                      </text>
                                    )}

                                    {/* Expression / Tempo Text (rit., dolce, a tempo) */}
                                    {ev.expression && (
                                      <text
                                        x={nx}
                                        y={staffBottomY + (ev.dynamic ? 27 : 16)}
                                        textAnchor="middle"
                                        fontSize={10.5}
                                        fontStyle="italic"
                                        fontFamily="Georgia, serif"
                                        fill="#5c4f42"
                                      >
                                        {ev.expression}
                                      </text>
                                    )}
                                  </g>
                                )}
                              </g>
                            )}

                            {/* Note Name Label (ABC or Do Re Mi) */}
                            {(labelMode === "abc" || labelMode === "solfege") && (() => {
                              const formatPitch = (sp: { letter: string; accidental: "" | "#" | "b"; label: string }) =>
                                labelMode === "solfege"
                                  ? formatSolfegeLabel(sp.letter, sp.accidental)
                                  : sp.label;
                              return (
                                <text
                                  x={nx}
                                  y={noteNameY}
                                  textAnchor="middle"
                                  fontSize={labelMode === "solfege" ? (noteCount >= 8 ? 8.5 : 10) : noteCount >= 8 ? 9.5 : 11}
                                  fontWeight={isSelected || isPlaying ? 700 : 600}
                                  fontStyle={isCueNote ? "italic" : undefined}
                                  fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                  fill={ev.isRest ? "#a39482" : activeColor}
                                >
                                  {ev.isRest ? (
                                    "Rest"
                                  ) : (
                                    <>
                                      {!isCueNote && ev.graceNotes && ev.graceNotes.length > 0 && (
                                        <tspan fontSize={8} fontWeight={500} fill="#8a7c6b">
                                          {ev.graceNotes
                                            .map((gm) => formatPitch(spellMidiNote(gm, score.keyFifths)))
                                            .join("")}
                                          ›
                                        </tspan>
                                      )}
                                      {spelled
                                        ? isCueNote
                                          ? `(${formatPitch(spelled)})`
                                          : formatPitch(spelled)
                                        : ""}
                                    </>
                                  )}
                                </text>
                              );
                            })()}

                            {/* Jianpu (Numbered Musical Notation) */}
                            {labelMode === "jianpu" && (() => {
                              const jp = midiToJianpu(
                                ev.isRest ? null : ev.midi,
                                activeKeyFifths,
                                ev.accidentalPref
                              );
                              const decor = getJianpuDurationDecor(
                                ev.duration,
                                ev.dotted,
                                ev.doubleDotted
                              );
                              const jpFontSize = noteCount >= 8 ? 11.5 : 13;
                              const jpColor = ev.isRest ? "#a39482" : activeColor;
                              const accGlyph =
                                jp.accidental === "#" ? "♯" : jp.accidental === "b" ? "♭" : "";
                              const dotCount = Math.min(Math.abs(jp.octaveOffset), 2);
                              const dotStep = 3.2;
                              const baseTopY = jianpuY - jpFontSize + 1.5;
                              const baseBotY = jianpuY + 4 + (decor.underlines > 0 ? decor.underlines * 2.5 : 0);
                              const suffixText =
                                !ev.isRest && decor.dashes > 0
                                  ? decor.dashes === 1
                                    ? " -"
                                    : " - - -"
                                  : "";
                              const dotText =
                                decor.dots === 2 ? "··" : decor.dots === 1 ? "·" : "";
                              return (
                                <g className="jianpu-glyph">
                                  {/* Accidental */}
                                  {accGlyph && !ev.isRest && (
                                    <text
                                      x={nx - (jpFontSize * 0.42)}
                                      y={jianpuY - jpFontSize * 0.35}
                                      textAnchor="end"
                                      fontSize={jpFontSize * 0.68}
                                      fontWeight={700}
                                      fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                      fill={jpColor}
                                    >
                                      {accGlyph}
                                    </text>
                                  )}
                                  {/* Main degree digit (1..7 or 0) */}
                                  <text
                                    x={nx}
                                    y={jianpuY}
                                    textAnchor="middle"
                                    fontSize={jpFontSize}
                                    fontWeight={isSelected || isPlaying ? 800 : 700}
                                    fontFamily="'JetBrains Mono', 'Plus Jakarta Sans', system-ui, sans-serif"
                                    fill={jpColor}
                                  >
                                    {jp.digit}
                                    {(dotText || suffixText) && (
                                      <tspan fontSize={jpFontSize * 0.85} fontWeight={600}>
                                        {dotText}
                                        {suffixText}
                                      </tspan>
                                    )}
                                  </text>
                                  {/* Underlines for 8th / 16th / 32nd */}
                                  {Array.from({ length: decor.underlines }).map((_, ui) => (
                                    <line
                                      key={`jpu-${ui}`}
                                      x1={nx - 5.5}
                                      y1={jianpuY + 2.5 + ui * 2.5}
                                      x2={nx + 5.5}
                                      y2={jianpuY + 2.5 + ui * 2.5}
                                      stroke={jpColor}
                                      strokeWidth={1.15}
                                      strokeLinecap="round"
                                    />
                                  ))}
                                  {/* Octave dots above (high) */}
                                  {jp.octaveOffset > 0 &&
                                    !ev.isRest &&
                                    Array.from({ length: dotCount }).map((_, di) => (
                                      <circle
                                        key={`jpda-${di}`}
                                        cx={nx}
                                        cy={baseTopY - di * dotStep}
                                        r={1.35}
                                        fill={jpColor}
                                      />
                                    ))}
                                  {/* Octave dots below (low) */}
                                  {jp.octaveOffset < 0 &&
                                    !ev.isRest &&
                                    Array.from({ length: dotCount }).map((_, di) => (
                                      <circle
                                        key={`jpdb-${di}`}
                                        cx={nx}
                                        cy={baseBotY + di * dotStep}
                                        r={1.35}
                                        fill={jpColor}
                                      />
                                    ))}
                                </g>
                              );
                            })()}

                            {/* Synced Instrument Fingering Diagram OR 6-String Guitar TAB Fret Numbers */}
                            {score.showFingeringTabs && !isCueNote && !ev.isRest && ev.midi !== null && (
                              isGuitarLead ? (() => {
                                const tabStaffTopY = tabY + 8;
                                const tabGap = 7;
                                const usedStrings = new Set<number>();
                                const allMidis = [ev.midi, ...(ev.harmonyMidis ?? [])];
                                const frets = allMidis
                                  .map((mVal) => {
                                    const tf = getGuitarStringFret(
                                      mVal,
                                      score.instrumentKey,
                                      score.notationMode ?? "transposing",
                                      usedStrings
                                    );
                                    if (tf) usedStrings.add(tf.string);
                                    return tf;
                                  })
                                  .filter((x): x is { string: 1 | 2 | 3 | 4 | 5 | 6; fret: number } => Boolean(x));

                                return (
                                  <g>
                                    {frets.map((tf, fi) => {
                                      const fy = tabStaffTopY + (tf.string - 1) * tabGap;
                                      const boxW = tf.fret >= 10 ? 15 : 11;
                                      return (
                                        <g key={`gtf-${fi}`}>
                                          <rect
                                            x={nx - boxW / 2}
                                            y={fy - 5.2}
                                            width={boxW}
                                            height={10.4}
                                            rx={2}
                                            fill={
                                              isPlaying
                                                ? "#e6f4f1"
                                                : isSelected
                                                ? "#fef3c7"
                                                : "#fffdf7"
                                            }
                                          />
                                          <text
                                            x={nx}
                                            y={fy + 3.4}
                                            textAnchor="middle"
                                            fontSize={10.2}
                                            fontWeight={isSelected || isPlaying ? 800 : 700}
                                            fontFamily="'JetBrains Mono', 'Plus Jakarta Sans', monospace"
                                            fill={isPlaying || isSelected ? activeColor : "#1c1714"}
                                          >
                                            {tf.fret}
                                          </text>
                                        </g>
                                      );
                                    })}
                                  </g>
                                );
                              })() : (
                                <FingeringDiagram
                                  midi={ev.midi}
                                  instrument={score.instrument}
                                  instrumentKey={score.instrumentKey}
                                  notationMode={score.notationMode}
                                  orientation="angled"
                                  x={nx - tabWidth / 2}
                                  y={tabY + ((isTallWindLead ? 58 : 46) - tabHeight) / 2}
                                  width={tabWidth}
                                  height={tabHeight}
                                  asSvgGroup
                                  highlight={isSelected || isPlaying}
                                />
                              )
                            )}
                            {!score.showStaff && score.showFingeringTabs && ev.isRest && (
                              <text
                                x={nx}
                                y={tabY + (isTallWindLead ? 32 : 26)}
                                textAnchor="middle"
                                fontSize={12}
                                fontWeight={600}
                                fontFamily="Georgia, serif"
                                fill="#a39482"
                              >
                                —
                              </text>
                            )}
                            {score.showFingeringTabs && ev.isCue && !measure.isBackingOnly && !ev.isRest && (
                              <text
                                x={nx}
                                y={tabY + 26}
                                textAnchor="middle"
                                fontSize={9.5}
                                fontStyle="italic"
                                fontFamily="Georgia, serif"
                                fill="#9c8d7a"
                              >
                                (cue)
                              </text>
                            )}

                            {/* Lyric Syllable */}
                            {score.showLyrics && ev.lyric && (
                              <text
                                x={nx}
                                y={lyricY}
                                textAnchor="middle"
                                fontSize={lyricFontSize}
                                fontFamily="'Cormorant Garamond', Georgia, serif"
                                fontWeight={600}
                                fill={isSelected || isPlaying ? activeColor : "#2b221b"}
                              >
                                {ev.lyric}
                              </text>
                            )}
                          </g>
                        );
                      })}

                      {/* Right Barline on Guitar TAB Staff */}
                      {isGuitarLead && score.showFingeringTabs && (
                        <line
                          x1={mx + measureW}
                          y1={tabY + 8}
                          x2={mx + measureW}
                          y2={tabY + 8 + 35}
                          stroke="#5c4f42"
                          strokeWidth={isLastMeasure ? 2.4 : 1.05}
                        />
                      )}

                      {/* Right Barline (Repeat End :| / Final |] / Double || / Normal) */}
                      {score.showStaff ? (
                        measure.repeatEnd ? (
                          <g>
                            {(measure.repeatCount ?? 2) > 2 && (
                              <text
                                x={mx + measureW - 10}
                                y={staffTopY - 8}
                                fontSize={10}
                                fontWeight={700}
                                fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                textAnchor="end"
                                fill="#1c1714"
                              >
                                ×{measure.repeatCount}
                              </text>
                            )}
                            <circle cx={mx + measureW - 10.5} cy={staffTopY + 15} r={1.8} fill="#1c1714" />
                            <circle cx={mx + measureW - 10.5} cy={staffTopY + 25} r={1.8} fill="#1c1714" />
                            <line
                              x1={mx + measureW - 6}
                              y1={staffTopY}
                              x2={mx + measureW - 6}
                              y2={staffBottomY}
                              stroke="#1c1714"
                              strokeWidth={1.1}
                            />
                            <line
                              x1={mx + measureW - 1}
                              y1={staffTopY}
                              x2={mx + measureW - 1}
                              y2={staffBottomY}
                              stroke="#1c1714"
                              strokeWidth={3.0}
                            />
                          </g>
                        ) : measure.barline === "final" || (isLastMeasure && measure.barline !== "double") ? (
                          <g>
                            <line
                              x1={mx + measureW - 5}
                              y1={staffTopY}
                              x2={mx + measureW - 5}
                              y2={staffBottomY}
                              stroke="#1c1714"
                              strokeWidth={1.1}
                            />
                            <line
                              x1={mx + measureW}
                              y1={staffTopY}
                              x2={mx + measureW}
                              y2={staffBottomY}
                              stroke="#1c1714"
                              strokeWidth={3.2}
                            />
                          </g>
                        ) : measure.barline === "double" ? (
                          <g>
                            <line
                              x1={mx + measureW - 4}
                              y1={staffTopY}
                              x2={mx + measureW - 4}
                              y2={staffBottomY}
                              stroke="#1c1714"
                              strokeWidth={1.15}
                            />
                            <line
                              x1={mx + measureW}
                              y1={staffTopY}
                              x2={mx + measureW}
                              y2={staffBottomY}
                              stroke="#1c1714"
                              strokeWidth={1.15}
                            />
                          </g>
                        ) : (
                          <line
                            x1={mx + measureW}
                            y1={staffTopY}
                            x2={mx + measureW}
                            y2={staffBottomY}
                            stroke="#4c4238"
                            strokeWidth={1.15}
                          />
                        )
                      ) : (
                        <line
                          x1={mx + measureW}
                          y1={rowY + 18}
                          x2={mx + measureW}
                          y2={rowY + rl.leadSectionH - 10}
                          stroke="#d4c7b4"
                          strokeWidth={1}
                          strokeDasharray="3 3"
                        />
                      )}
                    </g>
                  );
                  });
                })()}

                {/* Synchronized Track 2 Staff (Backing / Duet) */}
                {showTrack2 && (
                  <g>
                    {[0, 1, 2, 3, 4].map((lineIdx) => (
                      <line
                        key={`t2-line-${lineIdx}`}
                        x1={MARGIN_X}
                        y1={track2StaffTopY + lineIdx * LINE_GAP}
                        x2={MARGIN_X + rowDrawnW}
                        y2={track2StaffTopY + lineIdx * LINE_GAP}
                        stroke="#5c5146"
                        strokeWidth={1.0}
                      />
                    ))}
                    <line
                      x1={MARGIN_X}
                      y1={track2StaffTopY}
                      x2={MARGIN_X}
                      y2={track2StaffBottomY}
                      stroke="#1c1714"
                      strokeWidth={1.5}
                    />
                    <ClefGlyph clef={defaultTrack2Clef} x={MARGIN_X + 2} y={track2StaffTopY} />
                    {keyInfo.accidentals.map((acc, accIdx) => {
                      const oct = keyAccOctaveForClef(acc, defaultTrack2Clef);
                      const pos = diatonicStepToStaffPos(acc.letter, oct, defaultTrack2Clef);
                      const ay = track2StaffBottomY - pos * HALF_SPACE;
                      return (
                        <AccidentalGlyph
                          key={`t2-acc-${acc.letter}-${accIdx}`}
                          type={acc.type === "sharp" ? "#" : "b"}
                          x={MARGIN_X + clefW + accIdx * 11 + 4}
                          y={ay}
                          size={15}
                        />
                      );
                    })}
                    {isFirstRow && (
                      <g>
                        <text
                          x={MARGIN_X + clefW + keySigW + 14}
                          y={track2StaffTopY + 17}
                          textAnchor="middle"
                          fontSize={19}
                          fontWeight={700}
                          fontFamily="Georgia, serif"
                          fill="#1c1714"
                        >
                          {score.timeSignature.beats}
                        </text>
                        <text
                          x={MARGIN_X + clefW + keySigW + 14}
                          y={track2StaffTopY + 37}
                          textAnchor="middle"
                          fontSize={19}
                          fontWeight={700}
                          fontFamily="Georgia, serif"
                          fill="#1c1714"
                        >
                          {score.timeSignature.beatValue}
                        </text>
                      </g>
                    )}

                    {/* Track 2 Measures */}
                    {row.items.map(({ measure, barNumber }, mIdx) => {
                      const isLastMeasure =
                        barNumber === visibleItems[visibleItems.length - 1]?.barNumber;
                      const measureW =
                        rowMeasureWidths[mIdx] ?? usableW / Math.max(1, row.items.length);
                      const mx = rowMeasureXs[mIdx] ?? MARGIN_X + preambleW;
                      const isSelectedT2Measure =
                        selection.measureId === measure.id && selection.track === "backing";
                      const t2Ctx = measureCtxById.get(measure.id);
                      const t2Key = t2Ctx?.keyFifths ?? score.keyFifths;
                      const t2CapBeats = getMeasureCapacityBeats(t2Ctx?.timeSignature ?? score.timeSignature);
                      const t2Notes = measure.backingNotes ?? [];
                      const t2UsedBeats = t2Notes.reduce(
                        (sum, ev) => sum + getEventBeats(ev),
                        0
                      );
                      const t2Overfilled = !measure.isPickup && t2UsedBeats > t2CapBeats + 0.01;

                      const innerPadL = 16;
                      const innerPadR = 14;
                      const innerW = Math.max(40, measureW - innerPadL - innerPadR);
                      const weights = t2Notes.map((ev) =>
                        Math.max(0.85, Math.sqrt(getEventBeats(ev)))
                      );
                      const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
                      let running = 0;
                      const noteXs = t2Notes.map((_, ni) => {
                        const cx =
                          mx +
                          innerPadL +
                          ((running + weights[ni] * 0.5) / totalWeight) * innerW;
                        running += weights[ni];
                        return cx;
                      });

                      const t2Spelled = t2Notes.map((ev) =>
                        !ev.isRest && ev.midi !== null
                          ? spellMidiNote(ev.midi, t2Key, ev.accidentalPref)
                          : null
                      );
                      const t2Positions = t2Spelled.map((sp) =>
                        sp ? getStaffPosition(sp.diatonicStep, defaultTrack2Clef) : 4
                      );
                      const t2Ys = t2Positions.map((pos) => track2StaffBottomY - pos * HALF_SPACE);

                      const { groups: t2Beams, noteToGroup: t2NoteToGroup } = computeBeamGroups(
                        t2Notes,
                        noteXs,
                        t2Ys,
                        t2Positions,
                        28
                      );

                      const t2TabW = Math.min(
                        58,
                        Math.max(26, innerW / Math.max(t2Notes.length, 1) - 3)
                      );
                      const t2TabH = Math.round((t2TabW / 88) * 58);

                      return (
                        <g key={`t2-${measure.id}`}>
                          {isSelectedT2Measure && !readOnly && (
                            <rect
                              data-editor-only="true"
                              x={mx + 1}
                              y={track2StaffTopY - 14}
                              width={measureW - 2}
                              height={rl.track2SectionH - 10}
                              rx={6}
                              fill="rgba(15, 118, 110, 0.065)"
                              stroke="rgba(15, 118, 110, 0.42)"
                              strokeWidth={1}
                              strokeDasharray="4 3"
                            />
                          )}

                          <rect
                            data-editor-only="true"
                            x={mx}
                            y={track2StaffTopY - 18}
                            width={measureW}
                            height={track2StaffH + 38}
                            fill="transparent"
                            style={{ cursor: readOnly ? "pointer" : "crosshair" }}
                            onClick={(e) =>
                              handleMeasureStaffClick(e, measure.id, track2StaffBottomY, "backing", noteXs)
                            }
                          />

                          {/* Empty Track 2 prompt cleanly tucked BELOW staff lines */}
                          {!readOnly && t2Notes.length === 0 && (
                            <text
                              data-editor-only="true"
                              x={mx + measureW / 2}
                              y={track2StaffBottomY + 15}
                              textAnchor="middle"
                              fontSize={9.5}
                              fontStyle="italic"
                              fill="#a39482"
                              fontFamily="Georgia, serif"
                              style={{ pointerEvents: "none" }}
                            >
                              Click staff to add {track2Label}
                            </text>
                          )}

                          {!readOnly && (isSelectedT2Measure || t2Overfilled) && (
                            <text
                              data-editor-only="true"
                              x={mx + measureW - 6}
                              y={track2StaffTopY - 8}
                              textAnchor="end"
                              fontSize={9}
                              fontWeight={600}
                              fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                              fill={t2Overfilled ? "#b91c1c" : "#0f766e"}
                            >
                              {Number(t2UsedBeats.toFixed(2))}/{t2CapBeats} beats
                            </text>
                          )}

                          {/* Engraved Beams for Track 2 */}
                          {t2Beams.map((grp, gi) =>
                            renderBeamsForGroup(
                              grp,
                              t2Notes,
                              noteXs,
                              "#3d332a",
                              `t2-b-${measure.id}-${gi}`
                            )
                          )}

                          {/* Track 2 Notes */}
                          {t2Notes.map((ev, ni) => {
                            const nx = noteXs[ni];
                            const ny = t2Ys[ni];
                            const staffPos = t2Positions[ni];
                            const spelled = t2Spelled[ni];
                            const isSelected =
                              selection.noteId === ev.id && selection.track === "backing";
                            const isPlaying = playingBackingNoteId === ev.id;
                            const activeColor = isPlaying
                              ? "#0f766e"
                              : isSelected
                              ? "#b45309"
                              : "#3d332a";

                            const accSymbol =
                              !ev.isRest && ev.midi !== null
                                ? getDisplayedAccidental(ev.midi, score.keyFifths, ev.accidentalPref)
                                : "";

                            const beamGrp = t2NoteToGroup.get(ni);
                            const stemDown = beamGrp ? beamGrp.stemDown : staffPos >= 4;
                            const isHollow = ev.duration === "whole" || ev.duration === "half";
                            const hasStem = ev.duration !== "whole";
                            const flagCount =
                              !beamGrp && ev.duration === "sixteenth"
                                ? 2
                                : !beamGrp && ev.duration === "eighth"
                                ? 1
                                : 0;

                            const stemX = stemDown ? nx - 5.0 : nx + 5.0;
                            let stemTipY = stemDown ? ny + 28 : ny - 28;
                            if (beamGrp) {
                              const slope =
                                beamGrp.x2 > beamGrp.x1
                                  ? (beamGrp.y2 - beamGrp.y1) / (beamGrp.x2 - beamGrp.x1)
                                  : 0;
                              stemTipY = beamGrp.y1 + slope * (stemX - beamGrp.x1);
                            }

                            const ledgerPositions: number[] = [];
                            if (spelled) {
                              if (staffPos <= -2) {
                                for (let p = -2; p >= staffPos; p -= 2) ledgerPositions.push(p);
                              } else if (staffPos >= 10) {
                                for (let p = 10; p <= staffPos; p += 2) ledgerPositions.push(p);
                              }
                            }

                            const nextEv = t2Notes[ni + 1];
                            const drawTie =
                              ev.tied &&
                              !ev.isRest &&
                              nextEv &&
                              !nextEv.isRest &&
                              nextEv.midi === ev.midi;

                            return (
                              <g
                                key={ev.id}
                                style={{ cursor: "pointer" }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectNote(measure.id, ev.id, "backing");
                                }}
                              >
                                {(isSelected || isPlaying) && (
                                  <rect
                                    data-editor-only="true"
                                    x={nx - 18}
                                    y={track2StaffTopY - 12}
                                    width={36}
                                    height={rl.track2SectionH - 14}
                                    rx={5}
                                    fill={
                                      isPlaying
                                        ? "rgba(15, 118, 110, 0.16)"
                                        : "rgba(180, 83, 9, 0.12)"
                                    }
                                  />
                                )}

                                {ev.isRest ? (
                                  <RestGlyph
                                    duration={ev.duration}
                                    dotted={ev.dotted}
                                    x={nx}
                                    staffTopY={track2StaffTopY}
                                    color={activeColor}
                                  />
                                ) : (
                                  <g>
                                    {ledgerPositions.map((lp) => (
                                      <line
                                        key={lp}
                                        x1={nx - 9}
                                        y1={track2StaffBottomY - lp * HALF_SPACE}
                                        x2={nx + 9}
                                        y2={track2StaffBottomY - lp * HALF_SPACE}
                                        stroke="#5c5146"
                                        strokeWidth={1.05}
                                      />
                                    ))}
                                    {ev.graceNotes && ev.graceNotes.length > 0 && (
                                      <GraceNotesGlyph
                                        graceMidis={ev.graceNotes}
                                        hostX={nx}
                                        hostY={ny}
                                        hostHasAccidental={Boolean(accSymbol)}
                                        staffBottomY={track2StaffBottomY}
                                        keyFifths={score.keyFifths}
                                        color={activeColor}
                                      />
                                    )}

                                    {accSymbol && (
                                      <AccidentalGlyph
                                        type={accSymbol}
                                        x={nx - 12.5}
                                        y={ny}
                                        color={activeColor}
                                        size={14}
                                      />
                                    )}
                                    <ellipse
                                      cx={nx}
                                      cy={ny}
                                      rx={ev.duration === "whole" ? 6.2 : 5.5}
                                      ry={4.0}
                                      transform={
                                        ev.duration === "whole"
                                          ? undefined
                                          : `rotate(-22 ${nx} ${ny})`
                                      }
                                      fill={isHollow ? "#fffdf7" : activeColor}
                                      stroke={activeColor}
                                      strokeWidth={isHollow ? 1.85 : 1.0}
                                    />
                                    {hasStem && (
                                      <g>
                                        <line
                                          x1={stemX}
                                          y1={stemDown ? ny + 1 : ny - 1}
                                          x2={stemX}
                                          y2={stemTipY}
                                          stroke={activeColor}
                                          strokeWidth={1.35}
                                        />
                                        {(flagCount === 1 || flagCount === 2) && (
                                          <SingleFlag
                                            stemX={stemX}
                                            tipY={stemTipY}
                                            stemDown={stemDown}
                                            count={flagCount}
                                            color={activeColor}
                                          />
                                        )}
                                      </g>
                                    )}
                                    {ev.dotted && (
                                      <circle
                                        cx={nx + 9.8}
                                        cy={staffPos % 2 === 0 ? ny - 3 : ny}
                                        r={1.9}
                                        fill={activeColor}
                                      />
                                    )}
                                    {drawTie && (
                                      <path
                                        d={`M ${nx + 5} ${ny + (stemDown ? -7 : 7)} Q ${(nx + noteXs[ni + 1]) / 2} ${ny + (stemDown ? -15 : 15)} ${noteXs[ni + 1] - 5} ${ny + (stemDown ? -7 : 7)}`}
                                        fill="none"
                                        stroke={activeColor}
                                        strokeWidth={1.35}
                                      />
                                    )}
                                  </g>
                                )}

                                {labelMode !== "off" && (() => {
                                  const t2Label = ev.isRest
                                    ? labelMode === "jianpu"
                                      ? "0"
                                      : "Rest"
                                    : labelMode === "solfege" && spelled
                                    ? formatSolfegeLabel(spelled.letter, spelled.accidental)
                                    : labelMode === "jianpu"
                                    ? (() => {
                                        const jp = midiToJianpu(ev.midi, t2Key, ev.accidentalPref);
                                        const acc = jp.accidental === "#" ? "♯" : jp.accidental === "b" ? "♭" : "";
                                        return `${acc}${jp.digit}`;
                                      })()
                                    : spelled?.label;
                                  return (
                                    <text
                                      x={nx}
                                      y={track2NameY}
                                      textAnchor="middle"
                                      fontSize={t2Notes.length >= 8 ? 9 : 10}
                                      fontWeight={600}
                                      fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                      fill={ev.isRest ? "#a39482" : activeColor}
                                    >
                                      {t2Label}
                                    </text>
                                  );
                                })()}

                                {isTrack2Wind && score.showFingeringTabs && !ev.isRest && ev.midi !== null && (
                                  <FingeringDiagram
                                    midi={ev.midi}
                                    instrument={track2Voice}
                                    instrumentKey={
                                      track2Voice === "tin-whistle"
                                        ? "D"
                                        : track2Voice === "recorder"
                                        ? "RecSoprano"
                                        : track2Voice === "sao-truc-6"
                                        ? "SaoC"
                                        : track2Voice === "kalimba-17"
                                        ? "KalimbaC"
                                        : track2Voice === "hulusi"
                                        ? "HulusiBb"
                                        : "AC"
                                    }
                                    notationMode={score.notationMode}
                                    orientation="angled"
                                    x={nx - t2TabW / 2}
                                    y={track2TabY + (42 - t2TabH) / 2}
                                    width={t2TabW}
                                    height={t2TabH}
                                    asSvgGroup
                                    highlight={isSelected || isPlaying}
                                  />
                                )}
                              </g>
                            );
                          })}

                          {/* Track 2 Right Barline */}
                          {isLastMeasure ? (
                            <g>
                              <line
                                x1={mx + measureW - 5}
                                y1={track2StaffTopY}
                                x2={mx + measureW - 5}
                                y2={track2StaffBottomY}
                                stroke="#1c1714"
                                strokeWidth={1.1}
                              />
                              <line
                                x1={mx + measureW}
                                y1={track2StaffTopY}
                                x2={mx + measureW}
                                y2={track2StaffBottomY}
                                stroke="#1c1714"
                                strokeWidth={3.2}
                              />
                            </g>
                          ) : (
                            <line
                              x1={mx + measureW}
                              y1={track2StaffTopY}
                              x2={mx + measureW}
                              y2={track2StaffBottomY}
                              stroke="#5c5146"
                              strokeWidth={1.1}
                            />
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}
              </g>
            );
          })}

          {/* Subtle Folio Footer */}
          <text
            x={SHEET_W - MARGIN_X}
            y={totalHeight - 16}
            textAnchor="end"
            fontSize={10}
            fontStyle="italic"
            fontFamily="'Cormorant Garamond', Georgia, serif"
            fill="#9c8d7a"
          >
            Engraved in FNote Folio
          </text>
        </svg>
      </div>
    </div>
  );
};
