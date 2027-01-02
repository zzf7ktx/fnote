import React, { useEffect, useMemo, useState } from "react";
import {
  Award,
  CheckCircle2,
  Clock,
  Download,
  Guitar,
  Headphones,
  Loader2,
  Mic,
  Music,
  Play,
  Sliders,
  Sparkles,
  Target,
  Wind,
  X,
} from "lucide-react";
import {
  CoachFeedbackTip,
  NoteReviewItem,
  PracticeReviewReport,
} from "../audio/practiceCoach";
import {
  buildMeasureFingeringPrescription,
  buildTipPrescription,
  buildWeakNotePrescription,
  DrillPrescription,
} from "../music/practiceDrills";
import {
  ExternalAudioTrackState,
  RenderedMixAudio,
  ReviewMixMode,
  synth,
} from "../audio/synth";

interface PracticeReviewModalProps {
  report: PracticeReviewReport;
  externalAudio: ExternalAudioTrackState | null;
  previousTakeScore?: number | null;
  onClose: () => void;
  onRecordAgain: () => void;
  onDrillMeasure: (measureId: string, barNumber: number) => void;
  onLaunchTrainerDrill?: (prescription: DrillPrescription) => void;
  onRhythmDrill?: (barNumber?: number, measureId?: string) => void;
  onDownloadTake: () => void;
  onAttachGuitarAsBacking?: (syncOffsetMs: number) => void;
}

function formatCents(cents: number | null): string {
  if (cents === null) return "—";
  if (Math.abs(cents) <= 5) return "0¢";
  return `${cents > 0 ? "+" : ""}${cents}¢`;
}

function noteChipDetail(n: NoteReviewItem): string {
  if (n.status === "missed") return "missed";
  if (n.octaveIssue === "high") return "8va ↑";
  if (n.octaveIssue === "low") return "8va ↓";
  if (n.status === "wrong-note" && n.detectedLabel) return `→ ${n.detectedLabel}`;
  if (n.status === "perfect") return "✓";
  if (n.pitchErrorCents !== null) {
    return `${n.pitchErrorCents > 0 ? "+" : ""}${n.pitchErrorCents}¢`;
  }
  return "✓";
}

function tipIcon(kind: CoachFeedbackTip["kind"]) {
  switch (kind) {
    case "strength":
      return <Sparkles size={15} />;
    case "pitch":
      return <Target size={15} />;
    case "rhythm":
      return <Clock size={15} />;
    case "breath":
      return <Wind size={15} />;
    case "focus":
      return <Award size={15} />;
  }
}

