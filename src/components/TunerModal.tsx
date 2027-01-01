import React, { useEffect, useState } from "react";
import { Mic, MicOff, X } from "lucide-react";
import { liveTuner, LiveTunerReading } from "../audio/liveTuner";
import { getEffectiveAudioOffset } from "../music/fingerings";
import { InstrumentKey, InstrumentType, NotationMode } from "../types/music";
import { FingeringDiagram } from "./FingeringDiagram";

interface TunerModalProps {
  instrument: InstrumentType;
  instrumentKey: InstrumentKey;
  notationMode?: NotationMode;
  onClose: () => void;
}

export const TunerModal: React.FC<TunerModalProps> = ({
  instrument,
  instrumentKey,
  notationMode = "transposing",
  onClose,
}) => {
  const [reading, setReading] = useState<LiveTunerReading | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    liveTuner
      .start((r) => {
        if (mounted) setReading(r);
      })
      .then(() => {
        if (mounted) {
          setActive(true);
          setError(null);
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : "Could not access microphone.");
          setActive(false);
        }
      });
    return () => {
      mounted = false;
      liveTuner.stop();
    };
  }, []);

  const needlePct = reading ? Math.max(0, Math.min(100, 50 + reading.centsOff)) : 50;
  const breathHint = !reading
    ? "Play a steady note into your microphone…"
    : reading.inTune
    ? "In tune! Hold that breath pressure."
    : reading.centsOff < -15
    ? "Flat — blow slightly firmer (more air support)"
    : "Sharp — ease breath pressure slightly";

  // Map sounding MIDI back to written MIDI for fingering diagram
  const keyOffset = getEffectiveAudioOffset(instrumentKey, notationMode);
  const writtenMidi = reading ? reading.midi - keyOffset : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card tuner-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Chromatic Breath Tuner</h2>
            <p className="modal-subtitle">
              Real-time YIN pitch &amp; intonation coach for wind &amp; string
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body tuner-modal-body">
          {error ? (
            <div className="tuner-error">
              <MicOff size={20} />
              <strong>Microphone unavailable</strong>
              <span>{error}</span>
            </div>
          ) : (
            <>
              <div className={`tuner-readout ${reading?.inTune ? "is-in-tune" : ""}`}>
                <div className="tuner-note-big">{reading ? reading.noteLabel : "—"}</div>
                <div className="tuner-metrics">
                  <span>{reading ? `${reading.freqHz.toFixed(1)} Hz` : "Listening…"}</span>
                  <span className={reading?.inTune ? "is-green" : ""}>
                    {reading
                      ? `${reading.centsOff > 0 ? "+" : ""}${reading.centsOff}¢`
                      : active
                      ? "Mic Active"
                      : "Starting…"}
                  </span>
                </div>
              </div>

              <div className="tuner-meter-wrap">
                <div className="tuner-meter-labels">
                  <span>-50¢ Flat</span>
                  <span>0¢</span>
                  <span>+50¢ Sharp</span>
                </div>
                <div className="tuner-meter-track">
                  <div className="tuner-sweet-spot" />
                  <div className="tuner-center-line" />
                  <div
                    className={`tuner-needle ${reading?.inTune ? "is-in-tune" : ""}`}
                    style={{ left: `${needlePct}%`, opacity: reading ? 1 : 0.25 }}
                  />
                </div>
              </div>

              <div className={`tuner-hint ${reading?.inTune ? "is-in-tune" : ""}`}>
                <Mic size={14} /> {breathHint}
              </div>

              {writtenMidi !== null && (
                <div className="tuner-fingering-preview">
                  <FingeringDiagram
                    midi={writtenMidi}
                    instrument={instrument}
                    instrumentKey={instrumentKey}
                    notationMode={notationMode}
                    width={140}
                    height={92}
                    highlight={reading?.inTune}
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer review-modal-footer">
          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
            Tip: Ocarina high E6/F6 often needs slightly firmer air support.
          </span>
          <button type="button" className="btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
