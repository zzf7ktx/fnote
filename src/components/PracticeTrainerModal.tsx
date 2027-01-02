import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Flame,
  Mic,
  MicOff,
  RotateCcw,
  SkipForward,
  Target,
  Volume2,
  X,
} from "lucide-react";
import { liveTuner, LiveTunerReading } from "../audio/liveTuner";
import { synth } from "../audio/synth";
import {
  getEffectiveAudioOffset,
  getFingering,
  getPlayableRange,
  INSTRUMENT_KEYS,
  INSTRUMENTS,
} from "../music/fingerings";
import { midiToJianpu } from "../music/jianpu";
import {
  DrillPrescription,
  getSortedWeakMidis,
  loadWeakNotes,
  recordTrainerHit,
  saveWeakNotes,
  WeakNoteRecord,
} from "../music/practiceDrills";
import { getStaffPosition, spellMidiNote } from "../music/theory";
import { InstrumentKey, InstrumentType, NotationMode } from "../types/music";
import { FingeringDiagram } from "./FingeringDiagram";

interface PracticeTrainerModalProps {
  instrument: InstrumentType;
  instrumentKey: InstrumentKey;
  notationMode?: NotationMode;
  keyFifths: number;
  prescription?: DrillPrescription | null;
  onClearPrescription?: () => void;
  onReturnAndRecord?: (prescription: DrillPrescription) => void;
  onClose: () => void;
}

type TrainerTab = "scales" | "flashcards";
type ScalePatternId = "major" | "minor" | "pentatonic" | "arpeggio" | "long-tone";
type PatternId =
  | ScalePatternId
  | "weak-notes"
  | "prescription"
  | "prescription-long-tone";
type DirectionId = "asc" | "desc" | "up-down";

const PATTERN_INTERVALS: Record<ScalePatternId, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11, 12],
  minor: [0, 2, 3, 5, 7, 8, 10, 12],
  pentatonic: [0, 2, 4, 7, 9, 12],
  arpeggio: [0, 4, 7, 12],
  "long-tone": [0, 4, 7, 12],
};

function formatJianpuInline(midi: number, keyFifths: number): string {
  const g = midiToJianpu(midi, keyFifths);
  const acc = g.accidental === "#" ? "♯" : g.accidental === "b" ? "♭" : "";
  const oct =
    g.octaveOffset > 0
      ? "̇".repeat(Math.min(2, g.octaveOffset))
      : g.octaveOffset < 0
      ? "̣".repeat(Math.min(2, -g.octaveOffset))
      : "";
  return `${acc}${g.digit}${oct}`;
}

function buildDrillSequence(
  instrument: InstrumentType,
  instrumentKey: InstrumentKey,
  notationMode: NotationMode,
  keyFifths: number,
  pattern: ScalePatternId,
  direction: DirectionId
): number[] {
  const { minMidi, maxMidi } = getPlayableRange(instrument, instrumentKey, notationMode);
  const tonicPc = ((keyFifths * 7) % 12 + 12) % 12;

  // Choose lowest playable tonic inside range (or fallback to minMidi)
  let rootMidi = minMidi;
  for (let m = minMidi; m <= maxMidi; m++) {
    if (((m % 12) + 12) % 12 === tonicPc) {
      rootMidi = m;
      break;
    }
  }

  const intervals = PATTERN_INTERVALS[pattern];
  const rawNotes: number[] = [];
  for (const iv of intervals) {
    const candidate = rootMidi + iv;
    if (candidate <= maxMidi && getFingering(candidate, instrument, instrumentKey, notationMode)) {
      rawNotes.push(candidate);
    }
  }

  // Fallback to diatonic/chromatic playable notes if root leaves too few notes
  const baseNotes =
    rawNotes.length >= 3
      ? rawNotes
      : (() => {
          const fallback: number[] = [];
          for (let m = minMidi; m <= maxMidi && fallback.length < 8; m++) {
            if (getFingering(m, instrument, instrumentKey, notationMode)) fallback.push(m);
          }
          return fallback.length > 0 ? fallback : [minMidi];
        })();

  if (pattern === "long-tone") return baseNotes;
  if (direction === "desc") return [...baseNotes].reverse();
  if (direction === "up-down") {
    const down = [...baseNotes].reverse().slice(1);
    return [...baseNotes, ...down];
  }
  return baseNotes;
}