export const PracticeReviewModal: React.FC<PracticeReviewModalProps> = ({
  report,
  externalAudio,
  previousTakeScore,
  onClose,
  onRecordAgain,
  onDrillMeasure,
  onLaunchTrainerDrill,
  onRhythmDrill,
  onDownloadTake,
  onAttachGuitarAsBacking,
}) => {
  const weakPrescription = useMemo(() => buildWeakNotePrescription(report), [report]);
  const scoreDelta =
    typeof previousTakeScore === "number" ? report.overallScore - previousTakeScore : null;
  // Default to "with-lead" in Guitar Mode (your real guitar + ocarina/flute lead)
  // and "with-backing" in Wind Mode (your real ocarina/flute + piano/guitar/guzheng backing)
  const [mixMode, setMixMode] = useState<ReviewMixMode>(() =>
    report.mode === "guitar" ? "with-lead" : "with-backing"
  );
  const [takeVolume, setTakeVolume] = useState(1.0);
  const [accompVolume, setAccompVolume] = useState(0.82);
  const [syncOffsetMs, setSyncOffsetMs] = useState(() =>
    Math.max(-250, Math.min(250, report.estimatedLatencyMs || 0))
  );
  const [showMixTweaks, setShowMixTweaks] = useState(false);

  const [renderedMix, setRenderedMix] = useState<RenderedMixAudio | null>(null);
  const [renderingMix, setRenderingMix] = useState(false);
  const [mixError, setMixError] = useState<string | null>(null);

  // Re-render synced WAV mixdown whenever mixMode / balance / sync changes
  useEffect(() => {
    if (!report.take) {
      setRenderedMix(null);
      return;
    }
    if (mixMode === "solo") {
      setRenderingMix(false);
      setMixError(null);
      setRenderedMix((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
      return;
    }

    let cancelled = false;
    setRenderingMix(true);
    setMixError(null);

    const timer = window.setTimeout(() => {
      void synth
        .renderTakeMixdownWav({
          takeBlob: report.take!.blob,
          score: report.scoreSnapshot,
          startMeasureIndex: report.startMeasureIndex,
          durationSec: report.durationSec,
          mixMode,
          takeVolume,
          accompVolume,
          syncOffsetMs,
          externalAudio,
        })
        .then((res) => {
          if (cancelled) {
            URL.revokeObjectURL(res.url);
            return;
          }
          setRenderedMix((prev) => {
            if (prev?.url) URL.revokeObjectURL(prev.url);
            return res;
          });
          setRenderingMix(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setRenderingMix(false);
          setMixError(err instanceof Error ? err.message : "Could not render mixdown");
        });
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    accompVolume,
    externalAudio,
    mixMode,
    report.durationSec,
    report.scoreSnapshot,
    report.startMeasureIndex,
    report.take,
    syncOffsetMs,
    takeVolume,
  ]);

  // Revoke any rendered mix URL on unmount
  useEffect(() => {
    return () => {
      if (renderedMix?.url) URL.revokeObjectURL(renderedMix.url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeAudioUrl =
    mixMode === "solo" ? report.take?.url ?? null : renderedMix?.url ?? report.take?.url ?? null;

  const handleDownloadActiveMix = () => {
    if (mixMode === "solo" || !renderedMix) {
      onDownloadTake();
      return;
    }
    const a = document.createElement("a");
    a.href = renderedMix.url;
    a.download = renderedMix.fileName;
    a.click();
  };

  const mixOptions: { id: ReviewMixMode; label: string; hint: string }[] =
    report.mode === "guitar"
      ? [
          {
            id: "with-lead",
            label: "Take + Lead",
            hint: "Your recorded guitar mixed with the lead wind melody",
          },
          {
            id: "with-both",
            label: "Take + Full",
            hint: "Your recorded guitar with both lead melody & backing",
          },
          {
            id: "with-backing",
            label: "Take + Backing",
            hint: "Your recorded guitar with the synth/MP3 backing track",
          },
          {
            id: "solo",
            label: "Solo Take",
            hint: "Your dry microphone recording only",
          },
        ]
      : [
          {
            id: "with-backing",
            label: "Take + Backing",
            hint: "Your recorded wind take mixed with Piano/Guitar/Guzheng or MP3 backing",
          },
          {
            id: "with-lead",
            label: "Take + Lead Guide",
            hint: "Your recorded take layered with the guide lead voice for intonation check",
          },
          {
            id: "with-both",
            label: "Take + Full",
            hint: "Your take mixed with both backing track and lead guide",
          },
          {
            id: "solo",
            label: "Solo Take",
            hint: "Your dry microphone recording only",
          },
        ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card modal-wide review-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header review-modal-header">
          <div className="review-head-left">
            <div className={`grade-seal grade-${report.grade.toLowerCase()}`}>
              <span>GRADE</span>
              <strong>{report.grade}</strong>
            </div>
            <div>
              <h2>{report.scoreTitle} — Practice Review</h2>
              <p className="modal-subtitle">
                {report.instrumentLabel} · {Math.round(report.practiceSpeed * 100)}% speed (♩=
                {report.tempoBpm}) · Bars {report.startMeasureIndex + 1}–
                {report.startMeasureIndex + report.barsCovered} of {report.totalBars} ·{" "}
                {report.durationSec.toFixed(1)}s
              </p>
            </div>
          </div>
          <div className="review-head-right">
            {scoreDelta !== null && (
              <span
                className={`review-delta-pill ${
                  scoreDelta > 0 ? "is-up" : scoreDelta < 0 ? "is-down" : "is-flat"
                }`}
                title={`Previous take: ${previousTakeScore}/100`}
              >
                {scoreDelta > 0 ? `↑ +${scoreDelta}` : scoreDelta < 0 ? `↓ ${scoreDelta}` : "= same"}
              </span>
            )}
            <div className="overall-score-badge">
              <strong>{report.overallScore}</strong>
              <span>/ 100</span>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} title="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body review-modal-body">
          {/* 4 Metric Cards */}
          <div className="review-metrics-grid">
            <div className="review-metric-card">
              <span className="metric-label">
                {report.mode === "guitar" ? "Chord Clarity" : "Pitch Accuracy"}
              </span>
              <strong className="metric-val">{report.pitchScore}%</strong>
              <span className="metric-sub">
                {report.avgCentsBias !== null
                  ? `Avg bias: ${formatCents(report.avgCentsBias)}`
                  : report.mode === "guitar"
                  ? "Harmonic match"
                  : "Intonation"}
              </span>
            </div>
            <div className="review-metric-card">
              <span className="metric-label">Rhythm &amp; Timing</span>
              <strong className="metric-val">{report.timingScore}%</strong>
              <span className="metric-sub">
                {report.avgTimingOffsetMs !== null
                  ? `Avg entry: ${report.avgTimingOffsetMs >= 0 ? "+" : ""}${report.avgTimingOffsetMs} ms`
                  : "Bar groove"}
              </span>
            </div>
            <div className="review-metric-card">
              <span className="metric-label">
                {report.mode === "guitar" ? "Strum Evenness" : "Breath Steadiness"}
              </span>
              <strong className="metric-val">{report.steadinessScore}%</strong>
              <span className="metric-sub">
                {report.mode === "guitar" ? "Dynamic control" : "Sustain stability"}
              </span>
            </div>
            <div className="review-metric-card">
              <span className="metric-label">
                {report.mode === "guitar" ? "Bars Played" : "Notes Hit"}
              </span>
              <strong className="metric-val">{report.completionRate}%</strong>
              <span className="metric-sub">
                {report.mode === "guitar"
                  ? `${report.perfectCount} great · ${report.goodCount} ok`
                  : `${report.perfectCount} perfect · ${report.goodCount} good · ${report.missedCount} missed`}
              </span>
            </div>
          </div>

          {/* Listen Back & Studio Mixdown Studio Bar */}
          {report.take && (
            <div className="review-audio-studio">
              <div className="review-mix-header">
                <div className="review-mix-pills" role="tablist" aria-label="Playback mix mode">
                  {mixOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={mixMode === opt.id}
                      className={`mix-pill-btn ${mixMode === opt.id ? "is-active" : ""}`}
                      onClick={() => setMixMode(opt.id)}
                      title={opt.hint}
                    >
                      {opt.id === "with-lead" ? (
                        <Music size={12} />
                      ) : opt.id === "with-backing" ? (
                        <Headphones size={12} />
                      ) : opt.id === "solo" ? (
                        <Mic size={12} />
                      ) : (
                        <Sparkles size={12} />
                      )}
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="review-mix-actions">
                  {mixMode !== "solo" && (
                    <button
                      type="button"
                      className={`mini-tweak-btn ${showMixTweaks ? "is-active" : ""}`}
                      onClick={() => setShowMixTweaks((v) => !v)}
                      title="Adjust volume balance & mic sync offset"
                    >
                      <Sliders size={12} /> Balance &amp; Sync
                    </button>
                  )}
                  {report.mode === "guitar" && onAttachGuitarAsBacking && (
                    <button
                      type="button"
                      className="mini-attach-btn"
                      onClick={() => onAttachGuitarAsBacking(syncOffsetMs)}
                      title="Attach your recorded guitar take as this song's backing track"
                    >
                      <Guitar size={12} /> Use as Backing
                    </button>
                  )}
                </div>
              </div>

              <div className="review-audio-bar">
                <div className="review-audio-info">
                  <span className="review-audio-tag">
                    {renderingMix ? (
                      <>
                        <Loader2 size={12} className="spin" /> MIXING...
                      </>
                    ) : mixMode === "solo" ? (
                      "SOLO TAKE"
                    ) : mixMode === "with-lead" ? (
                      "TAKE + LEAD"
                    ) : mixMode === "with-backing" ? (
                      "TAKE + BACKING"
                    ) : (
                      "FULL MIX"
                    )}
                  </span>
                  {activeAudioUrl && (
                    <audio
                      key={activeAudioUrl}
                      controls
                      src={activeAudioUrl}
                      className="review-audio-player"
                    />
                  )}
                </div>
                <div className="review-download-group">
                  <button
                    type="button"
                    className="top-btn review-dl-btn"
                    onClick={handleDownloadActiveMix}
                    disabled={renderingMix}
                    title={
                      mixMode === "solo"
                        ? "Download your dry microphone recording"
                        : "Download this mixed take as a stereo WAV file"
                    }
                  >
                    <Download size={14} />{" "}
                    {mixMode === "solo" ? "Save Solo" : "Save Mix (.wav)"}
                  </button>
                  {mixMode !== "solo" && (
                    <button
                      type="button"
                      className="top-btn review-dl-sub"
                      onClick={onDownloadTake}
                      title="Download dry solo microphone recording"
                    >
                      Solo
                    </button>
                  )}
                </div>
              </div>

              {mixError && <div className="review-mix-error">{mixError}</div>}

              {showMixTweaks && mixMode !== "solo" && (
                <div className="review-mix-tweaks">
                  <label className="tweak-slider">
                    <span>Your Take: {Math.round(takeVolume * 100)}%</span>
                    <input
                      type="range"
                      min={0.3}
                      max={1.5}
                      step={0.05}
                      value={takeVolume}
                      onChange={(e) => setTakeVolume(Number(e.target.value))}
                    />
                  </label>
                  <label className="tweak-slider">
                    <span>
                      {mixMode === "with-lead" ? "Lead Track" : "Backing Track"}:{" "}
                      {Math.round(accompVolume * 100)}%
                    </span>
                    <input
                      type="range"
                      min={0.2}
                      max={1.25}
                      step={0.05}
                      value={accompVolume}
                      onChange={(e) => setAccompVolume(Number(e.target.value))}
                    />
                  </label>
                  <label className="tweak-slider">
                    <span>
                      Sync Align: {syncOffsetMs >= 0 ? "+" : ""}
                      {syncOffsetMs} ms
                    </span>
                    <input
                      type="range"
                      min={-250}
                      max={250}
                      step={10}
                      value={syncOffsetMs}
                      onChange={(e) => setSyncOffsetMs(Number(e.target.value))}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Coach's Feedback & Actionable Tips */}
          <div className="review-section">
            <h3 className="review-section-title">
              <CheckCircle2 size={15} /> Coach&apos;s Feedback &amp; Next Steps
            </h3>
            <div className="review-tips-list">
              {report.tips.map((tip, idx) => {
                const tipDrill = onLaunchTrainerDrill ? buildTipPrescription(report, tip) : null;
                const tipDrillLabel =
                  tip.kind === "focus"
                    ? "Fingering Drill"
                    : tip.kind === "pitch"
                    ? "Tune Notes"
                    : "Long-Tone Drill";
                const showRhythmBtn = tip.kind === "rhythm" && Boolean(onRhythmDrill);
                const hasActions =
                  (tip.focusMeasureId && tip.focusBar) || tipDrill || showRhythmBtn;

                return (
                  <div key={idx} className={`review-tip-card tip-${tip.kind}`}>
                    <div className="review-tip-icon">{tipIcon(tip.kind)}</div>
                    <div className="review-tip-copy">
                      <strong>{tip.title}</strong>
                      <p>{tip.detail}</p>
                    </div>
                    {hasActions && (
                      <div className="review-tip-actions">
                        {tip.focusMeasureId && tip.focusBar && (
                          <button
                            type="button"
                            className="drill-bar-btn"
                            onClick={() => onDrillMeasure(tip.focusMeasureId!, tip.focusBar!)}
                          >
                            <Play size={12} /> Drill Bar {tip.focusBar}
                          </button>
                        )}
                        {tipDrill && onLaunchTrainerDrill && (
                          <button
                            type="button"
                            className="drill-trainer-btn"
                            onClick={() => onLaunchTrainerDrill(tipDrill)}
                            title={tipDrill.title}
                          >
                            <Target size={12} /> {tipDrillLabel}
                          </button>
                        )}
                        {showRhythmBtn && onRhythmDrill && (
                          <button
                            type="button"
                            className="drill-trainer-btn"
                            onClick={() => onRhythmDrill(tip.focusBar, tip.focusMeasureId)}
                            title="Re-record at 75% speed with Metronome enabled"
                          >
                            <Clock size={12} /> 75% + Metronome
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Measure-by-Measure Breakdown */}
          <div className="review-section">
            <h3 className="review-section-title">
              Measure-by-Measure Breakdown ({report.measures.length} bars evaluated)
            </h3>
            <div className="review-bars-grid">
              {report.measures.map((m) => (
                <div key={m.measureId} className={`review-bar-card bar-${m.status}`}>
                  <div className="review-bar-top">
                    <span className="review-bar-num">
                      Bar {m.barNumber}
                      {m.chordSymbol ? <em className="review-bar-chord">{m.chordSymbol}</em> : null}
                    </span>
                    <div className="review-bar-actions">
                      <span className="review-bar-score">{m.score}%</span>
                      {report.mode === "lead" &&
                        m.notes.length > 0 &&
                        m.score < 85 &&
                        onLaunchTrainerDrill && (
                          <button
                            type="button"
                            className="mini-drill-btn is-trainer"
                            onClick={() => {
                              const rx = buildMeasureFingeringPrescription(report, m.measureId);
                              if (rx) onLaunchTrainerDrill(rx);
                            }}
                            title={`Step through Bar ${m.barNumber} notes & fingerings in Trainer`}
                          >
                            <Target size={10} /> Notes
                          </button>
                        )}
                      <button
                        type="button"
                        className="mini-drill-btn"
                        onClick={() => onDrillMeasure(m.measureId, m.barNumber)}
                        title={`Practice starting from Bar ${m.barNumber}`}
                      >
                        <Play size={10} /> Drill
                      </button>
                    </div>
                  </div>
                  {report.mode === "guitar" ? (
                    <div className="review-guitar-bar-stat">
                      Signal coverage: <strong>{m.voicedCoverage ?? 0}%</strong>
                    </div>
                  ) : m.notes.length === 0 ? (
                    <div className="review-guitar-bar-stat">Backing / Rest bar</div>
                  ) : (
                    <div className="review-note-chips">
                      {m.notes.map((n) => (
                        <span
                          key={n.noteId}
                          className={`review-note-chip chip-${n.status}`}
                          title={
                            n.status === "missed"
                              ? `${n.label}: not detected`
                              : `${n.label} (heard ${n.detectedLabel ?? "?"}, ${formatCents(
                                  n.pitchErrorCents
                                )}, onset ${n.onsetOffsetMs ?? 0}ms)`
                          }
                        >
                          <b>{n.label}</b> {noteChipDetail(n)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="modal-footer review-modal-footer">
          <span className="review-footer-note">
            Recorded at {report.createdAt}
            {report.estimatedLatencyMs !== 0
              ? ` · Auto-aligned mic latency (${report.estimatedLatencyMs > 0 ? "+" : ""}${
                  report.estimatedLatencyMs
                } ms)`
              : ""}
          </span>
          <div className="review-footer-actions">
            {weakPrescription && onLaunchTrainerDrill && (
              <button
                type="button"
                className="btn-secondary review-weak-cta"
                onClick={() => onLaunchTrainerDrill(weakPrescription)}
                title={weakPrescription.subtitle}
              >
                <Target size={14} /> Drill Weak Notes ({weakPrescription.midis.length})
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn-primary" onClick={onRecordAgain}>
              <Mic size={14} /> Record Another Take
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
