import React from "react";
import { InstrumentKey, InstrumentType, NotationMode } from "../types/music";
import { getFingering, getPlayableRange } from "../music/fingerings";
import { spellMidiNote } from "../music/theory";
import { FingeringDiagram } from "./FingeringDiagram";

interface PitchPaletteProps {
  instrument: InstrumentType;
  instrumentKey: InstrumentKey;
  notationMode?: NotationMode;
  keyFifths: number;
  selectedMidi: number | null;
  insertMode?: "after" | "before";
  compact?: boolean;
  onChangeInsertMode?: (mode: "after" | "before") => void;
  onInsertRest?: () => void;
  onDeleteSelected?: () => void;
  canDelete?: boolean;
  onPickMidi: (midi: number) => void;
  onPreviewMidi: (midi: number) => void;
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

export const PitchPalette: React.FC<PitchPaletteProps> = ({
  instrument,
  instrumentKey,
  notationMode = "transposing",
  keyFifths,
  selectedMidi,
  insertMode = "after",
  compact = false,
  onChangeInsertMode,
  onInsertRest,
  onDeleteSelected,
  canDelete = false,
  onPickMidi,
  onPreviewMidi,
}) => {
  const { minMidi, maxMidi } = getPlayableRange(instrument, instrumentKey, notationMode);
  const notes: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    notes.push(m);
  }

  return (
    <div className={`pitch-palette ${compact ? "is-compact" : ""}`}>
      <div className="pitch-palette-header">
        <span className="pitch-palette-title">
          {compact ? "Note Pad" : "Interactive Fingering & Note Pad"}
        </span>
        <div className="pitch-palette-actions">
          {onChangeInsertMode && (
            <div className="insert-mode-toggle" title="Where to insert relative to selected note">
              <button
                type="button"
                className={`insert-mode-btn ${insertMode === "before" ? "is-active" : ""}`}
                onClick={() => onChangeInsertMode("before")}
              >
                ← Before
              </button>
              <button
                type="button"
                className={`insert-mode-btn ${insertMode === "after" ? "is-active" : ""}`}
                onClick={() => onChangeInsertMode("after")}
              >
                After →
              </button>
            </div>
          )}
          {onInsertRest && (
            <button
              type="button"
              className="pitch-action-btn"
              onClick={onInsertRest}
              title="Insert Rest"
            >
              + Rest
            </button>
          )}
          {onDeleteSelected && canDelete && (
            <button
              type="button"
              className="pitch-action-btn danger"
              onClick={onDeleteSelected}
              title="Delete Selected Note"
            >
              Del
            </button>
          )}
        </div>
        {!compact && (
          <span className="pitch-palette-hint">
            Click between notes on staff or pick below · Keys A–K
          </span>
        )}
      </div>
      <div className="pitch-keys-scroll">
        {notes.map((midi) => {
          const pc = ((midi % 12) + 12) % 12;
          const isBlack = BLACK_PCS.has(pc);
          const spelled = spellMidiNote(midi, keyFifths);
          const spec = getFingering(midi, instrument, instrumentKey, notationMode);
          const isActive = selectedMidi === midi;

          return (
            <button
              key={midi}
              type="button"
              className={`pitch-pad-btn ${isBlack ? "is-accidental" : "is-natural"} ${
                isActive ? "is-active" : ""
              }`}
              onClick={() => {
                onPreviewMidi(midi);
                onPickMidi(midi);
              }}
              title={`${spelled.label}${spec?.hint ? ` — ${spec.hint}` : ""}`}
            >
              <span className="pitch-pad-label">{spelled.label}</span>
              <div className="pitch-pad-diagram">
                <FingeringDiagram
                  midi={midi}
                  instrument={instrument}
                  instrumentKey={instrumentKey}
                  notationMode={notationMode}
                  width={compact ? 42 : 56}
                  height={compact ? 28 : 37}
                  highlight={isActive}
                />
              </div>
              {spec?.chamber && (
                <span className={`chamber-pill ch-${spec.chamber}`}>
                  CH{spec.chamber}
                </span>
              )}
              {spec?.octaveMark ? (
                <span className="octave-pill">
                  {spec.octaveMark === 2 ? "++" : "+"}
                </span>
              ) : null}
              {spec?.guitarTab ? (
                <span className="octave-pill">
                  S{spec.guitarTab.string}·{spec.guitarTab.fret}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
};
