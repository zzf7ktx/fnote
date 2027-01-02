import React, { useMemo, useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  AudioWaveform,
  Copy,
  Download,
  FoldVertical,
  Guitar,
  Headphones,
  Mic,
  Music,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  UnfoldVertical,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  ArticulationType,
  BackingConfig,
  BackingInstrument,
  BackingStyle,
  BackingTrackVoice,
  BarlineType,
  ClefType,
  DynamicMarking,
  HairpinMark,
  JumpType,
  MarkerType,
  Measure,
  NoteDuration,
  NoteEvent,
  NoteLabelMode,
  OrnamentType,
  ScoreDocument,
} from "../types/music";
import { resolveNoteLabelMode } from "../music/jianpu";
import { getFingering } from "../music/fingerings";
import { DEFAULT_BACKING_CONFIG } from "../music/chords";
import { findBestEasyCapo } from "../music/guitarChords";
import { getMaxBarsPerRow, KEY_SIGNATURES, spellMidiNote } from "../music/theory";
import { previewRepeatTransform } from "../music/repeats";
import { countOutOfRangeNotes, findBestAutoFitShift } from "../music/transpose";
import { ExternalAudioMixMode, ExternalAudioTrackState } from "../audio/synth";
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
  autoRecognizeOnAudioUpload: boolean;
  onToggleAutoRecognizeOnAudioUpload: () => void;
  canRecognizeLoadedAudio: boolean;
  onOpenAudioRecognize: () => void;
  onUpdateNote: (measureId: string, noteId: string, patch: Partial<NoteEvent>) => void;
  onDeleteNote: (measureId: string, noteId: string) => void;
  onAdvanceLyricNote: () => void;
  onPreviewMidi: (midi: number, isCue?: boolean) => void;
  onUpdateMeasure: (measureId: string, patch: Partial<Measure>) => void;
  onAddMeasureAfter: (measureId?: string) => void;
  onDuplicateMeasure: (measureId: string) => void;
  onClearMeasure: (measureId: string) => void;
  onDeleteMeasure: (measureId: string) => void;
  onPlayMeasureSynth?: (measureId: string) => void;
  onPlayMeasureAudio?: (measureId: string) => void;
  onCompareMeasureAB?: (measureId: string) => void;
  onTranspose: (semitones: number, updateKey: boolean) => void;
  onAutoFit: () => void;
  onCollapseRepeats?: () => void;
  onExpandRepeats?: () => void;
}

const DURATIONS: { id: NoteDuration; label: string }[] = [
  { id: "whole", label: "Whole" },
  { id: "half", label: "Half" },
  { id: "quarter", label: "Quarter" },
  { id: "eighth", label: "8th" },
  { id: "sixteenth", label: "16th" },
  { id: "thirty-second", label: "32nd" },
];

const ARTICULATIONS: { id: ArticulationType | ""; label: string }[] = [
  { id: "", label: "None" },
  { id: "staccato", label: "Stacc ." },
  { id: "accent", label: "Accent >" },
  { id: "tenuto", label: "Tenuto —" },
  { id: "marcato", label: "Marc ^" },
];

const ORNAMENTS: { id: OrnamentType | ""; label: string }[] = [
  { id: "", label: "None" },
  { id: "trill", label: "Trill tr" },
  { id: "mordent", label: "Mordent" },
  { id: "turn", label: "Turn ∽" },
  { id: "vibrato", label: "Rung R~" },
  { id: "tongue", label: "Lưỡi X" },
  { id: "slide", label: "Slide /" },
];

const DYNAMICS: (DynamicMarking | "")[] = ["", "pp", "p", "mp", "mf", "f", "ff"];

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
  { id: "ballad", label: "Ballad" },
  { id: "strum", label: "Strum" },
  { id: "block", label: "Block" },
  { id: "off", label: "Off" },
];

