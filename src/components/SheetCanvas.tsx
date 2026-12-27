import React, { useEffect, useRef, useState } from "react";
import { Measure, NoteEvent, ScoreDocument } from "../types/music";
import {
  diatonicStepToTreblePos,
  getDisplayedAccidental,
  getDurationBeats,
  getKeySignatureInfo,
  getMeasureCapacityBeats,
  getTrebleStaffPosition,
  spellMidiNote,
} from "../music/theory";
import { INSTRUMENT_KEYS, INSTRUMENTS } from "../music/fingerings";
import { parseMeasureChords } from "../music/chords";
import { applyCapoToChord, getUniqueScoreChords } from "../music/guitarChords";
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
  readOnly?: boolean;
  zoom: number;
  svgRef?: React.RefObject<SVGSVGElement>;
  onSelectNote: (measureId: string, noteId: string, track: "lead" | "backing") => void;
  onSelectMeasure: (measureId: string, track: "lead" | "backing") => void;
  onStaffClickInsert: (measureId: string, midi: number, track: "lead" | "backing") => void;
  onDeleteMeasure?: (measureId: string) => void;
}

const DESKTOP_SHEET_W = 960;
const DESKTOP_MARGIN_X = 50;
const LINE_GAP = 10;
const HALF_SPACE = LINE_GAP / 2;

const DIATONIC_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const DIATONIC_LETTERS = ["C", "D", "E", "F", "G", "A", "B"];

function treblePosToMidi(staffPos: number, keyFifths: number): number {
  const diatonicStep = staffPos + 2;
  const octaveOffset = Math.floor(diatonicStep / 7);
  const letterIdx = ((diatonicStep % 7) + 7) % 7;
  const octave = 4 + octaveOffset;
  let midi = (octave + 1) * 12 + DIATONIC_SEMITONES[letterIdx];

  const letter = DIATONIC_LETTERS[letterIdx];
  const keyInfo = getKeySignatureInfo(keyFifths);
  const acc = keyInfo.accidentals.find((a) => a.letter === letter);
  if (acc?.type === "sharp") midi += 1;
  if (acc?.type === "flat") midi -= 1;

  return Math.max(52, Math.min(103, midi));
}

function TrebleClef({ x, y }: { x: number; y: number }) {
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
  x,
  staffTopY,
  color,
}: {
  duration: NoteEvent["duration"];
  dotted?: boolean;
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
      {dotted && <circle cx={x + 10} cy={midY - 3} r={2} fill={color} />}
    </g>
  );
}

