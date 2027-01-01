import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Drum,
  GripHorizontal,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  PictureInPicture2,
  Play,
  Plus,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { TimeSignature } from "../types/music";
import {
  DRUM_PRESETS,
  DrumPattern,
  DrumPiece,
  DrumPresetId,
  MetronomeSound,
  rhythmEngine,
  SequencerRowId,
} from "../audio/rhythmEngine";

interface MetronomeDrumWidgetProps {
  isOpen: boolean;
  onClose: () => void;
  scoreTempo: number;
  effectiveScoreTempo?: number;
  scoreTimeSig: TimeSignature;
  isScorePlaying?: boolean;
  metroEnabled?: boolean;
  onMetroEnabledChange?: (enabled: boolean) => void;
  onStartScorePlayback?: () => void;
  onStopScorePlayback?: () => void;
  onSyncedMetroActiveChange?: (active: boolean) => void;
  onApplyTempoToScore?: (bpm: number) => void;
}

type WidgetTab = "metronome" | "drums" | "both";
type WidgetViewState = "full" | "mini" | "float-metro" | "float-drum";
type MetroMode = "3d" | "2d" | "digital";
type DrumMode = "3d" | "2d";

interface StoredWidgetState {
  x: number;
  y: number;
  w: number;
  h: number;
  viewState?: WidgetViewState;
  minimized?: boolean;
  floatScale?: number;
  syncScore?: boolean;
  tab: WidgetTab;
  metroMode: MetroMode;
  drumMode: DrumMode;
  metroSound: MetronomeSound;
  metroVol: number;
  drumVol: number;
  presetId: DrumPresetId;
}

const STORAGE_KEY = "fnote.rhythmWidget.v1";
const MIN_W = 276;
const MIN_H = 310;
const MIN_FLOAT_SCALE = 0.55;
const MAX_FLOAT_SCALE = 2.0;

const DRUM_LABELS: Record<DrumPiece, string> = {
  kick: "Kick",
  snare: "Snare",
  hihat: "Hi-Hat",
  openhat: "Open HH",
  tomHi: "Hi Tom",
  tomFloor: "Floor Tom",
  crash: "Crash",
  ride: "Ride",
};

const SEQ_ROWS: Array<{ id: SequencerRowId; label: string }> = [
  { id: "accent", label: "Cym" },
  { id: "hihat", label: "HH" },
  { id: "snare", label: "Snr" },
  { id: "kick", label: "Kck" },
];

function clampRect(x: number, y: number, w: number, h: number) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 720;
  const safeW = Math.max(MIN_W, Math.min(Math.min(680, vw - 16), w));
  const safeH = Math.max(MIN_H, Math.min(Math.min(720, vh - 24), h));
  const safeX = Math.max(8, Math.min(Math.max(8, vw - safeW - 8), x));
  const safeY = Math.max(8, Math.min(Math.max(8, vh - 56), y));
  return { x: safeX, y: safeY, w: safeW, h: safeH };
}

function clampFloatPos(x: number, y: number, visualW: number, visualH: number) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 720;
  const safeX = Math.max(6, Math.min(Math.max(6, vw - Math.min(visualW, vw - 12) - 6), x));
  const safeY = Math.max(6, Math.min(Math.max(6, vh - Math.min(visualH, vh - 12) - 6), y));
  return { x: safeX, y: safeY };
}

function loadStored(): Partial<StoredWidgetState> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<StoredWidgetState>;
  } catch {
    return {};
  }
}

function clonePattern(p: DrumPattern): DrumPattern {
  return {
    ...p,
    tracks: {
      kick: [...p.tracks.kick],
      snare: [...p.tracks.snare],
      hihat: [...p.tracks.hihat],
      accent: [...p.tracks.accent],
    },
  };
}