const AUDIO_MIX_MODES: { id: ExternalAudioMixMode; label: string; title: string }[] = [
  { id: "original", label: "Original", title: "Play uploaded audio unmodified" },
  {
    id: "karaoke",
    label: "Karaoke",
    title: "Reduce center vocal/lead above 210 Hz while preserving warm bass",
  },
  {
    id: "warm-backing",
    label: "Warm Back",
    title: "Scoop 1.8 kHz lead presence so your live instrument cuts through cleanly",
  },
  {
    id: "lead-focus",
    label: "Focus Lead",
    title: "Isolate center melody band to learn by ear",
  },
];

const TRACK2_VOICES: { id: BackingTrackVoice; label: string }[] = [
  { id: "piano", label: "Piano" },
  { id: "guitar", label: "Guitar" },
  { id: "guzheng", label: "Guzheng" },
  { id: "ocarina-12", label: "12-Hole Duet" },
  { id: "sao-truc-6", label: "Sáo Trúc Duet" },
  { id: "tin-whistle", label: "Whistle Duet" },
  { id: "recorder", label: "Recorder Duet" },
  { id: "kalimba-17", label: "Kalimba Duet" },
  { id: "hulusi", label: "Hulusi Duet" },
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
  autoRecognizeOnAudioUpload,
  onToggleAutoRecognizeOnAudioUpload,
  canRecognizeLoadedAudio,
  onOpenAudioRecognize,
  onUpdateNote,
  onDeleteNote,
  onAdvanceLyricNote,
  onPreviewMidi,
  onUpdateMeasure,
  onAddMeasureAfter,
  onDuplicateMeasure,
  onClearMeasure,
  onDeleteMeasure,
  onPlayMeasureSynth,
  onPlayMeasureAudio,
  onCompareMeasureAB,
  onTranspose,
  onAutoFit,
  onCollapseRepeats,
  onExpandRepeats,
}) => {
  const lyricInputRef = useRef<HTMLInputElement | null>(null);
  const audioFileRef = useRef<HTMLInputElement | null>(null);
  const repeatPreview = useMemo(() => previewRepeatTransform(score), [score]);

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

      <div className="inspector-body" key={activeTab}>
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
                  <div className="btn-grid-3">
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
                  <label>Rhythm, Phrasing &amp; Voice</label>
                  <div className="btn-grid-2">
                    <button
                      type="button"
                      className={`btn-chip ${selectedNote.dotted ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateNote(selectedMeasure.id, selectedNote.id, {
                          dotted: !selectedNote.dotted,
                          doubleDotted: false,
                        })
                      }
                    >
                      Dotted (·)
                    </button>
                    <button
                      type="button"
                      className={`btn-chip ${selectedNote.doubleDotted ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateNote(selectedMeasure.id, selectedNote.id, {
                          doubleDotted: !selectedNote.doubleDotted,
                          dotted: false,
                        })
                      }
                    >
                      Double-Dot (··)
                    </button>
                    <button
                      type="button"
                      className={`btn-chip ${selectedNote.tuplet === 3 ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateNote(selectedMeasure.id, selectedNote.id, {
                          tuplet: selectedNote.tuplet === 3 ? undefined : 3,
                        })
                      }
                    >
                      Triplet (3)
                    </button>
                    <button
                      type="button"
                      className={`btn-chip ${selectedNote.fermata ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateNote(selectedMeasure.id, selectedNote.id, {
                          fermata: !selectedNote.fermata,
                        })
                      }
                    >
                      Fermata (𝄐)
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
                          className={`btn-chip ${selectedNote.slurStart ? "is-active" : ""}`}
                          onClick={() =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              slurStart: !selectedNote.slurStart,
                            })
                          }
                        >
                          Slur Start
                        </button>
                        <button
                          type="button"
                          className={`btn-chip ${selectedNote.slurEnd ? "is-active" : ""}`}
                          onClick={() =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              slurEnd: !selectedNote.slurEnd,
                            })
                          }
                        >
                          Slur End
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

                {/* Articulation & Ornaments */}
                {!selectedNote.isRest && (
                  <>
                    <div className="field-group">
                      <label>Articulation</label>
                      <div className="btn-grid-3">
                        {ARTICULATIONS.map((art) => (
                          <button
                            key={art.label}
                            type="button"
                            className={`btn-chip ${(selectedNote.articulation ?? "") === art.id ? "is-active" : ""}`}
                            onClick={() =>
                              onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                articulation: art.id || undefined,
                              })
                            }
                          >
                            {art.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="field-group">
                      <label>Ornaments (Classical &amp; Sáo Trúc)</label>
                      <div className="btn-grid-3">
                        {ORNAMENTS.map((orn) => (
                          <button
                            key={orn.label}
                            type="button"
                            className={`btn-chip ${(selectedNote.ornament ?? "") === orn.id ? "is-active" : ""}`}
                            onClick={() =>
                              onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                ornament: orn.id || undefined,
                              })
                            }
                          >
                            {orn.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Dynamics, Hairpin, 8va, Expression */}
                    <div className="field-row-2">
                      <div className="field-group">
                        <label>Dynamic</label>
                        <select
                          className="select-input"
                          value={selectedNote.dynamic ?? ""}
                          onChange={(e) =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              dynamic: (e.target.value || undefined) as DynamicMarking | undefined,
                            })
                          }
                        >
                          {DYNAMICS.map((d) => (
                            <option key={d || "none"} value={d}>
                              {d || "None"}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field-group">
                        <label>Hairpin (&lt; / &gt;)</label>
                        <select
                          className="select-input"
                          value={selectedNote.hairpin ?? ""}
                          onChange={(e) =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              hairpin: (e.target.value || undefined) as HairpinMark | undefined,
                            })
                          }
                        >
                          <option value="">None</option>
                          <option value="cresc-start">Cresc &lt; Start</option>
                          <option value="cresc-end">Cresc &lt; End</option>
                          <option value="dim-start">Dim &gt; Start</option>
                          <option value="dim-end">Dim &gt; End</option>
                        </select>
                      </div>
                    </div>

                    <div className="field-row-2">
                      <div className="field-group">
                        <label>Octave Line</label>
                        <select
                          className="select-input"
                          value={selectedNote.octaveShift ?? ""}
                          onChange={(e) =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              octaveShift: e.target.value
                                ? (Number(e.target.value) as 8 | -8)
                                : undefined,
                            })
                          }
                        >
                          <option value="">None</option>
                          <option value="8">8va (above)</option>
                          <option value="-8">8vb (below)</option>
                        </select>
                      </div>
                      <div className="field-group">
                        <label>Expression</label>
                        <input
                          type="text"
                          className="text-input"
                          placeholder="rit., a tempo, dolce"
                          value={selectedNote.expression ?? ""}
                          onChange={(e) =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              expression: e.target.value || undefined,
                            })
                          }
                        />
                      </div>
                    </div>

                    {/* Vertical Chord Notes (Polyphony) */}
                    {selectedNote.midi !== null && (
                      <div className="field-group">
                        <label>Chord Stack &amp; Arpeggio Roll</label>
                        <div className="btn-grid-4" style={{ marginBottom: 4 }}>
                          {[
                            { label: "+3rd", delta: 4 },
                            { label: "+m3", delta: 3 },
                            { label: "+5th", delta: 7 },
                            { label: "−Oct", delta: -12 },
                          ].map((iv) => (
                            <button
                              key={iv.label}
                              type="button"
                              className="btn-chip"
                              disabled={(selectedNote.harmonyMidis?.length ?? 0) >= 3}
                              onClick={() => {
                                if (selectedNote.midi === null) return;
                                const cur = selectedNote.harmonyMidis ?? [];
                                const nextM = Math.max(
                                  36,
                                  Math.min(108, selectedNote.midi + iv.delta)
                                );
                                if (!cur.includes(nextM)) {
                                  onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                    harmonyMidis: [...cur, nextM],
                                  });
                                }
                              }}
                            >
                              {iv.label}
                            </button>
                          ))}
                        </div>
                        {selectedNote.harmonyMidis && selectedNote.harmonyMidis.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                            {selectedNote.harmonyMidis.map((hm, hi) => (
                              <span
                                key={`${hm}-${hi}`}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 3,
                                  padding: "2px 6px",
                                  borderRadius: 6,
                                  background: "rgba(15, 118, 110, 0.1)",
                                  border: "1px solid rgba(15, 118, 110, 0.25)",
                                  fontSize: 11,
                                  fontWeight: 600,
                                }}
                              >
                                {spellMidiNote(hm, score.keyFifths).label}
                                <button
                                  type="button"
                                  style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0, display: "inline-flex" }}
                                  onClick={() => {
                                    const next = (selectedNote.harmonyMidis ?? []).filter((_, idx) => idx !== hi);
                                    onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                      harmonyMidis: next.length ? next : undefined,
                                      ...(next.length === 0 ? { arpeggio: false } : {}),
                                    });
                                  }}
                                >
                                  <X size={11} />
                                </button>
                              </span>
                            ))}
                            <button
                              type="button"
                              className={`btn-chip ${selectedNote.arpeggio ? "is-active" : ""}`}
                              style={{ padding: "2px 7px", fontSize: 11 }}
                              onClick={() =>
                                onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                  arpeggio: !selectedNote.arpeggio,
                                })
                              }
                            >
                              Roll 𝆃
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Decorative Grace Notes (♪̸) */}
                {!selectedNote.isRest && selectedNote.midi !== null && (
                  <div className="field-group">
                    <label>Grace Notes (♪̸)</label>
                    <div className="btn-grid-4" style={{ marginBottom: 6 }}>
                      {[
                        { label: "−2", delta: -2, title: "Add grace note a whole step below" },
                        { label: "−1", delta: -1, title: "Add grace note a half step below" },
                        { label: "+1", delta: 1, title: "Add grace note a half step above" },
                        { label: "+2", delta: 2, title: "Add grace note a whole step above" },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="btn-chip"
                          title={preset.title}
                          disabled={(selectedNote.graceNotes?.length ?? 0) >= 3}
                          onClick={() => {
                            const cur = selectedNote.graceNotes ?? [];
                            if (cur.length >= 3 || selectedNote.midi === null) return;
                            const nextMidi = Math.max(
                              36,
                              Math.min(108, selectedNote.midi + preset.delta)
                            );
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              graceNotes: [...cur, nextMidi],
                            });
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    {selectedNote.graceNotes && selectedNote.graceNotes.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                        {selectedNote.graceNotes.map((gMidi, gi) => {
                          const gLabel = spellMidiNote(gMidi, score.keyFifths).label;
                          return (
                            <span
                              key={`${gMidi}-${gi}`}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 3,
                                padding: "2px 6px",
                                borderRadius: 6,
                                background: "rgba(180, 83, 9, 0.1)",
                                border: "1px solid rgba(180, 83, 9, 0.25)",
                                fontSize: 11,
                                fontWeight: 600,
                              }}
                            >
                              <button
                                type="button"
                                style={{
                                  border: "none",
                                  background: "transparent",
                                  padding: "0 2px",
                                  cursor: "pointer",
                                  color: "inherit",
                                }}
                                title="Lower grace note by 1 semitone"
                                onClick={() => {
                                  const next = [...(selectedNote.graceNotes ?? [])];
                                  next[gi] = Math.max(36, next[gi] - 1);
                                  onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                    graceNotes: next,
                                  });
                                }}
                              >
                                −
                              </button>
                              <span>{gLabel}</span>
                              <button
                                type="button"
                                style={{
                                  border: "none",
                                  background: "transparent",
                                  padding: "0 2px",
                                  cursor: "pointer",
                                  color: "inherit",
                                }}
                                title="Raise grace note by 1 semitone"
                                onClick={() => {
                                  const next = [...(selectedNote.graceNotes ?? [])];
                                  next[gi] = Math.min(108, next[gi] + 1);
                                  onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                    graceNotes: next,
                                  });
                                }}
                              >
                                +
                              </button>
                              <button
                                type="button"
                                style={{
                                  border: "none",
                                  background: "transparent",
                                  padding: "0 1px",
                                  cursor: "pointer",
                                  display: "inline-flex",
                                  color: "inherit",
                                  opacity: 0.7,
                                }}
                                title="Remove grace note"
                                onClick={() => {
                                  const next = (selectedNote.graceNotes ?? []).filter(
                                    (_, idx) => idx !== gi
                                  );
                                  onUpdateNote(selectedMeasure.id, selectedNote.id, {
                                    graceNotes: next.length ? next : undefined,
                                  });
                                }}
                              >
                                <X size={11} />
                              </button>
                            </span>
                          );
                        })}
                        <button
                          type="button"
                          className="btn-chip"
                          style={{ padding: "2px 7px", fontSize: 11 }}
                          onClick={() =>
                            onUpdateNote(selectedMeasure.id, selectedNote.id, {
                              graceNotes: undefined,
                            })
                          }
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </div>
                )}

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

                {/* Repeats, Volta Endings & Barlines */}
                <div className="field-group">
                  <label>Repeats &amp; Volta Endings</label>
                  <div className="btn-grid-2" style={{ marginBottom: 6 }}>
                    <button
                      type="button"
                      className={`btn-chip ${selectedMeasure.repeatStart ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateMeasure(selectedMeasure.id, {
                          repeatStart: !selectedMeasure.repeatStart,
                        })
                      }
                    >
                      |: Repeat Start
                    </button>
                    <button
                      type="button"
                      className={`btn-chip ${selectedMeasure.repeatEnd ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateMeasure(selectedMeasure.id, {
                          repeatEnd: !selectedMeasure.repeatEnd,
                        })
                      }
                    >
                      :| Repeat End
                    </button>
                    <button
                      type="button"
                      className={`btn-chip ${selectedMeasure.ending === 1 ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateMeasure(selectedMeasure.id, {
                          ending: selectedMeasure.ending === 1 ? undefined : 1,
                        })
                      }
                    >
                      1. Ending
                    </button>
                    <button
                      type="button"
                      className={`btn-chip ${selectedMeasure.ending === 2 ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateMeasure(selectedMeasure.id, {
                          ending: selectedMeasure.ending === 2 ? undefined : 2,
                        })
                      }
                    >
                      2. Ending
                    </button>
                    <button
                      type="button"
                      className={`btn-chip ${selectedMeasure.ending === 3 ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateMeasure(selectedMeasure.id, {
                          ending: selectedMeasure.ending === 3 ? undefined : 3,
                        })
                      }
                    >
                      3. Ending
                    </button>
                  </div>
                </div>

                {/* Barline, Marker & Jump */}
                <div className="field-row-2">
                  <div className="field-group">
                    <label>Barline</label>
                    <select
                      className="select-input"
                      value={selectedMeasure.barline ?? "normal"}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          barline:
                            e.target.value === "normal"
                              ? undefined
                              : (e.target.value as BarlineType),
                        })
                      }
                    >
                      <option value="normal">Single |</option>
                      <option value="double">Double ||</option>
                      <option value="final">Final |]</option>
                    </select>
                  </div>
                  <div className="field-group">
                    <label>Marker</label>
                    <select
                      className="select-input"
                      value={selectedMeasure.marker ?? ""}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          marker: (e.target.value || undefined) as MarkerType | undefined,
                        })
                      }
                    >
                      <option value="">None</option>
                      <option value="segno">Segno 𝄋</option>
                      <option value="coda">Coda 𝄌</option>
                    </select>
                  </div>
                </div>

                <div className="field-row-2">
                  <div className="field-group">
                    <label>Jump / Form</label>
                    <select
                      className="select-input"
                      value={selectedMeasure.jump ?? ""}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          jump: (e.target.value || undefined) as JumpType | undefined,
                        })
                      }
                    >
                      <option value="">None</option>
                      <option value="dc">D.C.</option>
                      <option value="dc-fine">D.C. al Fine</option>
                      <option value="ds">D.S.</option>
                      <option value="ds-coda">D.S. al Coda</option>
                      <option value="to-coda">To Coda</option>
                      <option value="fine">Fine</option>
                    </select>
                  </div>
                  <div className="field-group">
                    <label>Mid-Bar Tempo</label>
                    <input
                      type="number"
                      min={30}
                      max={240}
                      className="text-input"
                      placeholder={`${score.tempo}`}
                      value={selectedMeasure.tempo ?? ""}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          tempo: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </div>
                </div>

                {/* Mid-Score Meter, Key, Multi-Rest, Clef */}
                <div className="field-row-2">
                  <div className="field-group">
                    <label>Mid-Bar Meter</label>
                    <select
                      className="select-input"
                      value={
                        selectedMeasure.timeSignature
                          ? `${selectedMeasure.timeSignature.beats}/${selectedMeasure.timeSignature.beatValue}`
                          : ""
                      }
                      onChange={(e) => {
                        if (!e.target.value) {
                          onUpdateMeasure(selectedMeasure.id, { timeSignature: undefined });
                          return;
                        }
                        const ts = TIME_SIGS.find((t) => t.label === e.target.value);
                        if (ts) {
                          onUpdateMeasure(selectedMeasure.id, {
                            timeSignature: { beats: ts.beats, beatValue: ts.beatValue },
                          });
                        }
                      }}
                    >
                      <option value="">Inherit</option>
                      {TIME_SIGS.map((ts) => (
                        <option key={ts.label} value={ts.label}>
                          {ts.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label>Mid-Bar Key</label>
                    <select
                      className="select-input"
                      value={selectedMeasure.keyFifths ?? ""}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          keyFifths: e.target.value === "" ? undefined : Number(e.target.value),
                        })
                      }
                    >
                      <option value="">Inherit</option>
                      {KEY_SIGNATURES.map((k) => (
                        <option key={k.fifths} value={k.fifths}>
                          {k.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="field-row-2">
                  <div className="field-group">
                    <label>Multi-Bar Rest</label>
                    <input
                      type="number"
                      min={0}
                      max={32}
                      className="text-input"
                      placeholder="Off (0)"
                      value={selectedMeasure.multiRest ?? ""}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onUpdateMeasure(selectedMeasure.id, {
                          multiRest: v > 1 ? v : undefined,
                        });
                      }}
                    />
                  </div>
                  <div className="field-group">
                    <label>Clef</label>
                    <select
                      className="select-input"
                      value={selectedMeasure.clef ?? ""}
                      onChange={(e) =>
                        onUpdateMeasure(selectedMeasure.id, {
                          clef: (e.target.value || undefined) as ClefType | undefined,
                        })
                      }
                    >
                      <option value="">Inherit</option>
                      <option value="treble">Treble 𝄞 (G)</option>
                      <option value="bass">Bass 𝄢 (F)</option>
                      <option value="alto">Alto 𝄡 (C3)</option>
                      <option value="tenor">Tenor 𝄡 (C4)</option>
                    </select>
                  </div>
                </div>

                <label className="check-row" style={{ marginBottom: 8 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedMeasure.isPickup)}
                    onChange={(e) =>
                      onUpdateMeasure(selectedMeasure.id, {
                        isPickup: e.target.checked,
                      })
                    }
                  />
                  <span>Pickup / Anacrusis Bar</span>
                </label>

                <div className="btn-grid-2" style={{ marginBottom: 6 }}>
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => onPlayMeasureSynth?.(selectedMeasure.id)}
                    title="Audition this bar only with the built-in synth"
                  >
                    <Play size={12} /> Play Bar
                  </button>
                  {externalAudio?.url && (
                    <>
                      <button
                        type="button"
                        className="btn-chip"
                        onClick={() => onPlayMeasureAudio?.(selectedMeasure.id)}
                        title="Play the matching slice from the attached reference MP3/WAV"
                      >
                        <Headphones size={12} /> Hear MP3
                      </button>
                      <button
                        type="button"
                        className="btn-chip"
                        style={{ gridColumn: "1 / -1" }}
                        onClick={() => onCompareMeasureAB?.(selectedMeasure.id)}
                        title="Play the reference MP3 bar slice first, then the synth bar for direct A/B pitch comparison"
                      >
                        <AudioWaveform size={12} /> A/B Compare (MP3 → Synth)
                      </button>
                    </>
                  )}
                </div>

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

              <div className="field-row-2" style={{ marginBottom: 8 }}>
                <div className="field-group">
                  <label>Lead Clef</label>
                  <select
                    className="select-input"
                    value={score.clef ?? "treble"}
                    onChange={(e) =>
                      onUpdateScore({ clef: e.target.value as ClefType })
                    }
                  >
                    <option value="treble">Treble 𝄞 (G)</option>
                    <option value="bass">Bass 𝄢 (F)</option>
                    <option value="alto">Alto 𝄡 (C3)</option>
                    <option value="tenor">Tenor 𝄡 (C4)</option>
                  </select>
                </div>
                <div className="field-group">
                  <label>Track 2 Clef</label>
                  <select
                    className="select-input"
                    value={score.track2Clef ?? "treble"}
                    onChange={(e) =>
                      onUpdateScore({ track2Clef: e.target.value as ClefType })
                    }
                  >
                    <option value="treble">Treble 𝄞 (G)</option>
                    <option value="bass">Bass 𝄢 (F · Grand)</option>
                    <option value="alto">Alto 𝄡 (C3)</option>
                    <option value="tenor">Tenor 𝄡 (C4)</option>
                  </select>
                </div>
              </div>

              <label className="check-row" style={{ marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={score.showMeasureNumbers !== false}
                  onChange={(e) =>
                    onUpdateScore({ showMeasureNumbers: e.target.checked })
                  }
                />
                <span>Show Bar Numbers on Rows</span>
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
                <div className="btn-grid-3">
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

            {/* External MP3 / WAV Audio Backing Track & Auto-Recognition */}
            <section className="inspector-section">
              <h3>Audio File &amp; Auto-Recognize (MP3 / WAV)</h3>
              <p className="panel-help">
                Upload an MP3/WAV song or backing track to auto-recognize Lead melody (Track 1) + Backing chords &amp; accompaniment (Track 2), or play synced alongside your sheet.
              </p>

              <label className="check-row" style={{ marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={autoRecognizeOnAudioUpload}
                  onChange={onToggleAutoRecognizeOnAudioUpload}
                />
                <span>Auto-recognize Lead &amp; Backing on upload</span>
              </label>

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
                  <Upload size={14} /> Upload Audio (MP3 / WAV)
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

                  {(externalAudio.detectedBpm || externalAudio.detectedKeyLabel) && (
                    <div className="audio-meta-pills">
                      {externalAudio.detectedBpm && (
                        <span>{externalAudio.detectedBpm} BPM</span>
                      )}
                      {externalAudio.detectedKeyLabel && (
                        <span>{externalAudio.detectedKeyLabel}</span>
                      )}
                    </div>
                  )}

                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label>Live Studio Processing (Real-Time)</label>
                    <div className="btn-grid-2">
                      {AUDIO_MIX_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          title={m.title}
                          className={`btn-chip ${
                            (externalAudio.mixMode ?? "original") === m.id ? "is-active" : ""
                          }`}
                          onClick={() => onUpdateExternalAudio({ mixMode: m.id })}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn-chip full-width"
                    title="Switch MP3 to Karaoke vocal-reduction and mute synth lead & backing so you can play live along with the song"
                    onClick={() => {
                      onUpdateExternalAudio({
                        mixMode: "karaoke",
                        muted: false,
                        volume: 0.85,
                      });
                      onUpdateBacking({ muteLead: true, muteBacking: true });
                    }}
                  >
                    <Headphones size={13} /> 1-Click Live Practice (Karaoke MP3)
                  </button>

                  <button
                    type="button"
                    className="btn-primary-soft full-width"
                    onClick={onOpenAudioRecognize}
                    title={
                      canRecognizeLoadedAudio
                        ? "Analyze this uploaded audio to extract Lead melody & Backing chords/Track 2"
                        : "Upload an audio file to auto-recognize Lead & Backing"
                    }
                  >
                    <AudioWaveform size={14} /> Auto-Recognize Lead &amp; Backing
                  </button>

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

            {/* Repeat Structure (Auto Collapse / Expand) */}
            <section className="inspector-section">
              <h3>Repeat Structure</h3>
              <p className="field-hint" style={{ marginBottom: 8 }}>
                {repeatPreview.hasRepeats
                  ? `Contains repeats (${repeatPreview.currentBars} written → ${repeatPreview.expandedBars} played bars).`
                  : repeatPreview.collapsibleSavedBars > 0
                  ? `Detected ${repeatPreview.collapsibleBlocks} repeated section(s)${
                      repeatPreview.dsBlocks > 0 ? " (incl. D.S.)" : ""
                    } — saves ${repeatPreview.collapsibleSavedBars} bars (${repeatPreview.currentBars} → ${repeatPreview.currentBars - repeatPreview.collapsibleSavedBars}).`
                  : `Linear score (${repeatPreview.currentBars} bars) — no collapsible repeats detected.`}
              </p>
              <div className="field-row-2">
                <button
                  type="button"
                  className="btn-chip"
                  onClick={onCollapseRepeats}
                  disabled={!onCollapseRepeats || repeatPreview.collapsibleSavedBars === 0}
                  title="Automatically fold repeated sections into |: ... :|, 1./2. endings, or D.S. al Coda"
                >
                  <FoldVertical size={13} /> Collapse
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={onExpandRepeats}
                  disabled={!onExpandRepeats || !repeatPreview.hasRepeats}
                  title="Unroll all repeat barlines, 1./2. endings, D.C./D.S. into linear bars"
                >
                  <UnfoldVertical size={13} /> Expand
                </button>
              </div>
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
              <div className="field-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <span className="field-label" style={{ fontSize: 11.5, fontWeight: 600 }}>
                  Note Labels
                </span>
                <div className="btn-grid-4">
                  {(
                    [
                      { id: "abc", label: "ABC" },
                      { id: "solfege", label: "DoReMi" },
                      { id: "jianpu", label: "123" },
                      { id: "off", label: "Off" },
                    ] as Array<{ id: NoteLabelMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`btn-chip ${resolveNoteLabelMode(score) === opt.id ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateScore({
                          noteLabelMode: opt.id,
                          showNoteNames: opt.id === "abc" || opt.id === "solfege",
                          showJianpu: opt.id === "jianpu",
                        })
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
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
                {(() => {
                  const winW = typeof window !== "undefined" ? window.innerWidth : 1200;
                  const maxN = getMaxBarsPerRow(score, winW);
                  const opts = Array.from({ length: maxN }, (_, i) => i + 1);
                  const activeVal = Math.max(1, Math.min(score.measuresPerRow || 4, maxN));
                  return (
                    <>
                      <label>Measures Per Row: {activeVal}</label>
                      <div className={opts.length <= 3 ? "btn-grid-3" : "btn-grid-4"}>
                        {opts.map((n) => (
                          <button
                            key={n}
                            type="button"
                            className={`btn-chip ${activeVal === n ? "is-active" : ""}`}
                            onClick={() => onUpdateScore({ measuresPerRow: n })}
                          >
                            {n} / row
                          </button>
                        ))}
                      </div>
                    </>
                  );
                })()}
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
};