/**
 * Calligraphic engraved single flag for standalone unbeamed 8th / 16th notes.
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
  count: 1 | 2;
  color: string;
}) {
  if (stemDown) {
    return (
      <g>
        <path
          d={`M ${stemX} ${tipY} C ${stemX + 3} ${tipY - 4}, ${stemX + 10} ${tipY - 7}, ${stemX + 8.5} ${tipY - 16} C ${stemX + 8} ${tipY - 11}, ${stemX + 4} ${tipY - 7.5}, ${stemX} ${tipY - 4.5} Z`}
          fill={color}
        />
        {count === 2 && (
          <path
            d={`M ${stemX} ${tipY - 6} C ${stemX + 3} ${tipY - 10}, ${stemX + 10} ${tipY - 13}, ${stemX + 8.5} ${tipY - 22} C ${stemX + 8} ${tipY - 17}, ${stemX + 4} ${tipY - 13.5}, ${stemX} ${tipY - 10.5} Z`}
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
      {count === 2 && (
        <path
          d={`M ${stemX} ${tipY + 6} C ${stemX + 3} ${tipY + 10}, ${stemX + 10} ${tipY + 13}, ${stemX + 8.5} ${tipY + 22} C ${stemX + 8} ${tipY + 17}, ${stemX + 4} ${tipY + 13.5}, ${stemX} ${tipY + 10.5} Z`}
          fill={color}
        />
      )}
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
    const beats = getDurationBeats(ev.duration, ev.dotted);
    const beatBucket = Math.floor(beatCursor + 0.001);
    const beamable =
      !ev.isRest && (ev.duration === "eighth" || ev.duration === "sixteenth");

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

  // Secondary 16th-note beams & partial hooks
  const subBeams: React.ReactNode[] = [];
  const idxs = grp.indices;
  let k = 0;
  while (k < idxs.length) {
    const idx = idxs[k];
    if (notes[idx].duration !== "sixteenth") {
      k++;
      continue;
    }
    let end = k;
    while (end + 1 < idxs.length && notes[idxs[end + 1]].duration === "sixteenth") {
      end++;
    }
    if (end > k) {
      const sx1 = noteXs[idxs[k]] + dxStem;
      const sx2 = noteXs[idxs[end]] + dxStem;
      const sy1 = beamYAt(sx1) + subOffset;
      const sy2 = beamYAt(sx2) + subOffset;
      const pts = `${sx1 - 0.5},${sy1} ${sx2 + 0.5},${sy2} ${sx2 + 0.5},${sy2 + (grp.stemDown ? -3.3 : 3.3)} ${sx1 - 0.5},${sy1 + (grp.stemDown ? -3.3 : 3.3)}`;
      subBeams.push(<polygon key={`${keyPrefix}-sub-${k}`} points={pts} fill={color} />);
    } else {
      // Isolated 16th inside a mixed beam group -> partial hook inward
      const sx = noteXs[idx] + dxStem;
      const hookDir = k === idxs.length - 1 ? -1 : 1;
      const hx2 = sx + hookDir * 9;
      const sy1 = beamYAt(sx) + subOffset;
      const sy2 = beamYAt(hx2) + subOffset;
      const pts = `${sx},${sy1} ${hx2},${sy2} ${hx2},${sy2 + (grp.stemDown ? -3.3 : 3.3)} ${sx},${sy1 + (grp.stemDown ? -3.3 : 3.3)}`;
      subBeams.push(<polygon key={`${keyPrefix}-hook-${k}`} points={pts} fill={color} />);
    }
    k = end + 1;
  }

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
  const capacityBeats = getMeasureCapacityBeats(score.timeSignature);

  const hideBacking = Boolean(score.hideBackingOnSheet);

  const visibleItems = score.measures
    .map((measure, idx) => ({ measure, barNumber: idx + 1 }))
    .filter(({ measure }) => !(hideBacking && measure.isBackingOnly));

  const basePerRow = Math.max(1, Math.min(6, score.measuresPerRow || 4));
  const perRow = isPhoneLayout
    ? Math.min(basePerRow, 2)
    : isTabletLayout
    ? Math.min(basePerRow, 3)
    : basePerRow;
  const rows: { items: { measure: Measure; barNumber: number }[] }[] = [];
  for (let i = 0; i < visibleItems.length; i += perRow) {
    rows.push({ items: visibleItems.slice(i, i + perRow) });
  }
  if (rows.length === 0) {
    rows.push({ items: [] });
  }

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
    track2Voice === "sao-truc-6";
  const track2Label =
    track2Voice === "guitar"
      ? "Guitar"
      : track2Voice === "guzheng"
      ? "Guzheng"
      : track2Voice === "ocarina-12"
      ? "12-Hole Duet"
      : track2Voice === "tin-whistle"
      ? "Whistle Duet"
      : track2Voice === "sao-truc-6"
      ? "Sáo Trúc Duet"
      : "Piano";

  // Dynamic per-row vertical layout so high ledger lines NEVER collide with headers/chords!
  const baseHeaderH = score.subtitle ? 124 : 106;
  const headerH = baseHeaderH + guitarStripH;
  const staffH = score.showStaff ? 40 : 0;
  const postStaffPad = score.showStaff ? 26 : 6;
  const isTallWindLead =
    score.instrument === "sao-truc-6" ||
    score.instrument === "sao-truc-10" ||
    score.instrument === "tin-whistle";
  const noteNameH = score.showNoteNames ? 20 : 0;
  const tabH = score.showFingeringTabs ? (isTallWindLead ? 66 : 54) : 0;
  const lyricH = score.showLyrics ? 22 : 0;

  const track2StaffH = 40;
  const track2PostPad = 24;
  const track2NameH = score.showNoteNames ? 18 : 0;
  const track2TabH = isTrack2Wind && score.showFingeringTabs ? 50 : 0;
  const rowGap = 24;

  const rowLayouts = rows.map((row) => {
    // Find highest staffPos in Lead and Track 2 for this row
    let maxLeadPos = 8; // F5 top line
    let maxT2Pos = 8;
    for (const { measure } of row.items) {
      for (const n of measure.notes) {
        if (!n.isRest && n.midi !== null) {
          const sp = spellMidiNote(n.midi, score.keyFifths, n.accidentalPref);
          const pos = getTrebleStaffPosition(sp.diatonicStep);
          if (pos > maxLeadPos) maxLeadPos = pos;
        }
      }
      for (const n of measure.backingNotes ?? []) {
        if (!n.isRest && n.midi !== null) {
          const sp = spellMidiNote(n.midi, score.keyFifths, n.accidentalPref);
          const pos = getTrebleStaffPosition(sp.diatonicStep);
          if (pos > maxT2Pos) maxT2Pos = pos;
        }
      }
    }

    const hasSectionInRow = row.items.some(({ measure }) => Boolean(measure.sectionLabel));
    const extraLeadAbove = score.showStaff ? Math.max(0, (maxLeadPos - 9) * HALF_SPACE) : 0;
    const topPad =
      (score.showStaff
        ? (hasAnyChords ? 54 : 40) + (hasSectionInRow ? 22 : 0)
        : (hasAnyChords ? 28 : 14) + (hasSectionInRow ? 22 : 0)) + extraLeadAbove;
    const leadSectionH = topPad + staffH + postStaffPad + noteNameH + tabH + lyricH;

    const extraT2Above = Math.max(0, (maxT2Pos - 9) * HALF_SPACE);
    const track2TopPad = 26 + extraT2Above;
    const track2SectionH = showTrack2
      ? track2TopPad + track2StaffH + track2PostPad + track2NameH + track2TabH
      : 0;

    return {
      topPad,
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
    track: "lead" | "backing"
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
    const midi = treblePosToMidi(staffPos, score.keyFifths);
    onStaffClickInsert(measureId, midi, track);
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
            const measureW = usableW / perRow;
            const rowDrawnW = preambleW + measureW * row.items.length;

            const noteNameY = staffBottomY + postStaffPad + 12;
            const tabY = staffBottomY + postStaffPad + noteNameH + 2;
            const lyricY = staffBottomY + postStaffPad + noteNameH + tabH + 14;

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

                {/* 5 Staff lines for Lead */}
                {score.showStaff && (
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
                    <TrebleClef x={MARGIN_X + 2} y={staffTopY} />
                    {keyInfo.accidentals.map((acc, accIdx) => {
                      const pos = diatonicStepToTreblePos(acc.letter, acc.octave);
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
                )}

                {/* Lead Measures */}
                {row.items.map(({ measure, barNumber }, mIdx) => {
                  const isLastMeasure =
                    barNumber === visibleItems[visibleItems.length - 1]?.barNumber;
                  const mx = MARGIN_X + preambleW + mIdx * measureW;
                  const isSelectedMeasure =
                    selection.measureId === measure.id && selection.track === "lead";

                  const usedBeats = measure.notes.reduce(
                    (sum, ev) => sum + getDurationBeats(ev.duration, ev.dotted),
                    0
                  );
                  const isOverfilled = usedBeats > capacityBeats + 0.01;

                  const innerPadL = 16;
                  const innerPadR = 14;
                  const innerW = Math.max(40, measureW - innerPadL - innerPadR);
                  const noteCount = measure.notes.length;

                  const weights = measure.notes.map((ev) =>
                    Math.max(0.85, Math.sqrt(getDurationBeats(ev.duration, ev.dotted)))
                  );
                  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
                  let running = 0;
                  const noteXs = measure.notes.map((_, ni) => {
                    const cx =
                      mx +
                      innerPadL +
                      ((running + weights[ni] * 0.5) / totalWeight) * innerW;
                    running += weights[ni];
                    return cx;
                  });

                  const spelledList = measure.notes.map((ev) =>
                    !ev.isRest && ev.midi !== null
                      ? spellMidiNote(ev.midi, score.keyFifths, ev.accidentalPref)
                      : null
                  );
                  const staffPositions = spelledList.map((sp) =>
                    sp ? getTrebleStaffPosition(sp.diatonicStep) : 4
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

                  const tabWidth = isTallWindLead
                    ? Math.min(82, Math.max(60, innerW / Math.max(noteCount, 1) + 18))
                    : Math.min(64, Math.max(26, innerW / Math.max(noteCount, 1) - 3));
                  const tabHeight = Math.round((tabWidth / 88) * 58);

                  return (
                    <g key={measure.id}>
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
                          onClick={(e) => handleMeasureStaffClick(e, measure.id, staffBottomY, "lead")}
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
                          {Number(usedBeats.toFixed(2))}/{capacityBeats} beats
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

                      {/* Engraved Beams for Lead */}
                      {score.showStaff &&
                        beamGroups.map((grp, gi) =>
                          renderBeamsForGroup(
                            grp,
                            measure.notes,
                            noteXs,
                            measure.isBackingOnly ? "#6d6052" : "#1c1714",
                            `lead-b-${measure.id}-${gi}`
                          )
                        )}

                      {/* Lead Notes */}
                      {measure.notes.map((ev, ni) => {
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
                            ? getDisplayedAccidental(ev.midi, score.keyFifths, ev.accidentalPref)
                            : "";

                        const beamGrp = noteToGroup.get(ni);
                        const stemDown = beamGrp ? beamGrp.stemDown : staffPos >= 4;
                        const isHollow = ev.duration === "whole" || ev.duration === "half";
                        const hasStem = ev.duration !== "whole";
                        const flagCount =
                          !beamGrp && ev.duration === "sixteenth"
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

                        const ledgerPositions: number[] = [];
                        if (spelled && score.showStaff) {
                          if (staffPos <= -2) {
                            for (let p = -2; p >= staffPos; p -= 2) ledgerPositions.push(p);
                          } else if (staffPos >= 10) {
                            for (let p = 10; p <= staffPos; p += 2) ledgerPositions.push(p);
                          }
                        }

                        const nextEv = measure.notes[ni + 1];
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

                                    {accSymbol && (
                                      <AccidentalGlyph
                                        type={accSymbol}
                                        x={nx - 13.5}
                                        y={ny}
                                        color={activeColor}
                                        size={15}
                                      />
                                    )}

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
                                          y1={stemDown ? ny + 1 : ny - 1}
                                          x2={stemX}
                                          y2={stemTipY}
                                          stroke={activeColor}
                                          strokeWidth={1.4}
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
                                        cx={nx + 10.5}
                                        cy={staffPos % 2 === 0 ? ny - 3 : ny}
                                        r={2.1}
                                        fill={activeColor}
                                      />
                                    )}

                                    {drawTie && (
                                      <path
                                        d={`M ${nx + 5} ${ny + (stemDown ? -7 : 7)} Q ${(nx + noteXs[ni + 1]) / 2} ${ny + (stemDown ? -16 : 16)} ${noteXs[ni + 1] - 5} ${ny + (stemDown ? -7 : 7)}`}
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
                                  </g>
                                )}
                              </g>
                            )}

                            {/* Note Name Label */}
                            {score.showNoteNames && (
                              <text
                                x={nx}
                                y={noteNameY}
                                textAnchor="middle"
                                fontSize={noteCount >= 8 ? 9.5 : 11}
                                fontWeight={isSelected || isPlaying ? 700 : 600}
                                fontStyle={isCueNote ? "italic" : undefined}
                                fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                fill={ev.isRest ? "#a39482" : activeColor}
                              >
                                {ev.isRest ? "Rest" : isCueNote ? `(${spelled?.label})` : spelled?.label}
                              </text>
                            )}

                            {/* Synced Instrument Fingering Diagram */}
                            {score.showFingeringTabs && !isCueNote && !ev.isRest && ev.midi !== null && (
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
                                fontSize={13.5}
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

                      {/* Right Barline */}
                      {score.showStaff ? (
                        isLastMeasure ? (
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
                })}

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
                    <TrebleClef x={MARGIN_X + 2} y={track2StaffTopY} />
                    {keyInfo.accidentals.map((acc, accIdx) => {
                      const pos = diatonicStepToTreblePos(acc.letter, acc.octave);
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
                      const mx = MARGIN_X + preambleW + mIdx * measureW;
                      const isSelectedT2Measure =
                        selection.measureId === measure.id && selection.track === "backing";
                      const t2Notes = measure.backingNotes ?? [];
                      const t2UsedBeats = t2Notes.reduce(
                        (sum, ev) => sum + getDurationBeats(ev.duration, ev.dotted),
                        0
                      );
                      const t2Overfilled = t2UsedBeats > capacityBeats + 0.01;

                      const innerPadL = 16;
                      const innerPadR = 14;
                      const innerW = Math.max(40, measureW - innerPadL - innerPadR);
                      const weights = t2Notes.map((ev) =>
                        Math.max(0.85, Math.sqrt(getDurationBeats(ev.duration, ev.dotted)))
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
                          ? spellMidiNote(ev.midi, score.keyFifths, ev.accidentalPref)
                          : null
                      );
                      const t2Positions = t2Spelled.map((sp) =>
                        sp ? getTrebleStaffPosition(sp.diatonicStep) : 4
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
                              handleMeasureStaffClick(e, measure.id, track2StaffBottomY, "backing")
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
                              {Number(t2UsedBeats.toFixed(2))}/{capacityBeats} beats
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

                                {score.showNoteNames && (
                                  <text
                                    x={nx}
                                    y={track2NameY}
                                    textAnchor="middle"
                                    fontSize={t2Notes.length >= 8 ? 9 : 10}
                                    fontWeight={600}
                                    fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                                    fill={ev.isRest ? "#a39482" : activeColor}
                                  >
                                    {ev.isRest ? "Rest" : spelled?.label}
                                  </text>
                                )}

                                {isTrack2Wind && score.showFingeringTabs && !ev.isRest && ev.midi !== null && (
                                  <FingeringDiagram
                                    midi={ev.midi}
                                    instrument={track2Voice}
                                    instrumentKey={
                                      track2Voice === "tin-whistle"
                                        ? "D"
                                        : track2Voice === "sao-truc-6"
                                        ? "SaoC"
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