export const MetronomeDrumWidget: React.FC<MetronomeDrumWidgetProps> = ({
  isOpen,
  onClose,
  scoreTempo,
  effectiveScoreTempo,
  scoreTimeSig,
  isScorePlaying = false,
  metroEnabled: metroEnabledProp,
  onMetroEnabledChange,
  onStartScorePlayback,
  onStopScorePlayback,
  onSyncedMetroActiveChange,
  onApplyTempoToScore,
}) => {
  const initial = useRef<Partial<StoredWidgetState>>(loadStored()).current;
  const [rect, setRect] = useState(() => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const w = initial.w ?? Math.min(396, vw - 24);
    const h = initial.h ?? 490;
    const x = initial.x ?? Math.max(12, vw - w - 24);
    const y = initial.y ?? 74;
    return clampRect(x, y, w, h);
  });

  const [viewState, setViewState] = useState<WidgetViewState>(() => {
    if (initial.viewState) return initial.viewState;
    if (initial.minimized) return "mini";
    return "full";
  });
  const [isPhone, setIsPhone] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 640 : false
  );
  const [sheetDrag, setSheetDrag] = useState<{ y: number; dragging: boolean }>({
    y: 0,
    dragging: false,
  });
  const [phoneClosing, setPhoneClosing] = useState(false);
  const phoneExitYRef = useRef<number>(0);
  const phoneCloseTimerRef = useRef<number | null>(null);
  const phoneTouchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    canPullDown: boolean;
    fromHandle: boolean;
    mode: "vertical" | "horizontal" | null;
  } | null>(null);
  const [floatScale, setFloatScale] = useState<number>(() => {
    const fallback = typeof window !== "undefined" && window.innerWidth <= 640 ? 0.85 : 1;
    return Math.max(MIN_FLOAT_SCALE, Math.min(MAX_FLOAT_SCALE, initial.floatScale ?? fallback));
  });
  const [tab, setTab] = useState<WidgetTab>(initial.tab ?? "both");
  const [metroMode, setMetroMode] = useState<MetroMode>(initial.metroMode ?? "3d");
  const [drumMode, setDrumMode] = useState<DrumMode>(initial.drumMode ?? "3d");
  const [bpm, setBpm] = useState<number>(() =>
    Math.max(30, Math.min(240, Math.round(scoreTempo || 80)))
  );
  const [localMetroEnabled, setLocalMetroEnabled] = useState(true);
  const metroEnabled = metroEnabledProp ?? localMetroEnabled;
  const setMetroEnabled = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === "function" ? next(metroEnabled) : next;
      if (onMetroEnabledChange) {
        onMetroEnabledChange(resolved);
      } else {
        setLocalMetroEnabled(resolved);
      }
    },
    [metroEnabled, onMetroEnabledChange]
  );
  const [drumsEnabled, setDrumsEnabled] = useState(true);
  const [metroSound, setMetroSound] = useState<MetronomeSound>(
    initial.metroSound ?? "woodblock"
  );
  const [metroVol, setMetroVol] = useState<number>(initial.metroVol ?? 0.78);
  const [drumVol, setDrumVol] = useState<number>(initial.drumVol ?? 0.78);
  const [subdivision, setSubdivision] = useState(false);
  const [presetId, setPresetId] = useState<DrumPresetId>(initial.presetId ?? "ballad");
  const [pattern, setPattern] = useState<DrumPattern>(() =>
    clonePattern(DRUM_PRESETS[initial.presetId ?? "ballad"])
  );
  const [showSeq, setShowSeq] = useState(false);
  const [floatBarPinned, setFloatBarPinned] = useState(false);
  const [syncScore, setSyncScore] = useState<boolean>(Boolean(initial.syncScore));

  const [isPlaying, setIsPlaying] = useState(false);
  const [activeBeat, setActiveBeat] = useState<number>(0);
  const [activeStep, setActiveStep] = useState<number>(-1);
  const [hitDrums, setHitDrums] = useState<Partial<Record<DrumPiece, number>>>({});

  const rod3dRef = useRef<HTMLDivElement | null>(null);
  const rod2dRef = useRef<SVGLineElement | null>(null);
  const ledPulseRef = useRef<HTMLSpanElement | null>(null);
  const beatFlashRef = useRef<HTMLDivElement | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const prevScorePlayingRef = useRef<boolean>(false);
  const pinchRef = useRef<{ startDist: number; origScale: number } | null>(null);
  const dragStateRef = useRef<{
    kind: "move" | "resize" | "float-move" | "float-resize";
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origScale: number;
  } | null>(null);

  const beatsPerBar = Math.max(2, Math.min(12, scoreTimeSig?.beats || 4));
  const isFloatMetro = viewState === "float-metro";
  const isFloatDrum = viewState === "float-drum";
  const floatBaseW = isFloatDrum ? (drumMode === "3d" ? 290 : 280) : metroMode === "digital" ? 220 : 186;
  const floatBaseH = isFloatDrum ? (drumMode === "3d" ? 182 : 124) : metroMode === "digital" ? 148 : 210;

  // Persist widget geometry & mode preferences
  useEffect(() => {
    try {
      const payload: StoredWidgetState = {
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        viewState,
        floatScale,
        syncScore,
        tab,
        metroMode,
        drumMode,
        metroSound,
        metroVol,
        drumVol,
        presetId,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
  }, [rect, viewState, floatScale, syncScore, tab, metroMode, drumMode, metroSound, metroVol, drumVol, presetId]);

  // Clamp position/size on viewport resize (phone/tablet rotation)
  useEffect(() => {
    const onResize = () => {
      setIsPhone(window.innerWidth <= 640);
      setRect((r) => clampRect(r.x, r.y, r.w, r.h));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Push live config updates into rhythmEngine without restarting
  useEffect(() => {
    rhythmEngine.updateConfig({
      bpm,
      beatsPerBar,
      metroEnabled,
      drumsEnabled,
      metroSound,
      metroVol,
      drumVol,
      subdivision,
      pattern,
    });
  }, [bpm, beatsPerBar, metroEnabled, drumsEnabled, metroSound, metroVol, drumVol, subdivision, pattern]);

  // Stop audio cleanly if widget is closed or unmounted
  useEffect(() => {
    if (!isOpen && isPlaying) {
      rhythmEngine.stop();
      setIsPlaying(false);
      setActiveStep(-1);
    }
  }, [isOpen, isPlaying]);

  useEffect(() => {
    return () => {
      rhythmEngine.stop();
      if (phoneCloseTimerRef.current !== null) {
        window.clearTimeout(phoneCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      if (phoneCloseTimerRef.current !== null) {
        window.clearTimeout(phoneCloseTimerRef.current);
        phoneCloseTimerRef.current = null;
      }
      setPhoneClosing(false);
      setSheetDrag({ y: 0, dragging: false });
      phoneExitYRef.current = 0;
    }
  }, [isOpen]);

  const flashDrums = useCallback((pieces: DrumPiece[]) => {
    if (pieces.length === 0) return;
    const now = Date.now();
    setHitDrums((prev) => {
      const next = { ...prev };
      for (const p of pieces) next[p] = now;
      return next;
    });
    window.setTimeout(() => {
      setHitDrums((prev) => {
        const next = { ...prev };
        for (const p of pieces) {
          if (next[p] === now) delete next[p];
        }
        return next;
      });
    }, 150);
  }, []);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      rhythmEngine.stop();
      setIsPlaying(false);
      setActiveStep(-1);
      if (syncScore && isScorePlaying) {
        onStopScorePlayback?.();
      }
      return;
    }
    if (!metroEnabled && (!drumsEnabled || tab === "metronome" || isFloatMetro)) {
      setMetroEnabled(true);
      rhythmEngine.updateConfig({ metroEnabled: true });
    }
    setActiveBeat(0);
    setIsPlaying(true);
    rhythmEngine.start((ev) => {
      setActiveStep(ev.stepIndex);
      if (!ev.isSubdivision) {
        setActiveBeat(ev.beatIndex);
      }
      if (ev.hits.length > 0) {
        flashDrums(ev.hits);
      }
    });
    if (syncScore && !isScorePlaying) {
      onStartScorePlayback?.();
    }
  }, [
    drumsEnabled,
    flashDrums,
    isFloatMetro,
    isPlaying,
    isScorePlaying,
    metroEnabled,
    onStartScorePlayback,
    onStopScorePlayback,
    setMetroEnabled,
    syncScore,
    tab,
  ]);

  const targetScoreBpm = effectiveScoreTempo ?? scoreTempo;

  // Auto-sync BPM & compatible groove preset whenever Sync Score is enabled or score changes
  useEffect(() => {
    if (!syncScore) return;
    const clampedBpm = Math.max(30, Math.min(240, Math.round(targetScoreBpm || 80)));
    setBpm(clampedBpm);

    const isWaltz = scoreTimeSig?.beats === 3 && scoreTimeSig?.beatValue === 4;
    const is68 = scoreTimeSig?.beats === 6 && scoreTimeSig?.beatValue === 8;
    setPresetId((curr) => {
      if (curr === "off") return curr;
      const nextId: DrumPresetId = isWaltz
        ? "waltz"
        : is68
        ? "jig68"
        : curr === "waltz" || curr === "jig68"
        ? "ballad"
        : curr;
      if (nextId !== curr) {
        setPattern(clonePattern(DRUM_PRESETS[nextId]));
      }
      return nextId;
    });
  }, [syncScore, targetScoreBpm, scoreTimeSig?.beats, scoreTimeSig?.beatValue]);

  // Keep rhythm engine locked to score playback start/stop while Sync Score is active
  useEffect(() => {
    const wasScorePlaying = prevScorePlayingRef.current;
    prevScorePlayingRef.current = isScorePlaying;
    if (!isOpen || !syncScore) return;

    if (isScorePlaying && !rhythmEngine.isPlaying()) {
      setActiveBeat(0);
      setIsPlaying(true);
      rhythmEngine.start((ev) => {
        setActiveStep(ev.stepIndex);
        if (!ev.isSubdivision) {
          setActiveBeat(ev.beatIndex);
        }
        if (ev.hits.length > 0) {
          flashDrums(ev.hits);
        }
      });
    } else if (!isScorePlaying && wasScorePlaying && rhythmEngine.isPlaying()) {
      rhythmEngine.stop();
      setIsPlaying(false);
      setActiveStep(-1);
    }
  }, [flashDrums, isOpen, isScorePlaying, syncScore]);

  // Notify App so built-in synth metronome doesn't double-click on top of synced widget
  useEffect(() => {
    onSyncedMetroActiveChange?.(Boolean(isOpen && syncScore && metroEnabled && metroVol > 0.01));
  }, [isOpen, metroEnabled, metroVol, onSyncedMetroActiveChange, syncScore]);

  useEffect(() => {
    return () => {
      onSyncedMetroActiveChange?.(false);
    };
  }, [onSyncedMetroActiveChange]);

  const applyBpmChange = useCallback(
    (nextBpm: number) => {
      const clamped = Math.max(30, Math.min(240, Math.round(nextBpm)));
      setBpm(clamped);
      if (syncScore) {
        onApplyTempoToScore?.(clamped);
      }
    },
    [onApplyTempoToScore, syncScore]
  );

  const handleToggleSync = useCallback(() => {
    setSyncScore((v) => !v);
  }, []);

  // 60fps audio-locked pendulum & pulse loop (direct DOM refs for zero React overhead)
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const st = rhythmEngine.getVisualBeatState();
      const angleDeg = st.isPlaying ? Math.cos(st.beatFloat * Math.PI) * 26 : 0;
      if (rod3dRef.current) {
        rod3dRef.current.style.transform = `translateX(-50%) rotate(${angleDeg.toFixed(2)}deg)`;
      }
      if (rod2dRef.current) {
        const rad = (angleDeg * Math.PI) / 180;
        const x2 = 90 + Math.sin(rad) * 78;
        const y2 = 104 - Math.cos(rad) * 78;
        rod2dRef.current.setAttribute("x2", x2.toFixed(1));
        rod2dRef.current.setAttribute("y2", y2.toFixed(1));
      }
      if (ledPulseRef.current) {
        ledPulseRef.current.style.opacity = st.isPlaying
          ? (0.35 + st.beatPulse * 0.65).toFixed(2)
          : "0.35";
        ledPulseRef.current.style.transform = st.isPlaying
          ? `scale(${(1 + st.beatPulse * 0.25).toFixed(2)})`
          : "scale(1)";
      }
      if (beatFlashRef.current) {
        beatFlashRef.current.style.opacity = st.isPlaying
          ? (st.beatPulse * (st.beatIndex === 0 ? 0.55 : 0.28)).toFixed(2)
          : "0";
      }
      if (st.isPlaying) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, metroMode, tab, viewState]);

  const handleDrumPadHit = useCallback(
    (piece: DrumPiece) => {
      rhythmEngine.triggerDrum(piece, undefined, Math.max(0.25, drumVol));
      flashDrums([piece]);
    },
    [drumVol, flashDrums]
  );

  const handleSelectPreset = useCallback((id: DrumPresetId) => {
    setPresetId(id);
    setPattern(clonePattern(DRUM_PRESETS[id]));
  }, []);

  const handleToggleSeqCell = useCallback((row: SequencerRowId, idx: number) => {
    setPattern((prev) => ({
      ...prev,
      tracks: {
        ...prev.tracks,
        [row]: prev.tracks[row].map((v, i) => (i === idx ? !v : v)),
      },
    }));
  }, []);

  const handleTapTempo = useCallback(() => {
    const now = performance.now();
    const list = tapTimesRef.current.filter((t) => now - t < 2400);
    list.push(now);
    tapTimesRef.current = list.slice(-5);
    if (list.length >= 2) {
      let sum = 0;
      for (let i = 1; i < list.length; i++) sum += list[i] - list[i - 1];
      const avgMs = sum / (list.length - 1);
      const nextBpm = Math.max(30, Math.min(240, Math.round(60000 / avgMs)));
      applyBpmChange(nextBpm);
    }
  }, [applyBpmChange]);

  const startDrag = useCallback(
    (kind: "move" | "resize" | "float-move" | "float-resize", e: React.PointerEvent) => {
      if (!e.isPrimary) return;
      const target = e.target as HTMLElement | null;
      if ((kind === "move" || kind === "float-move") && target?.closest("button, select, input")) {
        return;
      }
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      dragStateRef.current = {
        kind,
        startX: e.clientX,
        startY: e.clientY,
        origX: rect.x,
        origY: rect.y,
        origW: rect.w,
        origH: rect.h,
        origScale: floatScale,
      };
    },
    [floatScale, rect]
  );

  const onDragMove = useCallback(
    (e: React.PointerEvent) => {
      const st = dragStateRef.current;
      if (!st || pinchRef.current) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (st.kind === "move") {
        setRect(clampRect(st.origX + dx, st.origY + dy, st.origW, st.origH));
      } else if (st.kind === "resize") {
        setRect(clampRect(st.origX, st.origY, st.origW + dx, st.origH + dy));
      } else if (st.kind === "float-move") {
        const nextPos = clampFloatPos(
          st.origX + dx,
          st.origY + dy,
          floatBaseW * floatScale,
          floatBaseH * floatScale + 30
        );
        setRect((r) => ({ ...r, x: nextPos.x, y: nextPos.y }));
      } else if (st.kind === "float-resize") {
        const delta = (dx + dy) / (floatBaseW + floatBaseH);
        const nextScale = Math.max(
          MIN_FLOAT_SCALE,
          Math.min(MAX_FLOAT_SCALE, st.origScale + delta * 1.4)
        );
        setFloatScale(nextScale);
        setRect((r) => {
          const clamped = clampFloatPos(
            r.x,
            r.y,
            floatBaseW * nextScale,
            floatBaseH * nextScale + 30
          );
          return clamped.x === r.x && clamped.y === r.y ? r : { ...r, ...clamped };
        });
      }
    },
    [floatBaseH, floatBaseW, floatScale]
  );

  const handleFloatTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (e.touches.length === 2) {
        dragStateRef.current = null;
        const [a, b] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
        pinchRef.current = { startDist: Math.max(10, dist), origScale: floatScale };
      }
    },
    [floatScale]
  );

  const handleFloatTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        const [a, b] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
        const ratio = dist / pinchRef.current.startDist;
        const nextScale = Math.max(
          MIN_FLOAT_SCALE,
          Math.min(MAX_FLOAT_SCALE, pinchRef.current.origScale * ratio)
        );
        setFloatScale(nextScale);
      }
    },
    []
  );

  const handleFloatTouchEnd = useCallback((e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  }, []);

  const endDrag = useCallback((e: React.PointerEvent) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }, []);

  const applyPresetSize = useCallback((size: "S" | "M" | "L") => {
    const dims =
      size === "S"
        ? { w: 304, h: 430 }
        : size === "M"
        ? { w: 400, h: 495 }
        : { w: 580, h: 530 };
    setRect((r) => clampRect(r.x, r.y, dims.w, dims.h));
  }, []);

  const cycleFloatStyle = useCallback(() => {
    if (viewState === "float-metro") {
      setMetroMode((m) => (m === "3d" ? "2d" : m === "2d" ? "digital" : "3d"));
    } else if (viewState === "float-drum") {
      setDrumMode((d) => (d === "3d" ? "2d" : "3d"));
    }
  }, [viewState]);

  const closePhoneSheet = useCallback(
    (exitY: number = 0) => {
      if (!isPhone || viewState !== "full") {
        onClose();
        return;
      }
      if (phoneCloseTimerRef.current !== null) return;
      phoneExitYRef.current = exitY;
      setSheetDrag({ y: 0, dragging: false });
      setPhoneClosing(true);
      phoneCloseTimerRef.current = window.setTimeout(() => {
        phoneCloseTimerRef.current = null;
        setPhoneClosing(false);
        phoneExitYRef.current = 0;
        onClose();
      }, 190);
    },
    [isPhone, onClose, viewState]
  );

  const handlePhoneTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!isPhone || e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, select, textarea, [data-no-swipe]")) {
        phoneTouchRef.current = null;
        return;
      }
      const t = e.touches[0];
      const fromHandle = Boolean(target?.closest(".rhythm-win-header"));
      const bodyEl = e.currentTarget.querySelector(".rhythm-win-body") as HTMLElement | null;
      const canPullDown = fromHandle || !bodyEl || bodyEl.scrollTop <= 2;
      phoneTouchRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        startTime: Date.now(),
        canPullDown,
        fromHandle,
        mode: null,
      };
    },
    [isPhone]
  );

  const handlePhoneTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const st = phoneTouchRef.current;
      if (!st || !isPhone || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - st.startX;
      const dy = t.clientY - st.startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!st.mode) {
        if (Math.max(absX, absY) < 8) return;
        if (absY > absX && dy > 0 && st.canPullDown) {
          st.mode = "vertical";
        } else if (absX > absY * 1.15 && !st.fromHandle) {
          st.mode = "horizontal";
        } else {
          phoneTouchRef.current = null;
          return;
        }
      }

      if (st.mode === "vertical") {
        setSheetDrag({ y: Math.max(0, dy), dragging: true });
      }
    },
    [isPhone]
  );

  const handlePhoneTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const st = phoneTouchRef.current;
      phoneTouchRef.current = null;
      if (!st || !isPhone) return;

      const changed = e.changedTouches[0];
      const dx = changed ? changed.clientX - st.startX : 0;
      const dy = changed ? changed.clientY - st.startY : 0;
      const dt = Math.max(1, Date.now() - st.startTime);

      if (st.mode === "vertical") {
        const velY = dy / dt;
        if (dy > 90 || (dy > 32 && velY > 0.45)) {
          closePhoneSheet(Math.max(0, dy));
        } else {
          setSheetDrag({ y: 0, dragging: false });
        }
        return;
      }

      if (
        st.mode === "horizontal" &&
        Math.abs(dx) > 52 &&
        Math.abs(dx) > Math.abs(dy) * 1.35
      ) {
        const tabs: WidgetTab[] = ["metronome", "drums", "both"];
        setTab((curr) => {
          const idx = tabs.indexOf(curr);
          if (dx < 0) return tabs[Math.min(tabs.length - 1, idx + 1)];
          return tabs[Math.max(0, idx - 1)];
        });
      }
      setSheetDrag({ y: 0, dragging: false });
    },
    [closePhoneSheet, isPhone]
  );

  if (!isOpen) return null;

  // Weight position along pendulum rod: higher BPM = lower weight (faster physical swing!)
  const weightTopPct = 14 + ((Math.max(40, Math.min(220, bpm)) - 40) / 180) * 58;

  const renderDrumPiece = (piece: DrumPiece, cls: string) => {
    const hit = Boolean(hitDrums[piece]);
    return (
      <button
        key={piece}
        type="button"
        className={`${cls} drum-piece-${piece} ${hit ? "is-hit" : ""}`}
        onPointerDown={(e) => {
          e.stopPropagation();
          handleDrumPadHit(piece);
        }}
        title={`Tap ${DRUM_LABELS[piece]}`}
      >
        <span className="drum-piece-label">{DRUM_LABELS[piece]}</span>
        <span className="drum-hit-ripple" />
      </button>
    );
  };

  const renderMetroVisual = () => {
    if (metroMode === "3d") {
      return (
        <div className="metro-3d-stage">
          <div className="metro-3d-scene">
            <div className="metro-3d-body-wrap">
              <div className="metro-3d-pyramid">
                <div className="metro-3d-cavity">
                  <div ref={beatFlashRef} className="metro-3d-flash" />
                  <div className="metro-3d-scale">
                    <span>60</span>
                    <span>90</span>
                    <span>120</span>
                    <span>160</span>
                    <span>200</span>
                  </div>
                </div>
              </div>
              {/* Rendered outside clip-path so rod & brass weight never clip! */}
              <div ref={rod3dRef} className="metro-3d-rod">
                <div className="metro-3d-weight" style={{ top: `${weightTopPct}%` }} />
              </div>
              <div className="metro-3d-pivot" />
            </div>
            <div className="metro-3d-base" />
          </div>
          <div className="metro-beat-pips">
            {Array.from({ length: beatsPerBar }).map((_, i) => (
              <span
                key={i}
                className={`metro-pip ${
                  isPlaying && activeBeat === i ? (i === 0 ? "is-down" : "is-beat") : ""
                }`}
              >
                {i + 1}
              </span>
            ))}
          </div>
        </div>
      );
    }

    if (metroMode === "2d") {
      return (
        <div className="metro-2d-stage">
          <svg viewBox="0 0 180 120" className="metro-2d-svg">
            <path
              d="M 28 100 A 64 64 0 0 1 152 100"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="3"
            />
            {[-26, -13, 0, 13, 26].map((deg) => {
              const rad = (deg * Math.PI) / 180;
              const x1 = 90 + Math.sin(rad) * 60;
              const y1 = 104 - Math.cos(rad) * 60;
              const x2 = 90 + Math.sin(rad) * 68;
              const y2 = 104 - Math.cos(rad) * 68;
              return (
                <line
                  key={deg}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="currentColor"
                  strokeOpacity="0.45"
                  strokeWidth={deg === 0 ? 2.5 : 1.5}
                />
              );
            })}
            <line
              ref={rod2dRef}
              x1="90"
              y1="104"
              x2="90"
              y2="26"
              stroke="#d97706"
              strokeWidth="4"
              strokeLinecap="round"
            />
            <circle cx="90" cy="104" r="7" fill="#0f766e" />
          </svg>
          <div className="metro-beat-pips">
            {Array.from({ length: beatsPerBar }).map((_, i) => (
              <span
                key={i}
                className={`metro-pip ${
                  isPlaying && activeBeat === i ? (i === 0 ? "is-down" : "is-beat") : ""
                }`}
              >
                {i + 1}
              </span>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="metro-digital-stage">
        <div className={`metro-digital-beat ${isPlaying && activeBeat === 0 ? "is-down" : ""}`}>
          {isPlaying ? activeBeat + 1 : "–"}
        </div>
        <div className="metro-digital-sub">
          <span>{bpm} BPM</span>
          <span>·</span>
          <span>{beatsPerBar}/4</span>
          {subdivision && <span>· ♪ 8ths</span>}
        </div>
        <div className="metro-digital-leds">
          {Array.from({ length: beatsPerBar }).map((_, i) => (
            <span
              key={i}
              className={`metro-led-bar ${
                isPlaying && activeBeat === i ? (i === 0 ? "is-down" : "is-beat") : ""
              }`}
            />
          ))}
        </div>
      </div>
    );
  };

  const renderDrumVisual = () => {
    if (drumMode === "3d") {
      return (
        <div className="drum-3d-stage">
          <div className="drum-3d-kit">
            {renderDrumPiece("crash", "drum-3d-cymbal")}
            {renderDrumPiece("ride", "drum-3d-cymbal")}
            {renderDrumPiece("hihat", "drum-3d-cymbal")}
            {renderDrumPiece("openhat", "drum-3d-cymbal")}
            {renderDrumPiece("tomHi", "drum-3d-shell")}
            {renderDrumPiece("snare", "drum-3d-shell")}
            {renderDrumPiece("kick", "drum-3d-kick")}
            {renderDrumPiece("tomFloor", "drum-3d-shell")}
          </div>
        </div>
      );
    }

    return (
      <div className="drum-2d-stage">
        {renderDrumPiece("crash", "drum-2d-pad")}
        {renderDrumPiece("ride", "drum-2d-pad")}
        {renderDrumPiece("hihat", "drum-2d-pad")}
        {renderDrumPiece("openhat", "drum-2d-pad")}
        {renderDrumPiece("tomHi", "drum-2d-pad")}
        {renderDrumPiece("snare", "drum-2d-pad")}
        {renderDrumPiece("kick", "drum-2d-pad")}
        {renderDrumPiece("tomFloor", "drum-2d-pad")}
      </div>
    );
  };

  // Compact draggable floating pill when minimized
  if (viewState === "mini") {
    return (
      <div
        className="rhythm-mini-pill"
        style={{ left: rect.x, top: rect.y }}
        onPointerDown={(e) => startDrag("move", e)}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <span ref={ledPulseRef} className={`rhythm-mini-led ${activeBeat === 0 ? "is-down" : ""}`} />
        <button
          type="button"
          className="rhythm-mini-btn"
          onClick={handleTogglePlay}
          title={isPlaying ? "Stop" : "Start"}
        >
          {isPlaying ? <Square size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
        </button>
        <span className="rhythm-mini-bpm">{bpm} BPM</span>
        <span className="rhythm-mini-beat">
          {isPlaying ? `${activeBeat + 1}/${beatsPerBar}` : `${beatsPerBar}/4`}
        </span>
        <button
          type="button"
          className={`rhythm-mini-btn ${syncScore ? "is-on" : ""}`}
          onClick={handleToggleSync}
          title={syncScore ? "Synced with score (tap to unsync)" : "Sync BPM, meter & playback with score"}
        >
          <Link2 size={11} />
        </button>
        <button
          type="button"
          className="rhythm-mini-btn"
          onClick={() => setViewState("float-metro")}
          title="Float Metronome only on screen"
        >
          <PictureInPicture2 size={12} />
        </button>
        <button
          type="button"
          className="rhythm-mini-btn"
          onClick={() => setViewState("full")}
          title="Expand Metronome & Drums"
        >
          <Maximize2 size={12} />
        </button>
        <button type="button" className="rhythm-mini-btn" onClick={onClose} title="Close">
          <X size={12} />
        </button>
      </div>
    );
  }

  const renderResizeGlyph = () => (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M4 11L11 4M8 11L11 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );

  // Frameless Float-Only mode: ONLY the live Metronome or Drum Kit floating over the sheet!
  if (isFloatMetro || isFloatDrum) {
    const outerW = Math.round(floatBaseW * floatScale);
    const outerH = Math.round(floatBaseH * floatScale);
    return (
      <div
        className={`rhythm-float-only ${floatBarPinned ? "is-bar-pinned" : ""}`}
        style={{
          left: rect.x,
          top: rect.y,
          width: outerW,
        }}
        onPointerDown={(e) => startDrag("float-move", e)}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onTouchStart={handleFloatTouchStart}
        onTouchMove={handleFloatTouchMove}
        onTouchEnd={handleFloatTouchEnd}
        onTouchCancel={handleFloatTouchEnd}
        onClick={() => setFloatBarPinned((v) => !v)}
        title="Drag to move · Pinch or drag corner to resize · Hover/tap for quick controls"
      >
        <div className="rhythm-float-hint-dot" aria-hidden="true" />
        <div className="rhythm-float-bar" onClick={(e) => e.stopPropagation()}>
          <div className="rhythm-float-bar-row">
            <GripHorizontal size={12} className="rhythm-grip-icon" />
            <button
              type="button"
              className="rhythm-mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                handleTogglePlay();
              }}
              title={isPlaying ? "Stop" : "Start"}
            >
              {isPlaying ? <Square size={10} fill="currentColor" /> : <Play size={10} fill="currentColor" />}
            </button>
            <span className="rhythm-float-bpm">{bpm}</span>
            <button
              type="button"
              className={`rhythm-float-chip ${syncScore ? "is-on" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                handleToggleSync();
              }}
              title={syncScore ? "Synced with score (tap to unsync)" : "Sync with score playback"}
            >
              <Link2 size={10} />
            </button>
            <button
              type="button"
              className="rhythm-mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                setViewState("full");
              }}
              title="Open full popup"
            >
              <Maximize2 size={10} />
            </button>
            <button
              type="button"
              className="rhythm-mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              title="Close"
            >
              <X size={10} />
            </button>
          </div>
          <div className="rhythm-float-bar-row">
            <button
              type="button"
              className="rhythm-mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                setFloatScale((s) => Math.max(MIN_FLOAT_SCALE, +(s - 0.15).toFixed(2)));
              }}
              title="Smaller"
            >
              <Minus size={10} />
            </button>
            <span className="rhythm-float-scale-val">{Math.round(floatScale * 100)}%</span>
            <button
              type="button"
              className="rhythm-mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                setFloatScale((s) => {
                  const next = Math.min(MAX_FLOAT_SCALE, +(s + 0.15).toFixed(2));
                  setRect((r) => {
                    const c = clampFloatPos(r.x, r.y, floatBaseW * next, floatBaseH * next + 30);
                    return c.x === r.x && c.y === r.y ? r : { ...r, ...c };
                  });
                  return next;
                });
              }}
              title="Larger"
            >
              <Plus size={10} />
            </button>
            <button
              type="button"
              className="rhythm-float-chip"
              onClick={(e) => {
                e.stopPropagation();
                cycleFloatStyle();
              }}
              title="Switch visual style (3D / 2D / Digital)"
            >
              {isFloatMetro
                ? metroMode === "3d"
                  ? "3D"
                  : metroMode === "2d"
                  ? "2D"
                  : "DIG"
                : drumMode === "3d"
                ? "3D"
                : "2D"}
            </button>
            <button
              type="button"
              className="rhythm-float-chip"
              onClick={(e) => {
                e.stopPropagation();
                setViewState(isFloatMetro ? "float-drum" : "float-metro");
              }}
              title={isFloatMetro ? "Switch to floating Drum Kit" : "Switch to floating Metronome"}
            >
              {isFloatMetro ? "Drum" : "Metro"}
            </button>
          </div>
        </div>

        <div
          className="rhythm-float-visual-slot"
          style={{ width: outerW, height: outerH }}
        >
          <div
            className="rhythm-float-visual"
            style={{
              width: floatBaseW,
              height: floatBaseH,
              transform: `scale(${floatScale})`,
              transformOrigin: "top left",
            }}
          >
            {isFloatMetro ? renderMetroVisual() : renderDrumVisual()}
          </div>
        </div>

        <div
          className="rhythm-resize-handle rhythm-float-resize"
          onPointerDown={(e) => {
            e.stopPropagation();
            startDrag("float-resize", e);
          }}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          title="Drag to resize"
        >
          {renderResizeGlyph()}
        </div>
      </div>
    );
  }

  const sideBySide = !isPhone && tab === "both" && rect.w >= 490;
  const showMetro = tab === "metronome" || tab === "both";
  const showDrums = tab === "drums" || tab === "both";
  const seqLen = pattern.tracks.kick.length;
  const metroBaseH = metroMode === "digital" ? 132 : metroMode === "2d" ? 168 : 202;
  const metroAvailW = isPhone ? Math.min(340, (typeof window !== "undefined" ? window.innerWidth : 390) - 48) : sideBySide ? rect.w * 0.44 : rect.w - 52;
  const metroAvailH = isPhone ? 210 : tab === "metronome" ? rect.h - 210 : sideBySide ? rect.h - 210 : 220;
  const metroFullScale = isPhone
    ? 0.96
    : Math.max(
        0.82,
        Math.min(1.55, Math.min(metroAvailW / 200, Math.max(175, metroAvailH) / metroBaseH))
      );

  return (
    <>
      {isPhone && (
        <div
          className={`rhythm-phone-backdrop ${phoneClosing ? "is-closing" : ""}`}
          style={
            sheetDrag.dragging
              ? {
                  opacity: Math.max(0.15, 1 - Math.min(1, sheetDrag.y / 280)),
                  transition: "none",
                }
              : undefined
          }
          onClick={() => closePhoneSheet(0)}
          aria-hidden="true"
        />
      )}
      <div
        className={`rhythm-floating-win ${isPhone ? "is-phone-sheet" : ""} ${
          sheetDrag.dragging ? "is-dragging" : ""
        } ${phoneClosing ? "is-closing" : ""}`}
        style={
          isPhone
            ? ({
                transform: sheetDrag.dragging ? `translateY(${sheetDrag.y}px)` : undefined,
                "--drawer-exit-y": `${phoneExitYRef.current}px`,
              } as React.CSSProperties)
            : {
                left: rect.x,
                top: rect.y,
                width: rect.w,
                height: rect.h,
              }
        }
        onTouchStart={handlePhoneTouchStart}
        onTouchMove={handlePhoneTouchMove}
        onTouchEnd={handlePhoneTouchEnd}
        onTouchCancel={handlePhoneTouchEnd}
        role="dialog"
        aria-label="Metronome and Drum Kit"
      >
        {/* Draggable Header Bar (or pull-down handle on phone) */}
        <div
          className="rhythm-win-header"
          onPointerDown={(e) => {
            if (!isPhone) startDrag("move", e);
          }}
          onPointerMove={(e) => {
            if (!isPhone) onDragMove(e);
          }}
          onPointerUp={(e) => {
            if (!isPhone) endDrag(e);
          }}
          onPointerCancel={(e) => {
            if (!isPhone) endDrag(e);
          }}
        >
          <div className="rhythm-win-title">
            {!isPhone && <GripHorizontal size={14} className="rhythm-grip-icon" />}
            <Drum size={14} />
            <span>Metronome &amp; Drums</span>
          </div>
          <div className="rhythm-win-actions">
            {!isPhone && (
              <>
                <button
                  type="button"
                  className="rhythm-hdr-btn"
                  onClick={() => applyPresetSize("S")}
                  title="Compact size"
                >
                  S
                </button>
                <button
                  type="button"
                  className="rhythm-hdr-btn"
                  onClick={() => applyPresetSize("M")}
                  title="Medium size"
                >
                  M
                </button>
                <button
                  type="button"
                  className="rhythm-hdr-btn"
                  onClick={() => applyPresetSize("L")}
                  title="Large side-by-side size"
                >
                  L
                </button>
              </>
            )}
            <button
              type="button"
              className="rhythm-hdr-btn"
              onClick={() => setViewState("mini")}
              title="Minimize to floating pill"
            >
              <Minimize2 size={12} />
            </button>
            <button
              type="button"
              className="rhythm-hdr-btn"
              onClick={() => closePhoneSheet(0)}
              title="Close"
            >
              <X size={13} />
            </button>
          </div>
        </div>

      {/* View Switcher Tabs */}
      <div className="rhythm-tabs">
        <button
          type="button"
          className={tab === "metronome" ? "is-active" : ""}
          onClick={() => setTab("metronome")}
        >
          Metronome
        </button>
        <button
          type="button"
          className={tab === "drums" ? "is-active" : ""}
          onClick={() => setTab("drums")}
        >
          Drum Kit
        </button>
        <button
          type="button"
          className={tab === "both" ? "is-active" : ""}
          onClick={() => setTab("both")}
        >
          Both
        </button>
      </div>

      {/* Scrollable Main Content */}
      <div className={`rhythm-win-body ${sideBySide ? "is-split" : ""}`}>
        <div key={tab} className="rhythm-body-pane">
        {showMetro && (
          <section className="rhythm-pane">
            <div className="rhythm-pane-head">
              <div className="rhythm-mode-pills">
                {(["3d", "2d", "digital"] as MetroMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`rhythm-pill ${metroMode === m ? "is-active" : ""}`}
                    onClick={() => setMetroMode(m)}
                  >
                    {m === "3d" ? "3D" : m === "2d" ? "2D" : "Digital"}
                  </button>
                ))}
              </div>
              <div className="rhythm-mode-pills">
                <button
                  type="button"
                  className="rhythm-pill"
                  onClick={() => setViewState("float-metro")}
                  title="Pin only the Metronome icon floating on screen"
                >
                  <PictureInPicture2 size={11} /> Float
                </button>
                <button
                  type="button"
                  className={`rhythm-pill ${metroEnabled ? "is-on" : ""}`}
                  onClick={() => setMetroEnabled((v) => !v)}
                  title="Toggle Metronome Click"
                >
                  {metroEnabled ? <Volume2 size={11} /> : <VolumeX size={11} />}
                  {metroEnabled ? "On" : "Muted"}
                </button>
              </div>
            </div>

            <div
              className="metro-scale-slot"
              style={{ height: Math.round(metroBaseH * metroFullScale) }}
            >
              <div
                className="metro-scale-inner"
                style={{
                  transform: `scale(${metroFullScale.toFixed(3)})`,
                  transformOrigin: "top center",
                }}
              >
                {renderMetroVisual()}
              </div>
            </div>

            <div className="rhythm-mini-row">
              <select
                className="rhythm-select"
                value={metroSound}
                onChange={(e) => setMetroSound(e.target.value as MetronomeSound)}
                aria-label="Metronome Sound"
              >
                <option value="woodblock">Woodblock</option>
                <option value="mechanical">Mechanical</option>
                <option value="rimshot">Rimshot</option>
                <option value="digital">Digital Beep</option>
              </select>
              <button
                type="button"
                className={`rhythm-pill ${subdivision ? "is-active" : ""}`}
                onClick={() => setSubdivision((v) => !v)}
                title="Toggle eighth-note subdivision click"
              >
                ♪ 8ths
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={metroVol}
                onChange={(e) => setMetroVol(Number(e.target.value))}
                aria-label="Metronome Volume"
                title={`Click volume: ${Math.round(metroVol * 100)}%`}
                className="rhythm-vol-slider"
              />
            </div>
          </section>
        )}

        {showDrums && (
          <section className="rhythm-pane">
            <div className="rhythm-pane-head">
              <div className="rhythm-mode-pills">
                <button
                  type="button"
                  className={`rhythm-pill ${drumMode === "3d" ? "is-active" : ""}`}
                  onClick={() => setDrumMode("3d")}
                >
                  3D Kit
                </button>
                <button
                  type="button"
                  className={`rhythm-pill ${drumMode === "2d" ? "is-active" : ""}`}
                  onClick={() => setDrumMode("2d")}
                >
                  2D Pads
                </button>
              </div>
              <div className="rhythm-mode-pills">
                <button
                  type="button"
                  className="rhythm-pill"
                  onClick={() => setViewState("float-drum")}
                  title="Pin only the Drum Kit floating on screen"
                >
                  <PictureInPicture2 size={11} /> Float
                </button>
                <button
                  type="button"
                  className={`rhythm-pill ${showSeq ? "is-active" : ""}`}
                  onClick={() => setShowSeq((v) => !v)}
                >
                  Grid
                </button>
                <button
                  type="button"
                  className={`rhythm-pill ${drumsEnabled ? "is-on" : ""}`}
                  onClick={() => setDrumsEnabled((v) => !v)}
                  title="Toggle Drum Groove"
                >
                  {drumsEnabled ? <Volume2 size={11} /> : <VolumeX size={11} />}
                  {drumsEnabled ? "On" : "Muted"}
                </button>
              </div>
            </div>

            {renderDrumVisual()}

            <div className="rhythm-mini-row">
              <select
                className="rhythm-select"
                value={presetId}
                onChange={(e) => handleSelectPreset(e.target.value as DrumPresetId)}
                aria-label="Drum Groove Preset"
              >
                {(Object.keys(DRUM_PRESETS) as DrumPresetId[]).map((id) => (
                  <option key={id} value={id}>
                    {DRUM_PRESETS[id].name}
                  </option>
                ))}
              </select>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={drumVol}
                onChange={(e) => setDrumVol(Number(e.target.value))}
                aria-label="Drum Volume"
                title={`Drum volume: ${Math.round(drumVol * 100)}%`}
                className="rhythm-vol-slider"
              />
            </div>

            {showSeq && (
              <div className="rhythm-seq-grid" data-no-swipe="true">
                {SEQ_ROWS.map((row) => (
                  <div key={row.id} className="rhythm-seq-row">
                    <span className="rhythm-seq-label">{row.label}</span>
                    <div
                      className="rhythm-seq-cells"
                      style={{ gridTemplateColumns: `repeat(${seqLen}, minmax(0, 1fr))` }}
                    >
                      {pattern.tracks[row.id].map((on, i) => (
                        <button
                          key={i}
                          type="button"
                          className={`rhythm-seq-cell ${on ? "is-on" : ""} ${
                            isPlaying && activeStep === i ? "is-now" : ""
                          } ${i % pattern.stepsPerBeat === 0 ? "is-beat" : ""}`}
                          onClick={() => handleToggleSeqCell(row.id, i)}
                          aria-label={`${row.label} step ${i + 1}`}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        </div>
      </div>

      {/* Bottom Transport Bar */}
      <div className="rhythm-transport">
        <button
          type="button"
          className={`rhythm-play-btn ${isPlaying ? "is-playing" : ""}`}
          onClick={handleTogglePlay}
        >
          {isPlaying ? <Square size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
          {isPlaying ? "Stop" : "Start"}
        </button>
        <div className="rhythm-bpm-ctrl">
          <button
            type="button"
            className="rhythm-hdr-btn"
            onClick={() => applyBpmChange(bpm - 1)}
          >
            <Minus size={12} />
          </button>
          <span className="rhythm-bpm-val">{bpm}</span>
          <button
            type="button"
            className="rhythm-hdr-btn"
            onClick={() => applyBpmChange(bpm + 1)}
          >
            <Plus size={12} />
          </button>
        </div>
        <input
          type="range"
          min={30}
          max={240}
          value={bpm}
          onChange={(e) => applyBpmChange(Number(e.target.value))}
          aria-label="Tempo BPM"
          className="rhythm-tempo-slider"
        />
        <button
          type="button"
          className="rhythm-pill"
          onClick={handleTapTempo}
          title="Tap repeatedly to set tempo"
        >
          Tap
        </button>
        <button
          type="button"
          className={`rhythm-pill ${syncScore ? "is-on" : ""}`}
          onClick={handleToggleSync}
          title={
            syncScore
              ? "Synced with score: BPM, meter & Play/Stop follow the score (click to unsync)"
              : "Auto-set BPM, time signature & groove and play together with the score"
          }
        >
          <Link2 size={11} /> {syncScore ? "Synced" : "Sync"}
        </button>
      </div>

      {/* Corner Resize Handle (desktop/tablet) */}
      {!isPhone && (
        <div
          className="rhythm-resize-handle"
          onPointerDown={(e) => startDrag("resize", e)}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          title="Drag to resize"
        >
          {renderResizeGlyph()}
        </div>
      )}
    </div>
    </>
  );
};
