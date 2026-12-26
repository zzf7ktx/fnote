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
  onPickMidi,
  onPreviewMidi,
}) => {
  const { minMidi, maxMidi } = getPlayableRange(instrument, instrumentKey, notationMode);
  const notes: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    notes.push(m);
  }

  return (
    <div className="pitch-palette">
      <div className="pitch-palette-header">
        <span className="pitch-palette-title">
          Interactive Fingering &amp; Note Pad
        </span>
        <span className="pitch-palette-hint">
          Click any note to insert (hover to preview fingering · PC keys A–K also work)
        </span>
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
                  width={56}
                  height={37}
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
            </button>
          );
        })}
      </div>
    </div>
  );
};