function pickRandomFlashcardMidi(
  instrument: InstrumentType,
  instrumentKey: InstrumentKey,
  notationMode: NotationMode,
  keyFifths: number,
  fullRange: boolean,
  excludeMidi?: number
): number {
  const { minMidi, maxMidi } = getPlayableRange(instrument, instrumentKey, notationMode);
  const majorPcs = new Set(
    [0, 2, 4, 5, 7, 9, 11].map((iv) => (((keyFifths * 7) % 12) + 12 + iv) % 12)
  );
  const pool: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    if (!getFingering(m, instrument, instrumentKey, notationMode)) continue;
    if (!fullRange && !majorPcs.has(((m % 12) + 12) % 12)) continue;
    pool.push(m);
  }
  const finalPool = pool.length > 0 ? pool : [minMidi];
  if (finalPool.length === 1) return finalPool[0];
  const filtered = excludeMidi !== undefined ? finalPool.filter((m) => m !== excludeMidi) : finalPool;
  const pickFrom = filtered.length > 0 ? filtered : finalPool;
  return pickFrom[Math.floor(Math.random() * pickFrom.length)];
}

function MiniStaffNote({ midi, keyFifths }: { midi: number; keyFifths: number }) {
  const sp = spellMidiNote(midi, keyFifths);
  const pos = getStaffPosition(sp.diatonicStep, "treble");
  const bottomY = 82;
  const halfSpace = 5.5;
  const noteY = bottomY - pos * halfSpace;
  const noteX = 112;

  const ledgers: number[] = [];
  if (pos <= -2) {
    for (let lp = -2; lp >= pos; lp -= 2) ledgers.push(bottomY - lp * halfSpace);
  } else if (pos >= 10) {
    for (let lp = 10; lp <= pos; lp += 2) ledgers.push(bottomY - lp * halfSpace);
  }

  return (
    <svg viewBox="0 0 210 116" className="trainer-staff-svg" aria-hidden="true">
      {[0, 2, 4, 6, 8].map((p) => (
        <line
          key={p}
          x1="20"
          y1={bottomY - p * halfSpace}
          x2="190"
          y2={bottomY - p * halfSpace}
          stroke="currentColor"
          strokeOpacity="0.48"
          strokeWidth="1.2"
        />
      ))}
      <text
        x="30"
        y={bottomY - 6}
        fontSize="44"
        fontFamily="Georgia, 'Times New Roman', serif"
        fill="currentColor"
        fillOpacity="0.82"
      >
        𝄞
      </text>
      {ledgers.map((ly) => (
        <line
          key={ly}
          x1={noteX - 14}
          y1={ly}
          x2={noteX + 14}
          y2={ly}
          stroke="currentColor"
          strokeWidth="1.4"
        />
      ))}
      {sp.accidental !== "" && (
        <text
          x={noteX - 18}
          y={noteY + 6}
          fontSize="19"
          fontFamily="Georgia, serif"
          fill="currentColor"
        >
          {sp.accidental === "#" ? "♯" : "♭"}
        </text>
      )}
      <ellipse
        cx={noteX}
        cy={noteY}
        rx="8"
        ry="5.8"
        transform={`rotate(-18 ${noteX} ${noteY})`}
        fill="currentColor"
      />
      <line
        x1={pos >= 4 ? noteX - 7 : noteX + 7}
        y1={noteY}
        x2={pos >= 4 ? noteX - 7 : noteX + 7}
        y2={pos >= 4 ? noteY + 34 : noteY - 34}
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  );
}

