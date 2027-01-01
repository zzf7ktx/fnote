import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioWaveform,
  Check,
  Headphones,
  Loader2,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { BackingInstrument, ScoreDocument } from "../types/music";
import { INSTRUMENTS } from "../music/fingerings";
import { KEY_SIGNATURES } from "../music/theory";
import {
  analyzeAudioFile,
  AudioAnalysisData,
  BackingTrack2Mode,
  buildScoreFromAnalysis,
  DetectedSection,
  getDefaultTranscriptionOptions,
  LeadTargetMode,
  TranscriptionOptions,
  TranscriptionPreviewResult,
} from "../audio/audioTranscriber";
import { ExternalAudioMixMode, synth } from "../audio/synth";

export interface ApplyRecognizedAudioPayload {
  result: TranscriptionPreviewResult;
  mode: "full" | "backing-only";
  attachAudio: boolean;
  attachMixMode: ExternalAudioMixMode;
  firstBeatSec: number;
  detectedBpm: number;
  detectedKeyLabel: string;
  file: File;
}

interface AudioRecognizeModalProps {
  isOpen: boolean;
  file: File | null;
  currentScore: ScoreDocument;
  onOpen: () => void;
  onSelectFile: (file: File) => void;
  onApply: (payload: ApplyRecognizedAudioPayload) => void;
  onClose: () => void;
  onCancel: () => void;
  onBackgroundReady?: (fileName: string) => void;
}

const TIME_SIG_OPTS = [
  { beats: 4, beatValue: 4, label: "4/4" },
  { beats: 3, beatValue: 4, label: "3/4" },
  { beats: 6, beatValue: 8, label: "6/8" },
  { beats: 2, beatValue: 4, label: "2/4" },
];

const BACKING_MODES: { id: BackingTrack2Mode; label: string; desc: string }[] = [
  {
    id: "transcribed-backing",
    label: "Real Backing",
    desc: "Actual transcribed Guitar / Guzheng / Piano intro, interlude & backing notes on Track 2",
  },
  {
    id: "ballad-arpeggio",
    label: "Ballad Arp",
    desc: "Flowing Guzheng/Piano 8th-note chord arpeggios on Track 2",
  },
  {
    id: "bass-harmony",
    label: "Bass + Chords",
    desc: "Bass root & chord stacks on Track 2",
  },
  {
    id: "chords-only",
    label: "Chords Only",
    desc: "Chord symbols only (auto-played by backing synth)",
  },
];

const BACKING_VOICES: { id: BackingInstrument; label: string }[] = [
  { id: "guzheng", label: "Guzheng" },
  { id: "piano", label: "Piano" },
  { id: "guitar", label: "Guitar" },
];

