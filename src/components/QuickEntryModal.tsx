import React, { useState } from "react";
import { X } from "lucide-react";
import { InstrumentKey, InstrumentType, NotationMode, ScoreDocument } from "../types/music";
import { getFingering, getPlayableRange, INSTRUMENT_KEYS, INSTRUMENTS } from "../music/fingerings";
import { looksLikeAbcNotation, parseAbcToScore } from "../music/abcImporter";
import { spellMidiNote } from "../music/theory";
import { FingeringDiagram } from "./FingeringDiagram";

interface QuickEntryModalProps {
  currentScore?: ScoreDocument;
  onClose: () => void;
  onApply: (text: string, mode: "append" | "replace") => void;
  onImportScore?: (score: ScoreDocument) => void;
}

export const QuickEntryModal: React.FC<QuickEntryModalProps> = ({
  currentScore,
  onClose,
  onApply,
  onImportScore,
}) => {
  const [text, setText] = useState(
    "C5 D5 E5 G5 | A5:2 G5:2 | E5:4. D5:8 C5:2 | R:1"
  );
  const isAbc = Boolean(onImportScore && currentScore && looksLikeAbcNotation(text));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Quick Text / ABC Note Entry</h2>
          <button type="button" className="icon-btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <p className="modal-help">
            Write notes separated by spaces (<code>C5 D5 E5 | A5:2 G5:2 | R:1</code>), or paste full{" "}
            <strong>ABC notation</strong> (with <code>T:</code> / <code>M:</code> / <code>K:</code> headers).
          </p>
          {isAbc && (
            <div className="audio-mix-badge mix-lead-and-backing" style={{ marginBottom: 8 }}>
              ABC Notation detected — click &ldquo;Import ABC Score&rdquo; to parse headers, chords, repeats &amp; lyrics
            </div>
          )}
          <textarea
            className="quick-textarea"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="C5 D5 E5 G5 | A5:2 G5:2  — or paste ABC notation (X:1, T:..., M:4/4, K:C, ...)"
          />
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          {isAbc && currentScore && onImportScore ? (
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                const parsed = parseAbcToScore(text, currentScore);
                onImportScore(parsed);
                onClose();
              }}
            >
              Import ABC Score
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  onApply(text, "append");
                  onClose();
                }}
              >
                Append Measures
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  onApply(text, "replace");
                  onClose();
                }}
              >
                Replace Score Notes
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

interface FingeringChartModalProps {
  instrument: InstrumentType;
  instrumentKey: InstrumentKey;
  notationMode?: NotationMode;
  keyFifths: number;
  onClose: () => void;
  onPreviewMidi: (midi: number) => void;
}

export const FingeringChartModal: React.FC<FingeringChartModalProps> = ({
  instrument,
  instrumentKey,
  notationMode = "transposing",
  keyFifths,
  onClose,
  onPreviewMidi,
}) => {
  const inst = INSTRUMENTS[instrument];
  const keyCfg = INSTRUMENT_KEYS[instrumentKey];
  const { minMidi, maxMidi } = getPlayableRange(instrument, instrumentKey, notationMode);
  const midis: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) midis.push(m);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>
              {inst.name} — {keyCfg?.label ?? instrumentKey} Fingering Chart
            </h2>
            <p className="modal-subtitle">
              {inst.description} · Click any card to hear the note
            </p>
          </div>
          <button type="button" className="icon-btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body chart-grid">
          {midis.map((midi) => {
            const sp = spellMidiNote(midi, keyFifths);
            const spec = getFingering(midi, instrument, instrumentKey, notationMode);
            return (
              <button
                key={midi}
                type="button"
                className="chart-card"
                onClick={() => onPreviewMidi(midi)}
              >
                <div className="chart-card-top">
                  <span className="chart-note-name">{sp.label}</span>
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
                </div>
                <FingeringDiagram
                  midi={midi}
                  instrument={instrument}
                  instrumentKey={instrumentKey}
                  notationMode={notationMode}
                  width={92}
                  height={61}
                />
                {spec?.hint && <span className="chart-hint">{spec.hint}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