export const PracticeTrainerModal: React.FC<PracticeTrainerModalProps> = ({
  instrument,
  instrumentKey,
  notationMode = "transposing",
  keyFifths,
  prescription = null,
  onClearPrescription,
  onReturnAndRecord,
  onClose,
}) => {
  const [tab, setTab] = useState<TrainerTab>(() =>
    prescription?.kind === "flashcards" ? "flashcards" : "scales"
  );
  const [pattern, setPattern] = useState<PatternId>(() =>
    prescription
      ? prescription.kind === "long-tone"
        ? "prescription-long-tone"
        : "prescription"
      : "major"
  );
  const [direction, setDirection] = useState<DirectionId>("up-down");
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [reading, setReading] = useState<LiveTunerReading | null>(null);

  // Persistent per-instrument weak notes
  const [weakMap, setWeakMap] = useState<Record<number, WeakNoteRecord>>(() =>
    loadWeakNotes(instrument, instrumentKey)
  );
  useEffect(() => {
    setWeakMap(loadWeakNotes(instrument, instrumentKey));
  }, [instrument, instrumentKey]);

  const sortedWeakMidis = useMemo(() => getSortedWeakMidis(weakMap, 8), [weakMap]);

  // Flashcards state
  const [showName, setShowName] = useState(false);
  const [showFingering, setShowFingering] = useState(true);
  const [fullRange, setFullRange] = useState(false);
  const [weakOnly, setWeakOnly] = useState<boolean>(
    () => prescription?.kind === "flashcards"
  );

  // Sync mode when a new prescription arrives
  useEffect(() => {
    if (!prescription) return;
    if (prescription.kind === "flashcards") {
      setTab("flashcards");
      setWeakOnly(true);
    } else {
      setTab("scales");
      setPattern(
        prescription.kind === "long-tone" ? "prescription-long-tone" : "prescription"
      );
    }
  }, [prescription]);

  // Scales & Warmups state
  const sequence = useMemo(() => {
    if (
      (pattern === "prescription" || pattern === "prescription-long-tone") &&
      prescription &&
      prescription.midis.length > 0
    ) {
      const valid = prescription.midis.filter((m) =>
        Boolean(getFingering(m, instrument, instrumentKey, notationMode))
      );
      return valid.length > 0 ? valid : prescription.midis;
    }
    if (pattern === "weak-notes" && sortedWeakMidis.length > 0) {
      return sortedWeakMidis;
    }
    return buildDrillSequence(
      instrument,
      instrumentKey,
      notationMode,
      keyFifths,
      pattern === "weak-notes" ||
        pattern === "prescription" ||
        pattern === "prescription-long-tone"
        ? "major"
        : pattern,
      direction
    );
  }, [
    direction,
    instrument,
    instrumentKey,
    keyFifths,
    notationMode,
    pattern,
    prescription,
    sortedWeakMidis,
  ]);
  const [stepIdx, setStepIdx] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [holdPct, setHoldPct] = useState(0);
  const [centsSamples, setCentsSamples] = useState<number[]>([]);
  const holdStartRef = useRef<number | null>(null);

  const [cardMidi, setCardMidi] = useState<number>(() =>
    pickRandomFlashcardMidi(instrument, instrumentKey, notationMode, keyFifths, false)
  );
  const [solved, setSolved] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const cardShownAtRef = useRef<number>(Date.now());
  const cardHoldStartRef = useRef<number | null>(null);

  const keyOffset = getEffectiveAudioOffset(instrumentKey, notationMode);
  const inst = INSTRUMENTS[instrument];
  const keyCfg = INSTRUMENT_KEYS[instrumentKey];

  // Start live tuner microphone stream when modal opens
  useEffect(() => {
    let mounted = true;
    liveTuner
      .start((r) => {
        if (mounted) setReading(r);
      })
      .then(() => {
        if (mounted) {
          setMicActive(true);
          setMicError(null);
        }
      })
      .catch((err) => {
        if (mounted) {
          setMicError(err instanceof Error ? err.message : "Microphone unavailable.");
          setMicActive(false);
        }
      });

    return () => {
      mounted = false;
      liveTuner.stop();
    };
  }, []);

  // Reset scale drill when sequence changes
  useEffect(() => {
    setStepIdx(0);
    setCompleted(false);
    setHoldPct(0);
    setCentsSamples([]);
    holdStartRef.current = null;
  }, [sequence]);

  // Reset flashcard when instrument/range changes
  useEffect(() => {
    setCardMidi(pickRandomFlashcardMidi(instrument, instrumentKey, notationMode, keyFifths, fullRange));
    cardShownAtRef.current = Date.now();
    cardHoldStartRef.current = null;
    setHoldPct(0);
  }, [fullRange, instrument, instrumentKey, keyFifths, notationMode]);

  const handleRestartScale = useCallback(() => {
    setStepIdx(0);
    setCompleted(false);
    setHoldPct(0);
    setCentsSamples([]);
    holdStartRef.current = null;
  }, []);

  const handleHearNote = useCallback(
    (midi: number) => {
      synth.playNote(midi, instrument, instrumentKey, 0.75, 0, 0.34, notationMode);
    },
    [instrument, instrumentKey, notationMode]
  );

  const updateWeakMap = useCallback(
    (midi: number, wasClean: boolean) => {
      setWeakMap((prev) => {
        const next = recordTrainerHit(prev, midi, wasClean);
        saveWeakNotes(instrument, instrumentKey, next);
        return next;
      });
    },
    [instrument, instrumentKey]
  );

  const pickNextCard = useCallback(
    (excludeMidi?: number) => {
      if (weakOnly && sortedWeakMidis.length > 0) {
        const pool =
          sortedWeakMidis.length > 1 && excludeMidi !== undefined
            ? sortedWeakMidis.filter((m) => m !== excludeMidi)
            : sortedWeakMidis;
        const pickFrom = pool.length > 0 ? pool : sortedWeakMidis;
        return pickFrom[Math.floor(Math.random() * pickFrom.length)];
      }
      return pickRandomFlashcardMidi(
        instrument,
        instrumentKey,
        notationMode,
        keyFifths,
        fullRange,
        excludeMidi
      );
    },
    [fullRange, instrument, instrumentKey, keyFifths, notationMode, sortedWeakMidis, weakOnly]
  );

  const advanceFlashcard = useCallback(
    (wasSkipped: boolean) => {
      if (wasSkipped) {
        updateWeakMap(cardMidi, false);
        setStreak(0);
      } else {
        const elapsed = Date.now() - cardShownAtRef.current;
        updateWeakMap(cardMidi, elapsed <= 4000);
        setSolved((s) => s + 1);
        setStreak((st) => {
          const next = st + 1;
          setBestStreak((b) => Math.max(b, next));
          return next;
        });
      }
      setCardMidi((curr) => pickNextCard(curr));
      cardShownAtRef.current = Date.now();
      cardHoldStartRef.current = null;
      setHoldPct(0);
    },
    [cardMidi, pickNextCard, updateWeakMap]
  );

  const activeScaleTarget = sequence[stepIdx] ?? sequence[0];
  const targetMidi = tab === "scales" ? activeScaleTarget : cardMidi;
  const targetSoundingMidi = targetMidi + keyOffset;
  const diffCents =
    reading && reading.clarity >= 0.72
      ? (reading.midiFloat - targetSoundingMidi) * 100
      : null;

  // Pitch-hold advancement loop
  useEffect(() => {
    if (tab === "scales") {
      if (completed || !activeScaleTarget) {
        holdStartRef.current = null;
        setHoldPct(0);
        return;
      }
      if (diffCents !== null && Math.abs(diffCents) <= 35) {
        const isLongTone = pattern === "long-tone" || pattern === "prescription-long-tone";
        const requiredMs = isLongTone ? 1400 : 260;
        const now = performance.now();
        if (holdStartRef.current === null) holdStartRef.current = now;
        const elapsed = now - holdStartRef.current;
        setHoldPct(Math.min(100, Math.round((elapsed / requiredMs) * 100)));
        if (elapsed >= requiredMs) {
          holdStartRef.current = null;
          setHoldPct(0);
          setCentsSamples((prev) => [...prev, Math.abs(diffCents)]);
          if (
            pattern === "weak-notes" ||
            pattern === "prescription" ||
            pattern === "prescription-long-tone"
          ) {
            updateWeakMap(activeScaleTarget, true);
          }
          if (stepIdx + 1 >= sequence.length) {
            setCompleted(true);
          } else {
            setStepIdx((idx) => idx + 1);
          }
        }
      } else {
        holdStartRef.current = null;
        setHoldPct(0);
      }
      return;
    }

    // Flashcards tab
    if (diffCents !== null && Math.abs(diffCents) <= 38) {
      const requiredMs = 160;
      const now = performance.now();
      if (cardHoldStartRef.current === null) cardHoldStartRef.current = now;
      const elapsed = now - cardHoldStartRef.current;
      setHoldPct(Math.min(100, Math.round((elapsed / requiredMs) * 100)));
      if (elapsed >= requiredMs) {
        advanceFlashcard(false);
      }
    } else {
      cardHoldStartRef.current = null;
      setHoldPct(0);
    }
  }, [
    activeScaleTarget,
    advanceFlashcard,
    completed,
    diffCents,
    pattern,
    sequence.length,
    stepIdx,
    tab,
    updateWeakMap,
  ]);

  const targetSpelled = spellMidiNote(targetMidi, keyFifths);
  const meterPct = diffCents !== null ? Math.max(0, Math.min(100, 50 + diffCents)) : 50;
  const inTuneNow = diffCents !== null && Math.abs(diffCents) <= (tab === "scales" ? 35 : 38);
  const avgCentsOff =
    centsSamples.length > 0
      ? Math.round(centsSamples.reduce((a, b) => a + b, 0) / centsSamples.length)
      : 0;
  const weakNotesSorted = sortedWeakMidis
    .map((m) => weakMap[m])
    .filter((r): r is WeakNoteRecord => Boolean(r))
    .slice(0, 6);
  const isLongTonePattern = pattern === "long-tone" || pattern === "prescription-long-tone";
  const showsDirection =
    pattern !== "long-tone" &&
    pattern !== "weak-notes" &&
    pattern !== "prescription" &&
    pattern !== "prescription-long-tone";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card trainer-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Warmups &amp; Flashcard Trainer</h2>
            <p className="modal-subtitle">
              {inst.shortName} ({keyCfg?.shortLabel ?? instrumentKey}) · Live microphone pitch &amp; intonation drills
            </p>
          </div>
          <button type="button" className="icon-btn-sm" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </div>

        <div className="trainer-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "scales"}
            className={tab === "scales" ? "is-active" : ""}
            onClick={() => setTab("scales")}
          >
            Scales &amp; Warmups
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "flashcards"}
            className={tab === "flashcards" ? "is-active" : ""}
            onClick={() => setTab("flashcards")}
          >
            Flashcards
          </button>
        </div>

        <div className="modal-body trainer-body">
          {prescription && (
            <div className="trainer-prescription-banner">
              <div className="trainer-prescription-copy">
                <Target size={15} />
                <div>
                  <strong>{prescription.title}</strong>
                  <span>{prescription.subtitle}</span>
                </div>
              </div>
              {onClearPrescription && (
                <button
                  type="button"
                  className="btn-chip"
                  onClick={() => {
                    onClearPrescription();
                    setPattern("major");
                    setWeakOnly(false);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {micError && (
            <div className="tuner-error">
              <MicOff size={18} />
              <strong>Microphone unavailable</strong>
              <span>{micError}</span>
            </div>
          )}

          {tab === "scales" ? (
            <>
              <div className="trainer-controls">
                <select
                  className="inspector-select"
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value as PatternId)}
                  aria-label="Warmup pattern"
                >
                  {prescription && (
                    <option value="prescription">From Review: {prescription.title}</option>
                  )}
                  {prescription && (
                    <option value="prescription-long-tone">From Review: Long-Tone Hold</option>
                  )}
                  {sortedWeakMidis.length > 0 && (
                    <option value="weak-notes">
                      My Weak Notes ({sortedWeakMidis.length})
                    </option>
                  )}
                  <option value="major">Major Scale</option>
                  <option value="minor">Natural Minor</option>
                  <option value="pentatonic">Pentatonic</option>
                  <option value="arpeggio">Arpeggio</option>
                  <option value="long-tone">Long-Tone Breath Hold</option>
                </select>
                {showsDirection && (
                  <select
                    className="inspector-select"
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as DirectionId)}
                    aria-label="Direction"
                  >
                    <option value="up-down">Up &amp; Down</option>
                    <option value="asc">Ascending</option>
                    <option value="desc">Descending</option>
                  </select>
                )}
                <button type="button" className="btn-chip" onClick={handleRestartScale}>
                  <RotateCcw size={13} /> Restart
                </button>
              </div>

              <div className="trainer-queue">
                {sequence.map((m, idx) => (
                  <span
                    key={`${m}-${idx}`}
                    className={`trainer-queue-pill ${
                      completed || idx < stepIdx ? "is-done" : idx === stepIdx ? "is-now" : ""
                    }`}
                  >
                    {spellMidiNote(m, keyFifths).label}
                  </span>
                ))}
              </div>

              {completed ? (
                <div className="trainer-card is-complete">
                  <CheckCircle2 size={36} className="trainer-complete-icon" />
                  <h3>Drill Complete!</h3>
                  <p>
                    Played <strong>{sequence.length}</strong> notes · Average deviation:{" "}
                    <strong>±{avgCentsOff} cents</strong>
                  </p>
                  <div className="trainer-complete-actions">
                    {prescription && onReturnAndRecord && (
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => onReturnAndRecord(prescription)}
                      >
                        <Mic size={14} />{" "}
                        {prescription.focusBar
                          ? `Re-Record Bar ${prescription.focusBar} Now`
                          : "Re-Record Now"}
                      </button>
                    )}
                    <button
                      type="button"
                      className={prescription && onReturnAndRecord ? "btn-secondary" : "btn-primary"}
                      onClick={handleRestartScale}
                    >
                      <RotateCcw size={14} /> Run Again
                    </button>
                  </div>
                </div>
              ) : (
                <div className="trainer-card">
                  <div className="trainer-target-head">
                    <div>
                      <div className="trainer-target-note">{targetSpelled.label}</div>
                      <div className="trainer-target-sub">
                        Jianpu: <strong>{formatJianpuInline(targetMidi, keyFifths)}</strong> ·{" "}
                        {isLongTonePattern ? "Hold steady for 1.4s" : "Hold in tune"}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => handleHearNote(targetMidi)}
                    >
                      <Volume2 size={14} /> Hear Note
                    </button>
                  </div>
                  <div className="trainer-fingering">
                    <FingeringDiagram
                      midi={targetMidi}
                      instrument={instrument}
                      instrumentKey={instrumentKey}
                      notationMode={notationMode}
                      width={132}
                      height={84}
                    />
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="trainer-stats">
                <div className="trainer-stat">
                  <Flame size={14} /> Streak <strong>{streak}</strong>
                </div>
                <div className="trainer-stat">
                  Best <strong>{bestStreak}</strong>
                </div>
                <div className="trainer-stat">
                  Solved <strong>{solved}</strong>
                </div>
              </div>

              <div className="trainer-controls">
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={showName}
                    onChange={(e) => setShowName(e.target.checked)}
                  />
                  <span>Show Name</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={showFingering}
                    onChange={(e) => setShowFingering(e.target.checked)}
                  />
                  <span>Show Fingering</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={fullRange}
                    onChange={(e) => setFullRange(e.target.checked)}
                  />
                  <span>Full Range</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={weakOnly && sortedWeakMidis.length > 0}
                    disabled={sortedWeakMidis.length === 0}
                    onChange={(e) => setWeakOnly(e.target.checked)}
                  />
                  <span>Weak Notes Only ({sortedWeakMidis.length})</span>
                </label>
              </div>

              <div className="trainer-card">
                <div className="trainer-flashcard-stage">
                  <MiniStaffNote midi={cardMidi} keyFifths={keyFifths} />
                  {showName && (
                    <div className="trainer-target-note">
                      {targetSpelled.label}{" "}
                      <span className="trainer-target-sub">
                        ({formatJianpuInline(cardMidi, keyFifths)})
                      </span>
                    </div>
                  )}
                  {showFingering && (
                    <div className="trainer-fingering">
                      <FingeringDiagram
                        midi={cardMidi}
                        instrument={instrument}
                        instrumentKey={instrumentKey}
                        notationMode={notationMode}
                        width={118}
                        height={76}
                      />
                    </div>
                  )}
                </div>
                <div className="trainer-card-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => handleHearNote(cardMidi)}
                  >
                    <Volume2 size={14} /> Hear Pitch
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => advanceFlashcard(true)}
                  >
                    <SkipForward size={14} /> Skip
                  </button>
                </div>
              </div>

              {weakNotesSorted.length > 0 && (
                <div className="trainer-weak-list">
                  <span>Weak notes:</span>
                  {weakNotesSorted.map((w) => (
                    <button
                      key={w.midi}
                      type="button"
                      className="btn-chip"
                      onClick={() => handleHearNote(w.midi)}
                      title={`Click to hear note (streak ${w.streakCleared}/3 to clear)`}
                    >
                      {spellMidiNote(w.midi, keyFifths).label} ×{w.misses}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn-chip is-accent"
                    onClick={() => {
                      setTab("scales");
                      setPattern("weak-notes");
                    }}
                  >
                    <Target size={12} /> Drill Weak Notes
                  </button>
                </div>
              )}
            </>
          )}

          {!completed && !micError && (
            <div className="trainer-meter-box">
              <div className="trainer-meter-head">
                <span className="trainer-mic-status">
                  {micActive ? <Mic size={12} /> : <MicOff size={12} />}{" "}
                  {reading && reading.clarity >= 0.72
                    ? `Heard ${reading.noteLabel} (${diffCents !== null ? `${diffCents >= 0 ? "+" : ""}${Math.round(diffCents)}c` : "—"})`
                    : "Listening for steady pitch…"}
                </span>
                {inTuneNow && <span className="trainer-intune-tag">In tune!</span>}
              </div>
              <div className="trainer-meter">
                <div className="trainer-meter-center" />
                <div
                  className={`trainer-meter-needle ${inTuneNow ? "is-in-tune" : ""}`}
                  style={{ left: `${meterPct}%` }}
                />
              </div>
              <div className="trainer-hold-bar">
                <div className="trainer-hold-fill" style={{ width: `${holdPct}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