const LEAD_TARGETS: { id: LeadTargetMode; label: string; desc: string }[] = [
  {
    id: "wind-ocarina",
    label: "Ocarina / Wind",
    desc: "Separates pure-tone Ocarina, Flute, or Whistle lead from Guitar/Guzheng/Piano backing",
  },
  {
    id: "auto",
    label: "Auto (All Leads)",
    desc: "Tracks predominant melody across Guzheng, Vocals, Erhu, Ocarina, and Flute",
  },
  {
    id: "vocal",
    label: "Vocal Focus",
    desc: "Focus on singing vocal range (C3–G5)",
  },
  {
    id: "high-lead",
    label: "High Lead",
    desc: "Focus on upper melody lines (C4–C7)",
  },
];

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const AudioRecognizeModal: React.FC<AudioRecognizeModalProps> = ({
  isOpen,
  file,
  currentScore,
  onOpen,
  onSelectFile,
  onApply,
  onClose,
  onCancel,
  onBackgroundReady,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AudioAnalysisData | null>(null);
  const [options, setOptions] = useState<TranscriptionOptions | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("all");
  const [attachAudio, setAttachAudio] = useState(true);
  const [attachMixMode, setAttachMixMode] = useState<ExternalAudioMixMode>("karaoke");
  const [previewMode, setPreviewMode] = useState<"off" | "synth" | "ab">("off");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [copiedDebug, setCopiedDebug] = useState(false);
  const [hasUnappliedResult, setHasUnappliedResult] = useState(false);
  const previewUrlRef = useRef<string | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const isOpenRef = useRef(isOpen);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const onBackgroundReadyRef = useRef(onBackgroundReady);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    onBackgroundReadyRef.current = onBackgroundReady;
  }, [onBackgroundReady]);

  useEffect(() => {
    if (!isOpen && previewMode !== "off") {
      synth.stop();
      setPreviewMode("off");
    }
  }, [isOpen, previewMode]);

  useEffect(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (file) {
      previewUrlRef.current = URL.createObjectURL(file);
    }
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [file]);

  useEffect(() => {
    return () => {
      synth.stop();
    };
  }, []);

  useEffect(() => {
    if (!file) {
      abortCtrlRef.current = null;
      setAnalysis(null);
      setOptions(null);
      setError(null);
      setAnalyzing(false);
      setHasUnappliedResult(false);
      setSelectedSectionId("all");
      return;
    }

    let cancelled = false;
    const abortCtrl = new AbortController();
    abortCtrlRef.current = abortCtrl;
    synth.stop();
    setPreviewMode("off");
    setAnalyzing(true);
    setHasUnappliedResult(true);
    setError(null);
    setSelectedSectionId("all");
    setProgressPct(2);
    setProgressStage(`Decoding "${file.name}"...`);

    analyzeAudioFile(file, {
      maxDurationSec: 240,
      useBasicPitch: true,
      signal: abortCtrl.signal,
      onProgress: (pct, stage) => {
        if (cancelled) return;
        setProgressPct(pct);
        setProgressStage(stage);
      },
    })
      .then((data) => {
        if (cancelled) return;
        setAnalysis(data);
        setOptions(getDefaultTranscriptionOptions(data, currentScore));
        setAnalyzing(false);
        if (!isOpenRef.current) {
          onBackgroundReadyRef.current?.(file.name);
        }
      })
      .catch((err) => {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setAnalyzing(false);
        setError(
          err instanceof Error
            ? `Could not decode audio: ${err.message}`
            : "Could not decode this audio file. Try MP3, WAV, M4A, or OGG."
        );
      });

    return () => {
      cancelled = true;
      abortCtrl.abort();
      if (abortCtrlRef.current === abortCtrl) {
        abortCtrlRef.current = null;
      }
    };
  }, [file]);

  const preview: TranscriptionPreviewResult | null = useMemo(() => {
    if (!analysis || !options) return null;
    return buildScoreFromAnalysis(analysis, currentScore, options);
  }, [analysis, currentScore, options]);

  const updateOpt = (patch: Partial<TranscriptionOptions>) => {
    if (previewMode !== "off") {
      synth.stop();
      setPreviewMode("off");
    }
    setOptions((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const handleSelectSection = (sec: DetectedSection | null) => {
    if (!analysis) return;
    if (!sec) {
      setSelectedSectionId("all");
      updateOpt({
        rangeStartSec: undefined,
        rangeEndSec: undefined,
      });
      return;
    }
    setSelectedSectionId(sec.id);
    const nextTarget: LeadTargetMode =
      sec.character === "wind"
        ? "wind-ocarina"
        : sec.character === "vocal"
        ? "vocal"
        : analysis.recommendedLeadTarget === "wind-ocarina"
        ? "wind-ocarina"
        : "auto";
    updateOpt({
      rangeStartSec: sec.startSec,
      rangeEndSec: sec.endSec,
      leadTarget: nextTarget,
      ...(sec.character === "backing" ? { backingMode: "transcribed-backing" } : {}),
    });
  };

  const handleTapTempo = () => {
    const now = performance.now();
    const list = tapTimesRef.current.filter((t) => now - t < 2400);
    list.push(now);
    tapTimesRef.current = list.slice(-6);
    if (list.length >= 2) {
      let sum = 0;
      for (let i = 1; i < list.length; i++) sum += list[i] - list[i - 1];
      const avgMs = sum / (list.length - 1);
      const tappedBpm = Math.max(40, Math.min(220, Math.round(60000 / avgMs)));
      updateOpt({ bpm: tappedBpm });
    }
  };

  const handleTogglePreviewPlay = (mode: "synth" | "ab") => {
    if (!preview || !options || !analysis) return;
    if (previewMode === mode) {
      synth.stop();
      setPreviewMode("off");
      return;
    }
    synth.stop();
    setPreviewMode(mode);
    synth.playScore(preview.score, {
      startMeasureIndex: 0,
      metronome: false,
      loop: false,
      externalAudio:
        mode === "ab" && previewUrlRef.current
          ? {
              name: analysis.fileName,
              url: previewUrlRef.current,
              durationSec: analysis.durationSec,
              volume: 0.55,
              offsetSec: preview.effectiveOffsetSec,
              muted: false,
              mixMode: "original",
            }
          : null,
      onComplete: () => setPreviewMode("off"),
    });
  };

  const handleCopyDebugReport = () => {
    if (!analysis || !options || !preview) return;
    const NOTE_NAMES =
      options.keyFifths < 0
        ? ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
        : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const midiName = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
    const durTag = (d: string, dotted?: boolean) =>
      `${d === "whole" ? "1" : d === "half" ? "2" : d === "quarter" ? "4" : d === "eighth" ? "8" : "16"}${dotted ? "." : ""}`;

    const maxBars = Math.min(64, preview.score.measures.length);
    const lines: string[] = [
      `File: ${analysis.fileName} (${analysis.durationSec.toFixed(1)}s, musicEnd=${analysis.musicEndSec.toFixed(1)}s)`,
      `Engine: ${options.useBasicPitch && analysis.basicPitch ? "basic-pitch" : "dsp-fallback"}${analysis.basicPitchError ? ` (err=${analysis.basicPitchError})` : ""}`,
      `Tempo: ${options.bpm} BPM (float=${analysis.detectedBpmFloat}), Key: ${analysis.detectedKeyLabel} (fifths=${options.keyFifths}), Target: ${options.leadTarget}, Sens: ${options.leadSensitivity}, Grid: ${options.gridStepBeats}`,
      `Range: ${options.rangeStartSec ?? "start"}..${options.rangeEndSec ?? "end"}, firstBeat=${options.firstBeatSec}s, effOffset=${preview.effectiveOffsetSec}s, autoFitShift=${preview.autoFitShift}${preview.firstLeadDiag ? `, ${preview.firstLeadDiag}` : ""}`,
      `Sections: ${analysis.sections.map((s) => `${s.label}[${s.startSec}-${s.endSec}s]`).join(" | ")}`,
      `Bars (${preview.bars.length} total, showing first ${maxBars}):`,
    ];

    preview.score.measures.slice(0, maxBars).forEach((m, idx) => {
      const b = preview.bars[idx];
      const tokens = m.notes
        .map((n) =>
          n.isRest || n.midi === null
            ? `R:${durTag(n.duration, n.dotted)}`
            : `${midiName(n.midi)}:${durTag(n.duration, n.dotted)}${n.isCue ? "(cue)" : ""}${n.tied ? "~" : ""}`
        )
        .join(" ");
      const t2Cnt = (m.backingNotes ?? []).filter((n) => !n.isRest && n.midi !== null).length;
      lines.push(
        `B${idx + 1} (${b?.startSec.toFixed(2)}s, ${b?.role}, ${b?.chord || "-"}, T2=${t2Cnt}): ${tokens}`
      );
    });

    navigator.clipboard?.writeText(lines.join("\n")).then(() => {
      setCopiedDebug(true);
      setTimeout(() => setCopiedDebug(false), 2000);
    }).catch(() => {});
  };

  const handleMinimize = () => {
    synth.stop();
    setPreviewMode("off");
    onClose();
  };

  const handleCancelJob = () => {
    synth.stop();
    setPreviewMode("off");
    if (analyzing) {
      abortCtrlRef.current?.abort();
      abortCtrlRef.current = null;
      setAnalyzing(false);
      setAnalysis(null);
      setOptions(null);
      setError(null);
      setHasUnappliedResult(false);
      onCancel();
    } else {
      setHasUnappliedResult(false);
      onClose();
    }
  };

  const handleApplyClick = (mode: "full" | "backing-only") => {
    if (!preview || !file || !options || !analysis) return;
    synth.stop();
    setPreviewMode("off");
    setHasUnappliedResult(false);
    onApply({
      result: preview,
      mode,
      attachAudio,
      attachMixMode,
      firstBeatSec: preview.effectiveOffsetSec,
      detectedBpm: options.bpm,
      detectedKeyLabel: analysis.detectedKeyLabel,
      file,
    });
  };

  const instName = INSTRUMENTS[currentScore.instrument]?.shortName ?? currentScore.instrument;

  const mixBadgeLabel =
    preview?.mixType === "lead-and-backing"
      ? "Lead + Backing Mix"
      : preview?.mixType === "lead-only"
      ? "Lead Melody Detected"
      : "Backing / Instrumental";

  if (!isOpen) {
    if (!analyzing && !(hasUnappliedResult && (analysis || error))) {
      return null;
    }
    const shortName = file?.name ?? "Audio";
    const isReady = !analyzing && Boolean(analysis);
    const isFailed = !analyzing && Boolean(error);
    return (
      <div
        className={`audio-bg-pill ${isReady ? "is-ready" : isFailed ? "is-error" : ""}`}
        role="status"
        aria-live="polite"
        onClick={onOpen}
        title="Click to reopen Auto-Recognize Lead & Backing"
      >
        <div className="audio-bg-pill-main">
          {analyzing ? (
            <Loader2 size={15} className="spin" />
          ) : isReady ? (
            <Sparkles size={15} />
          ) : (
            <AudioWaveform size={15} />
          )}
          <div className="audio-bg-pill-text">
            <span className="audio-bg-pill-title">
              {analyzing
                ? `Recognizing ${shortName}`
                : isReady
                ? `Ready: ${shortName}`
                : "Recognition failed"}
            </span>
            <span className="audio-bg-pill-sub">
              {analyzing
                ? `${progressPct}% · ${progressStage || "Analyzing..."}`
                : isReady
                ? "Click to review & apply"
                : "Click to open details"}
            </span>
          </div>
          <span className="audio-bg-pill-action">
            {analyzing ? `${progressPct}%` : isReady ? "Review" : "Open"}
          </span>
          <button
            type="button"
            className="audio-bg-pill-close"
            title={analyzing ? "Cancel recognition" : "Dismiss"}
            aria-label={analyzing ? "Cancel recognition" : "Dismiss"}
            onClick={(e) => {
              e.stopPropagation();
              handleCancelJob();
            }}
          >
            <X size={14} />
          </button>
        </div>
        {analyzing && (
          <div className="audio-bg-pill-bar">
            <div
              className="audio-bg-pill-fill"
              style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="modal-backdrop"
      onClick={handleMinimize}
    >
      <div
        className="modal-card audio-rec-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header audio-rec-header">
          <div className="audio-rec-title-wrap">
            <div className="audio-rec-icon">
              <AudioWaveform size={20} />
            </div>
            <div>
              <h2>Auto-Recognize Lead &amp; Backing</h2>
              <p className="modal-subtitle">
                Offline Basic Pitch AI + timbre separation · extracts melody (Track 1), backing chords &amp; notes (Track 2), and song sections
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn-sm"
            onClick={handleMinimize}
            title={analyzing ? "Minimize & keep running in background" : "Close"}
          >
            <X size={16} />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
          style={{ display: "none" }}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            if (picked) onSelectFile(picked);
            e.target.value = "";
          }}
        />

        <div className="modal-body audio-rec-body">
          {!file ? (
            <div
              className="audio-dropzone"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) onSelectFile(dropped);
              }}
            >
              <Upload size={28} />
              <strong>Upload an Audio File (MP3, WAV, M4A, OGG)</strong>
              <p>
                Automatically detects Tempo, Key, Musical Sections (Intro, Vocal, Solo, Flute), Lead Melody (Track 1), and Real Backing Notes + Chords (Track 2).
              </p>
              <button type="button" className="btn-primary">
                Choose Audio File
              </button>
            </div>
          ) : analyzing ? (
            <div className="audio-rec-progress-box">
              <Loader2 size={28} className="spin" />
              <strong>{progressStage || "Analyzing audio..."}</strong>
              <div className="audio-progress-track">
                <div
                  className="audio-progress-fill"
                  style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
                />
              </div>
              <span className="audio-progress-meta">
                {file.name} · {progressPct}%
              </span>
              <span className="audio-progress-hint">
                Click outside or &ldquo;Run in Background&rdquo; to keep working while this loads.
              </span>
            </div>
          ) : error ? (
            <div className="audio-rec-error">
              <p>{error}</p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} /> Try Another Audio File
              </button>
            </div>
          ) : analysis && options && preview ? (
            <>
              {/* Top File + Mix Detection Summary */}
              <div className="audio-rec-summary">
                <div className="audio-rec-file-row">
                  <div className="audio-rec-file-meta">
                    <strong className="audio-rec-filename" title={analysis.fileName}>
                      {analysis.fileName}
                    </strong>
                    <span className="audio-rec-duration">
                      {fmtTime(analysis.durationSec)}
                    </span>
                  </div>
                  <div className="audio-rec-badges">
                    <span className={`audio-mix-badge mix-${preview.mixType}`}>
                      <Sparkles size={12} /> {mixBadgeLabel}
                    </span>
                    {options.useBasicPitch && analysis.basicPitch ? (
                      <span
                        className="audio-tech-badge"
                        title="Powered by Spotify Basic Pitch neural transcription running 100% offline in your browser"
                      >
                        Basic Pitch AI (Offline)
                      </span>
                    ) : (
                      <span
                        className="audio-tech-badge"
                        title={analysis.basicPitchError || "Classic offline FFT DSP engine"}
                      >
                        Classic DSP
                      </span>
                    )}
                    {analysis.recommendedLeadTarget === "wind-ocarina" && (
                      <span className="audio-tech-badge">Auto: Ocarina / Wind</span>
                    )}
                    {analysis.recommendedLeadTarget === "vocal" && (
                      <span className="audio-tech-badge">Auto: Vocal Focus</span>
                    )}
                    <span className="audio-tech-badge">
                      Backing: {analysis.detectedBackingInstrument} ({analysis.detectedBackingStyle})
                    </span>
                    {analysis.isPentatonic && (
                      <span className="audio-tech-badge">Pentatonic</span>
                    )}
                    {analysis.musicEndSec < analysis.analyzedDurationSec - 4 && (
                      <span className="audio-tech-badge">
                        Music ends {fmtTime(analysis.musicEndSec)}
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn-chip"
                      title="Copy detected tempo, key, and bar-by-bar notes for debugging"
                      onClick={handleCopyDebugReport}
                    >
                      {copiedDebug ? "Copied!" : "Copy Debug"}
                    </button>
                    <button
                      type="button"
                      className="btn-chip"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Change File
                    </button>
                  </div>
                </div>

                {/* Key Metrics Grid */}
                <div className="audio-stat-grid">
                  <div className="audio-stat-card">
                    <span>Tempo &amp; Meter</span>
                    <strong>
                      {options.bpm} BPM · {options.timeSignature.beats}/{options.timeSignature.beatValue}
                    </strong>
                  </div>
                  <div className="audio-stat-card">
                    <span>Detected Key</span>
                    <strong>{analysis.detectedKeyLabel}</strong>
                  </div>
                  <div className="audio-stat-card">
                    <span>Lead Melody (Track 1)</span>
                    <strong>
                      {preview.totalLeadNotes} notes · {preview.leadBarsCount}/{preview.totalBars} bars
                    </strong>
                  </div>
                  <div className="audio-stat-card">
                    <span>Backing Chords</span>
                    <strong>
                      {preview.uniqueChords.length > 0
                        ? preview.uniqueChords.slice(0, 5).join(" · ") +
                          (preview.uniqueChords.length > 5 ? "…" : "")
                        : "None"}
                    </strong>
                  </div>
                </div>

                {/* Clickable Auto-Detected Musical Sections */}
                {analysis.sections.length > 1 && (
                  <div className="audio-sections-wrap">
                    <div className="audio-sections-head">
                      <span>Detected Song Sections (click to transcribe one part or full song):</span>
                    </div>
                    <div className="audio-sections-row">
                      <button
                        type="button"
                        className={`audio-sec-pill ${selectedSectionId === "all" ? "is-active" : ""}`}
                        onClick={() => handleSelectSection(null)}
                      >
                        <strong>Full Song</strong>
                        <span>
                          0:00–{fmtTime(analysis.analyzedDurationSec)}
                        </span>
                      </button>
                      {analysis.sections.map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          className={`audio-sec-pill char-${sec.character} ${
                            selectedSectionId === sec.id ? "is-active" : ""
                          }`}
                          onClick={() => handleSelectSection(sec)}
                        >
                          <strong>{sec.label}</strong>
                          <span>
                            {fmtTime(sec.startSec)}–{fmtTime(sec.endSec)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Dual-Lane Lead vs Backing Energy Visualizer */}
                <div className="audio-lane-viz">
                  <div className="audio-lane-legend">
                    <span>
                      <i className="lane-dot lead" /> Upper Melody Energy
                    </span>
                    <span>
                      <i className="lane-dot backing" /> Low / Backing Energy
                    </span>
                    {selectedSectionId !== "all" && options.rangeStartSec !== undefined && (
                      <span className="lane-intro-note">
                        Selected: {fmtTime(options.rangeStartSec)} –{" "}
                        {fmtTime(options.rangeEndSec ?? analysis.analyzedDurationSec)}
                      </span>
                    )}
                  </div>
                  <svg
                    viewBox="0 0 600 64"
                    className="audio-lane-svg"
                    preserveAspectRatio="none"
                    aria-label="Lead and backing activity profile"
                  >
                    {options.rangeStartSec !== undefined && (
                      <rect
                        x={(options.rangeStartSec / Math.max(1, analysis.analyzedDurationSec)) * 600}
                        y={0}
                        width={
                          (((options.rangeEndSec ?? analysis.analyzedDurationSec) -
                            options.rangeStartSec) /
                            Math.max(1, analysis.analyzedDurationSec)) *
                          600
                        }
                        height={64}
                        fill="rgba(15, 118, 110, 0.14)"
                      />
                    )}
                    <line x1={0} y1={32} x2={600} y2={32} stroke="#dfd6c5" strokeWidth={1} />
                    {analysis.leadEnvelope.map((val, idx) => {
                      const x = (idx / analysis.leadEnvelope.length) * 600;
                      const w = 600 / analysis.leadEnvelope.length - 0.7;
                      const hLead = Math.max(1.5, val * 28);
                      const hBack = Math.max(1.5, (analysis.backingEnvelope[idx] ?? 0) * 28);
                      return (
                        <g key={idx}>
                          <rect
                            x={x}
                            y={31 - hLead}
                            width={Math.max(1.3, w)}
                            height={hLead}
                            rx={1}
                            fill="#0f766e"
                            opacity={0.85}
                          />
                          <rect
                            x={x}
                            y={33}
                            width={Math.max(1.3, w)}
                            height={hBack}
                            rx={1}
                            fill="#d97706"
                            opacity={0.78}
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* Recognized Bar Map Strip */}
                <div className="audio-bars-strip" aria-label="Recognized bars preview">
                  {preview.bars.slice(0, 32).map((b) => (
                    <div
                      key={b.barNumber}
                      className={`audio-bar-pill role-${b.role}`}
                      title={`Bar ${b.barNumber}: ${b.chord || "No chord"} · ${b.leadNoteCount} lead notes · ${b.backingNoteCount} backing notes`}
                    >
                      <span className="bar-pill-num">
                        {b.sectionLabel ? `${b.barNumber}·${b.sectionLabel.split(" ")[0]}` : `B${b.barNumber}`}
                      </span>
                      <strong className="bar-pill-chord">{b.chord || "—"}</strong>
                      <span className="bar-pill-role">
                        {b.role === "lead-and-backing"
                          ? "L+B"
                          : b.role === "lead-only"
                          ? "Lead"
                          : b.role === "backing-only"
                          ? "Back"
                          : "Rest"}
                      </span>
                    </div>
                  ))}
                  {preview.bars.length > 32 && (
                    <div className="audio-bar-pill role-silence">
                      <span className="bar-pill-num">+{preview.bars.length - 32}</span>
                      <strong className="bar-pill-chord">more</strong>
                      <span className="bar-pill-role">bars</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Essential Auto-Picked Options + Collapsible Customize Drawer */}
              <div className="audio-rec-controls">
                <div className="audio-check-grid">
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={options.autoFitToInstrument}
                      onChange={(e) =>
                        updateOpt({ autoFitToInstrument: e.target.checked })
                      }
                    />
                    <span>
                      Auto-Fit Lead to {instName}
                      {preview.autoFitShift !== 0
                        ? ` (${preview.autoFitShift > 0 ? "+" : ""}${preview.autoFitShift} st)`
                        : ""}
                    </span>
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={attachAudio}
                      onChange={(e) => setAttachAudio(e.target.checked)}
                    />
                    <span>
                      Attach audio synced ({fmtTime(preview.effectiveOffsetSec)}) as{" "}
                      <select
                        className="inline-mini-select"
                        value={attachMixMode}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          setAttachMixMode(e.target.value as ExternalAudioMixMode)
                        }
                      >
                        <option value="karaoke">Karaoke (Reduce Lead)</option>
                        <option value="warm-backing">Warm Backing</option>
                        <option value="original">Original Full Mix</option>
                        <option value="lead-focus">Focus Lead</option>
                      </select>
                    </span>
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="audio-adv-toggle"
                    onClick={() => setShowAdvanced((v) => !v)}
                  >
                    <SlidersHorizontal size={13} />
                    {showAdvanced
                      ? "Hide Custom Settings"
                      : `Customize Settings (Auto: ${
                          LEAD_TARGETS.find((l) => l.id === options.leadTarget)?.label ?? options.leadTarget
                        } · ${options.timeSignature.beats}/${options.timeSignature.beatValue} · ${
                          BACKING_VOICES.find((v) => v.id === options.backingInstrument)?.label ?? options.backingInstrument
                        })`}
                  </button>
                  {showAdvanced && (
                    <button
                      type="button"
                      className="btn-chip"
                      title="Restore all auto-recommended settings for this audio"
                      onClick={() => {
                        setSelectedSectionId("all");
                        setOptions(getDefaultTranscriptionOptions(analysis, currentScore));
                      }}
                    >
                      Reset to Recommended
                    </button>
                  )}
                </div>

                {showAdvanced && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div className="field-group">
                      <label>Lead Melody Focus</label>
                      <div className="btn-grid-4">
                        {LEAD_TARGETS.map((lt) => (
                          <button
                            key={lt.id}
                            type="button"
                            className={`btn-chip ${options.leadTarget === lt.id ? "is-active" : ""}`}
                            title={lt.desc}
                            onClick={() => updateOpt({ leadTarget: lt.id })}
                          >
                            {lt.label}
                            {analysis.recommendedLeadTarget === lt.id ? " ★" : ""}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="audio-ctrl-row">
                      <div className="field-group">
                        <label>Tempo (BPM)</label>
                        <div className="audio-bpm-ctrl">
                          <input
                            type="number"
                            min={40}
                            max={220}
                            className="text-input"
                            value={options.bpm}
                            onChange={(e) =>
                              updateOpt({
                                bpm: Math.max(40, Math.min(220, Number(e.target.value) || 96)),
                              })
                            }
                          />
                          <button
                            type="button"
                            className="btn-chip"
                            title="Tap along with the beat to set exact BPM"
                            onClick={handleTapTempo}
                          >
                            Tap
                          </button>
                          <button
                            type="button"
                            className="btn-chip"
                            title="Half-time (÷2)"
                            onClick={() =>
                              updateOpt({ bpm: Math.max(40, Math.round(options.bpm / 2)) })
                            }
                          >
                            ÷2
                          </button>
                          <button
                            type="button"
                            className="btn-chip"
                            title="Double-time (×2)"
                            onClick={() =>
                              updateOpt({ bpm: Math.min(220, Math.round(options.bpm * 2)) })
                            }
                          >
                            ×2
                          </button>
                        </div>
                      </div>

                      <div className="field-group">
                        <label>Time Signature</label>
                        <div className="btn-grid-4">
                          {TIME_SIG_OPTS.map((ts) => {
                            const isRec =
                              analysis.detectedTimeSignature?.beats === ts.beats &&
                              analysis.detectedTimeSignature?.beatValue === ts.beatValue;
                            return (
                              <button
                                key={ts.label}
                                type="button"
                                className={`btn-chip ${
                                  options.timeSignature.beats === ts.beats &&
                                  options.timeSignature.beatValue === ts.beatValue
                                    ? "is-active"
                                    : ""
                                }`}
                                onClick={() =>
                                  updateOpt({
                                    timeSignature: { beats: ts.beats, beatValue: ts.beatValue },
                                  })
                                }
                              >
                                {ts.label}
                                {isRec ? " ★" : ""}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="field-group">
                        <label>Key Signature</label>
                        <select
                          className="select-input"
                          value={options.keyFifths}
                          onChange={(e) => updateOpt({ keyFifths: Number(e.target.value) })}
                        >
                          {KEY_SIGNATURES.map((k) => (
                            <option key={k.fifths} value={k.fifths}>
                              {k.name} ({k.minorName})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="audio-ctrl-row">
                      <div className="field-group">
                        <label>Backing Track 2 Arrangement</label>
                        <div className="btn-grid-4">
                          {BACKING_MODES.map((bm) => (
                            <button
                              key={bm.id}
                              type="button"
                              className={`btn-chip ${options.backingMode === bm.id ? "is-active" : ""}`}
                              title={bm.desc}
                              onClick={() => updateOpt({ backingMode: bm.id })}
                            >
                              {bm.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="field-group">
                        <label>Backing Voice</label>
                        <div className="btn-grid-3">
                          {BACKING_VOICES.map((bv) => (
                            <button
                              key={bv.id}
                              type="button"
                              className={`btn-chip ${
                                options.backingInstrument === bv.id ? "is-active" : ""
                              }`}
                              onClick={() => updateOpt({ backingInstrument: bv.id })}
                            >
                              {bv.label}
                              {analysis.detectedBackingInstrument === bv.id ? " ★" : ""}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="audio-adv-panel">
                    {analysis.basicPitch && (
                      <div className="field-group">
                        <label>Recognition Engine</label>
                        <div className="btn-grid-2">
                          <button
                            type="button"
                            className={`btn-chip ${options.useBasicPitch ? "is-active" : ""}`}
                            onClick={() => updateOpt({ useBasicPitch: true })}
                          >
                            Basic Pitch AI ★
                          </button>
                          <button
                            type="button"
                            className={`btn-chip ${!options.useBasicPitch ? "is-active" : ""}`}
                            onClick={() => updateOpt({ useBasicPitch: false })}
                          >
                            Classic DSP
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="field-group">
                      <label>
                        Lead Sensitivity ({Math.round(options.leadSensitivity * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={20}
                        max={85}
                        value={Math.round(options.leadSensitivity * 100)}
                        onChange={(e) =>
                          updateOpt({ leadSensitivity: Number(e.target.value) / 100 })
                        }
                      />
                    </div>

                    <div className="field-group">
                      <label>Rhythm Quantization</label>
                      <div className="btn-grid-2">
                        <button
                          type="button"
                          className={`btn-chip ${options.gridStepBeats === 0.5 ? "is-active" : ""}`}
                          onClick={() => updateOpt({ gridStepBeats: 0.5 })}
                        >
                          1/8 Notes (Clean)
                        </button>
                        <button
                          type="button"
                          className={`btn-chip ${options.gridStepBeats === 0.25 ? "is-active" : ""}`}
                          onClick={() => updateOpt({ gridStepBeats: 0.25 })}
                        >
                          1/16 Notes (Detailed)
                        </button>
                      </div>
                    </div>

                    <div className="field-group">
                      <label>Beat 1 Offset: {options.firstBeatSec.toFixed(2)}s</label>
                      <div className="audio-bpm-ctrl">
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          max={Math.max(10, Math.floor(analysis.durationSec))}
                          className="text-input"
                          value={options.firstBeatSec}
                          onChange={(e) =>
                            updateOpt({ firstBeatSec: Math.max(0, Number(e.target.value) || 0) })
                          }
                        />
                        <button
                          type="button"
                          className="btn-chip"
                          title="Shift Beat 1 earlier by half a beat"
                          onClick={() => {
                            const halfBeat = 30 / Math.max(40, options.bpm);
                            updateOpt({
                              firstBeatSec: Number(
                                Math.max(0, options.firstBeatSec - halfBeat).toFixed(3)
                              ),
                            });
                          }}
                        >
                          −½B
                        </button>
                        <button
                          type="button"
                          className="btn-chip"
                          title="Shift Beat 1 later by half a beat (fixes pickup bar alignment)"
                          onClick={() => {
                            const halfBeat = 30 / Math.max(40, options.bpm);
                            updateOpt({
                              firstBeatSec: Number((options.firstBeatSec + halfBeat).toFixed(3)),
                            });
                          }}
                        >
                          +½B
                        </button>
                        <button
                          type="button"
                          className="btn-chip"
                          title="Shift Beat 1 later by 1 full beat"
                          onClick={() => {
                            const oneBeat = 60 / Math.max(40, options.bpm);
                            updateOpt({
                              firstBeatSec: Number((options.firstBeatSec + oneBeat).toFixed(3)),
                            });
                          }}
                        >
                          +1B
                        </button>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignSelf: "end" }}>
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={options.snapToScale}
                          onChange={(e) => updateOpt({ snapToScale: e.target.checked })}
                        />
                        <span>Clean vibrato / snap to key scale</span>
                      </label>
                      <label
                        className="check-row"
                        title="Gently absorb isolated 1-step (eighth-note) rests between notes without stretching durations"
                      >
                        <input
                          type="checkbox"
                          checked={options.reduceShortRests}
                          onChange={(e) => updateOpt({ reduceShortRests: e.target.checked })}
                        />
                        <span>Reduce short 1-step rests</span>
                      </label>
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={options.allowSplitBarChords}
                          onChange={(e) =>
                            updateOpt({ allowSplitBarChords: e.target.checked })
                          }
                        />
                        <span>Allow 2 chords per bar</span>
                      </label>
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={options.markBackingOnlyBars}
                          onChange={(e) =>
                            updateOpt({ markBackingOnlyBars: e.target.checked })
                          }
                        />
                        <span>Mark backing-only Intro bars</span>
                      </label>
                    </div>
                  </div>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>

        <div className="modal-footer audio-rec-footer">
          <div className="audio-footer-left">
            {preview && (
              <>
                <button
                  type="button"
                  className={`btn-secondary ${previewMode === "synth" ? "is-playing-preview" : ""}`}
                  onClick={() => handleTogglePreviewPlay("synth")}
                  title="Hear recognized Lead + Backing synth"
                >
                  {previewMode === "synth" ? <Pause size={14} /> : <Play size={14} />}
                  {previewMode === "synth" ? "Stop" : "Preview Synth"}
                </button>
                <button
                  type="button"
                  className={`btn-secondary ${previewMode === "ab" ? "is-playing-preview" : ""}`}
                  onClick={() => handleTogglePreviewPlay("ab")}
                  title="Hear recognized synth mixed over original audio to verify sync & pitch"
                >
                  {previewMode === "ab" ? <Pause size={14} /> : <Play size={14} />}
                  {previewMode === "ab" ? "Stop A/B" : "A/B + Original"}
                </button>
              </>
            )}
          </div>
          <div className="audio-footer-right">
            {analyzing && (
              <button
                type="button"
                className="btn-secondary"
                onClick={handleMinimize}
              >
                Run in Background
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={handleCancelJob}
            >
              Cancel
            </button>
            {preview && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  title="Keep your current Lead melody and only apply the recognized Backing chords & Track 2"
                  onClick={() => handleApplyClick("backing-only")}
                >
                  <Headphones size={14} /> Backing Only
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => handleApplyClick("full")}
                >
                  <Check size={14} /> Apply Lead + Backing
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
