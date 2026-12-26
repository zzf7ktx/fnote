import React, { useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Guitar,
  Headphones,
  Mic,
  Music,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  BackingConfig,
  BackingInstrument,
  BackingStyle,
  BackingTrackVoice,
  Measure,
  NoteDuration,
  NoteEvent,
  ScoreDocument,
} from "../types/music";
import { getFingering } from "../music/fingerings";
import { DEFAULT_BACKING_CONFIG } from "../music/chords";
import { findBestEasyCapo } from "../music/guitarChords";
import { KEY_SIGNATURES, spellMidiNote } from "../music/theory";
import { countOutOfRangeNotes, findBestAutoFitShift } from "../music/transpose";
import { ExternalAudioTrackState } from "../audio/synth";
import { FingeringDiagram } from "./FingeringDiagram";

interface InspectorPanelProps {
  score: ScoreDocument;
  selectedMeasure: Measure | null;
  selectedNote: NoteEvent | null;
  selectedTrack: "lead" | "backing";
  activeTab: "note" | "backing" | "score";
  externalAudio: ExternalAudioTrackState | null;
  isRecordingGuitar: boolean;
  recordCountdown: number | null;
  micLevel: number;
  recordCountIn: boolean;
  recordHearGuide: boolean;
  canDownloadRecording: boolean;
  onTabChange: (tab: "note" | "backing" | "score") => void;
  onUpdateScore: (patch: Partial<ScoreDocument>) => void;
  onUpdateBacking: (patch: Partial<BackingConfig>) => void;
  onMoveCuesToTrack2: () => void;
  onClearTrack2: () => void;
  onToggleRecordGuitar: () => void;
  onToggleRecordCountIn: () => void;
  onToggleRecordHearGuide: () => void;
  onDownloadRecording: () => void;
  onLoadAudioFile: (file: File) => void;
  onUpdateExternalAudio: (patch: Partial<ExternalAudioTrackState>) => void;
  onRemoveExternalAudio: () => void;
  onUpdateNote: (measureId: string, noteId: string, patch: Partial<NoteEvent>) => void;
  onDeleteNote: (measureId: string, noteId: string) => void;
  onAdvanceLyricNote: () => void;
  onPreviewMidi: (midi: number, isCue?: boolean) => void;
  onUpdateMeasure: (measureId: string, patch: Partial<Measure>) => void;
  onAddMeasureAfter: (measureId?: string) => void;
  onDuplicateMeasure: (measureId: string) => void;
  onClearMeasure: (measureId: string) => void;
  onDeleteMeasure: (measureId: string) => void;
  onTranspose: (semitones: number, updateKey: boolean) => void;
  onAutoFit: () => void;
}

const DURATIONS: { id: NoteDuration; label: string }[] = [
  { id: "whole", label: "Whole" },
  { id: "half", label: "Half" },
  { id: "quarter", label: "Quarter" },
  { id: "eighth", label: "8th" },
  { id: "sixteenth", label: "16th" },
];

const TIME_SIGS = [
  { beats: 4, beatValue: 4, label: "4/4" },
  { beats: 3, beatValue: 4, label: "3/4" },
  { beats: 2, beatValue: 4, label: "2/4" },
  { beats: 6, beatValue: 8, label: "6/8" },
  { beats: 3, beatValue: 8, label: "3/8" },
  { beats: 2, beatValue: 2, label: "2/2" },
  { beats: 5, beatValue: 4, label: "5/4" },
];

const BACKING_INSTRUMENTS: { id: BackingInstrument; label: string }[] = [
  { id: "piano", label: "Piano" },
  { id: "guitar", label: "Guitar" },
  { id: "guzheng", label: "Guzheng" },
];

const BACKING_STYLES: { id: BackingStyle; label: string }[] = [
  { id: "arpeggio", label: "Arpeggio" },
  { id: "strum", label: "Strum" },
  { id: "block", label: "Block" },
  { id: "off", label: "Off" },
];

