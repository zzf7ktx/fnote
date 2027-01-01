import React, { useRef, useState } from "react";
import { FileMusic, Upload, X } from "lucide-react";
import { INSTRUMENT_KEYS, INSTRUMENTS } from "../music/fingerings";
import { convertMidiToScore, ParsedMidiInfo, parseMidiFile } from "../music/midiImporter";
import { KEY_SIGNATURES } from "../music/theory";
import { InstrumentKey, InstrumentType, ScoreDocument } from "../types/music";

interface MidiImportModalProps {
  defaultInstrument: InstrumentType;
  defaultInstrumentKey: InstrumentKey;
  onImport: (score: ScoreDocument) => void;
  onClose: () => void;
}

const NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const m2n = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

export const MidiImportModal: React.FC<MidiImportModalProps> = ({
  defaultInstrument,
  defaultInstrumentKey,
  onImport,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<ParsedMidiInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leadIdx, setLeadIdx] = useState(0);
  const [backingIdx, setBackingIdx] = useState<number | null>(null);
  const [instrument, setInstrument] = useState<InstrumentType>(defaultInstrument);
  const [instrumentKey, setInstrumentKey] = useState<InstrumentKey>(defaultInstrumentKey);
  const [quantizeSubdiv, setQuantizeSubdiv] = useState<0.5 | 0.25>(0.5);
  const [autoFitOctave, setAutoFitOctave] = useState(true);
  const [title, setTitle] = useState("");

  const handleFile = async (file: File) => {
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      const info = parseMidiFile(buf, file.name);
      setParsed(info);
      setTitle(file.name.replace(/\.(mid|midi)$/i, "").replace(/[_-]+/g, " ").trim());

      // Auto-pick best Lead track (prefer non-percussion wind/lead/highest pitched melody)
      const nonPerc = info.tracks.filter((t) => !t.isPercussion);
      const candidates = nonPerc.length > 0 ? nonPerc : info.tracks;
      const windFirst = candidates.find((t) => t.program >= 64 && t.program <= 87);
      const bestLead = windFirst ?? candidates[0];
      setLeadIdx(bestLead.index);

      const bestBacking = candidates.find((t) => t.index !== bestLead.index && t.noteCount >= 8);
      setBackingIdx(bestBacking ? bestBacking.index : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse MIDI file.");
    }
  };

  const handleConfirm = () => {
    if (!parsed) return;
    const score = convertMidiToScore(parsed, {
      leadTrackIndex: leadIdx,
      backingTrackIndex: backingIdx,
      instrument,
      instrumentKey,
      quantizeSubdiv,
      autoFitOctave,
      title,
    });
    onImport(score);
  };

  const keyInfo = KEY_SIGNATURES.find((k) => k.fifths === parsed?.keyFifths)?.name ?? "C Major";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card midi-import-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Import MIDI (.mid)</h2>
            <p className="modal-subtitle">
              100% note-accurate score conversion with Lead &amp; Backing track picker
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body midi-modal-body">
          {!parsed ? (
            <div
              className="midi-dropzone"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFile(f);
              }}
            >
              <Upload size={26} />
              <strong>Click to choose a .mid / .midi file</strong>
              <span>or drag &amp; drop it here (Format 0 &amp; 1 supported)</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".mid,.midi,audio/midi,audio/x-midi"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                }}
              />
            </div>
          ) : (
            <>
              <div className="midi-summary-bar">
                <FileMusic size={16} />
                <span>
                  <strong>{parsed.fileName}</strong> · {parsed.bpm} BPM ·{" "}
                  {parsed.timeSignature.beats}/{parsed.timeSignature.beatValue} · {keyInfo} ·{" "}
                  {parsed.tracks.length} tracks
                </span>
                <button
                  type="button"
                  className="ab-chip-btn"
                  onClick={() => setParsed(null)}
                >
                  Change File
                </button>
              </div>

              <label className="midi-title-field">
                Score Title
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Enter score title"
                />
              </label>

              <div className="midi-track-list">
                <span className="update-section-label">SELECT LEAD &amp; BACKING TRACKS</span>
                {parsed.tracks.map((tr) => (
                  <div
                    key={tr.index}
                    className={`midi-track-row ${
                      leadIdx === tr.index
                        ? "is-lead"
                        : backingIdx === tr.index
                        ? "is-backing"
                        : ""
                    }`}
                  >
                    <div className="midi-track-info">
                      <strong>
                        {tr.name} <span className="midi-gm-pill">{tr.instrumentName}</span>
                      </strong>
                      <span>
                        {tr.noteCount} notes · {m2n(tr.minMidi)}–{m2n(tr.maxMidi)} · Ch {tr.channel + 1}
                      </span>
                    </div>
                    <div className="midi-track-actions">
                      <button
                        type="button"
                        className={`ab-chip-btn ${leadIdx === tr.index ? "is-on" : ""}`}
                        onClick={() => {
                          setLeadIdx(tr.index);
                          if (backingIdx === tr.index) setBackingIdx(null);
                        }}
                      >
                        Lead
                      </button>
                      <button
                        type="button"
                        className={`ab-chip-btn ${backingIdx === tr.index ? "is-on" : ""}`}
                        onClick={() =>
                          setBackingIdx((prev) => (prev === tr.index ? null : tr.index))
                        }
                        disabled={leadIdx === tr.index}
                      >
                        Track 2
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="midi-options-grid">
                <label>
                  Instrument
                  <select
                    value={instrument}
                    onChange={(e) => {
                      const next = e.target.value as InstrumentType;
                      setInstrument(next);
                      setInstrumentKey(INSTRUMENTS[next].defaultKey);
                    }}
                  >
                    {Object.values(INSTRUMENTS).map((def) => (
                      <option key={def.id} value={def.id}>
                        {def.shortName}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Key
                  <select
                    value={instrumentKey}
                    onChange={(e) => setInstrumentKey(e.target.value as InstrumentKey)}
                  >
                    {INSTRUMENTS[instrument].availableKeys.map((k) => (
                      <option key={k} value={k}>
                        {INSTRUMENT_KEYS[k].shortLabel}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Grid
                  <select
                    value={String(quantizeSubdiv)}
                    onChange={(e) =>
                      setQuantizeSubdiv(e.target.value === "0.25" ? 0.25 : 0.5)
                    }
                  >
                    <option value="0.5">1/8 notes</option>
                    <option value="0.25">1/16 notes</option>
                  </select>
                </label>
              </div>

              <label className="midi-checkbox">
                <input
                  type="checkbox"
                  checked={autoFitOctave}
                  onChange={(e) => setAutoFitOctave(e.target.checked)}
                />
                Auto-fit Lead octave into {INSTRUMENTS[instrument].shortName} playable range
              </label>
            </>
          )}

          {error && <div className="update-install-error">{error}</div>}
        </div>

        <div className="modal-footer review-modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!parsed}
            onClick={handleConfirm}
          >
            Import Score
          </button>
        </div>
      </div>
    </div>
  );
};