const TRACK2_VOICES: { id: BackingTrackVoice; label: string }[] = [
  { id: "piano", label: "Piano" },
  { id: "guitar", label: "Guitar" },
  { id: "guzheng", label: "Guzheng" },
  { id: "ocarina-12", label: "12-Hole Duet" },
  { id: "sao-truc-6", label: "Sáo Trúc Duet" },
  { id: "tin-whistle", label: "Whistle Duet" },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  score,
  selectedMeasure,
  selectedNote,
  selectedTrack,
  activeTab,
  externalAudio,
  isRecordingGuitar,
  recordCountdown,
  micLevel,
  recordCountIn,
  recordHearGuide,
  canDownloadRecording,
  onTabChange,
  onUpdateScore,
  onUpdateBacking,
  onMoveCuesToTrack2,
  onClearTrack2,
  onToggleRecordGuitar,
  onToggleRecordCountIn,
  onToggleRecordHearGuide,
  onDownloadRecording,
  onLoadAudioFile,
  onUpdateExternalAudio,
  onRemoveExternalAudio,
  onUpdateNote,
  onDeleteNote,
  onAdvanceLyricNote,
  onPreviewMidi,
  onUpdateMeasure,
  onAddMeasureAfter,
  onDuplicateMeasure,
  onClearMeasure,
  onDeleteMeasure,
  onTranspose,
  onAutoFit,
}) => {
  const lyricInputRef = useRef<HTMLInputElement | null>(null);
  const audioFileRef = useRef<HTMLInputElement | null>(null);

  const backing: BackingConfig = {
    ...DEFAULT_BACKING_CONFIG,
    ...(score.backing ?? {}),
  };

  const outOfRange = countOutOfRangeNotes(score);
  const autoFitPreview = findBestAutoFitShift(score);

  const noteIsCue =
    selectedTrack === "backing" ||
    Boolean(selectedMeasure?.isBackingOnly || selectedNote?.isCue);

  const noteSpelled =
    selectedNote && !selectedNote.isRest && selectedNote.midi !== null
      ? spellMidiNote(selectedNote.midi, score.keyFifths, selectedNote.accidentalPref)
      : null;

  const noteSpec =
    selectedNote && !selectedNote.isRest && selectedNote.midi !== null
      ? getFingering(
          selectedNote.midi,
          score.instrument,
          score.instrumentKey,
          score.notationMode ?? "transposing"
        )
      : null;

  return (
    <aside className="inspector-panel">
      <div className="inspector-tabs tabs-3">
        <button
          type="button"
          className={activeTab === "note" ? "is-active" : ""}
          onClick={() => onTabChange("note")}
        >
          Note
        </button>
        <button
          type="button"
          className={activeTab === "backing" ? "is-active" : ""}
          onClick={() => onTabChange("backing")}
        >
          Backing
        </button>
        <button
          type="button"
          className={activeTab === "score" ? "is-active" : ""}
          onClick={() => onTabChange("score")}
        >
          Score
        </button>
      </div>

      <div className="inspector-body">
        {activeTab === "note" ? (
          <>
            {selectedNote && selectedMeasure ? (
              <section className="inspector-section">
                <div className="section-title-row">
                  <h3>
                    {selectedNote.isRest
                      ? `${selectedTrack === "backing" ? "Track 2 " : ""}Selected Rest`
                      : `${selectedTrack === "backing" ? "Track 2 " : noteIsCue ? "Cue " : ""}Note ${noteSpelled?.label ?? ""}`}
                  </h3>
                  <div className="inline-actions">
                    {!selectedNote.isRest && selectedNote.midi !== null && (
                      <button
                        type="button"
                        className="icon-btn-sm"
                        title="Hear note"
                        onClick={() => onPreviewMidi(selectedNote.midi!, noteIsCue)}
                      >
                        <Volume2 size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn-sm danger"
                      title="Delete note (Del)"
                      onClick={() => onDeleteNote(selectedMeasure.id, selectedNote.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Enlarged Fingering Preview (or Backing Cue notice) */}
                {!selectedNote.isRest && selectedNote.midi !== null && (
                  noteIsCue ? (
                    <div className="cue-info-card">
                      <Headphones size={16} />
                      <div>
                        <strong>Backing Cue ({backing.instrument})</strong>
                        <p>Played by backing instrument; hidden from ocarina/whistle fingering tabs.</p>
                      </div>
                    </div>
                  ) : (
                    <div className="fingering-preview-card">
                      <FingeringDiagram
                        midi={selectedNote.midi}
                        instrument={score.instrument}
                        instrumentKey={score.instrumentKey}
                        notationMode={score.notationMode}
                        width={132}
                        height={87}
                        highlight
                      />
                      <div className="fingering-preview-meta">
                        <div className="preview-pitch-badge">{noteSpelled?.label}</div>
                        {noteSpec?.chamber && (
                          <span className={`chamber-pill ch-${noteSpec.chamber}`}>
                            Chamber {noteSpec.chamber}
                          </span>
                        )}
                        {noteSpec?.octaveMark ? (
                          <span className="octave-pill">
                            {noteSpec.octaveMark === 2 ? "High Overblow ++" : "2nd Octave +"}
                          </span>
                        ) : null}
                        {noteSpec?.hint ? (
                          <p className="fingering-hint">{noteSpec.hint}</p>
                        ) : noteSpec ? (
                          <p className="fingering-hint">In range</p>
                        ) : (
                          <p className="fingering-hint error">
                            Out of range — transpose or mark as Cue
                          </p>
                        )}
                      </div>
                    </div>
                  )
                )}

                {/* Pitch Nudge */}
                {!selectedNote.isRest && selectedNote.midi !== null && (
                  <div className="field-group">
                    <label>Pitch Adjust</label>
                    <div className="btn-grid-4">
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => {
                          const next = Math.max(48, selectedNote.midi! - 12);
                          onUpdateNote(selectedMeasure.id, selectedNote.id, { midi: next });
                          onPreviewMidi(next, noteIsCue);
                        }}
                      >
                        -8va
                      </button>
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => {
                          const next = Math.max(48, selectedNote.midi! - 1);
                          onUpdateNote(selectedMeasure.id, selectedNote.id, { midi: next });
                          onPreviewMidi(next, noteIsCue);
                        }}
                      >
                        <ArrowDown size={13} /> 1
                      </button>
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => {
                          const next = Math.min(108, selectedNote.midi! + 1);
                          onUpdateNote(selectedMeasure.id, selectedNote.id, { midi: next });
                          onPreviewMidi(next, noteIsCue);
                        }}
                      >
                        <ArrowUp size={13} /> 1
                      </button>
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => {
                          const next = Math.min(108, selectedNote.midi! + 12);
                          onUpdateNote(selectedMeasure.id, selectedNote.id, { midi: next });
                          onPreviewMidi(next, noteIsCue);
                        }}
                      >
                        +8va
                      </button>
                    </div>
                  </div>
                )}

                {/* Duration */}
                <div className="field-group">
                  <label>Duration</label>
                  <div className="btn-grid-5">
                    {DURATIONS.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className={`btn-chip ${selectedNote.duration === d.id ? "is-active" : ""}`}
                        onClick={() =>
                          onUpdateNote(selectedMeasure.id, selectedNote.id, { duration: d.id })
                        }
                        title={d.label}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Modifiers */}
                <div className="field-group">
                  <label>Articulation &amp; Voice</label>
                  <div className="btn-grid-2">
                    <button
                      type="button"
                      className={`btn-chip ${selectedNote.dotted ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateNote(selectedMeasure.id, selectedNote.id, {
                          dotted: !selectedNote.dotted,
                        })
                      }
                    >
                      Dotted (·)
                    </button>
                    {!selectedNote.isRest && (
                      <>
                        <button
                          type="button"
                          className={`btn-chip ${selectedNote.tied ? "is-active" : ""}`}
                          onClick={() =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              tied: !selectedNote.tied,
                            })
                          }
                        >
                          Tie (‿)
                        </button>
                        <button
                          type="button"
                          className={`btn-chip ${selectedNote.breathMark ? "is-active" : ""}`}
                          onClick={() =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              breathMark: !selectedNote.breathMark,
                            })
                          }
                        >
                          Breath (’)
                        </button>
                        <button
                          type="button"
                          className={`btn-chip ${selectedNote.isCue ? "is-active" : ""}`}
                          onClick={() =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              isCue: !selectedNote.isCue,
                            })
                          }
                          title="Play with backing instrument and hide fingering diagram"
                        >
                          Backing Cue
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Enharmonic spelling */}
                {!selectedNote.isRest && (
                  <div className="field-group">
                    <label>Accidental Spelling</label>
                    <div className="btn-grid-3">
                      <button
                        type="button"
                        className={`btn-chip ${!selectedNote.accidentalPref ? "is-active" : ""}`}
                        onClick={() =>
                          onUpdateNote(selectedMeasure.id, selectedNote.id, {
                            accidentalPref: undefined,
                          })
                        }
                      >
                        Auto
                      </button>
                      <button
                        type="button"
                        className={`btn-chip ${selectedNote.accidentalPref === "sharp" ? "is-active" : ""}`}
                        onClick={() =>
                          onUpdateNote(selectedMeasure.id, selectedNote.id, {
                            accidentalPref: "sharp",
                          })
                        }
                      >
                        Sharp ♯
                      </button>
                      <button
                        type="button"
                        className={`btn-chip ${selectedNote.accidentalPref === "flat" ? "is-active" : ""}`}
                        onClick={() =>
                          onUpdateNote(selectedMeasure.id, selectedNote.id, {
                            accidentalPref: "flat",
                          })
                        }
                      >
                        Flat ♭
                      </button>
                    </div>
                  </div>
                )}

                {/* Lyric syllable */}
                {!selectedNote.isRest && (
                  <div className="field-group">
                    <label>Lyric Syllable (Enter = next note)</label>
                    <input
                      ref={lyricInputRef}
                      type="text"
                      className="text-input"
                      placeholder="e.g. Soft, mead-, ow..."
                      value={selectedNote.lyric ?? ""}
                      onChange={(e) =>
                        onUpdateNote(selectedMeasure.id, selectedNote.id, {
                          lyric: e.target.value,
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          onAdvanceLyricNote();
                        }
                      }}
                    />
                  </div>
                )}
              </section>
            ) : (
              <div className="empty-inspector-hint">
                <Music size={22} />
                <p>Click any note on the sheet to inspect its fingering, rhythm, or lyrics.</p>
              </div>
            )}

            {/* Selected Measure section */}
            {selectedMeasure && (
              <section className="inspector-section">
                <div className="section-title-row">
                  <h3>
                    Measure{" "}
                    {score.measures.findIndex((m) => m.id === selectedMeasure.id) + 1}
                  </h3>
                </div>

                <div className="field-row-2">
                  <div className="field-group">
                    <label>Section Mark</label>
                    <input
                      type="text"
                      className="text-input"
                      placeholder="Intro, A, Chorus"
                      value={selectedMeasure.sectionLabel ?? ""}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          sectionLabel: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label>Chords (space-split)</label>
                    <input
                      type="text"
                      className="text-input"
                      placeholder="e.g. Dm or Bb C"
                      value={selectedMeasure.chord ?? ""}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          chord: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>

                <label className="check-row" style={{ marginBottom: 8 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedMeasure.isBackingOnly)}
                    onChange={(e) =>
                      onUpdateMeasure(selectedMeasure.id, {
                        isBackingOnly: e.target.checked,
                      })
                    }
                  />
                  <span>Backing-Only Cue Bar (Piano / Guitar / Guzheng)</span>
                </label>

                <div className="btn-grid-2">
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => onAddMeasureAfter(selectedMeasure.id)}
                  >
                    <Plus size={13} /> Insert After
                  </button>
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => onDuplicateMeasure(selectedMeasure.id)}
                  >
                    <Copy size={13} /> Duplicate
                  </button>
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => onClearMeasure(selectedMeasure.id)}
                  >
                    Clear Notes
                  </button>
                  <button
                    type="button"
                    className="btn-chip danger"
                    disabled={score.measures.length <= 1}
                    onClick={() => onDeleteMeasure(selectedMeasure.id)}
                  >
                    <Trash2 size={13} /> Delete Bar
                  </button>
                </div>
              </section>
            )}
          </>
        ) : activeTab === "backing" ? (
          <>
            {/* Record Your Own Real Guitar Backing Track */}
            <section className="inspector-section">
              <h3>
                <Guitar size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
                Play &amp; Record Your Own Guitar
              </h3>
              <p className="panel-help">
                Record your real guitar through your mic or audio interface. It automatically attaches as your backing track!
              </p>

              <button
                type="button"
                className={`record-btn full-width ${
                  isRecordingGuitar || recordCountdown !== null ? "is-recording" : ""
                }`}
                onClick={onToggleRecordGuitar}
              >
                {recordCountdown !== null ? (
                  <>
                    <Square size={13} /> Count-in: {recordCountdown}... (Cancel)
                  </>
                ) : isRecordingGuitar ? (
                  <>
                    <Square size={13} /> Stop Recording Guitar
                  </>
                ) : (
                  <>
                    <Mic size={14} /> Record Live Guitar Take
                  </>
                )}
              </button>

              {isRecordingGuitar && (
                <div className="mic-meter-wrap" title="Live microphone input level">
                  <div
                    className="mic-meter-fill"
                    style={{ width: `${Math.round(micLevel * 100)}%` }}
                  />
                </div>
              )}

              <div style={{ marginTop: 8 }}>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={recordCountIn}
                    onChange={onToggleRecordCountIn}
                  />
                  <span>4-Beat Count-In before recording</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={recordHearGuide}
                    onChange={onToggleRecordHearGuide}
                  />
                  <span>Hear Ocarina Guide while recording</span>
                </label>
              </div>

              {canDownloadRecording && (
                <button
                  type="button"
                  className="btn-chip full-width"
                  style={{ marginTop: 8 }}
                  onClick={onDownloadRecording}
                >
                  <Download size={13} /> Save / Download Guitar Recording
                </button>
              )}

              {/* Guitar Capo & Chord Boxes */}
              <div className="field-group" style={{ marginTop: 12 }}>
                <label>Guitar Capo Helper</label>
                <div className="capo-row">
                  <select
                    className="select-input"
                    value={score.guitarCapo ?? 0}
                    onChange={(e) =>
                      onUpdateScore({ guitarCapo: Number(e.target.value) })
                    }
                  >
                    {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => (
                      <option key={c} value={c}>
                        {c === 0 ? "No Capo (Open)" : `Capo Fret ${c}`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => {
                      const best = findBestEasyCapo(score);
                      onUpdateScore({ guitarCapo: best.capo });
                    }}
                    title="Auto-pick capo fret with the easiest open guitar chords"
                  >
                    <Sparkles size={12} /> Easy
                  </button>
                </div>
              </div>

              <label className="check-row" style={{ marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={Boolean(score.showGuitarChords)}
                  onChange={(e) =>
                    onUpdateScore({
                      showGuitarChords: e.target.checked,
                      ...(e.target.checked ? { hideBackingOnSheet: false } : {}),
                    })
                  }
                />
                <span>Show Guitar Chord Diagrams on Sheet</span>
              </label>
            </section>

            {/* Dual-Track Synchronized Backing Staff */}
            <section className="inspector-section">
              <h3>Dual-Track Mode (2nd Staff)</h3>
              <p className="panel-help">
                Show a bar-locked 2nd staff below the lead to write custom Piano, Guitar, Guzheng, or Duet notes. Hide anytime for clean printing.
              </p>
              <label className="check-row" style={{ marginBottom: 4 }}>
                <input
                  type="checkbox"
                  checked={Boolean(score.showBackingTrack)}
                  onChange={(e) =>
                    onUpdateScore({
                      showBackingTrack: e.target.checked,
                      ...(e.target.checked ? { hideBackingOnSheet: false } : {}),
                    })
                  }
                />
                <span>Show Synchronized Track 2 Staff</span>
              </label>
              <label className="check-row" style={{ marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={Boolean(score.hideBackingOnSheet)}
                  onChange={(e) =>
                    onUpdateScore({ hideBackingOnSheet: e.target.checked })
                  }
                />
                <span>Hide All Backing on Sheet (Lead-Only View)</span>
              </label>

              <div className="field-group">
                <label>Track 2 Instrument</label>
                <div className="btn-grid-3">
                  {TRACK2_VOICES.map((tv) => (
                    <button
                      key={tv.id}
                      type="button"
                      className={`btn-chip ${
                        (score.backingTrackVoice ?? backing.instrument) === tv.id
                          ? "is-active"
                          : ""
                      }`}
                      onClick={() => onUpdateScore({ backingTrackVoice: tv.id })}
                    >
                      {tv.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="btn-grid-2" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={onMoveCuesToTrack2}
                  title="Move Backing-Only Cue bars from Track 1 onto Track 2"
                >
                  Move Cues → Track 2
                </button>
                <button
                  type="button"
                  className="btn-chip danger"
                  onClick={onClearTrack2}
                >
                  Clear Track 2
                </button>
              </div>
            </section>

            {/* Backing Synth Instrument & Chord Style */}
            <section className="inspector-section">
              <h3>Chord &amp; Cue Backing Voice</h3>
              <p className="panel-help">
                Plays chord symbols above bars and any Cue / Backing bars automatically in concert pitch.
              </p>
              <div className="field-group">
                <label>Voice</label>
                <div className="btn-grid-3">
                  {BACKING_INSTRUMENTS.map((bi) => (
                    <button
                      key={bi.id}
                      type="button"
                      className={`btn-chip ${backing.instrument === bi.id ? "is-active" : ""}`}
                      onClick={() => onUpdateBacking({ instrument: bi.id })}
                    >
                      {bi.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <label>Chord Accompaniment Pattern</label>
                <div className="btn-grid-4">
                  {BACKING_STYLES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`btn-chip ${backing.style === st.id ? "is-active" : ""}`}
                      onClick={() => onUpdateBacking({ style: st.id })}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Studio Mixer */}
            <section className="inspector-section">
              <h3>Practice Mixer</h3>

              <div className="mixer-row">
                <div className="mixer-row-head">
                  <label>Lead ({score.instrument})</label>
                  <button
                    type="button"
                    className={`mini-mute-btn ${backing.muteLead ? "is-muted" : ""}`}
                    onClick={() => onUpdateBacking({ muteLead: !backing.muteLead })}
                    title="Mute lead to practice live along with backing track"
                  >
                    {backing.muteLead ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    {backing.muteLead ? "Muted" : `${Math.round(backing.leadVolume * 100)}%`}
                  </button>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(backing.leadVolume * 100)}
                  onChange={(e) =>
                    onUpdateBacking({ leadVolume: Number(e.target.value) / 100 })
                  }
                />
              </div>

              <div className="mixer-row">
                <div className="mixer-row-head">
                  <label>Backing Synth (Chords &amp; Cues)</label>
                  <button
                    type="button"
                    className={`mini-mute-btn ${backing.muteBacking ? "is-muted" : ""}`}
                    onClick={() => onUpdateBacking({ muteBacking: !backing.muteBacking })}
                  >
                    {backing.muteBacking ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    {backing.muteBacking ? "Muted" : `${Math.round(backing.volume * 100)}%`}
                  </button>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(backing.volume * 100)}
                  onChange={(e) =>
                    onUpdateBacking({ volume: Number(e.target.value) / 100 })
                  }
                />
              </div>
            </section>

            {/* External MP3 / WAV Audio Backing Track */}
            <section className="inspector-section">
              <h3>External Audio File (MP3 / WAV)</h3>
              <p className="panel-help">
                Load a real karaoke or instrumental backing track to play synced alongside your sheet.
              </p>

              <input
                ref={audioFileRef}
                type="file"
                accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onLoadAudioFile(f);
                  e.target.value = "";
                }}
              />

              {!externalAudio ? (
                <button
                  type="button"
                  className="btn-primary-soft full-width"
                  onClick={() => audioFileRef.current?.click()}
                >
                  <Upload size={14} /> Import Backing Audio (MP3 / WAV)
                </button>
              ) : (
                <div className="audio-track-card">
                  <div className="audio-track-top">
                    <div className="audio-track-name" title={externalAudio.name}>
                      {externalAudio.name}
                    </div>
                    <button
                      type="button"
                      className="icon-btn-sm danger"
                      title="Remove audio track"
                      onClick={onRemoveExternalAudio}
                    >
                      <X size={13} />
                    </button>
                  </div>

                  <div className="mixer-row">
                    <div className="mixer-row-head">
                      <label>Audio Volume</label>
                      <button
                        type="button"
                        className={`mini-mute-btn ${externalAudio.muted ? "is-muted" : ""}`}
                        onClick={() =>
                          onUpdateExternalAudio({ muted: !externalAudio.muted })
                        }
                      >
                        {externalAudio.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                        {externalAudio.muted
                          ? "Muted"
                          : `${Math.round(externalAudio.volume * 100)}%`}
                      </button>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(externalAudio.volume * 100)}
                      onChange={(e) =>
                        onUpdateExternalAudio({ volume: Number(e.target.value) / 100 })
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label>
                      Start Offset Sync: {externalAudio.offsetSec.toFixed(1)}s
                    </label>
                    <div className="offset-row">
                      <input
                        type="range"
                        min={-5}
                        max={30}
                        step={0.1}
                        value={externalAudio.offsetSec}
                        onChange={(e) =>
                          onUpdateExternalAudio({ offsetSec: Number(e.target.value) })
                        }
                      />
                      <input
                        type="number"
                        step={0.1}
                        className="text-input offset-num"
                        value={externalAudio.offsetSec}
                        onChange={(e) =>
                          onUpdateExternalAudio({
                            offsetSec: Number(e.target.value) || 0,
                          })
                        }
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn-chip full-width"
                    onClick={() => audioFileRef.current?.click()}
                  >
                    Replace Audio File...
                  </button>
                </div>
              )}
            </section>
          </>
        ) : (
          <>
            {/* Score Metadata */}
            <section className="inspector-section">
              <h3>Song Information</h3>
              <div className="field-group">
                <label>Title</label>
                <input
                  type="text"
                  className="text-input"
                  value={score.title}
                  onChange={(e) => onUpdateScore({ title: e.target.value })}
                />
              </div>
              <div className="field-group">
                <label>Subtitle</label>
                <input
                  type="text"
                  className="text-input"
                  value={score.subtitle}
                  onChange={(e) => onUpdateScore({ subtitle: e.target.value })}
                />
              </div>
              <div className="field-row-2">
                <div className="field-group">
                  <label>Composer</label>
                  <input
                    type="text"
                    className="text-input"
                    value={score.composer}
                    onChange={(e) => onUpdateScore({ composer: e.target.value })}
                  />
                </div>
                <div className="field-group">
                  <label>Arranger</label>
                  <input
                    type="text"
                    className="text-input"
                    value={score.arranger}
                    onChange={(e) => onUpdateScore({ arranger: e.target.value })}
                  />
                </div>
              </div>
            </section>

            {/* Tempo, Meter & Key */}
            <section className="inspector-section">
              <h3>Tempo, Meter &amp; Key</h3>
              <div className="field-group">
                <label>Tempo: {score.tempo} BPM</label>
                <input
                  type="range"
                  min={40}
                  max={220}
                  value={score.tempo}
                  onChange={(e) => onUpdateScore({ tempo: Number(e.target.value) })}
                />
              </div>

              <div className="field-row-2">
                <div className="field-group">
                  <label>Time Signature</label>
                  <select
                    className="select-input"
                    value={`${score.timeSignature.beats}/${score.timeSignature.beatValue}`}
                    onChange={(e) => {
                      const [b, bv] = e.target.value.split("/").map(Number);
                      onUpdateScore({ timeSignature: { beats: b, beatValue: bv } });
                    }}
                  >
                    {TIME_SIGS.map((ts) => (
                      <option key={ts.label} value={ts.label}>
                        {ts.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field-group">
                  <label>Key Signature</label>
                  <select
                    className="select-input"
                    value={score.keyFifths}
                    onChange={(e) =>
                      onUpdateScore({ keyFifths: Number(e.target.value) })
                    }
                  >
                    {KEY_SIGNATURES.map((k) => (
                      <option key={k.fifths} value={k.fifths}>
                        {k.name} ({k.minorName})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            {/* Transposition */}
            <section className="inspector-section">
              <div className="section-title-row">
                <h3>Transpose Score</h3>
                {outOfRange > 0 && (
                  <span className="warn-pill">{outOfRange} out of range</span>
                )}
              </div>
              <div className="btn-grid-4">
                <button
                  type="button"
                  className="btn-chip"
                  onClick={() => onTranspose(-12, false)}
                >
                  -1 Oct
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={() => onTranspose(-1, true)}
                >
                  -1 Semi
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={() => onTranspose(1, true)}
                >
                  +1 Semi
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={() => onTranspose(12, false)}
                >
                  +1 Oct
                </button>
              </div>
              <button
                type="button"
                className="btn-primary-soft full-width"
                onClick={onAutoFit}
                disabled={autoFitPreview.shift === 0}
              >
                <Sparkles size={14} />
                {autoFitPreview.shift === 0
                  ? "Already optimal for instrument"
                  : `Auto-Fit (${autoFitPreview.shift > 0 ? "+" : ""}${autoFitPreview.shift} st → ${autoFitPreview.inRangeCount}/${autoFitPreview.totalNotes} playable)`}
              </button>
            </section>

            {/* Sheet Display Options */}
            <section className="inspector-section">
              <h3>Sheet Display</h3>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={score.showStaff}
                  onChange={(e) => onUpdateScore({ showStaff: e.target.checked })}
                />
                <span>Show Musical Staff</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={score.showChords !== false}
                  onChange={(e) => onUpdateScore({ showChords: e.target.checked })}
                />
                <span>Show Chord Symbols</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={Boolean(score.hideBackingOnSheet)}
                  onChange={(e) =>
                    onUpdateScore({ hideBackingOnSheet: e.target.checked })
                  }
                />
                <span>Hide Backing Track on Sheet</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={score.showFingeringTabs}
                  onChange={(e) =>
                    onUpdateScore({ showFingeringTabs: e.target.checked })
                  }
                />
                <span>Show Fingering Diagrams</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={score.showNoteNames}
                  onChange={(e) => onUpdateScore({ showNoteNames: e.target.checked })}
                />
                <span>Show Note Letter Labels</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={score.showLyrics}
                  onChange={(e) => onUpdateScore({ showLyrics: e.target.checked })}
                />
                <span>Show Lyrics Row</span>
              </label>

              <div className="field-group" style={{ marginTop: 10 }}>
                <label>Notation &amp; Fingering Mode</label>
                <div className="btn-grid-2">
                  <button
                    type="button"
                    className={`btn-chip ${
                      (score.notationMode ?? "transposing") === "transposing" ? "is-active" : ""
                    }`}
                    onClick={() => onUpdateScore({ notationMode: "transposing" })}
                  >
                    Transposing
                  </button>
                  <button
                    type="button"
                    className={`btn-chip ${
                      score.notationMode === "concert" ? "is-active" : ""
                    }`}
                    onClick={() => onUpdateScore({ notationMode: "concert" })}
                  >
                    Concert Pitch
                  </button>
                </div>
                <p className="panel-help" style={{ marginTop: 4, marginBottom: 0 }}>
                  {(score.notationMode ?? "transposing") === "transposing"
                    ? "Same fingerings across all keys; audio pitch shifts to match the chosen key."
                    : "Written notes are exact concert pitches; fingerings & playable range adapt to the physical key."}
                </p>
              </div>

              <div className="field-group" style={{ marginTop: 10 }}>
                <label>Measures Per Line: {score.measuresPerRow}</label>
                <div className="btn-grid-4">
                  {[2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`btn-chip ${score.measuresPerRow === n ? "is-active" : ""}`}
                      onClick={() => onUpdateScore({ measuresPerRow: n })}
                    >
                      {n} / row
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
};
