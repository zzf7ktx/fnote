import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AudioWaveform,
  Award,
  BookOpen,
  Download,
  Drum,
  Eye,
  EyeOff,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  FoldVertical,
  FolderOpen,
  Gauge,
  Guitar,
  Headphones,
  Keyboard,
  Layers,
  Library,
  LocateFixed,
  Maximize2,
  Mic,
  Minimize2,
  Moon,
  MoreVertical,
  Music,
  Pause,
  PenLine,
  Play,
  Plus,
  Printer,
  Redo2,
  RefreshCw,
  Repeat,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Timer,
  Undo2,
  UnfoldVertical,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  BackingConfig,
  InstrumentKey,
  InstrumentType,
  Measure,
  NoteDuration,
  NoteEvent,
  NoteLabelMode,
  ScoreDocument,
} from "./types/music";
import { resolveNoteLabelMode } from "./music/jianpu";
import { getFingering, getSoundingMidi, INSTRUMENT_KEYS, INSTRUMENTS } from "./music/fingerings";
import { DEFAULT_BACKING_CONFIG, parseMeasureChords } from "./music/chords";
import { applyCapoToChord, findBestEasyCapo } from "./music/guitarChords";
import { PRESET_SONGS } from "./music/presets";
import {
  createId,
  getEventBeats,
  getMaxBarsPerRow,
  getMeasureCapacityBeats,
  spellMidiNote,
} from "./music/theory";
import {
  collapseRepeats,
  expandRepeats,
  previewRepeatTransform,
} from "./music/repeats";
import {
  countOutOfRangeNotes,
  findBestAutoFitShift,
  parseQuickNotation,
  transposeScore,
} from "./music/transpose";
import { ExternalAudioMixMode, ExternalAudioTrackState, synth } from "./audio/synth";
import { guitarRecorder, RecordedTake } from "./audio/recorder";
import {
  LiveCoachStatus,
  practiceCoach,
  PracticeReviewReport,
} from "./audio/practiceCoach";
import {
  DrillPrescription,
  loadWeakNotes,
  mergeReportIntoWeakNotes,
  saveWeakNotes,
} from "./music/practiceDrills";
import {
  exportScoreJSON,
  exportScoreMusicXML,
  exportScorePDF,
  exportScorePNG,
  openScoreFileSmart,
} from "./export/exporters";
import { SelectionState, SheetCanvas } from "./components/SheetCanvas";
import { PitchPalette } from "./components/PitchPalette";
import { InspectorPanel } from "./components/InspectorPanel";
import { LibraryPanel, LibrarySourceTab } from "./components/LibraryPanel";
import {
  createSetlist,
  deleteSetlist,
  exportLibraryPack,
  getScoreKey,
  loadPracticeStore,
  mergePracticeStores,
  parseLibraryPack,
  PracticeStoreData,
  recordPracticeResult,
  savePracticeStore,
  toggleFavorite,
  toggleScoreInSetlist,
} from "./library/practiceStore";
import { BookCover } from "./components/BookCover";
import { FingeringDiagram } from "./components/FingeringDiagram";
import { GuitarChordDiagram } from "./components/GuitarChordDiagram";
import { liveTuner, LiveTunerReading } from "./audio/liveTuner";
import { midiInput } from "./audio/midiInput";
import type { ApplyRecognizedAudioPayload } from "./components/AudioRecognizeModal";
import {
  APP_VERSION,
  checkForAppUpdate,
  UpdateCheckResult,
} from "./services/updater";

const PracticeReviewModal = React.lazy(() =>
  import("./components/PracticeReviewModal").then((m) => ({ default: m.PracticeReviewModal }))
);
const MidiImportModal = React.lazy(() =>
  import("./components/MidiImportModal").then((m) => ({ default: m.MidiImportModal }))
);
const MetronomeDrumWidget = React.lazy(() =>
  import("./components/MetronomeDrumWidget").then((m) => ({ default: m.MetronomeDrumWidget }))
);
const TunerModal = React.lazy(() =>
  import("./components/TunerModal").then((m) => ({ default: m.TunerModal }))
);
const PracticeTrainerModal = React.lazy(() =>
  import("./components/PracticeTrainerModal").then((m) => ({ default: m.PracticeTrainerModal }))
);
const UpdateModal = React.lazy(() =>
  import("./components/UpdateModal").then((m) => ({ default: m.UpdateModal }))
);
const QuickEntryModal = React.lazy(() =>
  import("./components/QuickEntryModal").then((m) => ({ default: m.QuickEntryModal }))
);
const FingeringChartModal = React.lazy(() =>
  import("./components/QuickEntryModal").then((m) => ({ default: m.FingeringChartModal }))
);
const AudioRecognizeModal = React.lazy(() =>
  import("./components/AudioRecognizeModal").then((m) => ({ default: m.AudioRecognizeModal }))
);
import {
  getDefaultLibraryDir,
  getDefaultSharedLibraryUrl,
  getSavedLibraryDir,
  getSavedSharedLibraryUrl,
  isTauriRuntime,
  LibraryItem,
  listLibraryScoresByPath,
  listLibraryScoresFromHandle,
  listSharedLibraryScores,
  loadLibraryItem,
  pickLibraryFolder,
  saveLibraryDir,
  saveScoreToLibrary,
  saveSharedLibraryUrl,
} from "./library/libraryService";

const STORAGE_KEY = "fnote_autosave_v1";

const KEYBOARD_MIDI_MAP: Record<string, number> = {
  a: 72, // C5
  w: 73, // C#5
  s: 74, // D5
  e: 75, // D#5
  d: 76, // E5
  f: 77, // F5
  t: 78, // F#5
  g: 79, // G5
  y: 80, // G#5
  h: 81, // A5
  u: 82, // A#5
  j: 83, // B5
  k: 84, // C6
  o: 85, // C#6
  l: 86, // D6
};

const ENTRY_DURATIONS: { id: NoteDuration; short: string; label: string; key: string }[] = [
  { id: "whole", short: "1", label: "Whole", key: "1" },
  { id: "half", short: "1/2", label: "Half", key: "2" },
  { id: "quarter", short: "1/4", label: "Quarter", key: "3" },
  { id: "eighth", short: "1/8", label: "Eighth", key: "4" },
  { id: "sixteenth", short: "1/16", label: "16th", key: "5" },
  { id: "thirty-second", short: "1/32", label: "32nd", key: "6" },
];

function loadInitialScore(): ScoreDocument {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ScoreDocument;
      if (parsed && Array.isArray(parsed.measures) && parsed.measures.length > 0) {
        return parsed;
      }
    }
  } catch {
    // fallback to preset
  }
  return PRESET_SONGS[0].create();
}

export default function App() {
  const [score, setScore] = useState<ScoreDocument>(loadInitialScore);
  const [historyPast, setHistoryPast] = useState<ScoreDocument[]>([]);
  const [historyFuture, setHistoryFuture] = useState<ScoreDocument[]>([]);

  const [selection, setSelection] = useState<SelectionState>(() => ({
    measureId: score.measures[0]?.id ?? null,
    noteId: score.measures[0]?.notes[0]?.id ?? null,
    track: "lead",
  }));

  const [entryDuration, setEntryDuration] = useState<NoteDuration>("quarter");
  const [entryDotted, setEntryDotted] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<"note" | "backing" | "score">("note");
  const [externalAudio, setExternalAudio] = useState<ExternalAudioTrackState | null>(null);
  const [uploadedAudioFile, setUploadedAudioFile] = useState<File | null>(null);
  const [autoRecognizeOnAudioUpload, setAutoRecognizeOnAudioUpload] = useState(true);
  const [showAudioRecognizeModal, setShowAudioRecognizeModal] = useState(false);
  const [keepAudioRecognizeMounted, setKeepAudioRecognizeMounted] = useState(false);

  const openAudioRecognizeModal = useCallback(() => {
    setKeepAudioRecognizeMounted(true);
    setShowAudioRecognizeModal(true);
  }, []);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [playingNoteId, setPlayingNoteId] = useState<string | null>(null);
  const [playingBackingNoteId, setPlayingBackingNoteId] = useState<string | null>(null);
  const [showCover, setShowCover] = useState(true);
  const [appMode, setAppMode] = useState<"compose" | "play">("play");
  const [practiceSpeed, setPracticeSpeed] = useState(1.0);
  const [abLoopEnabled, setAbLoopEnabled] = useState(false);
  const [abLoopStart, setAbLoopStart] = useState(1);
  const [abLoopEnd, setAbLoopEnd] = useState(4);
  const [abCountIn, setAbCountIn] = useState(true);
  const [abSpeedRamp, setAbSpeedRamp] = useState(false);
  const abLoopRunRef = useRef(0);
  const lastPlayTapRef = useRef<{ measureId: string; ts: number } | null>(null);
  const [showSpotlightHud, setShowSpotlightHud] = useState(true);
  const [guitarPlayMode, setGuitarPlayMode] = useState(false);
  const [stageDualView, setStageDualView] = useState(false);

  // Let's Play: Record & Review (Practice Coach) state
  const [coachEnabled, setCoachEnabled] = useState(false);
  const [isCoachRecording, setIsCoachRecording] = useState(false);
  const [coachCountdown, setCoachCountdown] = useState<number | null>(null);
  const [coachCountIn, setCoachCountIn] = useState(true);
  const [liveCoachStatus, setLiveCoachStatus] = useState<LiveCoachStatus | null>(null);
  const [coachReport, setCoachReport] = useState<PracticeReviewReport | null>(null);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const coachStartMeasureRef = useRef<number>(0);
  const coachTimersRef = useRef<number[]>([]);

  const [isRecordingGuitar, setIsRecordingGuitar] = useState(false);
  const [recordCountdown, setRecordCountdown] = useState<number | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [recordCountIn, setRecordCountIn] = useState(true);
  const [recordHearGuide, setRecordHearGuide] = useState(true);
  const [lastRecordedTake, setLastRecordedTake] = useState<RecordedTake | null>(null);
  const countInTimersRef = useRef<number[]>([]);

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1200
  );
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 960 : false
  );
  const [isPhoneViewport, setIsPhoneViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 768 : false
  );
  const [showLibrary, setShowLibrary] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth > 960 : true
  );
  const [practiceStore, setPracticeStore] = useState<PracticeStoreData>(() => loadPracticeStore());
  const updatePracticeStore = useCallback(
    (updater: (prev: PracticeStoreData) => PracticeStoreData) => {
      setPracticeStore((prev) => {
        const next = updater(prev);
        savePracticeStore(next);
        return next;
      });
    },
    []
  );
  const [showMobileInspector, setShowMobileInspector] = useState(false);
  const [inspectorClosing, setInspectorClosing] = useState(false);
  const [libraryClosing, setLibraryClosing] = useState(false);
  const [inspectorDrag, setInspectorDrag] = useState<{ x: number; y: number; dragging: boolean }>({
    x: 0,
    y: 0,
    dragging: false,
  });
  const [libraryDrag, setLibraryDrag] = useState<{ x: number; dragging: boolean }>({
    x: 0,
    dragging: false,
  });
  const inspectorExitRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const libraryExitXRef = useRef<number>(0);
  const inspectorCloseTimerRef = useRef<number | null>(null);
  const libraryCloseTimerRef = useRef<number | null>(null);
  const inspectorTouchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    mode: null | "vertical" | "horizontal" | "ignore";
    fromHandle: boolean;
    canPullDown: boolean;
  } | null>(null);
  const libraryTouchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    mode: null | "horizontal" | "ignore";
  } | null>(null);
  const edgeSwipeRef = useRef<{ startX: number; startY: number } | null>(null);

  const openMobileInspector = useCallback(() => {
    if (inspectorCloseTimerRef.current !== null) {
      window.clearTimeout(inspectorCloseTimerRef.current);
      inspectorCloseTimerRef.current = null;
    }
    setInspectorClosing(false);
    setInspectorDrag({ x: 0, y: 0, dragging: false });
    inspectorExitRef.current = { x: 0, y: 0 };
    setShowLibrary(false);
    setShowMobileInspector(true);
  }, []);

  const closeMobileInspector = useCallback((exitOffset?: { x: number; y: number }) => {
    if (!isMobileViewport) {
      setShowMobileInspector(false);
      return;
    }
    if (inspectorCloseTimerRef.current !== null) return;
    inspectorExitRef.current = exitOffset ?? { x: 0, y: 0 };
    setInspectorDrag({ x: 0, y: 0, dragging: false });
    setInspectorClosing(true);
    inspectorCloseTimerRef.current = window.setTimeout(() => {
      inspectorCloseTimerRef.current = null;
      setShowMobileInspector(false);
      setInspectorClosing(false);
      inspectorExitRef.current = { x: 0, y: 0 };
    }, 190);
  }, [isMobileViewport]);

  const closeMobileLibrary = useCallback((exitX?: number) => {
    if (libraryCloseTimerRef.current !== null) return;
    libraryExitXRef.current = exitX ?? 0;
    setLibraryDrag({ x: 0, dragging: false });
    setLibraryClosing(true);
    libraryCloseTimerRef.current = window.setTimeout(() => {
      libraryCloseTimerRef.current = null;
      setShowLibrary(false);
      setLibraryClosing(false);
      libraryExitXRef.current = 0;
    }, 185);
  }, []);

  const handleInspectorTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (!isMobileViewport || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, select, textarea, [data-no-swipe]")) {
      inspectorTouchRef.current = null;
      return;
    }
    const t = e.touches[0];
    const fromHandle = Boolean(target?.closest(".mobile-drawer-bar"));
    const bodyEl = e.currentTarget.querySelector(".inspector-body") as HTMLElement | null;
    const canPullDown = fromHandle || !bodyEl || bodyEl.scrollTop <= 2;
    inspectorTouchRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      mode: null,
      fromHandle,
      canPullDown,
    };
  }, [isMobileViewport]);

  const handleInspectorTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const st = inspectorTouchRef.current;
    if (!st || !isMobileViewport || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (!st.mode) {
      if (Math.max(absX, absY) < 8) return;
      if (isPhoneViewport) {
        if (dy > 0 && dy > absX * 1.15 && st.canPullDown) {
          st.mode = "vertical";
        } else if (absX > absY * 1.35) {
          st.mode = "horizontal";
        } else {
          st.mode = "ignore";
        }
      } else {
        if (dx > 0 && dx > absY * 1.2) {
          st.mode = "horizontal";
        } else {
          st.mode = "ignore";
        }
      }
    }

    if (st.mode === "ignore") return;

    if (isPhoneViewport && st.mode === "vertical") {
      setInspectorDrag({ x: 0, y: Math.max(0, dy), dragging: true });
    } else if (!isPhoneViewport && st.mode === "horizontal") {
      setInspectorDrag({ x: Math.max(0, dx), y: 0, dragging: true });
    }
  }, [isMobileViewport, isPhoneViewport]);

  const handleInspectorTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const st = inspectorTouchRef.current;
    inspectorTouchRef.current = null;
    if (!st || !isMobileViewport) return;

    const changed = e.changedTouches[0];
    const dx = changed ? changed.clientX - st.startX : 0;
    const dy = changed ? changed.clientY - st.startY : 0;
    const dt = Math.max(1, Date.now() - st.startTime);

    if (isPhoneViewport) {
      if (st.mode === "vertical") {
        const velY = dy / dt;
        if (dy > 85 || (dy > 28 && velY > 0.45)) {
          closeMobileInspector({ x: 0, y: Math.max(0, dy) });
        } else {
          setInspectorDrag({ x: 0, y: 0, dragging: false });
        }
        return;
      }
      if (st.mode === "horizontal" && Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        const tabs: Array<"note" | "backing" | "score"> = ["note", "backing", "score"];
        setInspectorTab((curr) => {
          const idx = tabs.indexOf(curr);
          if (dx < 0) return tabs[Math.min(tabs.length - 1, idx + 1)];
          return tabs[Math.max(0, idx - 1)];
        });
      }
      setInspectorDrag({ x: 0, y: 0, dragging: false });
      return;
    }

    // Tablet right-side drawer swipe right to dismiss
    if (st.mode === "horizontal") {
      const velX = dx / dt;
      if (dx > 85 || (dx > 28 && velX > 0.45)) {
        closeMobileInspector({ x: Math.max(0, dx), y: 0 });
      } else {
        setInspectorDrag({ x: 0, y: 0, dragging: false });
      }
    }
  }, [closeMobileInspector, isMobileViewport, isPhoneViewport]);

  const handleLibraryTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (!isMobileViewport || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, select, textarea, [data-no-swipe]")) {
      libraryTouchRef.current = null;
      return;
    }
    const t = e.touches[0];
    libraryTouchRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      mode: null,
    };
  }, [isMobileViewport]);

  const handleLibraryTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const st = libraryTouchRef.current;
    if (!st || !isMobileViewport || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;
    if (!st.mode) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      st.mode = dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.2 ? "horizontal" : "ignore";
    }
    if (st.mode === "horizontal") {
      setLibraryDrag({ x: Math.min(0, dx), dragging: true });
    }
  }, [isMobileViewport]);

  const handleLibraryTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const st = libraryTouchRef.current;
    libraryTouchRef.current = null;
    if (!st || !isMobileViewport) return;
    const changed = e.changedTouches[0];
    const dx = changed ? changed.clientX - st.startX : 0;
    const dt = Math.max(1, Date.now() - st.startTime);
    if (st.mode === "horizontal") {
      const velX = Math.abs(dx) / dt;
      if (dx < -75 || (dx < -28 && velX > 0.45)) {
        closeMobileLibrary(Math.min(0, dx));
      } else {
        setLibraryDrag({ x: 0, dragging: false });
      }
    }
  }, [closeMobileLibrary, isMobileViewport]);

  const handleWorkspaceTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (!isMobileViewport || showLibrary || showMobileInspector || e.touches.length !== 1) {
      edgeSwipeRef.current = null;
      return;
    }
    const t = e.touches[0];
    edgeSwipeRef.current = t.clientX <= 24 ? { startX: t.clientX, startY: t.clientY } : null;
  }, [isMobileViewport, showLibrary, showMobileInspector]);

  const handleWorkspaceTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const st = edgeSwipeRef.current;
    edgeSwipeRef.current = null;
    if (!st || !isMobileViewport || e.changedTouches.length === 0) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;
    if (dx > 56 && dx > Math.abs(dy) * 1.5) {
      if (libraryCloseTimerRef.current !== null) {
        window.clearTimeout(libraryCloseTimerRef.current);
        libraryCloseTimerRef.current = null;
      }
      setLibraryClosing(false);
      setLibraryDrag({ x: 0, dragging: false });
      setShowLibrary(true);
    }
  }, [isMobileViewport]);

  useEffect(() => {
    return () => {
      if (inspectorCloseTimerRef.current !== null) window.clearTimeout(inspectorCloseTimerRef.current);
      if (libraryCloseTimerRef.current !== null) window.clearTimeout(libraryCloseTimerRef.current);
    };
  }, []);
  const [showMobileMoreMenu, setShowMobileMoreMenu] = useState(false);
  const [showMobilePitchPad, setShowMobilePitchPad] = useState(true);
  const [insertMode, setInsertMode] = useState<"after" | "before">("after");
  const [librarySource, setLibrarySource] = useState<LibrarySourceTab>("shared");
  const [libraryDir, setLibraryDir] = useState<string>("");
  const [libraryHandle, setLibraryHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [sharedServerUrl, setSharedServerUrl] = useState<string>(() => getSavedSharedLibraryUrl());
  const [sharedItems, setSharedItems] = useState<LibraryItem[]>([]);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [activeLibraryPath, setActiveLibraryPath] = useState<string | null>(null);

  const [metronomeOn, setMetronomeOn] = useState(false);
  const [loopOn, setLoopOn] = useState(false);
  const [followPlayback, setFollowPlayback] = useState(true);

  const [zoom, setZoom] = useState(1.0);
  const [showQuickModal, setShowQuickModal] = useState(false);
  const [showChartModal, setShowChartModal] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [showTunerModal, setShowTunerModal] = useState(false);
  const [showTrainerModal, setShowTrainerModal] = useState(false);
  const [trainerPrescription, setTrainerPrescription] = useState<DrillPrescription | null>(null);
  const [prevTakeScore, setPrevTakeScore] = useState<{ scoreTitle: string; score: number } | null>(null);
  const [showRhythmWidget, setShowRhythmWidget] = useState(false);
  const [rhythmSyncedMetro, setRhythmSyncedMetro] = useState(false);
  const [showMidiModal, setShowMidiModal] = useState(false);
  const [midiInputActive, setMidiInputActive] = useState(false);
  const [midiDevices, setMidiDevices] = useState<string[]>([]);
  const midiCtxRef = useRef<{
    appMode: "compose" | "play";
    showCover: boolean;
    isPlaying: boolean;
    insertEvent: (ev: { midi: number | null; isRest: boolean }) => void;
    handlePreviewMidi: (midi: number) => void;
  }>({
    appMode: "play",
    showCover: true,
    isPlaying: false,
    insertEvent: () => {},
    handlePreviewMidi: () => {},
  });
  const [waitModeActive, setWaitModeActive] = useState(false);
  const [waitQueueIdx, setWaitQueueIdx] = useState(0);
  const [waitReading, setWaitReading] = useState<LiveTunerReading | null>(null);
  const waitHoldSinceRef = useRef<number | null>(null);
  const [stageDark, setStageDark] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("fnote.stageDark") === "1";
    } catch {
      return false;
    }
  });
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const sheetSvgRef = useRef<SVGSVGElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const handleCheckUpdates = useCallback(async (openModal = true) => {
    if (openModal) setShowUpdateModal(true);
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const res = await checkForAppUpdate();
      setUpdateResult(res);
      if (!openModal && res.hasUpdate) {
        showToast(`FNote v${res.latestVersion} is available!`);
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : "Could not check for updates");
    } finally {
      setCheckingUpdate(false);
    }
  }, [showToast]);

  // Sync Dark / Stage Mode theme attribute + localStorage
  useEffect(() => {
    document.documentElement.dataset.theme = stageDark ? "stage-dark" : "parchment";
    try {
      window.localStorage.setItem("fnote.stageDark", stageDark ? "1" : "0");
    } catch {
      // ignore storage failures
    }
  }, [stageDark]);

  // Quiet background update check on startup in Desktop/Android app
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const tid = window.setTimeout(() => {
      void handleCheckUpdates(false);
    }, 2500);
    return () => window.clearTimeout(tid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track viewport width for mobile/tablet drawer ergonomics
  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const narrow = w <= 960;
      const phone = w <= 768;
      setViewportWidth(w);
      setIsMobileViewport(narrow);
      setIsPhoneViewport(phone);
      if (!narrow) setShowMobileInspector(false);
      if (!phone) setShowMobileMoreMenu(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Auto-save to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(score));
    } catch {
      // ignore storage quota errors
    }
  }, [score]);

  // Cleanup audio & recorder on unmount
  useEffect(() => {
    return () => {
      synth.stop();
      guitarRecorder.cancel();
      practiceCoach.cancel();
      for (const id of countInTimersRef.current) window.clearTimeout(id);
      for (const id of coachTimersRef.current) window.clearTimeout(id);
    };
  }, []);

  const refreshLibrary = useCallback(
    async (override?: { kind: "path"; dir: string } | { kind: "handle"; handle: FileSystemDirectoryHandle }) => {
      setLibraryLoading(true);
      try {
        if (override?.kind === "handle" || (!override && libraryHandle)) {
          const handle = override?.kind === "handle" ? override.handle : libraryHandle!;
          const res = await listLibraryScoresFromHandle(handle);
          setLibraryDir(res.dir);
          setLibraryItems(res.items);
        } else {
          const targetDir =
            override?.kind === "path"
              ? override.dir
              : libraryDir || getSavedLibraryDir() || (await getDefaultLibraryDir());
          const res = await listLibraryScoresByPath(targetDir);
          setLibraryDir(res.dir);
          setLibraryItems(res.items);
        }
      } catch (err) {
        showToast(`Library error: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setLibraryLoading(false);
      }
    },
    [libraryDir, libraryHandle, showToast]
  );

  const refreshSharedLibrary = useCallback(
    async (overrideUrl?: string) => {
      const targetUrl = overrideUrl !== undefined ? overrideUrl : sharedServerUrl;
      setSharedLoading(true);
      setSharedError(null);
      try {
        const res = await listSharedLibraryScores(targetUrl);
        setSharedItems(res.items);
        return res.items;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setSharedError(msg);
        return [];
      } finally {
        setSharedLoading(false);
      }
    },
    [sharedServerUrl]
  );

  const availableBarsPerRow = useMemo(() => {
    const maxAllowed = getMaxBarsPerRow(score, viewportWidth);
    const opts: number[] = [];
    for (let k = 1; k <= maxAllowed; k++) opts.push(k);
    return opts;
  }, [score, viewportWidth]);

  const effectiveBarsPerRow = Math.max(
    1,
    Math.min(score.measuresPerRow || 4, availableBarsPerRow[availableBarsPerRow.length - 1] ?? 1)
  );

  // Load default local library folder & shared library on startup (+ handle ?sheet=<id> deep links)
  useEffect(() => {
    void (async () => {
      const saved = getSavedLibraryDir();
      const initialDir = saved || (await getDefaultLibraryDir());
      void refreshLibrary({ kind: "path", dir: initialDir });

      const shared = await refreshSharedLibrary();
      const params = new URLSearchParams(window.location.search);
      const sheetId = params.get("sheet");
      if (sheetId) {
        const match = shared.find((it) => it.remoteId === sheetId || it.fileName === sheetId);
        if (match) {
          setShowCover(false);
          setAppMode("play");
          void (async () => {
            try {
              const loaded = await loadLibraryItem(match, score);
              setScore(loaded);
              setActiveLibraryPath(match.filePath);
              setSelection({
                measureId: loaded.measures[0]?.id ?? null,
                noteId: loaded.measures[0]?.notes[0]?.id ?? null,
                track: "lead",
              });
              showToast(`Loaded "${loaded.title}" from Shared Library`);
            } catch {
              // ignore deep link error
            }
          })();
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSetSharedServerUrl = useCallback(
    async (nextUrl: string) => {
      const clean = nextUrl.trim().replace(/\/+$/, "");
      setSharedServerUrl(clean);
      saveSharedLibraryUrl(clean);
      const loaded = await refreshSharedLibrary(clean);
      showToast(
        loaded.length > 0
          ? `Connected to Shared Library (${loaded.length} sheets)`
          : "Updated Shared Library server URL"
      );
    },
    [refreshSharedLibrary, showToast]
  );

  const handleResetSharedServerUrl = useCallback(async () => {
    const defUrl = getDefaultSharedLibraryUrl();
    setSharedServerUrl(defUrl);
    saveSharedLibraryUrl(null);
    await refreshSharedLibrary(defUrl);
    showToast("Reset Shared Library server to default");
  }, [refreshSharedLibrary, showToast]);

  const handleChooseLibraryFolder = useCallback(async () => {
    const picked = await pickLibraryFolder();
    if (!picked) {
      showToast("Folder picker cancelled (or use 'Path' to enter any folder path)");
      return;
    }
    if (picked.kind === "handle") {
      setLibraryHandle(picked.handle);
      await refreshLibrary({ kind: "handle", handle: picked.handle });
      showToast(`Opened folder "${picked.handle.name}"`);
    } else {
      setLibraryHandle(null);
      saveLibraryDir(picked.dir);
      await refreshLibrary({ kind: "path", dir: picked.dir });
      showToast(`Library folder set to ${picked.dir}`);
    }
  }, [refreshLibrary, showToast]);

  const handleSetLibraryPath = useCallback(
    async (dir: string) => {
      setLibraryHandle(null);
      saveLibraryDir(dir);
      await refreshLibrary({ kind: "path", dir });
      showToast(`Library folder set to ${dir}`);
    },
    [refreshLibrary, showToast]
  );

  const handleResetDefaultLibraryFolder = useCallback(async () => {
    setLibraryHandle(null);
    saveLibraryDir(null);
    const defDir = await getDefaultLibraryDir();
    await refreshLibrary({ kind: "path", dir: defDir });
    showToast("Reset to default scores folder");
  }, [refreshLibrary, showToast]);

  const commitScore = useCallback((updater: (prev: ScoreDocument) => ScoreDocument) => {
    setScore((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      setHistoryPast((past) => [...past.slice(-39), prev]);
      setHistoryFuture([]);
      return next;
    });
  }, []);

  const handleOpenLibraryItem = useCallback(
    async (item: LibraryItem) => {
      try {
        const loaded = await loadLibraryItem(item, score);
        synth.stop();
        setIsPlaying(false);
        setIsPaused(false);
        setPlayingNoteId(null);
        setPlayingBackingNoteId(null);
        commitScore(() => loaded);
        setActiveLibraryPath(item.filePath);
        setSelection({
          measureId: loaded.measures[0]?.id ?? null,
          noteId: loaded.measures[0]?.notes[0]?.id ?? null,
          track: "lead",
        });
        if (window.innerWidth <= 960) {
          setShowLibrary(false);
        }
        showToast(`Loaded "${loaded.title}"`);
      } catch (err) {
        showToast(`Could not load sheet: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [commitScore, score, showToast]
  );

  const handleSaveCurrentToLibrary = useCallback(async () => {
    try {
      const target = libraryHandle
        ? ({ kind: "handle", handle: libraryHandle } as const)
        : ({ kind: "path", dir: libraryDir || (await getDefaultLibraryDir()) } as const);
      const savedName = await saveScoreToLibrary(score, target);
      await refreshLibrary(target);
      showToast(`Saved "${savedName}" to Library`);
    } catch (err) {
      showToast(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [libraryDir, libraryHandle, refreshLibrary, score, showToast]);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setScore((curr) => {
        setHistoryFuture((fut) => [curr, ...fut.slice(0, 39)]);
        return previous;
      });
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0];
      setScore((curr) => {
        setHistoryPast((past) => [...past.slice(-39), curr]);
        return next;
      });
      return fut.slice(1);
    });
  }, []);

  const selectedMeasure = useMemo(
    () => score.measures.find((m) => m.id === selection.measureId) ?? score.measures[0] ?? null,
    [score.measures, selection.measureId]
  );

  const selectedNote = useMemo(() => {
    if (!selectedMeasure || !selection.noteId) return null;
    const list =
      selection.track === "backing"
        ? selectedMeasure.backingNotes ?? []
        : selectedMeasure.notes;
    return list.find((n) => n.id === selection.noteId) ?? null;
  }, [selectedMeasure, selection.noteId, selection.track]);

  const handlePreviewMidi = useCallback(
    (midi: number, voiceSource: "lead" | "cue" | "track2" = "lead") => {
      const mode = score.notationMode ?? "transposing";
      if (voiceSource === "cue") {
        const cueInst = score.backing?.instrument ?? DEFAULT_BACKING_CONFIG.instrument;
        const sounding = getSoundingMidi(midi, score.instrument, score.instrumentKey, mode);
        synth.playBackingNote(sounding, cueInst, 0.65, 0, 0.22);
      } else if (voiceSource === "track2") {
        const track2Voice =
          score.backingTrackVoice ??
          score.backing?.instrument ??
          DEFAULT_BACKING_CONFIG.instrument;
        if (
          track2Voice === "ocarina-12" ||
          track2Voice === "tin-whistle" ||
          track2Voice === "recorder" ||
          track2Voice === "sao-truc-6" ||
          track2Voice === "kalimba-17" ||
          track2Voice === "hulusi"
        ) {
          synth.playNote(midi, track2Voice, score.instrumentKey, 0.42, 0, 0.25, mode);
        } else {
          const sounding = getSoundingMidi(midi, score.instrument, score.instrumentKey, mode);
          synth.playBackingNote(sounding, track2Voice, 0.65, 0, 0.22);
        }
      } else {
        synth.playNote(midi, score.instrument, score.instrumentKey, 0.42, 0, 0.28, mode);
      }
    },
    [
      score.backing?.instrument,
      score.backingTrackVoice,
      score.instrument,
      score.instrumentKey,
      score.notationMode,
    ]
  );

  const handleMoveCuesToTrack2 = useCallback(() => {
    let movedCount = 0;
    commitScore((prev) => ({
      ...prev,
      showBackingTrack: true,
      measures: prev.measures.map((m) => {
        if (!m.isBackingOnly || m.notes.length === 0) return m;
        movedCount++;
        return {
          ...m,
          isBackingOnly: false,
          backingNotes: m.notes.map((ev) => ({ ...ev, isCue: false })),
          notes: [{ id: createId(), midi: null, isRest: true, duration: "whole" }],
        };
      }),
    }));
    showToast(
      movedCount > 0
        ? `Moved ${movedCount} cue bar(s) to Track 2!`
        : "No Backing-Only Cue bars found to move"
    );
  }, [commitScore, showToast]);

  const handleClearTrack2 = useCallback(() => {
    commitScore((prev) => ({
      ...prev,
      measures: prev.measures.map((m) => ({ ...m, backingNotes: [] })),
    }));
    if (selection.track === "backing") {
      setSelection((prev) => ({ ...prev, noteId: null }));
    }
    showToast("Cleared all Track 2 notes");
  }, [commitScore, selection.track, showToast]);

  const handleUpdateBacking = useCallback(
    (patch: Partial<BackingConfig>) => {
      if (patch.instrument) {
        synth.previewBackingVoice(patch.instrument);
      }
      commitScore((prev) => ({
        ...prev,
        backing: {
          ...DEFAULT_BACKING_CONFIG,
          ...(prev.backing ?? {}),
          ...patch,
        },
      }));
    },
    [commitScore]
  );

  const attachExternalAudioFile = useCallback(
    (
      file: File,
      offsetSec: number = 0,
      silent: boolean = false,
      extra?: {
        mixMode?: ExternalAudioMixMode;
        detectedBpm?: number;
        detectedKeyLabel?: string;
      }
    ) => {
      const url = URL.createObjectURL(file);
      const probe = new Audio(url);
      probe.onloadedmetadata = () => {
        setExternalAudio((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return {
            name: file.name,
            url,
            durationSec: Number.isFinite(probe.duration) ? probe.duration : 0,
            volume: 0.72,
            offsetSec,
            muted: false,
            mixMode: extra?.mixMode ?? prev?.mixMode ?? "original",
            detectedBpm: extra?.detectedBpm,
            detectedKeyLabel: extra?.detectedKeyLabel,
          };
        });
        if (!silent) {
          showToast(`Loaded audio "${file.name}"`);
        }
      };
      probe.onerror = () => {
        URL.revokeObjectURL(url);
        showToast("Could not decode audio file");
      };
    },
    [showToast]
  );

  const handleLoadAudioFile = useCallback(
    (file: File) => {
      setUploadedAudioFile(file);
      attachExternalAudioFile(file, 0, autoRecognizeOnAudioUpload);
      if (autoRecognizeOnAudioUpload) {
        synth.stop();
        setIsPlaying(false);
        setIsPaused(false);
        openAudioRecognizeModal();
      }
    },
    [attachExternalAudioFile, autoRecognizeOnAudioUpload, openAudioRecognizeModal]
  );

  const handleApplyRecognizedAudio = useCallback(
    (payload: ApplyRecognizedAudioPayload) => {
      const {
        result,
        mode,
        attachAudio,
        attachMixMode,
        firstBeatSec,
        detectedBpm,
        detectedKeyLabel,
        file,
      } = payload;
      synth.stop();
      setIsPlaying(false);
      setIsPaused(false);
      setPlayingNoteId(null);
      setPlayingBackingNoteId(null);

      if (mode === "full") {
        commitScore(() => result.score);
        setActiveLibraryPath(null);
        setSelection({
          measureId: result.score.measures[0]?.id ?? null,
          noteId: result.score.measures[0]?.notes[0]?.id ?? null,
          track: "lead",
        });
        showToast(
          `Recognized ${result.totalLeadNotes} lead notes & ${result.uniqueChords.length} backing chords across ${result.totalBars} bars`
        );
      } else {
        commitScore((prev) => {
          const recMeasures = result.score.measures;
          const totalLen = Math.max(prev.measures.length, recMeasures.length);
          const mergedMeasures: Measure[] = [];
          for (let i = 0; i < totalLen; i++) {
            const existing = prev.measures[i];
            const rec = recMeasures[i];
            if (existing && rec) {
              mergedMeasures.push({
                ...existing,
                chord: rec.chord ?? existing.chord,
                backingNotes: rec.backingNotes?.length
                  ? rec.backingNotes
                  : existing.backingNotes,
              });
            } else if (existing) {
              mergedMeasures.push(existing);
            } else if (rec) {
              mergedMeasures.push({
                ...rec,
                notes: [
                  {
                    id: createId(),
                    midi: null,
                    isRest: true,
                    duration: "whole",
                  },
                ],
                isBackingOnly: true,
              });
            }
          }
          return {
            ...prev,
            tempo: result.score.tempo,
            showChords: true,
            showBackingTrack:
              result.totalBackingNotes > 0 ? true : prev.showBackingTrack,
            hideBackingOnSheet: false,
            track2Clef: result.totalBackingNotes > 0 ? "bass" : prev.track2Clef,
            backingTrackVoice:
              result.score.backingTrackVoice ?? prev.backingTrackVoice,
            backing: {
              ...DEFAULT_BACKING_CONFIG,
              ...(prev.backing ?? {}),
              ...(result.score.backing ?? {}),
            },
            measures: mergedMeasures,
          };
        });
        showToast(
          `Applied ${result.uniqueChords.length} recognized backing chords & Track 2 accompaniment`
        );
      }

      if (attachAudio) {
        setUploadedAudioFile(file);
        attachExternalAudioFile(file, firstBeatSec, true, {
          mixMode: attachMixMode,
          detectedBpm,
          detectedKeyLabel,
        });
      }
      setShowAudioRecognizeModal(false);
    },
    [attachExternalAudioFile, commitScore, showToast]
  );

  const handleUpdateExternalAudio = useCallback(
    (patch: Partial<ExternalAudioTrackState>) => {
      setExternalAudio((prev) => {
        if (!prev) return prev;
        const next = { ...prev, ...patch };
        synth.updateExternalAudioLive(next);
        return next;
      });
    },
    []
  );

  const handleRemoveExternalAudio = useCallback(() => {
    setExternalAudio((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
    setUploadedAudioFile(null);
    setLastRecordedTake(null);
    if (!showAudioRecognizeModal) setKeepAudioRecognizeMounted(false);
    showToast("Removed external audio track");
  }, [showAudioRecognizeModal, showToast]);

  const handleDownloadRecording = useCallback(() => {
    if (!lastRecordedTake) return;
    const a = document.createElement("a");
    a.href = lastRecordedTake.url;
    a.download = lastRecordedTake.fileName;
    a.click();
    showToast(`Downloaded ${lastRecordedTake.fileName}`);
  }, [lastRecordedTake, showToast]);

  const handleToggleRecordGuitar = useCallback(async () => {
    // Cancel countdown if currently counting in
    if (recordCountdown !== null) {
      for (const id of countInTimersRef.current) window.clearTimeout(id);
      countInTimersRef.current = [];
      setRecordCountdown(null);
      guitarRecorder.cancel();
      showToast("Recording cancelled");
      return;
    }

    // Stop active recording & attach as score's backing track!
    if (isRecordingGuitar) {
      synth.stop();
      setIsPlaying(false);
      setIsPaused(false);
      setPlayingNoteId(null);
      setPlayingBackingNoteId(null);
      setIsRecordingGuitar(false);
      setMicLevel(0);

      const take = await guitarRecorder.stopRecording(score.title);
      if (take) {
        setLastRecordedTake(take);
        setExternalAudio((prev) => {
          if (prev?.url && prev.url !== take.url) URL.revokeObjectURL(prev.url);
          return {
            name: `Live Guitar (${take.fileName})`,
            url: take.url,
            durationSec: take.durationSec,
            volume: 0.88,
            offsetSec: 0,
            muted: false,
          };
        });
        // Mute synthesized backing chords so your real recorded guitar shines!
        handleUpdateBacking({ muteBacking: true });
        showToast(
          `Guitar take recorded (${take.durationSec.toFixed(1)}s) & attached as backing track!`
        );
      } else {
        showToast("No audio captured from microphone");
      }
      return;
    }

    // Start new guitar recording session
    try {
      synth.stop();
      setIsPlaying(false);
      setIsPaused(false);
      await guitarRecorder.requestMicrophone();
    } catch (err) {
      showToast(
        `Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }

    const beginRoll = () => {
      setRecordCountdown(null);
      setIsRecordingGuitar(true);
      guitarRecorder.startRecording((lvl) => setMicLevel(lvl));

      // Play sheet visually (Follow Mode) with metronome + optional ocarina guide, muting synth chords
      const effectiveBpm =
        appMode === "play" && practiceSpeed !== 1
          ? Math.max(30, Math.min(260, Math.round(score.tempo * practiceSpeed)))
          : score.tempo;
      const guideScore: ScoreDocument = {
        ...score,
        tempo: effectiveBpm,
        backing: {
          ...DEFAULT_BACKING_CONFIG,
          ...(score.backing ?? {}),
          muteBacking: true,
          muteLead: !recordHearGuide,
          leadVolume: recordHearGuide ? 0.55 : 0,
        },
      };
      setIsPlaying(true);
      synth.playScore(guideScore, {
        startMeasureIndex: 0,
        metronome: true,
        loop: false,
        externalAudio: null,
        onNoteChange: (noteId, track) => {
          if (track === "backing") setPlayingBackingNoteId(noteId);
          else setPlayingNoteId(noteId);
        },
        onComplete: () => {
          setIsPlaying(false);
          setPlayingNoteId(null);
          setPlayingBackingNoteId(null);
        },
      });
    };

    if (!recordCountIn) {
      beginRoll();
      return;
    }

    // 4-beat count-in using active tempo
    const bpm =
      appMode === "play" && practiceSpeed !== 1
        ? Math.max(30, Math.min(260, Math.round(score.tempo * practiceSpeed)))
        : score.tempo;
    const beatMs = Math.round((60 / bpm) * 1000);
    const totalCount = score.timeSignature.beats || 4;
    countInTimersRef.current = [];

    for (let i = 0; i < totalCount; i++) {
      const tid = window.setTimeout(() => {
        setRecordCountdown(totalCount - i);
        synth.playClick(i === 0);
      }, i * beatMs);
      countInTimersRef.current.push(tid);
    }
    const startTid = window.setTimeout(() => {
      countInTimersRef.current = [];
      beginRoll();
    }, totalCount * beatMs);
    countInTimersRef.current.push(startTid);
  }, [
    appMode,
    handleUpdateBacking,
    isRecordingGuitar,
    practiceSpeed,
    recordCountIn,
    recordCountdown,
    recordHearGuide,
    score,
    showToast,
  ]);

  /**
   * Insert a note or rest into a target measure (auto-spilling into next/new measure if full).
   */
  const insertEvent = useCallback(
    (
      payload: { midi: number | null; isRest: boolean },
      explicitMeasureId?: string,
      explicitTrack?: "lead" | "backing",
      explicitInsertIndex?: number
    ) => {
      const targetTrack = explicitTrack ?? selection.track;
      const newNote: NoteEvent = {
        id: createId(),
        midi: payload.midi,
        isRest: payload.isRest,
        duration: entryDuration,
        dotted: entryDotted || undefined,
      };
      const newBeats = getEventBeats(newNote);

      let placedMeasureId = explicitMeasureId ?? selection.measureId ?? score.measures[0]?.id;

      commitScore((prev) => {
        const measures = prev.measures.map((m) => ({
          ...m,
          notes: [...m.notes],
          backingNotes: [...(m.backingNotes ?? [])],
        }));
        let targetIdx = measures.findIndex((m) => m.id === placedMeasureId);
        if (targetIdx < 0) targetIdx = measures.length - 1;

        const getList = (m: Measure) =>
          targetTrack === "backing" ? m.backingNotes! : m.notes;

        const targetMeasure = measures[targetIdx];
        const capacity = getMeasureCapacityBeats(
          targetMeasure.timeSignature ?? prev.timeSignature
        );
        const targetList = getList(targetMeasure);
        const usedBeats = targetList.reduce((sum, n) => sum + getEventBeats(n), 0);

        const selIdxInTarget =
          selection.noteId &&
          targetMeasure.id === selection.measureId &&
          selection.track === targetTrack
            ? targetList.findIndex((n) => n.id === selection.noteId)
            : -1;

        // Inserting between existing notes (direct staff click, Before mode, or mid-bar selection)
        // stays inside the exact target bar instead of jumping to the next measure!
        const isInsertingInPlace =
          explicitInsertIndex !== undefined ||
          (selIdxInTarget >= 0 &&
            (insertMode === "before" || selIdxInTarget < targetList.length - 1));

        if (
          !explicitMeasureId &&
          !isInsertingInPlace &&
          targetList.length > 0 &&
          usedBeats + newBeats > capacity + 0.01
        ) {
          if (targetIdx + 1 < measures.length) {
            targetIdx = targetIdx + 1;
          } else {
            measures.push({ id: createId(), notes: [], backingNotes: [] });
            targetIdx = measures.length - 1;
          }
        }

        const dest = measures[targetIdx];
        const destList = getList(dest);
        if (explicitInsertIndex !== undefined) {
          const clampedIdx = Math.max(0, Math.min(destList.length, explicitInsertIndex));
          destList.splice(clampedIdx, 0, newNote);
        } else if (
          !explicitMeasureId &&
          selection.noteId &&
          dest.id === selection.measureId &&
          selection.track === targetTrack
        ) {
          const selIdx = destList.findIndex((n) => n.id === selection.noteId);
          if (selIdx >= 0) {
            const spliceAt = insertMode === "before" ? selIdx : selIdx + 1;
            destList.splice(spliceAt, 0, newNote);
          } else {
            destList.push(newNote);
          }
        } else {
          destList.push(newNote);
        }

        placedMeasureId = dest.id;
        return { ...prev, measures };
      });

      setSelection({ measureId: placedMeasureId, noteId: newNote.id, track: targetTrack });
    },
    [
      commitScore,
      entryDuration,
      entryDotted,
      insertMode,
      score.measures,
      selection.measureId,
      selection.noteId,
      selection.track,
    ]
  );

  const handleStaffClickInsert = useCallback(
    (
      measureId: string,
      midi: number,
      track: "lead" | "backing",
      insertIndex?: number
    ) => {
      handlePreviewMidi(midi, track === "backing" ? "track2" : "lead");
      insertEvent({ midi, isRest: false }, measureId, track, insertIndex);
    },
    [handlePreviewMidi, insertEvent]
  );

  const handleUpdateScore = useCallback(
    (patch: Partial<ScoreDocument>) => {
      commitScore((prev) => ({ ...prev, ...patch }));
    },
    [commitScore]
  );

  const handleInstrumentChange = useCallback(
    (nextInst: InstrumentType) => {
      const def = INSTRUMENTS[nextInst];
      const nextKey: InstrumentKey = def.availableKeys.includes(score.instrumentKey)
        ? score.instrumentKey
        : def.defaultKey;
      synth.previewLeadVoice(nextInst, nextKey, score.notationMode ?? "transposing");
      commitScore((prev) => ({ ...prev, instrument: nextInst, instrumentKey: nextKey }));
    },
    [commitScore, score.instrumentKey, score.notationMode]
  );

  const handleUpdateNote = useCallback(
    (measureId: string, noteId: string, patch: Partial<NoteEvent>) => {
      commitScore((prev) => ({
        ...prev,
        measures: prev.measures.map((m) => {
          if (m.id !== measureId) return m;
          if (selection.track === "backing") {
            return {
              ...m,
              backingNotes: (m.backingNotes ?? []).map((n) =>
                n.id === noteId ? { ...n, ...patch } : n
              ),
            };
          }
          return {
            ...m,
            notes: m.notes.map((n) => (n.id === noteId ? { ...n, ...patch } : n)),
          };
        }),
      }));
    },
    [commitScore, selection.track]
  );

  const handleDeleteNote = useCallback(
    (measureId: string, noteId: string) => {
      let nextSelectedNoteId: string | null = null;
      commitScore((prev) => ({
        ...prev,
        measures: prev.measures.map((m) => {
          if (m.id !== measureId) return m;
          if (selection.track === "backing") {
            const list = m.backingNotes ?? [];
            const idx = list.findIndex((n) => n.id === noteId);
            const filtered = list.filter((n) => n.id !== noteId);
            if (filtered.length > 0) {
              nextSelectedNoteId = filtered[Math.max(0, idx - 1)].id;
            }
            return { ...m, backingNotes: filtered };
          }
          const idx = m.notes.findIndex((n) => n.id === noteId);
          const filtered = m.notes.filter((n) => n.id !== noteId);
          if (filtered.length > 0) {
            nextSelectedNoteId = filtered[Math.max(0, idx - 1)].id;
          }
          return { ...m, notes: filtered };
        }),
      }));
      setSelection({ measureId, noteId: nextSelectedNoteId, track: selection.track });
    },
    [commitScore, selection.track]
  );

  const navigateNote = useCallback(
    (dir: 1 | -1) => {
      const flat: { measureId: string; noteId: string; track: "lead" | "backing" }[] = [];
      for (const m of score.measures) {
        const list = selection.track === "backing" ? m.backingNotes ?? [] : m.notes;
        for (const n of list) flat.push({ measureId: m.id, noteId: n.id, track: selection.track });
      }
      if (flat.length === 0) return;
      const currIdx = flat.findIndex((x) => x.noteId === selection.noteId);
      const nextIdx =
        currIdx < 0
          ? 0
          : Math.max(0, Math.min(flat.length - 1, currIdx + dir));
      setSelection(flat[nextIdx]);
    },
    [score.measures, selection.noteId, selection.track]
  );

  const handleUpdateMeasure = useCallback(
    (measureId: string, patch: Partial<Measure>) => {
      commitScore((prev) => ({
        ...prev,
        measures: prev.measures.map((m) =>
          m.id === measureId ? { ...m, ...patch } : m
        ),
      }));
    },
    [commitScore]
  );

  const handleAddMeasureAfter = useCallback(
    (afterMeasureId?: string) => {
      const newMeasure: Measure = { id: createId(), notes: [] };
      commitScore((prev) => {
        const list = [...prev.measures];
        if (!afterMeasureId) {
          list.push(newMeasure);
        } else {
          const idx = list.findIndex((m) => m.id === afterMeasureId);
          list.splice(idx < 0 ? list.length : idx + 1, 0, newMeasure);
        }
        return { ...prev, measures: list };
      });
      setSelection({ measureId: newMeasure.id, noteId: null, track: selection.track });
    },
    [commitScore, selection.track]
  );

  const handleDuplicateMeasure = useCallback(
    (measureId: string) => {
      const dupId = createId();
      commitScore((prev) => {
        const idx = prev.measures.findIndex((m) => m.id === measureId);
        if (idx < 0) return prev;
        const src = prev.measures[idx];
        const copy: Measure = {
          id: dupId,
          chord: src.chord,
          isBackingOnly: src.isBackingOnly,
          notes: src.notes.map((n) => ({ ...n, id: createId() })),
          backingNotes: src.backingNotes?.map((n) => ({ ...n, id: createId() })),
        };
        const list = [...prev.measures];
        list.splice(idx + 1, 0, copy);
        return { ...prev, measures: list };
      });
      setSelection({ measureId: dupId, noteId: null, track: selection.track });
    },
    [commitScore, selection.track]
  );

  const handleClearMeasure = useCallback(
    (measureId: string) => {
      commitScore((prev) => ({
        ...prev,
        measures: prev.measures.map((m) =>
          m.id === measureId
            ? selection.track === "backing"
              ? { ...m, backingNotes: [] }
              : { ...m, notes: [] }
            : m
        ),
      }));
      setSelection({ measureId, noteId: null, track: selection.track });
    },
    [commitScore, selection.track]
  );

  const handleDeleteMeasure = useCallback(
    (measureId: string) => {
      if (score.measures.length <= 1) return;
      commitScore((prev) => ({
        ...prev,
        measures: prev.measures.filter((m) => m.id !== measureId),
      }));
      const remaining = score.measures.filter((m) => m.id !== measureId);
      setSelection({ measureId: remaining[0]?.id ?? null, noteId: null, track: "lead" });
    },
    [commitScore, score.measures]
  );

  const barCompareTimerRef = useRef<number | null>(null);
  const cancelPendingBarCompare = useCallback(() => {
    if (barCompareTimerRef.current !== null) {
      window.clearTimeout(barCompareTimerRef.current);
      barCompareTimerRef.current = null;
    }
  }, []);

  const handlePlayMeasureSynth = useCallback(
    (measureId: string) => {
      cancelPendingBarCompare();
      const idx = score.measures.findIndex((m) => m.id === measureId);
      if (idx < 0) return;
      setIsPaused(false);
      setIsPlaying(true);
      setPlayingNoteId(null);
      setPlayingBackingNoteId(null);
      synth.playSingleMeasure(
        score,
        idx,
        (noteId, track) => {
          if (track === "backing") setPlayingBackingNoteId(noteId);
          else setPlayingNoteId(noteId);
        },
        () => {
          setIsPlaying(false);
          setPlayingNoteId(null);
          setPlayingBackingNoteId(null);
        }
      );
    },
    [cancelPendingBarCompare, score]
  );

  const handlePlayMeasureAudio = useCallback(
    (measureId: string) => {
      cancelPendingBarCompare();
      if (!externalAudio?.url) {
        showToast("Attach a reference MP3/WAV in Backing tab first");
        return;
      }
      const idx = score.measures.findIndex((m) => m.id === measureId);
      if (idx < 0) return;
      setIsPaused(false);
      setIsPlaying(true);
      setPlayingNoteId(null);
      setPlayingBackingNoteId(null);
      synth.playBarAudioSlice(score, idx, externalAudio, () => {
        setIsPlaying(false);
      });
    },
    [cancelPendingBarCompare, externalAudio, score, showToast]
  );

  const handleCompareMeasureAB = useCallback(
    (measureId: string) => {
      cancelPendingBarCompare();
      if (!externalAudio?.url) {
        handlePlayMeasureSynth(measureId);
        return;
      }
      const idx = score.measures.findIndex((m) => m.id === measureId);
      if (idx < 0) return;
      showToast(`Bar ${idx + 1}: Reference MP3 → Synth`);
      setIsPaused(false);
      setIsPlaying(true);
      setPlayingNoteId(null);
      setPlayingBackingNoteId(null);
      synth.playBarAudioSlice(score, idx, externalAudio, () => {
        barCompareTimerRef.current = window.setTimeout(() => {
          barCompareTimerRef.current = null;
          setIsPlaying(true);
          synth.playSingleMeasure(
            score,
            idx,
            (noteId, track) => {
              if (track === "backing") setPlayingBackingNoteId(noteId);
              else setPlayingNoteId(noteId);
            },
            () => {
              setIsPlaying(false);
              setPlayingNoteId(null);
              setPlayingBackingNoteId(null);
            }
          );
        }, 180);
      });
    },
    [cancelPendingBarCompare, externalAudio, handlePlayMeasureSynth, score, showToast]
  );

  const handleTranspose = useCallback(
    (semitones: number, updateKey: boolean) => {
      commitScore((prev) => transposeScore(prev, semitones, updateKey));
      showToast(`Transposed ${semitones > 0 ? `+${semitones}` : semitones} semitones`);
    },
    [commitScore, showToast]
  );

  // Build Wait-for-Note pitched target queue
  const waitTargets = useMemo(() => {
    const startBarIdx = abLoopEnabled
      ? Math.max(0, Math.min(score.measures.length - 1, Math.min(abLoopStart, abLoopEnd) - 1))
      : selectedMeasure
      ? Math.max(0, score.measures.findIndex((m) => m.id === selectedMeasure.id))
      : 0;
    const endBarIdx = abLoopEnabled
      ? Math.max(startBarIdx, Math.min(score.measures.length - 1, Math.max(abLoopStart, abLoopEnd) - 1))
      : score.measures.length - 1;
    const mode = score.notationMode ?? "transposing";
    const items: Array<{
      noteId: string;
      barNumber: number;
      writtenMidi: number;
      soundingMidi: number;
      label: string;
    }> = [];
    let skipTieMidi: number | null = null;
    for (let mi = startBarIdx; mi <= endBarIdx; mi++) {
      const m = score.measures[mi];
      if (!m || m.isBackingOnly) continue;
      for (const n of m.notes) {
        if (n.isRest || n.isCue || n.midi === null) {
          skipTieMidi = null;
          continue;
        }
        if (skipTieMidi !== null && n.midi === skipTieMidi) {
          skipTieMidi = n.tied ? n.midi : null;
          continue;
        }
        const soundingMidi = getSoundingMidi(n.midi, score.instrument, score.instrumentKey, mode);
        const spelled = spellMidiNote(n.midi, m.keyFifths ?? score.keyFifths);
        items.push({
          noteId: n.id,
          barNumber: mi + 1,
          writtenMidi: n.midi,
          soundingMidi,
          label: `${spelled.letter}${spelled.accidental === "#" ? "♯" : spelled.accidental === "b" ? "♭" : ""}${spelled.octave}`,
        });
        skipTieMidi = n.tied ? n.midi : null;
      }
    }
    return items;
  }, [abLoopEnabled, abLoopEnd, abLoopStart, score, selectedMeasure]);

  const stopWaitMode = useCallback(() => {
    setWaitModeActive(false);
    setWaitReading(null);
    waitHoldSinceRef.current = null;
    liveTuner.stop();
    setPlayingNoteId(null);
  }, []);

  const toggleWaitMode = useCallback(async () => {
    if (waitModeActive) {
      stopWaitMode();
      return;
    }
    if (waitTargets.length === 0) {
      showToast("No lead notes found in this section for Wait-for-Note.");
      return;
    }
    synth.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setWaitQueueIdx(0);
    setPlayingNoteId(waitTargets[0].noteId);
    waitHoldSinceRef.current = null;
    try {
      await liveTuner.start((r) => setWaitReading(r));
      setWaitModeActive(true);
    } catch (err) {
      showToast(`Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [showToast, stopWaitMode, waitModeActive, waitTargets]);

  useEffect(() => {
    if (!waitModeActive) return;
    const target = waitTargets[waitQueueIdx];
    if (!target) {
      stopWaitMode();
      showToast("Wait-for-Note complete! Great job!");
      return;
    }
    setPlayingNoteId(target.noteId);
    if (waitReading && waitReading.clarity >= 0.72) {
      const diffCents = Math.abs((waitReading.midiFloat - target.soundingMidi) * 100);
      if (diffCents <= 45) {
        const now = performance.now();
        if (waitHoldSinceRef.current === null) {
          waitHoldSinceRef.current = now;
        } else if (now - waitHoldSinceRef.current >= 85) {
          waitHoldSinceRef.current = null;
          setWaitQueueIdx((idx) => idx + 1);
        }
      } else {
        waitHoldSinceRef.current = null;
      }
    } else {
      waitHoldSinceRef.current = null;
    }
  }, [showToast, stopWaitMode, waitModeActive, waitQueueIdx, waitReading, waitTargets]);

  // Stop Wait Mode if user leaves Play mode
  useEffect(() => {
    if (appMode !== "play" && waitModeActive) stopWaitMode();
  }, [appMode, stopWaitMode, waitModeActive]);

  const repeatPreview = useMemo(() => previewRepeatTransform(score), [score]);

  const handleCollapseRepeats = useCallback(() => {
    const res = collapseRepeats(score);
    if (res.savedBars === 0) {
      showToast("No exact repeated passages found to collapse.");
      return;
    }
    synth.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setPlayingNoteId(null);
    setPlayingBackingNoteId(null);
    commitScore(() => res.score);
    setSelection((prev) => {
      const stillExists = res.score.measures.some((m) => m.id === prev.measureId);
      if (stillExists) return prev;
      return {
        ...prev,
        measureId: res.score.measures[0]?.id ?? null,
        noteId: null,
      };
    });
    const details: string[] = [];
    if (res.voltaBlocks > 0) details.push(`${res.voltaBlocks} with 1./2. endings`);
    if (res.dsBlocks > 0) details.push(`${res.dsBlocks} D.S. al Coda`);
    showToast(
      `Collapsed ${res.collapsedBlocks} repeat${res.collapsedBlocks > 1 ? "s" : ""}${
        details.length > 0 ? ` (${details.join(", ")})` : ""
      }: ${res.beforeBars} → ${res.afterBars} bars (Undo to revert)`
    );
  }, [commitScore, score, showToast]);

  const handleExpandRepeats = useCallback(() => {
    const res = expandRepeats(score);
    if (!res.expanded) {
      showToast("Score has no repeat markers to expand.");
      return;
    }
    synth.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setPlayingNoteId(null);
    setPlayingBackingNoteId(null);
    commitScore(() => res.score);
    setSelection((prev) => {
      const stillExists = res.score.measures.some((m) => m.id === prev.measureId);
      if (stillExists) return prev;
      return {
        ...prev,
        measureId: res.score.measures[0]?.id ?? null,
        noteId: null,
      };
    });
    showToast(
      `Expanded repeats: ${res.beforeBars} → ${res.afterBars} linear bars (Undo to revert)`
    );
  }, [commitScore, score, showToast]);

  const handleAutoFit = useCallback(() => {
    const res = findBestAutoFitShift(score);
    if (res.shift === 0) {
      showToast("Score is already in optimal range!");
      return;
    }
    commitScore((prev) => transposeScore(prev, res.shift, res.shift % 12 !== 0));
    showToast(
      `Auto-fitted (${res.shift > 0 ? `+${res.shift}` : res.shift} st): ${res.inRangeCount}/${res.totalNotes} notes in range`
    );
  }, [commitScore, score, showToast]);

  // Clamp A-B loop range when score measure count changes
  useEffect(() => {
    const maxBar = Math.max(1, score.measures.length);
    setAbLoopStart((s) => Math.max(1, Math.min(maxBar, s)));
    setAbLoopEnd((e) => Math.max(1, Math.min(maxBar, e)));
  }, [score.measures.length]);

  const startPlaybackFrom = useCallback(
    (startMeasureIndex: number, speedOverride?: number) => {
      const activeSpeed = speedOverride ?? practiceSpeed;
      const effectiveScore =
        appMode === "play" && activeSpeed !== 1
          ? {
              ...score,
              tempo: Math.max(30, Math.min(260, Math.round(score.tempo * activeSpeed))),
            }
          : score;

      const useAb = appMode === "play" && abLoopEnabled;
      const loIdx = useAb
        ? Math.max(0, Math.min(score.measures.length - 1, Math.min(abLoopStart, abLoopEnd) - 1))
        : startMeasureIndex;
      const hiIdx = useAb
        ? Math.max(loIdx, Math.min(score.measures.length - 1, Math.max(abLoopStart, abLoopEnd) - 1))
        : undefined;
      const countInBeats = useAb && abCountIn ? score.timeSignature.beats : 0;
      const willRamp = useAb && abSpeedRamp && activeSpeed < 1.0;

      const runToken = ++abLoopRunRef.current;

      setIsPlaying(true);
      setIsPaused(false);
      const syncedExternalAudio = externalAudio
        ? { ...externalAudio, playbackRate: appMode === "play" ? activeSpeed : 1 }
        : null;
      const showBackingCursor = Boolean(score.showBackingTrack && !score.hideBackingOnSheet);
      synth.playScore(effectiveScore, {
        startMeasureIndex: loIdx,
        endMeasureIndex: hiIdx,
        countInBeats,
        metronome: metronomeOn && !rhythmSyncedMetro,
        loop: useAb ? !willRamp : loopOn,
        externalAudio: syncedExternalAudio,
        onNoteChange: (noteId, track) => {
          if (track === "backing") {
            if (showBackingCursor || noteId === null) setPlayingBackingNoteId(noteId);
          } else {
            setPlayingNoteId(noteId);
          }
        },
        onComplete: () => {
          if (willRamp && abLoopRunRef.current === runToken) {
            const nextSpeed = Math.min(1.0, Number((activeSpeed + 0.05).toFixed(2)));
            setPracticeSpeed(nextSpeed);
            showToast(`Speed Ramp → ${Math.round(nextSpeed * 100)}%`);
            startPlaybackFrom(loIdx, nextSpeed);
            return;
          }
          setIsPlaying(false);
          setIsPaused(false);
          setPlayingNoteId(null);
          setPlayingBackingNoteId(null);
        },
      });
    },
    [
      abCountIn,
      abLoopEnabled,
      abLoopEnd,
      abLoopStart,
      abSpeedRamp,
      appMode,
      externalAudio,
      loopOn,
      metronomeOn,
      practiceSpeed,
      rhythmSyncedMetro,
      score,
      showToast,
    ]
  );

  const cancelCoachSession = useCallback(() => {
    for (const id of coachTimersRef.current) window.clearTimeout(id);
    coachTimersRef.current = [];
    setCoachCountdown(null);
    setIsCoachRecording(false);
    setLiveCoachStatus(null);
    practiceCoach.cancel();
  }, []);

  const finishCoachTake = useCallback(async () => {
    if (!practiceCoach.isActive()) {
      cancelCoachSession();
      return;
    }
    synth.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setPlayingNoteId(null);
    setPlayingBackingNoteId(null);
    setIsCoachRecording(false);
    setLiveCoachStatus(null);

    const effectiveBpm =
      appMode === "play" && practiceSpeed !== 1
        ? Math.max(30, Math.min(260, Math.round(score.tempo * practiceSpeed)))
        : score.tempo;

    const report = await practiceCoach.stopAndAnalyze({
      score,
      effectiveTempoBpm: effectiveBpm,
      practiceSpeed,
      startMeasureIndex: coachStartMeasureRef.current,
      mode: guitarPlayMode ? "guitar" : "lead",
    });

    setCoachReport((prev) => {
      if (prev && prev.scoreTitle === report.scoreTitle) {
        setPrevTakeScore({ scoreTitle: prev.scoreTitle, score: prev.overallScore });
      } else {
        setPrevTakeScore(null);
      }
      if (prev?.take?.url && prev.take.url !== report.take?.url) {
        URL.revokeObjectURL(prev.take.url);
      }
      return report;
    });
    if (report.mode === "lead" && report.completionRate >= 25) {
      const mergedWeak = mergeReportIntoWeakNotes(
        loadWeakNotes(score.instrument, score.instrumentKey),
        report
      );
      saveWeakNotes(score.instrument, score.instrumentKey, mergedWeak);
    }
    setShowReviewModal(true);
    updatePracticeStore((prev) =>
      recordPracticeResult(prev, {
        scoreKey: getScoreKey({ title: score.title, id: score.id }),
        title: score.title || "Untitled",
        instrument: score.instrument,
        accuracyPct: Math.round(report.overallScore),
        grade: report.grade,
        timestampMs: Date.now(),
        tempo: effectiveBpm,
      })
    );
    showToast(`Take reviewed — Score: ${report.overallScore}/100 (Grade ${report.grade})`);
  }, [appMode, cancelCoachSession, guitarPlayMode, practiceSpeed, score, showToast, updatePracticeStore]);

  const startCoachTakeFrom = useCallback(
    async (startMeasureIndex: number) => {
      if (coachCountdown !== null) {
        cancelCoachSession();
        showToast("Coaching take cancelled");
        return;
      }
      if (isCoachRecording || practiceCoach.isActive()) {
        await finishCoachTake();
        return;
      }

      try {
        synth.stop();
        setIsPlaying(false);
        setIsPaused(false);
        await practiceCoach.requestMicrophone();
      } catch (err) {
        showToast(
          `Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`
        );
        return;
      }

      coachStartMeasureRef.current = startMeasureIndex;
      const effectiveBpm =
        appMode === "play" && practiceSpeed !== 1
          ? Math.max(30, Math.min(260, Math.round(score.tempo * practiceSpeed)))
          : score.tempo;
      const effectiveScore: ScoreDocument = {
        ...score,
        tempo: effectiveBpm,
      };

      const beginCoachRoll = () => {
        setCoachCountdown(null);
        setIsCoachRecording(true);
        setShowReviewModal(false);

        practiceCoach.startSession({
          score: effectiveScore,
          effectiveTempoBpm: effectiveBpm,
          startMeasureIndex,
          onLiveStatus: (status) => setLiveCoachStatus(status),
        });

        setIsPlaying(true);
        setIsPaused(false);
        const syncedExternalAudio = externalAudio
          ? { ...externalAudio, playbackRate: appMode === "play" ? practiceSpeed : 1 }
          : null;
        const showBackingCursor = Boolean(score.showBackingTrack && !score.hideBackingOnSheet);
        synth.playScore(effectiveScore, {
          startMeasureIndex,
          metronome: metronomeOn && !rhythmSyncedMetro,
          loop: false,
          externalAudio: syncedExternalAudio,
          onNoteChange: (noteId, track) => {
            if (track === "backing") {
              if (showBackingCursor || noteId === null) setPlayingBackingNoteId(noteId);
            } else {
              setPlayingNoteId(noteId);
            }
          },
          onComplete: () => {
            if (practiceCoach.isActive()) {
              void finishCoachTake();
            } else {
              setIsPlaying(false);
              setIsPaused(false);
              setPlayingNoteId(null);
              setPlayingBackingNoteId(null);
            }
          },
        });
      };

      if (!coachCountIn) {
        beginCoachRoll();
        return;
      }

      const beatMs = Math.round((60 / effectiveBpm) * 1000);
      const totalCount = score.timeSignature.beats || 4;
      coachTimersRef.current = [];
      for (let i = 0; i < totalCount; i++) {
        const tid = window.setTimeout(() => {
          setCoachCountdown(totalCount - i);
          synth.playClick(i === 0);
        }, i * beatMs);
        coachTimersRef.current.push(tid);
      }
      const startTid = window.setTimeout(() => {
        coachTimersRef.current = [];
        beginCoachRoll();
      }, totalCount * beatMs);
      coachTimersRef.current.push(startTid);
    },
    [
      appMode,
      cancelCoachSession,
      coachCountIn,
      coachCountdown,
      externalAudio,
      finishCoachTake,
      isCoachRecording,
      metronomeOn,
      practiceSpeed,
      rhythmSyncedMetro,
      score,
      showToast,
    ]
  );

  const handleDownloadCoachTake = useCallback(() => {
    if (!coachReport?.take) return;
    const a = document.createElement("a");
    a.href = coachReport.take.url;
    a.download = coachReport.take.fileName;
    a.click();
    showToast(`Saved ${coachReport.take.fileName}`);
  }, [coachReport, showToast]);

  const handleAttachCoachGuitarAsBacking = useCallback(
    (syncOffsetMs: number) => {
      if (!coachReport?.take) return;
      const clonedUrl = URL.createObjectURL(coachReport.take.blob);
      const takeCopy: RecordedTake = {
        ...coachReport.take,
        url: clonedUrl,
      };
      setLastRecordedTake(takeCopy);
      setExternalAudio((prev) => {
        if (prev?.url && prev.url !== clonedUrl) URL.revokeObjectURL(prev.url);
        return {
          name: `My Guitar (${coachReport.take!.fileName})`,
          url: clonedUrl,
          durationSec: coachReport.take!.durationSec,
          volume: 0.9,
          offsetSec: Number((syncOffsetMs / 1000).toFixed(3)),
          muted: false,
        };
      });
      handleUpdateBacking({ muteBacking: true });
      showToast("Attached your recorded guitar take as this song's backing track!");
    },
    [coachReport, handleUpdateBacking, showToast]
  );

  const handleDrillMeasureFromReview = useCallback(
    (measureId: string, barNumber: number) => {
      setShowReviewModal(false);
      const idx = Math.max(0, score.measures.findIndex((m) => m.id === measureId));
      const m = score.measures[idx];
      setSelection({
        measureId,
        noteId: m?.notes[0]?.id ?? null,
        track: "lead",
      });
      showToast(`Jumping to Bar ${barNumber}`);
      if (coachEnabled && appMode === "play") {
        void startCoachTakeFrom(idx);
      } else {
        startPlaybackFrom(idx);
      }
    },
    [appMode, coachEnabled, score.measures, showToast, startCoachTakeFrom, startPlaybackFrom]
  );

  const handleLaunchTrainerFromReview = useCallback(
    (prescription: DrillPrescription) => {
      setShowReviewModal(false);
      if (waitModeActive) stopWaitMode();
      setShowTunerModal(false);
      setTrainerPrescription(prescription);
      setShowTrainerModal(true);
    },
    [stopWaitMode, waitModeActive]
  );

  const handleRhythmDrillFromReview = useCallback(
    (barNumber?: number, measureId?: string) => {
      setShowReviewModal(false);
      setAppMode("play");
      setPracticeSpeed(0.75);
      setMetronomeOn(true);
      setCoachEnabled(true);
      const idx = measureId
        ? Math.max(0, score.measures.findIndex((m) => m.id === measureId))
        : 0;
      const m = score.measures[idx];
      if (m) {
        setSelection({
          measureId: m.id,
          noteId: m.notes[0]?.id ?? null,
          track: "lead",
        });
      }
      showToast(
        barNumber
          ? `Switched to 75% speed + Metronome at Bar ${barNumber}`
          : "Switched to 75% speed + Metronome"
      );
      void startCoachTakeFrom(idx);
    },
    [score.measures, showToast, startCoachTakeFrom]
  );

  const handleReturnAndRecordFromTrainer = useCallback(
    (prescription: DrillPrescription) => {
      setShowTrainerModal(false);
      setTrainerPrescription(null);
      setAppMode("play");
      setCoachEnabled(true);
      let startIdx = 0;
      if (prescription.focusMeasureId && prescription.focusBar) {
        const foundIdx = score.measures.findIndex((m) => m.id === prescription.focusMeasureId);
        if (foundIdx >= 0) {
          startIdx = foundIdx;
          const m = score.measures[foundIdx];
          setSelection({
            measureId: m.id,
            noteId: m.notes[0]?.id ?? null,
            track: "lead",
          });
          setAbLoopEnabled(true);
          setAbLoopStart(prescription.focusBar);
          setAbLoopEnd(Math.min(score.measures.length, prescription.focusBar + 3));
        }
      }
      void startCoachTakeFrom(startIdx);
    },
    [score.measures, startCoachTakeFrom]
  );

  const handleTogglePlay = useCallback(
    (fromSelectedMeasure = false) => {
      if (appMode === "play" && coachEnabled) {
        if (coachCountdown !== null) {
          cancelCoachSession();
          showToast("Coaching take cancelled");
          return;
        }
        if (isCoachRecording || practiceCoach.isActive()) {
          void finishCoachTake();
          return;
        }
        const startIdx =
          fromSelectedMeasure && selectedMeasure
            ? Math.max(0, score.measures.findIndex((m) => m.id === selectedMeasure.id))
            : 0;
        void startCoachTakeFrom(startIdx);
        return;
      }

      if (fromSelectedMeasure) {
        const startIdx = selectedMeasure
          ? Math.max(0, score.measures.findIndex((m) => m.id === selectedMeasure.id))
          : 0;
        startPlaybackFrom(startIdx);
        return;
      }

      if (isPlaying) {
        synth.pause();
        setIsPlaying(false);
        setIsPaused(true);
        return;
      }

      if (isPaused && synth.isPaused()) {
        const effectiveScore =
          appMode === "play" && practiceSpeed !== 1
            ? {
                ...score,
                tempo: Math.max(30, Math.min(260, Math.round(score.tempo * practiceSpeed))),
              }
            : score;
        const syncedExternalAudio = externalAudio
          ? { ...externalAudio, playbackRate: appMode === "play" ? practiceSpeed : 1 }
          : null;
        if (
          synth.resume(effectiveScore, {
            metronome: metronomeOn && !rhythmSyncedMetro,
            loop: loopOn,
            externalAudio: syncedExternalAudio,
          })
        ) {
          setIsPlaying(true);
          setIsPaused(false);
          return;
        }
      }

      startPlaybackFrom(0);
    },
    [
      appMode,
      cancelCoachSession,
      coachCountdown,
      coachEnabled,
      externalAudio,
      finishCoachTake,
      isCoachRecording,
      isPaused,
      isPlaying,
      loopOn,
      metronomeOn,
      practiceSpeed,
      rhythmSyncedMetro,
      score,
      selectedMeasure,
      showToast,
      startCoachTakeFrom,
      startPlaybackFrom,
    ]
  );

  const handleRestartPlayback = useCallback(() => {
    if (isCoachRecording || coachCountdown !== null) {
      cancelCoachSession();
      synth.stop();
      setIsPlaying(false);
      setIsPaused(false);
      setPlayingNoteId(null);
      setPlayingBackingNoteId(null);
      void startCoachTakeFrom(0);
      return;
    }
    const wasPlaying = isPlaying;
    synth.stop();
    setIsPaused(false);
    setPlayingNoteId(null);
    setPlayingBackingNoteId(null);
    if (wasPlaying) {
      startPlaybackFrom(0);
    } else {
      setIsPlaying(false);
      showToast("Reset playback to Bar 1");
    }
  }, [
    cancelCoachSession,
    coachCountdown,
    isCoachRecording,
    isPlaying,
    showToast,
    startCoachTakeFrom,
    startPlaybackFrom,
  ]);

  // Global keyboard shortcuts (disabled when typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT");

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (!inInput) {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        if (!inInput) {
          e.preventDefault();
          handleRedo();
        }
        return;
      }
      if (inInput || showQuickModal || showChartModal || showAudioRecognizeModal) return;

      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay(false);
        return;
      }
      // Hands-free Bluetooth pedal & global practice shortcuts
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.code === "Home") {
          e.preventDefault();
          handleRestartPlayback();
          return;
        }
        if (e.code === "KeyM") {
          e.preventDefault();
          setMetronomeOn((v) => !v);
          return;
        }
        if (appMode === "play" && (e.code === "PageDown" || e.code === "PageUp")) {
          e.preventDefault();
          const stage = document.querySelector(".sheet-stage") as HTMLElement | null;
          if (stage) {
            const delta = Math.round(stage.clientHeight * 0.72) * (e.code === "PageDown" ? 1 : -1);
            stage.scrollBy({ top: delta, behavior: "smooth" });
          }
          return;
        }
        if (appMode === "play" && (e.code === "BracketLeft" || e.code === "BracketRight")) {
          e.preventDefault();
          const steps = [0.5, 0.75, 0.9, 1.0, 1.15];
          const currIdx = steps.reduce(
            (bestIdx, s, i) =>
              Math.abs(s - practiceSpeed) < Math.abs(steps[bestIdx] - practiceSpeed) ? i : bestIdx,
            3
          );
          const nextIdx =
            e.code === "BracketRight"
              ? Math.min(steps.length - 1, currIdx + 1)
              : Math.max(0, currIdx - 1);
          const nextSpeed = steps[nextIdx];
          setPracticeSpeed(nextSpeed);
          showToast(`Practice speed: ${Math.round(nextSpeed * 100)}%`);
          return;
        }
      }
      // Disable editing shortcuts in Let's Play mode
      if (appMode === "play") return;
      if (e.key === "1") return setEntryDuration("whole");
      if (e.key === "2") return setEntryDuration("half");
      if (e.key === "3") return setEntryDuration("quarter");
      if (e.key === "4") return setEntryDuration("eighth");
      if (e.key === "5") return setEntryDuration("sixteenth");
      if (e.key === ".") return setEntryDotted((d) => !d);
      if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        insertEvent({ midi: null, isRest: true });
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateNote(-1);
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateNote(1);
        return;
      }
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && selectedNote && selectedMeasure && !selectedNote.isRest && selectedNote.midi !== null) {
        e.preventDefault();
        const delta = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1);
        const next = Math.max(48, Math.min(108, selectedNote.midi + delta));
        handleUpdateNote(selectedMeasure.id, selectedNote.id, { midi: next });
        handlePreviewMidi(next);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedNote && selectedMeasure) {
        e.preventDefault();
        handleDeleteNote(selectedMeasure.id, selectedNote.id);
        return;
      }

      // Computer keyboard note entry (A..L)
      const mappedMidi = KEYBOARD_MIDI_MAP[e.key.toLowerCase()];
      if (mappedMidi && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handlePreviewMidi(mappedMidi);
        insertEvent({ midi: mappedMidi, isRest: false });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    appMode,
    handleDeleteNote,
    handlePreviewMidi,
    handleRedo,
    handleRestartPlayback,
    handleTogglePlay,
    handleUndo,
    handleUpdateNote,
    insertEvent,
    navigateNote,
    practiceSpeed,
    selectedMeasure,
    selectedNote,
    showAudioRecognizeModal,
    showChartModal,
    showQuickModal,
    showToast,
  ]);

  // Keep latest handlers/state accessible to Web MIDI callbacks
  useEffect(() => {
    midiCtxRef.current = {
      appMode,
      showCover,
      isPlaying,
      insertEvent,
      handlePreviewMidi,
    };
  }, [appMode, handlePreviewMidi, insertEvent, isPlaying, showCover]);

  useEffect(() => {
    return () => {
      midiInput.disconnect();
    };
  }, []);

  const handleToggleMidiInput = useCallback(async () => {
    if (midiInputActive) {
      midiInput.disconnect();
      setMidiInputActive(false);
      setMidiDevices([]);
      showToast("MIDI keyboard input disconnected");
      return;
    }
    if (!midiInput.isSupported()) {
      showToast("Web MIDI is not supported in this browser/runtime.");
      return;
    }
    try {
      const names = await midiInput.connect(
        (midi) => {
          const ctx = midiCtxRef.current;
          ctx.handlePreviewMidi(midi);
          if (ctx.appMode === "compose" && !ctx.showCover && !ctx.isPlaying) {
            ctx.insertEvent({ midi, isRest: false });
          }
        },
        (nextNames) => setMidiDevices(nextNames)
      );
      setMidiInputActive(true);
      setMidiDevices(names);
      showToast(
        names.length > 0
          ? `MIDI connected: ${names.join(", ")}`
          : "MIDI listening — plug in a USB/Bluetooth keyboard"
      );
    } catch (err) {
      showToast(`MIDI unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [midiInputActive, showToast]);

  // Live metronome toggle during active playback (zero restart)
  useEffect(() => {
    synth.setLiveMetronome(metronomeOn && !rhythmSyncedMetro);
  }, [metronomeOn, rhythmSyncedMetro]);

  // Clear synced-metro flag when lazy MetronomeDrumWidget unmounts
  useEffect(() => {
    if (!showRhythmWidget) setRhythmSyncedMetro(false);
  }, [showRhythmWidget]);

  // Screen Wake Lock during active Play / Wait / Practice Coach sessions
  useEffect(() => {
    const wantLock =
      !showCover &&
      appMode === "play" &&
      (isPlaying || waitModeActive || isCoachRecording);
    if (!wantLock) return;

    type WakeLockSentinelLike = { release: () => Promise<void> };
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock) return;

    let cancelled = false;
    let sentinel: WakeLockSentinelLike | null = null;

    const acquire = async () => {
      try {
        if (cancelled || document.visibilityState !== "visible") return;
        const lock = await nav.wakeLock!.request("screen");
        if (cancelled) {
          void lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
      } catch {
        // Ignore on unsupported or blocked contexts
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };

    void acquire();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
    };
  }, [appMode, isCoachRecording, isPlaying, showCover, waitModeActive]);

  const handleOpenFile = async () => {
    try {
      const loaded = await openScoreFileSmart(score);
      if (loaded) {
        synth.stop();
        setIsPlaying(false);
        setIsPaused(false);
        commitScore(() => loaded);
        setSelection({
          measureId: loaded.measures[0]?.id ?? null,
          noteId: loaded.measures[0]?.notes[0]?.id ?? null,
          track: "lead",
        });
        showToast(`Opened "${loaded.title}"`);
      }
    } catch (err) {
      showToast(`Open failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleExport = async (kind: "pdf" | "png" | "musicxml" | "json") => {
    setShowExportMenu(false);
    try {
      let ok = false;
      if (kind === "pdf" && sheetSvgRef.current) {
        ok = await exportScorePDF(sheetSvgRef.current, score);
      } else if (kind === "png" && sheetSvgRef.current) {
        ok = await exportScorePNG(sheetSvgRef.current, score);
      } else if (kind === "musicxml") {
        ok = await exportScoreMusicXML(score);
      } else if (kind === "json") {
        ok = await exportScoreJSON(score);
      }
      if (ok) showToast(`Exported ${kind.toUpperCase()} successfully`);
    } catch (err) {
      showToast(`Export error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleQuickApply = (text: string, mode: "append" | "replace") => {
    const parsed = parseQuickNotation(text, score.timeSignature);
    if (parsed.length === 0) {
      showToast("No valid notes found in text");
      return;
    }
    commitScore((prev) => ({
      ...prev,
      measures: mode === "replace" ? parsed : [...prev.measures, ...parsed],
    }));
    setSelection({ measureId: parsed[0].id, noteId: parsed[0].notes[0]?.id ?? null, track: "lead" });
    showToast(`Added ${parsed.length} measure(s) from text`);
  };

  const instDef = INSTRUMENTS[score.instrument];
  const outOfRangeCount = countOutOfRangeNotes(score);

  // Resolve current & next playable lead note for Live Fingering Spotlight & Dual Stage View
  const liveLeadNotes = useMemo(() => {
    const flat: { note: NoteEvent; barNum: number; isCue: boolean }[] = [];
    score.measures.forEach((m, mi) => {
      for (const n of m.notes) {
        flat.push({
          note: n,
          barNum: mi + 1,
          isCue: Boolean(m.isBackingOnly || n.isCue),
        });
      }
    });

    const activeId = playingNoteId || (appMode === "play" ? selection.noteId : null);
    let idx = activeId ? flat.findIndex((x) => x.note.id === activeId) : -1;
    if (idx < 0) {
      idx = flat.findIndex((x) => !x.isCue && !x.note.isRest && x.note.midi !== null);
    }
    const currEntry = idx >= 0 ? flat[idx] : null;
    const current =
      currEntry && !currEntry.isCue && !currEntry.note.isRest && currEntry.note.midi !== null
        ? currEntry
        : null;

    let next: { note: NoteEvent; barNum: number } | null = null;
    if (idx >= 0) {
      for (let k = idx + 1; k < flat.length; k++) {
        const cand = flat[k];
        if (!cand.isCue && !cand.note.isRest && cand.note.midi !== null) {
          next = { note: cand.note, barNum: cand.barNum };
          break;
        }
      }
    }

    return {
      current,
      next,
      isRestingOrCue: Boolean(currEntry && (currEntry.isCue || currEntry.note.isRest)),
      barNum: currEntry?.barNum ?? 1,
    };
  }, [appMode, playingNoteId, score.measures, selection.noteId]);

  const spotlightNote = liveLeadNotes.current?.note ?? null;

  const isPlayMode = appMode === "play";

  // Resolve current & next guitar chord (Capo-adjusted) for Guitar Mode HUD
  const liveGuitarChords = useMemo(() => {
    const capo = score.guitarCapo ?? 0;
    const activeId = playingNoteId || playingBackingNoteId || selection.noteId;
    let activeMeasureIdx = 0;

    if (activeId) {
      const idx = score.measures.findIndex(
        (m) =>
          m.notes.some((n) => n.id === activeId) ||
          (m.backingNotes ?? []).some((n) => n.id === activeId)
      );
      if (idx >= 0) activeMeasureIdx = idx;
    } else if (selection.measureId) {
      const idx = score.measures.findIndex((m) => m.id === selection.measureId);
      if (idx >= 0) activeMeasureIdx = idx;
    }

    const extractFirstChord = (raw?: string): string | null => {
      if (!raw) return null;
      const adj = applyCapoToChord(raw, capo);
      const parsed = parseMeasureChords(adj);
      return parsed[0]?.symbol ?? (adj.split(/\s+/)[0] || null);
    };

    // Find current chord (walking backwards to last defined chord)
    let current: string | null = null;
    for (let i = activeMeasureIdx; i >= 0; i--) {
      const c = extractFirstChord(score.measures[i]?.chord);
      if (c) {
        current = c;
        break;
      }
    }

    // Find next distinct chord ahead
    let next: string | null = null;
    const currRaw = score.measures[activeMeasureIdx]?.chord;
    if (currRaw) {
      const adj = applyCapoToChord(currRaw, capo);
      const parsed = parseMeasureChords(adj);
      if (parsed.length > 1) next = parsed[1].symbol;
    }
    if (!next) {
      for (let i = activeMeasureIdx + 1; i < score.measures.length; i++) {
        const c = extractFirstChord(score.measures[i]?.chord);
        if (c && c !== current) {
          next = c;
          break;
        }
      }
    }

    return { current, next, barNum: activeMeasureIdx + 1 };
  }, [
    playingBackingNoteId,
    playingNoteId,
    score.guitarCapo,
    score.measures,
    selection.measureId,
    selection.noteId,
  ]);

  if (showCover) {
    return (
      <>
        <BookCover
          libraryDir={
            sharedItems.length > 0
              ? `Shared Library (${sharedItems.length} sheets)`
              : libraryDir || "scores"
          }
          libraryItems={sharedItems.length > 0 ? sharedItems : libraryItems}
          currentTitle={score.title}
          hasUpdate={Boolean(updateResult?.hasUpdate)}
          latestVersion={updateResult?.latestVersion ?? null}
          onEnterPlay={() => {
            setAppMode("play");
            setShowCover(false);
          }}
          onEnterCompose={() => {
            setAppMode("compose");
            setShowCover(false);
            if (isPhoneViewport) setShowMobilePitchPad(true);
          }}
          onOpenLibraryItem={(item, mode) => {
            setAppMode(mode);
            setShowCover(false);
            void handleOpenLibraryItem(item);
          }}
          onChooseFolder={() => void handleChooseLibraryFolder()}
          onCheckUpdates={() => void handleCheckUpdates(true)}
        />
        <React.Suspense fallback={null}>
        {showMidiModal && (
        <MidiImportModal
          defaultInstrument={score.instrument}
          defaultInstrumentKey={score.instrumentKey}
          onImport={(imported) => {
            setShowMidiModal(false);
            setShowCover(false);
            setScore(imported);
            setHistoryPast([]);
            setHistoryFuture([]);
            setSelection({
              measureId: imported.measures[0]?.id ?? null,
              noteId: null,
              track: "lead",
            });
            showToast(
              `Imported MIDI "${imported.title}" (${imported.measures.length} bars)`
            );
          }}
          onClose={() => setShowMidiModal(false)}
        />
      )}
      {showTunerModal && (
        <TunerModal
          instrument={score.instrument}
          instrumentKey={score.instrumentKey}
          notationMode={score.notationMode}
          onClose={() => setShowTunerModal(false)}
        />
      )}
      {showTrainerModal && (
        <PracticeTrainerModal
          instrument={score.instrument}
          instrumentKey={score.instrumentKey}
          notationMode={score.notationMode}
          keyFifths={score.keyFifths}
          prescription={trainerPrescription}
          onClearPrescription={() => setTrainerPrescription(null)}
          onReturnAndRecord={handleReturnAndRecordFromTrainer}
          onClose={() => {
            setShowTrainerModal(false);
            setTrainerPrescription(null);
          }}
        />
      )}
      {showRhythmWidget && (
        <MetronomeDrumWidget
          isOpen={showRhythmWidget}
          onClose={() => setShowRhythmWidget(false)}
          scoreTempo={score.tempo}
          effectiveScoreTempo={
            appMode === "play" && practiceSpeed !== 1
              ? Math.max(30, Math.min(260, Math.round(score.tempo * practiceSpeed)))
              : score.tempo
          }
          scoreTimeSig={score.timeSignature}
          isScorePlaying={isPlaying}
          metroEnabled={metronomeOn}
          onMetroEnabledChange={setMetronomeOn}
          onStartScorePlayback={() => {
            if (!isPlaying) {
              handleTogglePlay(false);
            }
          }}
          onStopScorePlayback={() => {
            synth.stop();
            setIsPlaying(false);
            setIsPaused(false);
            setPlayingNoteId(null);
            setPlayingBackingNoteId(null);
          }}
          onSyncedMetroActiveChange={setRhythmSyncedMetro}
          onApplyTempoToScore={(nextBpm) => {
            handleUpdateScore({ tempo: nextBpm });
            showToast(`Sheet tempo synced to ${nextBpm} BPM`);
          }}
        />
      )}
      {showUpdateModal && (
          <UpdateModal
            checking={checkingUpdate}
            error={updateError}
            result={updateResult}
            onRecheck={() => void handleCheckUpdates(true)}
            onClose={() => setShowUpdateModal(false)}
          />
        )}
        </React.Suspense>
        {toast && <div className="toast-banner">{toast}</div>}
      </>
    );
  }

  return (
    <div className="app-shell">
      {/* Top Studio Header */}
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="brand-btn"
            onClick={() => {
              cancelCoachSession();
              synth.stop();
              setIsPlaying(false);
              setIsPaused(false);
              setShowCover(true);
            }}
            title="Return to Songbook Cover"
          >
            <img src="/favicon.svg" alt="" className="brand-icon" />
            <div className="brand-text">
              <span className="brand-name">FNote</span>
              <span className="brand-sub">Folio Cover</span>
            </div>
          </button>

          <div className="divider-v" />

          {/* Mode Switcher: Compose vs Let's Play */}
          <div className="mode-switch" role="tablist" aria-label="Workspace mode">
            <button
              type="button"
              role="tab"
              aria-selected={!isPlayMode}
              className={!isPlayMode ? "is-active" : ""}
              onClick={() => {
                cancelCoachSession();
                setAppMode("compose");
                if (isPhoneViewport) setShowMobilePitchPad(true);
              }}
              title="Compose & Edit Sheet Music"
            >
              <PenLine size={13} /> Compose
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isPlayMode}
              className={isPlayMode ? "is-active play-tab" : ""}
              onClick={() => setAppMode("play")}
              title="Clean Play-Along Music Stand (No Edit Tools)"
            >
              <Music size={13} /> Let&apos;s Play
            </button>
          </div>

          <button
            type="button"
            className={`top-btn ${showLibrary ? "is-active" : ""} ${isPhoneViewport ? "icon-only" : ""}`}
            onClick={() => {
              if (showLibrary) {
                closeMobileLibrary();
              } else {
                if (libraryCloseTimerRef.current !== null) {
                  window.clearTimeout(libraryCloseTimerRef.current);
                  libraryCloseTimerRef.current = null;
                }
                setLibraryClosing(false);
                setLibraryDrag({ x: 0, dragging: false });
                setShowLibrary(true);
              }
            }}
            title="Toggle Song Library Sidebar"
          >
            <Library size={15} /> {!isPhoneViewport && "Library"}
          </button>

          {!isPlayMode && !isPhoneViewport && (
            <>
              {/* Preset / Template selector */}
              <select
                className="topbar-select"
                aria-label="Load preset or blank score"
                value=""
                onChange={(e) => {
                  const preset = PRESET_SONGS.find((p) => p.id === e.target.value);
                  if (!preset) return;
                  synth.stop();
                  setIsPlaying(false);
                  setIsPaused(false);
                  const created = preset.create();
                  commitScore(() => created);
                  setActiveLibraryPath(null);
                  setSelection({
                    measureId: created.measures[0]?.id ?? null,
                    noteId: created.measures[0]?.notes[0]?.id ?? null,
                    track: "lead",
                  });
                  showToast(`Loaded "${created.title}"`);
                }}
              >
                <option value="" disabled>
                  New...
                </option>
                {PRESET_SONGS.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.badge}] {p.name}
                  </option>
                ))}
              </select>

              <button type="button" className="top-btn" onClick={handleOpenFile} title="Open JSON or MusicXML file">
                <FolderOpen size={15} /> Open
              </button>

              <div className="btn-pair">
                <button
                  type="button"
                  className="top-btn icon-only"
                  onClick={handleUndo}
                  disabled={historyPast.length === 0}
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 size={15} />
                </button>
                <button
                  type="button"
                  className="top-btn icon-only"
                  onClick={handleRedo}
                  disabled={historyFuture.length === 0}
                  title="Redo (Ctrl+Y)"
                >
                  <Redo2 size={15} />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Center: Instrument + Key + Transport */}
        <div className="topbar-center">
          <div className="instrument-picker">
            <select
              className="topbar-select strong"
              value={score.instrument}
              onChange={(e) => handleInstrumentChange(e.target.value as InstrumentType)}
              title="Select Instrument"
            >
              {Object.values(INSTRUMENTS).map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name}
                </option>
              ))}
            </select>
            <select
              className="topbar-select key-select"
              value={score.instrumentKey}
              onChange={(e) =>
                handleUpdateScore({ instrumentKey: e.target.value as InstrumentKey })
              }
              title="Select Instrument Key"
            >
              {instDef.availableKeys.map((k) => (
                <option key={k} value={k}>
                  {INSTRUMENT_KEYS[k]?.shortLabel ?? k}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`top-btn ${score.notationMode === "concert" ? "is-active" : ""}`}
              onClick={() => {
                const prevMode = score.notationMode ?? "transposing";
                const nextMode = prevMode === "concert" ? "transposing" : "concert";
                handleUpdateScore({ notationMode: nextMode });
                showToast(
                  nextMode === "concert"
                    ? "Concert Pitch mode: fingerings & range match exact sounding pitches"
                    : "Transposing mode: same fingerings across all keys"
                );
              }}
              title="Switch between Transposing (same fingerings) and Concert Pitch notation"
            >
              {score.notationMode === "concert" ? "Concert" : "Transp."}
            </button>
          </div>

          {!isPhoneViewport && (
            <div className="transport-bar">
            <button
              type="button"
              className={`play-btn ${
                isCoachRecording
                  ? "is-recording"
                  : isPlaying
                  ? "is-playing"
                  : ""
              }`}
              onClick={() => handleTogglePlay(false)}
              title={
                isPlayMode && coachEnabled
                  ? isCoachRecording
                    ? "Finish & Review Take (Space)"
                    : coachCountdown !== null
                    ? "Cancel Count-in (Space)"
                    : "Record & Review Take (Space)"
                  : isPlaying
                  ? "Pause (Space)"
                  : isPaused
                  ? "Resume (Space)"
                  : "Play (Space)"
              }
            >
              {isPlayMode && coachEnabled ? (
                isCoachRecording || coachCountdown !== null ? (
                  <>
                    <Square size={13} />
                    {coachCountdown !== null ? `Count ${coachCountdown}` : "Review"}
                  </>
                ) : (
                  <>
                    <Mic size={14} /> Record
                  </>
                )
              ) : (
                <>
                  {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                  {isPlaying ? "Pause" : isPaused ? "Resume" : "Play"}
                </>
              )}
            </button>
            <button
              type="button"
              className="top-btn icon-only"
              onClick={handleRestartPlayback}
              title="Restart from Bar 1"
            >
              <RotateCcw size={14} />
            </button>
            {!isPlaying && selectedMeasure && (
              <button
                type="button"
                className="top-btn icon-only"
                onClick={() => handleTogglePlay(true)}
                title="Play from Selected Measure"
              >
                <SkipForward size={14} />
              </button>
            )}
            <div className="metro-split-group" role="group" aria-label="Metronome & Drum Kit">
              <button
                type="button"
                className={`top-btn icon-only metro-split-btn metro-split-click ${metronomeOn ? "is-active" : ""}`}
                onClick={() => setMetronomeOn((v) => !v)}
                title={
                  metronomeOn
                    ? "Metronome Click: ON (click to mute)"
                    : "Metronome Click: OFF (click to enable)"
                }
              >
                <Timer size={15} />
              </button>
              <button
                type="button"
                className={`top-btn icon-only metro-split-btn metro-split-panel ${showRhythmWidget ? "is-active" : ""}`}
                onClick={() => setShowRhythmWidget((v) => !v)}
                title="Open 3D/2D/Digital Metronome & Drum Kit"
                aria-label="Open 3D/2D/Digital Metronome & Drum Kit"
              >
                <Drum size={13} />
              </button>
            </div>
            <button
              type="button"
              className={`top-btn icon-only ${loopOn ? "is-active" : ""}`}
              onClick={() => setLoopOn((v) => !v)}
              title="Toggle Loop Playback"
            >
              <Repeat size={15} />
            </button>
            <button
              type="button"
              className={`top-btn icon-only ${followPlayback ? "is-active" : ""}`}
              onClick={() => {
                setFollowPlayback((v) => {
                  const next = !v;
                  showToast(next ? "Follow Mode ON: sheet auto-scrolls during playback" : "Follow Mode OFF");
                  return next;
                });
              }}
              title="Follow Mode (Auto-Scroll During Playback)"
            >
              <LocateFixed size={15} />
            </button>
            {!isPlayMode && (
              <>
                <button
                  type="button"
                  className={`top-btn ${score.showBackingTrack && !score.hideBackingOnSheet ? "is-active" : ""}`}
                  onClick={() => {
                    const next = !(score.showBackingTrack && !score.hideBackingOnSheet);
                    handleUpdateScore({
                      showBackingTrack: next,
                      ...(next ? { hideBackingOnSheet: false } : {}),
                    });
                    if (!next && selection.track === "backing") {
                      setSelection((prev) => ({ ...prev, track: "lead", noteId: null }));
                    }
                    showToast(
                      next
                        ? "Dual-Track view enabled: click Track 2 staff to write backing/duet notes"
                        : "Lead Sheet view: Track 2 hidden (still plays in audio)"
                    );
                  }}
                  title="Toggle Synchronized 2nd Staff (Backing / Duet Track)"
                >
                  <Layers size={14} /> 2-Track
                </button>
                <button
                  type="button"
                  className={`top-btn ${inspectorTab === "backing" ? "is-active" : ""}`}
                  onClick={() => {
                    setInspectorTab("backing");
                    if (isMobileViewport) {
                      setShowLibrary(false);
                      setShowMobileInspector(true);
                    }
                  }}
                  title="Backing Track Mixer (Piano / Guitar / Guzheng / MP3)"
                >
                  <Headphones size={14} />
                  {score.backing?.muteLead ? "Practice" : "Backing"}
                </button>
              </>
            )}
            <div className="tempo-pill" title="Tempo BPM">
              <span>♩=</span>
              <input
                type="number"
                min={40}
                max={220}
                value={score.tempo}
                onChange={(e) =>
                  handleUpdateScore({
                    tempo: Math.max(40, Math.min(220, Number(e.target.value) || 100)),
                  })
                }
              />
            </div>
          </div>
          )}
        </div>

        {/* Right: Print & Export (Desktop) OR Compact More Menu (Phone) */}
        <div className="topbar-right">
          {isPhoneViewport ? (
            <div className="export-dropdown-wrap">
              <button
                type="button"
                className="top-btn icon-only"
                onClick={() => setShowMobileMoreMenu((v) => !v)}
                title="More actions (Chart, Open, Export, Print)"
                aria-label="More actions"
              >
                <MoreVertical size={17} />
              </button>
              {showMobileMoreMenu && (
                <>
                  <div
                    className="mobile-menu-dismiss"
                    onClick={() => setShowMobileMoreMenu(false)}
                  />
                  <div className="dropdown-menu mobile-more-menu">
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        setShowChartModal(true);
                      }}
                    >
                      <BookOpen size={15} /> Fingering Reference Chart
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        if (waitModeActive) stopWaitMode();
                        setShowTunerModal(true);
                      }}
                    >
                      <Gauge size={15} /> Chromatic Breath Tuner
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        if (waitModeActive) stopWaitMode();
                        setShowTunerModal(false);
                        setTrainerPrescription(null);
                        setShowTrainerModal(true);
                      }}
                    >
                      <Award size={15} /> Warmups &amp; Flashcards
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        setShowRhythmWidget(true);
                      }}
                    >
                      <Drum size={15} /> Metronome &amp; Drums (3D/2D)
                    </button>
                    {!isPlayMode && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMobileMoreMenu(false);
                            void handleOpenFile();
                          }}
                        >
                          <FolderOpen size={15} /> Open File (.json / .xml / .mxl / .abc)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMobileMoreMenu(false);
                            setShowMidiModal(true);
                          }}
                        >
                          <Music size={15} /> Import MIDI (.mid)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMobileMoreMenu(false);
                            openAudioRecognizeModal();
                          }}
                        >
                          <AudioWaveform size={15} /> Audio → Lead &amp; Backing
                        </button>
                        <button
                          type="button"
                          disabled={historyPast.length === 0}
                          onClick={() => {
                            handleUndo();
                            setShowMobileMoreMenu(false);
                          }}
                        >
                          <Undo2 size={15} /> Undo
                        </button>
                        <button
                          type="button"
                          disabled={historyFuture.length === 0}
                          onClick={() => {
                            handleRedo();
                            setShowMobileMoreMenu(false);
                          }}
                        >
                          <Redo2 size={15} /> Redo
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        void handleExport("pdf");
                      }}
                    >
                      <FileText size={15} /> Export PDF Sheet
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        void handleExport("png");
                      }}
                    >
                      <FileImage size={15} /> Export PNG Image
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        void handleExport("musicxml");
                      }}
                    >
                      <FileCode2 size={15} /> Export MusicXML
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        void handleExport("json");
                      }}
                    >
                      <FileJson size={15} /> Save FNote Project
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        setStageDark((v) => !v);
                      }}
                    >
                      {stageDark ? <Sun size={15} /> : <Moon size={15} />}{" "}
                      {stageDark ? "Parchment Light Mode" : "Dark / Stage Mode"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        void handleCheckUpdates(true);
                      }}
                    >
                      <RefreshCw size={15} />{" "}
                      {updateResult?.hasUpdate
                        ? `Update Available (v${updateResult.latestVersion})`
                        : `Check Updates (v${APP_VERSION})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMoreMenu(false);
                        window.print();
                      }}
                    >
                      <Printer size={15} /> Print Sheet
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              <button
                type="button"
                className="top-btn"
                onClick={() => {
                  if (waitModeActive) stopWaitMode();
                  setShowTunerModal(true);
                }}
                title="Open live Chromatic Breath Tuner"
              >
                <Gauge size={14} /> Tuner
              </button>
              <button
                type="button"
                className="top-btn"
                onClick={() => {
                  if (waitModeActive) stopWaitMode();
                  setShowTunerModal(false);
                  setTrainerPrescription(null);
                  setShowTrainerModal(true);
                }}
                title="Scales, Breath Warmups & Flashcard Trainer"
              >
                <Award size={14} /> Drills
              </button>
              <button
                type="button"
                className={`top-btn ${stageDark ? "is-active-stage" : ""}`}
                onClick={() => setStageDark((v) => !v)}
                title={stageDark ? "Switch to Parchment Light Mode" : "Switch to Dark / Stage Mode"}
              >
                {stageDark ? <Sun size={14} /> : <Moon size={14} />}
                {stageDark ? "Light" : "Stage"}
              </button>
              <button
                type="button"
                className={`top-btn ${updateResult?.hasUpdate ? "update-pill-btn" : ""}`}
                onClick={() => void handleCheckUpdates(true)}
                title={`Check for FNote updates (current v${APP_VERSION})`}
              >
                <RefreshCw size={14} className={checkingUpdate ? "spin" : ""} />
                {updateResult?.hasUpdate ? `v${updateResult.latestVersion}` : `v${APP_VERSION}`}
              </button>
              <button
                type="button"
                className="top-btn"
                onClick={() => setShowChartModal(true)}
                title="Full Fingering Reference Chart"
              >
                <BookOpen size={15} /> Chart
              </button>
              <button
                type="button"
                className="top-btn"
                onClick={() => window.print()}
                title="Print Sheet Music"
              >
                <Printer size={15} /> Print
              </button>
              <div className="export-dropdown-wrap">
                <button
                  type="button"
                  className="top-btn accent"
                  onClick={() => setShowExportMenu((v) => !v)}
                >
                  <Download size={15} /> Export
                </button>
                {showExportMenu && (
                  <div className="dropdown-menu" onMouseLeave={() => setShowExportMenu(false)}>
                    <button type="button" onClick={() => handleExport("pdf")}>
                      <FileText size={15} /> Export PDF Sheet (.pdf)
                    </button>
                    <button type="button" onClick={() => handleExport("png")}>
                      <FileImage size={15} /> Export High-Res PNG (.png)
                    </button>
                    <button type="button" onClick={() => handleExport("musicxml")}>
                      <FileCode2 size={15} /> Export MusicXML (.musicxml)
                    </button>
                    <button type="button" onClick={() => handleExport("json")}>
                      <FileJson size={15} /> Save FNote Project (.json)
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Secondary Ribbon: Compose Tools OR Clean Let's Play Performance Bar */}
      {isPlayMode ? (
        <div key="ribbon-play" className="entry-ribbon play-ribbon">
          {/* Desktop: full quick-pick speed buttons */}
          <div className="ribbon-group speed-group-desktop">
            <span className="ribbon-label">Speed</span>
            {[0.5, 0.75, 0.9, 1.0, 1.15].map((spd) => (
              <button
                key={spd}
                type="button"
                className={`ribbon-btn ${practiceSpeed === spd ? "is-active" : ""}`}
                onClick={() => setPracticeSpeed(spd)}
              >
                {Math.round(spd * 100)}%
              </button>
            ))}
            <span className="play-bpm-badge">
              ♩={Math.round(score.tempo * practiceSpeed)}
            </span>
          </div>

          {/* Mobile: collapsed compact speed selector */}
          <div className="ribbon-group speed-group-mobile">
            <select
              className={`ribbon-select speed-select-mobile ${practiceSpeed !== 1 ? "is-active" : ""}`}
              value={practiceSpeed}
              onChange={(e) => setPracticeSpeed(Number(e.target.value))}
              aria-label="Playback Speed"
              title={`Playback Speed (♩=${Math.round(score.tempo * practiceSpeed)})`}
            >
              {[0.5, 0.75, 0.9, 1.0, 1.15].map((spd) => (
                <option key={spd} value={spd}>
                  {Math.round(spd * 100)}%
                </option>
              ))}
            </select>
          </div>

          <div className="divider-v" />

          <div className="ribbon-group">
            {!stageDualView && (
              <select
                className={`ribbon-select ${
                  !(score.showStaff && score.showFingeringTabs) ? "is-active" : ""
                }`}
                value={
                  score.showStaff && score.showFingeringTabs
                    ? "both"
                    : !score.showStaff && score.showFingeringTabs
                    ? "tabs"
                    : score.showStaff && !score.showFingeringTabs
                    ? "staff"
                    : "minimal"
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "both") {
                    handleUpdateScore({ showStaff: true, showFingeringTabs: true });
                    showToast("Showing Musical Staff + Instrument Diagrams");
                  } else if (v === "tabs") {
                    handleUpdateScore({ showStaff: false, showFingeringTabs: true });
                    showToast("Tabs Only — musical staff hidden, instrument diagrams kept");
                  } else if (v === "staff") {
                    handleUpdateScore({ showStaff: true, showFingeringTabs: false });
                    showToast("Notes Only — instrument diagrams hidden, musical staff kept");
                  }
                }}
                aria-label="Sheet View Mode"
                title="Switch between Staff + Tabs, Tabs Only (hide notes), or Notes Only (hide instrument diagrams)"
              >
                <option value="both">Staff + Tabs</option>
                <option value="tabs">Tabs Only</option>
                <option value="staff">Notes Only</option>
                {!score.showStaff && !score.showFingeringTabs && (
                  <option value="minimal">Chords / Lyrics</option>
                )}
              </select>
            )}
            <select
              className={`ribbon-select ${
                resolveNoteLabelMode(score) !== "abc" ? "is-active" : ""
              }`}
              value={resolveNoteLabelMode(score)}
              onChange={(e) => {
                const mode = e.target.value as NoteLabelMode;
                handleUpdateScore({
                  noteLabelMode: mode,
                  showNoteNames: mode === "abc" || mode === "solfege",
                  showJianpu: mode === "jianpu",
                });
                const label =
                  mode === "abc"
                    ? "ABC note letters"
                    : mode === "solfege"
                    ? "Do Re Mi solfège"
                    : mode === "jianpu"
                    ? "123 Jianpu notation"
                    : "Note labels hidden";
                showToast(label);
              }}
              aria-label="Note Label Style"
              title="Choose one note label style: ABC, Do Re Mi, 123 Jianpu, or Off"
            >
              <option value="abc">ABC</option>
              <option value="solfege">Do Re Mi</option>
              <option value="jianpu">123 Jianpu</option>
              <option value="off">No Labels</option>
            </select>
            <button
              type="button"
              className={`ribbon-btn coach-toggle-btn ${coachEnabled ? "is-active" : ""}`}
              onClick={() => {
                setCoachEnabled((v) => {
                  const next = !v;
                  if (!next) {
                    cancelCoachSession();
                  } else {
                    showToast(
                      "Record & Review ON: press Play or Start Take to record and get instant pitch & timing feedback"
                    );
                  }
                  return next;
                });
              }}
              title="Enable Record & Review Coach: records your performance and gives pitch, rhythm & bar-by-bar feedback"
            >
              <Award size={14} /> Record &amp; Review
            </button>
            <button
              type="button"
              className={`ribbon-btn ${guitarPlayMode ? "is-active" : ""}`}
              onClick={() => {
                setGuitarPlayMode((v) => {
                  const next = !v;
                  if (next && score.hideBackingOnSheet) {
                    handleUpdateScore({ hideBackingOnSheet: false });
                  }
                  return next;
                });
              }}
              title="Guitar Self-Backing Mode: live chord fretboard diagrams, Capo helper, and live Guitar Recorder"
            >
              <Guitar size={14} /> Guitar Mode
            </button>
            <button
              type="button"
              className={`ribbon-btn ${
                isRecordingGuitar || recordCountdown !== null ? "rec-active" : ""
              }`}
              onClick={() => void handleToggleRecordGuitar()}
              title="Record your own real guitar backing track with 4-beat count-in"
            >
              {recordCountdown !== null ? (
                <>
                  <Square size={13} /> Count-in {recordCountdown}...
                </>
              ) : isRecordingGuitar ? (
                <>
                  <Square size={13} /> Stop Rec
                </>
              ) : (
                <>
                  <Mic size={14} /> Record Guitar
                </>
              )}
            </button>

            {guitarPlayMode && (
              <>
                <select
                  className="ribbon-select"
                  value={score.guitarCapo ?? 0}
                  onChange={(e) =>
                    handleUpdateScore({ guitarCapo: Number(e.target.value) })
                  }
                  title="Guitar Capo Fret"
                >
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => (
                    <option key={c} value={c}>
                      {c === 0 ? "Capo 0" : `Capo ${c}`}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="ribbon-btn"
                  onClick={() => {
                    const best = findBestEasyCapo(score);
                    handleUpdateScore({ guitarCapo: best.capo });
                    showToast(
                      best.capo === 0
                        ? "Open position already has the easiest chords!"
                        : `Set Capo ${best.capo} (${best.easyCount}/${best.totalUnique} easy open chords)`
                    );
                  }}
                  title="Find easiest Capo fret for open guitar chords"
                >
                  <Sparkles size={13} /> Easy Capo
                </button>
              </>
            )}

            <button
              type="button"
              className={`ribbon-btn ${score.backing?.muteLead ? "is-active" : ""}`}
              onClick={() =>
                handleUpdateBacking({ muteLead: !(score.backing?.muteLead ?? false) })
              }
              title="Mute lead instrument so you can play your real ocarina/flute over the backing track"
            >
              {score.backing?.muteLead ? <VolumeX size={14} /> : <Volume2 size={14} />}
              {score.backing?.muteLead ? "Lead Muted" : "Mute Lead"}
            </button>
            <button
              type="button"
              className={`ribbon-btn ${score.backing?.muteBacking ? "is-active" : ""}`}
              onClick={() =>
                handleUpdateBacking({ muteBacking: !(score.backing?.muteBacking ?? false) })
              }
              title="Mute backing synth so you can strum your real guitar along with the lead melody"
            >
              {score.backing?.muteBacking ? <VolumeX size={14} /> : <Volume2 size={14} />}
              {score.backing?.muteBacking ? "Backing Muted" : "Mute Backing"}
            </button>
            <button
              type="button"
              className={`ribbon-btn ${abLoopEnabled ? "is-active" : ""}`}
              onClick={() => {
                setAbLoopEnabled((v) => {
                  const next = !v;
                  if (next && abLoopEnd < abLoopStart) {
                    setAbLoopEnd(abLoopStart);
                  }
                  return next;
                });
              }}
              title="Loop a tricky A-B bar phrase with optional count-in and auto speed ramp"
            >
              <Repeat size={14} /> A–B Loop
            </button>
            {(repeatPreview.hasRepeats || repeatPreview.collapsibleSavedBars > 0) && (
              <button
                type="button"
                className={`ribbon-btn ${repeatPreview.hasRepeats ? "is-active" : ""}`}
                onClick={
                  repeatPreview.hasRepeats ? handleExpandRepeats : handleCollapseRepeats
                }
                title={
                  repeatPreview.hasRepeats
                    ? `Expand repeats into ${repeatPreview.expandedBars} linear bars`
                    : `Auto-collapse repeated passages (saves ${repeatPreview.collapsibleSavedBars} bars)`
                }
              >
                {repeatPreview.hasRepeats ? (
                  <>
                    <UnfoldVertical size={14} /> Expand Repeats
                  </>
                ) : (
                  <>
                    <FoldVertical size={14} /> Collapse (-{repeatPreview.collapsibleSavedBars})
                  </>
                )}
              </button>
            )}
            {abLoopEnabled && (
              <div className="ab-loop-inline">
                <label className="ab-bar-field">
                  A
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, score.measures.length)}
                    value={abLoopStart}
                    onChange={(e) => {
                      const val = Math.max(
                        1,
                        Math.min(score.measures.length, Number(e.target.value) || 1)
                      );
                      setAbLoopStart(val);
                      if (val > abLoopEnd) setAbLoopEnd(val);
                    }}
                  />
                </label>
                <span className="ab-sep">–</span>
                <label className="ab-bar-field">
                  B
                  <input
                    type="number"
                    min={abLoopStart}
                    max={Math.max(1, score.measures.length)}
                    value={abLoopEnd}
                    onChange={(e) =>
                      setAbLoopEnd(
                        Math.max(
                          abLoopStart,
                          Math.min(score.measures.length, Number(e.target.value) || abLoopStart)
                        )
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  className={`ab-chip-btn ${abCountIn ? "is-on" : ""}`}
                  onClick={() => setAbCountIn((v) => !v)}
                  title="Play 1-bar metronome count-in before bar A"
                >
                  Count-in
                </button>
                <button
                  type="button"
                  className={`ab-chip-btn ${abSpeedRamp ? "is-on" : ""}`}
                  onClick={() => setAbSpeedRamp((v) => !v)}
                  title="Automatically increase speed by +5% after each loop pass up to 100%"
                >
                  Ramp +5%
                </button>
              </div>
            )}
            <button
              type="button"
              className={`ribbon-btn ${waitModeActive ? "is-active" : ""}`}
              onClick={() => void toggleWaitMode()}
              title="Pause playhead on each note until you play the matching pitch into your microphone"
            >
              <Mic size={14} /> {waitModeActive ? "Stop Wait" : "Wait Mode"}
            </button>
            {isPhoneViewport && (
              <>
                <button
                  type="button"
                  className="ribbon-btn"
                  onClick={() => {
                    if (waitModeActive) stopWaitMode();
                    setShowTunerModal(true);
                  }}
                  title="Open live Chromatic Breath Tuner"
                >
                  <Gauge size={14} /> Tuner
                </button>
                <button
                  type="button"
                  className="ribbon-btn"
                  onClick={() => {
                    if (waitModeActive) stopWaitMode();
                    setShowTunerModal(false);
                    setTrainerPrescription(null);
                    setShowTrainerModal(true);
                  }}
                  title="Scales, Breath Warmups & Flashcard Trainer"
                >
                  <Award size={14} /> Drills
                </button>
                <button
                  type="button"
                  className={`ribbon-btn ${showRhythmWidget ? "is-active" : ""}`}
                  onClick={() => setShowRhythmWidget((v) => !v)}
                  title="Open floating 3D/2D/Digital Metronome & Drum Kit"
                >
                  <Drum size={14} /> Beat
                </button>
              </>
            )}
            <button
              type="button"
              className={`ribbon-btn ${stageDualView ? "is-active" : ""}`}
              onClick={() => {
                setStageDualView((v) => {
                  const next = !v;
                  if (next) setShowLibrary(false);
                  return next;
                });
              }}
              title="Hide sheet & panels — show large live Wind Fingering + Guitar Chords side-by-side"
            >
              {stageDualView ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {stageDualView ? "Show Sheet" : "Live Dual Stage"}
            </button>
            {!stageDualView && (
              <>
                {availableBarsPerRow.length > 1 && (
                  <select
                    className="ribbon-select"
                    value={effectiveBarsPerRow}
                    onChange={(e) =>
                      handleUpdateScore({ measuresPerRow: Number(e.target.value) })
                    }
                    aria-label="Measures per row"
                    title="Measures shown per row (automatically limited to fit your screen)"
                  >
                    {availableBarsPerRow.map((n) => (
                      <option key={n} value={n}>
                        {n} / row
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className={`ribbon-btn ${score.hideBackingOnSheet ? "is-active" : ""}`}
                  onClick={() =>
                    handleUpdateScore({ hideBackingOnSheet: !score.hideBackingOnSheet })
                  }
                >
                  {score.hideBackingOnSheet ? <Eye size={14} /> : <EyeOff size={14} />}
                  {score.hideBackingOnSheet ? "Show Backing" : "Hide Backing"}
                </button>
                <button
                  type="button"
                  className={`ribbon-btn ${showSpotlightHud ? "is-active" : ""}`}
                  onClick={() => setShowSpotlightHud((v) => !v)}
                  title="Show large live fingering / chord preview during playback"
                >
                  <Sparkles size={14} /> HUD
                </button>
              </>
            )}
          </div>

          <div className="ribbon-spacer" />

          <div className="ribbon-group">
            <button
              type="button"
              className="ribbon-btn icon-only"
              onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}
              title="Zoom Out"
            >
              <ZoomOut size={14} />
            </button>
            <span className="zoom-readout">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="ribbon-btn icon-only"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
              title="Zoom In"
            >
              <ZoomIn size={14} />
            </button>
          </div>
        </div>
      ) : (
        <div key="ribbon-compose" className="entry-ribbon">
        <div className="ribbon-group">
          <span className="ribbon-label">Duration</span>
          {ENTRY_DURATIONS.map((d) => (
            <button
              key={d.id}
              type="button"
              className={`ribbon-btn ${entryDuration === d.id ? "is-active" : ""}`}
              onClick={() => setEntryDuration(d.id)}
              title={`${d.label} Note (Key ${d.key})`}
            >
              {d.short}
            </button>
          ))}
          <button
            type="button"
            className={`ribbon-btn ${entryDotted ? "is-active" : ""}`}
            onClick={() => setEntryDotted((v) => !v)}
            title="Dotted Note (Key .)"
          >
            Dotted ·
          </button>
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => insertEvent({ midi: null, isRest: true })}
            title="Insert Rest (Key R)"
          >
            + Rest
          </button>
        </div>

        <div className="divider-v" />

        <div className="ribbon-group">
          {isMobileViewport && (
            <button
              type="button"
              className={`ribbon-btn ${showMobileInspector ? "is-active" : ""}`}
              onClick={() => {
                setShowLibrary(false);
                setShowMobileInspector((v) => !v);
              }}
              title="Open Note, Backing & Score Inspector"
            >
              <SlidersHorizontal size={14} /> Inspector
            </button>
          )}
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => handleAddMeasureAfter(selectedMeasure?.id)}
          >
            <Plus size={14} /> Add Measure
          </button>
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => setShowQuickModal(true)}
            title="Type notes like C5 D5 E5 G5"
          >
            <Keyboard size={14} /> Quick Text Entry
          </button>
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => setShowMidiModal(true)}
            title="Import a .mid / .midi file and pick Lead + Backing tracks"
          >
            <Music size={14} /> MIDI → Sheet
          </button>
          {!isPhoneViewport && midiInput.isSupported() && (
            <button
              type="button"
              className={`ribbon-btn ${midiInputActive ? "is-active" : ""}`}
              onClick={() => void handleToggleMidiInput()}
              title={
                midiInputActive
                  ? midiDevices.length > 0
                    ? `Connected: ${midiDevices.join(", ")} (click to disconnect)`
                    : "Listening for MIDI keyboard input (click to disconnect)"
                  : "Connect a USB/Bluetooth MIDI keyboard for live note entry"
              }
            >
              <Keyboard size={14} />{" "}
              {midiInputActive ? `MIDI In (${midiDevices.length})` : "MIDI In"}
            </button>
          )}
          <button
            type="button"
            className="ribbon-btn"
            onClick={openAudioRecognizeModal}
            title="Upload an MP3/WAV audio file to auto-recognize Lead melody & Backing chords"
          >
            <AudioWaveform size={14} /> Audio → Sheet
          </button>
          <select
            className={`ribbon-select ${
              !(score.showStaff && score.showFingeringTabs) ? "is-active" : ""
            }`}
            value={
              score.showStaff && score.showFingeringTabs
                ? "both"
                : !score.showStaff && score.showFingeringTabs
                ? "tabs"
                : score.showStaff && !score.showFingeringTabs
                ? "staff"
                : "minimal"
            }
            onChange={(e) => {
              const v = e.target.value;
              if (v === "both") {
                handleUpdateScore({ showStaff: true, showFingeringTabs: true });
              } else if (v === "tabs") {
                handleUpdateScore({ showStaff: false, showFingeringTabs: true });
              } else if (v === "staff") {
                handleUpdateScore({ showStaff: true, showFingeringTabs: false });
              }
            }}
            aria-label="Sheet View Mode"
            title="Switch between Staff + Tabs, Tabs Only, or Notes Only"
          >
            <option value="both">Staff + Tabs</option>
            <option value="tabs">Tabs Only</option>
            <option value="staff">Notes Only</option>
            {!score.showStaff && !score.showFingeringTabs && (
              <option value="minimal">Chords / Lyrics</option>
            )}
          </select>
          <select
            className={`ribbon-select ${
              resolveNoteLabelMode(score) !== "abc" ? "is-active" : ""
            }`}
            value={resolveNoteLabelMode(score)}
            onChange={(e) => {
              const mode = e.target.value as NoteLabelMode;
              handleUpdateScore({
                noteLabelMode: mode,
                showNoteNames: mode === "abc" || mode === "solfege",
                showJianpu: mode === "jianpu",
              });
              const label =
                mode === "abc"
                  ? "ABC note letters"
                  : mode === "solfege"
                  ? "Do Re Mi solfège"
                  : mode === "jianpu"
                  ? "123 Jianpu notation"
                  : "Note labels hidden";
              showToast(label);
            }}
            aria-label="Note Label Style"
            title="Choose one note label style: ABC, Do Re Mi, 123 Jianpu, or Off"
          >
            <option value="abc">ABC</option>
            <option value="solfege">Do Re Mi</option>
            <option value="jianpu">123 Jianpu</option>
            <option value="off">No Labels</option>
          </select>
          {availableBarsPerRow.length > 1 && (
            <select
              className="ribbon-select"
              value={effectiveBarsPerRow}
              onChange={(e) =>
                handleUpdateScore({ measuresPerRow: Number(e.target.value) })
              }
              aria-label="Measures per row"
              title="Measures shown per row (automatically limited to fit your screen)"
            >
              {availableBarsPerRow.map((n) => (
                <option key={n} value={n}>
                  {n} / row
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={`ribbon-btn ${score.hideBackingOnSheet ? "is-active" : ""}`}
            onClick={() => {
              const next = !score.hideBackingOnSheet;
              handleUpdateScore({ hideBackingOnSheet: next });
              if (next && selection.track === "backing") {
                setSelection((prev) => ({ ...prev, track: "lead", noteId: null }));
              }
              showToast(
                next
                  ? "Backing hidden on sheet (Lead-only view & print)"
                  : "Showing backing cues, chords & tracks on sheet"
              );
            }}
            title="Hide backing-only cue bars, Track 2 staff, and chord symbols from the sheet"
          >
            {score.hideBackingOnSheet ? <Eye size={14} /> : <EyeOff size={14} />}
            {score.hideBackingOnSheet ? "Show Backing" : "Hide Backing"}
          </button>
          {score.showBackingTrack && !score.hideBackingOnSheet && (
            <>
              <div className="divider-v" />
              <div className="ribbon-group">
                <span className="ribbon-label">Track</span>
                <button
                  type="button"
                  className={`ribbon-btn ${selection.track === "lead" ? "is-active" : ""}`}
                  onClick={() => setSelection((prev) => ({ ...prev, track: "lead", noteId: null }))}
                >
                  Lead
                </button>
                <button
                  type="button"
                  className={`ribbon-btn ${selection.track === "backing" ? "is-active" : ""}`}
                  onClick={() =>
                    setSelection((prev) => ({ ...prev, track: "backing", noteId: null }))
                  }
                >
                  Track 2 ({score.backingTrackVoice ?? score.backing?.instrument ?? "piano"})
                </button>
              </div>
            </>
          )}

          {repeatPreview.hasRepeats ? (
            <button
              type="button"
              className="ribbon-btn is-active"
              onClick={handleExpandRepeats}
              title={`Unroll repeats, 1./2. endings & jumps (${repeatPreview.currentBars} → ${repeatPreview.expandedBars} bars)`}
            >
              <UnfoldVertical size={14} /> Expand Repeats
            </button>
          ) : (
            <button
              type="button"
              className={`ribbon-btn ${repeatPreview.collapsibleSavedBars > 0 ? "is-active" : ""}`}
              onClick={handleCollapseRepeats}
              title={
                repeatPreview.collapsibleSavedBars > 0
                  ? `Fold ${repeatPreview.collapsibleBlocks} repeated section(s) (${repeatPreview.currentBars} → ${repeatPreview.currentBars - repeatPreview.collapsibleSavedBars} bars)`
                  : "Scan score for exact consecutive repeated sections to fold into |: ... :|"
              }
            >
              <FoldVertical size={14} />{" "}
              {repeatPreview.collapsibleSavedBars > 0
                ? `Collapse Repeats (-${repeatPreview.collapsibleSavedBars})`
                : "Collapse Repeats"}
            </button>
          )}

          {outOfRangeCount > 0 && (
            <button
              type="button"
              className="ribbon-btn warn"
              onClick={handleAutoFit}
              title="Automatically transpose score to fit active instrument"
            >
              ⚠ {outOfRangeCount} out of range — Auto-Fit
            </button>
          )}
        </div>

        <div className="ribbon-spacer" />

        <div className="ribbon-group">
          <button
            type="button"
            className="ribbon-btn icon-only"
            onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}
            title="Zoom Out"
          >
            <ZoomOut size={14} />
          </button>
          <span className="zoom-readout">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="ribbon-btn icon-only"
            onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
            title="Zoom In"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>
      )}

      {/* Main Split Workspace */}
      <div
        className="workspace-main"
        onTouchStart={handleWorkspaceTouchStart}
        onTouchEnd={handleWorkspaceTouchEnd}
      >
        {isMobileViewport && (showLibrary || (!isPlayMode && showMobileInspector)) && (
          <div
            className={`mobile-drawer-backdrop ${
              inspectorClosing || libraryClosing ? "is-closing" : ""
            }`}
            style={
              inspectorDrag.dragging || libraryDrag.dragging
                ? {
                    opacity: Math.max(
                      0.15,
                      1 -
                        Math.min(
                          1,
                          Math.max(
                            inspectorDrag.y / 280,
                            inspectorDrag.x / 280,
                            Math.abs(libraryDrag.x) / 260
                          )
                        )
                    ),
                    transition: "none",
                  }
                : undefined
            }
            onClick={() => {
              if (showLibrary) closeMobileLibrary();
              if (showMobileInspector) closeMobileInspector();
            }}
          />
        )}

        {showLibrary && (
          <div
            className={`library-drawer-wrap ${isMobileViewport ? "is-mobile-drawer" : ""} ${
              libraryDrag.dragging ? "is-dragging" : ""
            } ${libraryClosing ? "is-closing" : ""}`}
            style={
              isMobileViewport
                ? ({
                    transform: libraryDrag.dragging
                      ? `translateX(${libraryDrag.x}px)`
                      : undefined,
                    "--drawer-exit-x": `${libraryExitXRef.current}px`,
                  } as React.CSSProperties)
                : undefined
            }
            onTouchStart={handleLibraryTouchStart}
            onTouchMove={handleLibraryTouchMove}
            onTouchEnd={handleLibraryTouchEnd}
            onTouchCancel={handleLibraryTouchEnd}
          >
            <LibraryPanel
            activeSource={librarySource}
            onChangeSource={setLibrarySource}
            folderLabel={libraryDir || "scores"}
            isCustomHandle={Boolean(libraryHandle)}
            localItems={libraryItems}
            localLoading={libraryLoading}
            sharedItems={sharedItems}
            sharedLoading={sharedLoading}
            sharedError={sharedError}
            sharedServerUrl={sharedServerUrl}
            onSetSharedServerUrl={(u) => void handleSetSharedServerUrl(u)}
            onResetSharedServerUrl={() => void handleResetSharedServerUrl()}
            activeFilePath={activeLibraryPath}
            onClose={() => closeMobileLibrary()}
            onOpenItem={handleOpenLibraryItem}
            onChooseFolder={handleChooseLibraryFolder}
            onSetFolderPath={handleSetLibraryPath}
            onResetDefaultFolder={handleResetDefaultLibraryFolder}
            onRefresh={() =>
              void (librarySource === "shared" ? refreshSharedLibrary() : refreshLibrary())
            }
            onSaveCurrentToLibrary={handleSaveCurrentToLibrary}
            practiceStore={practiceStore}
            onToggleFavorite={(scoreKey) => {
              updatePracticeStore((prev) => toggleFavorite(prev, scoreKey));
            }}
            onCreateSetlist={(name) => {
              updatePracticeStore((prev) => createSetlist(prev, name).store);
              showToast(`Created setlist "${name}"`);
            }}
            onDeleteSetlist={(setlistId) => {
              updatePracticeStore((prev) => deleteSetlist(prev, setlistId));
              showToast("Deleted setlist");
            }}
            onToggleScoreInSetlist={(setlistId, scoreKey) => {
              updatePracticeStore((prev) => toggleScoreInSetlist(prev, setlistId, scoreKey));
            }}
            onExportPack={() => {
              const slug = getScoreKey({ title: score.title, id: score.id });
              const json = exportLibraryPack(practiceStore, [
                { fileName: `${slug}.fnote.json`, score },
              ]);
              const blob = new Blob([json], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `fnote-backup-${new Date().toISOString().slice(0, 10)}.fnote-pack.json`;
              a.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
              showToast("Exported .fnote-pack.json backup");
            }}
            onImportPack={(file) => {
              void file.text().then((raw) => {
                try {
                  const pack = parseLibraryPack(raw);
                  updatePracticeStore((prev) => mergePracticeStores(prev, pack.practiceStore));
                  if (pack.scores.length > 0 && window.confirm(`Open "${pack.scores[0].score.title}" from this backup pack?`)) {
                    const loaded = pack.scores[0].score;
                    setScore(loaded);
                    setHistoryPast([]);
                    setHistoryFuture([]);
                    setSelection({
                      measureId: loaded.measures[0]?.id ?? null,
                      noteId: loaded.measures[0]?.notes[0]?.id ?? null,
                      track: "lead",
                    });
                  }
                  showToast(
                    `Imported pack: ${pack.practiceStore.favorites.length} fav, ${pack.practiceStore.setlists.length} setlist(s), ${pack.practiceStore.history.length} take(s)`
                  );
                } catch (err) {
                  showToast(err instanceof Error ? err.message : "Could not import pack");
                }
              });
            }}
            />
          </div>
        )}

        <div className="canvas-column">
          {/* Let's Play: Live Record & Review Coach Bar */}
          {isPlayMode && coachEnabled && (
            <div className={`coach-bar ${isCoachRecording ? "is-live" : ""}`}>
              <div className="coach-bar-left">
                <span className={`coach-badge ${isCoachRecording ? "is-recording" : ""}`}>
                  {isCoachRecording ? (
                    <>
                      <span className="rec-dot" /> LISTENING
                    </>
                  ) : coachCountdown !== null ? (
                    <>COUNT-IN {coachCountdown}</>
                  ) : (
                    <>
                      <Award size={13} /> PRACTICE COACH
                    </>
                  )}
                </span>

                {isCoachRecording && liveCoachStatus ? (
                  <div className="coach-live-tuner">
                    <span className="coach-tuner-target">
                      Target: <strong>{liveCoachStatus.targetLabel ?? "—"}</strong>
                    </span>
                    <span
                      className={`coach-tuner-heard ${
                        liveCoachStatus.detectedLabel
                          ? liveCoachStatus.inTune
                            ? "is-intune"
                            : "is-off"
                          : ""
                      }`}
                    >
                      Heard: <strong>{liveCoachStatus.detectedLabel ?? "…"}</strong>
                      {liveCoachStatus.centsOff !== null && (
                        <em>
                          {" "}
                          ({liveCoachStatus.centsOff > 0 ? "+" : ""}
                          {liveCoachStatus.centsOff}¢)
                        </em>
                      )}
                    </span>
                    <div className="coach-tuner-meter" title="Mic input level">
                      <div
                        className="mic-meter-fill"
                        style={{ width: `${Math.round(liveCoachStatus.rms * 100)}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <span className="coach-bar-hint">
                    Press <strong>Start Take</strong> (or <strong>Play / Space</strong>) — play
                    along and stop anytime for pitch, rhythm &amp; bar-by-bar feedback.
                  </span>
                )}
              </div>

              <div className="coach-bar-right">
                <label className="coach-countin-check" title="4-beat metronome count-in before recording starts">
                  <input
                    type="checkbox"
                    checked={coachCountIn}
                    onChange={(e) => setCoachCountIn(e.target.checked)}
                    disabled={isCoachRecording || coachCountdown !== null}
                  />
                  Count-in
                </label>

                {coachReport && !isCoachRecording && coachCountdown === null && (
                  <button
                    type="button"
                    className="coach-review-pill"
                    onClick={() => setShowReviewModal(true)}
                    title="Open your last performance review"
                  >
                    <Award size={13} /> Last Review: {coachReport.overallScore}% ({coachReport.grade})
                  </button>
                )}

                <button
                  type="button"
                  className={`coach-action-btn ${
                    isCoachRecording || coachCountdown !== null ? "is-stop" : ""
                  }`}
                  onClick={() => void startCoachTakeFrom(0)}
                >
                  {coachCountdown !== null ? (
                    <>
                      <Square size={12} /> Cancel ({coachCountdown})
                    </>
                  ) : isCoachRecording ? (
                    <>
                      <Square size={12} /> Finish &amp; Review
                    </>
                  ) : (
                    <>
                      <Mic size={13} /> Start Take
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {isPlayMode && stageDualView ? (
            /* Full-Stage Dual Live View: Giant Wind Fingering + Giant Guitar Chords */
            <div className="dual-live-stage">
              <div className="dual-stage-header">
                <div>
                  <h1 className="dual-stage-title">{score.title || "Untitled Melody"}</h1>
                  <p className="dual-stage-meta">
                    {instDef.name} · {INSTRUMENT_KEYS[score.instrumentKey]?.label ?? score.instrumentKey}
                    {(score.guitarCapo ?? 0) > 0 ? ` · Guitar Capo ${score.guitarCapo}` : ""}
                    {" · "}♩={Math.round(score.tempo * practiceSpeed)}
                  </p>
                </div>
                <div className="dual-stage-bar-pill">
                  BAR <strong>{liveGuitarChords.barNum}</strong> / {score.measures.length}
                </div>
              </div>

              <div className="dual-stage-progress">
                <div
                  className="dual-stage-progress-fill"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((liveGuitarChords.barNum / Math.max(1, score.measures.length)) * 100)
                    )}%`,
                  }}
                />
              </div>

              <div className="dual-stage-cards">
                {/* Left Card: Huge Wind Instrument Live Fingering */}
                <div className="dual-live-card">
                  <div className="dual-card-eyebrow">
                    <span>{instDef.name.toUpperCase()}</span>
                    <strong>
                      {liveLeadNotes.current && liveLeadNotes.current.note.midi !== null
                        ? spellMidiNote(
                            liveLeadNotes.current.note.midi,
                            score.keyFifths,
                            liveLeadNotes.current.note.accidentalPref
                          ).label
                        : "REST / CUE"}
                    </strong>
                  </div>

                  <div className="dual-card-body">
                    {liveLeadNotes.current && liveLeadNotes.current.note.midi !== null ? (
                      <div className="dual-wind-main">
                        <FingeringDiagram
                          midi={liveLeadNotes.current.note.midi}
                          instrument={score.instrument}
                          instrumentKey={score.instrumentKey}
                          notationMode={score.notationMode}
                          width={310}
                          height={204}
                          highlight
                        />
                        {liveLeadNotes.current.note.lyric && (
                          <div className="dual-lyric-pill">
                            “{liveLeadNotes.current.note.lyric}”
                          </div>
                        )}
                        {getFingering(
                          liveLeadNotes.current.note.midi,
                          score.instrument,
                          score.instrumentKey,
                          score.notationMode ?? "transposing"
                        )?.hint && (
                          <div className="dual-hint">
                            {
                              getFingering(
                                liveLeadNotes.current.note.midi,
                                score.instrument,
                                score.instrumentKey,
                                score.notationMode ?? "transposing"
                              )?.hint
                            }
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="dual-rest-box">
                        <Music size={34} />
                        <strong>Backing Cue / Rest</strong>
                        <span>Get ready for the next lead note</span>
                      </div>
                    )}

                    {liveLeadNotes.next && liveLeadNotes.next.note.midi !== null && (
                      <div className="dual-next-strip">
                        <span className="dual-next-tag">
                          NEXT{" "}
                          <strong>
                            {
                              spellMidiNote(
                                liveLeadNotes.next.note.midi,
                                score.keyFifths,
                                liveLeadNotes.next.note.accidentalPref
                              ).label
                            }
                          </strong>
                        </span>
                        <FingeringDiagram
                          midi={liveLeadNotes.next.note.midi}
                          instrument={score.instrument}
                          instrumentKey={score.instrumentKey}
                          notationMode={score.notationMode}
                          width={104}
                          height={69}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Card: Huge Guitar Live Chords (Current + Next) */}
                <div className="dual-live-card">
                  <div className="dual-card-eyebrow">
                    <span>
                      GUITAR CHORDS
                      {(score.guitarCapo ?? 0) > 0 ? ` · CAPO ${score.guitarCapo}` : ""}
                    </span>
                    <strong>{liveGuitarChords.current ?? "—"}</strong>
                  </div>

                  <div className="dual-card-body">
                    {liveGuitarChords.current ? (
                      <div className="dual-guitar-pair">
                        <div className="dual-guitar-current">
                          <span className="guitar-hud-tag">NOW</span>
                          <GuitarChordDiagram
                            symbol={liveGuitarChords.current}
                            width={195}
                            height={235}
                            highlight
                          />
                        </div>
                        {liveGuitarChords.next && (
                          <div className="dual-guitar-next">
                            <span className="guitar-hud-tag muted">NEXT</span>
                            <GuitarChordDiagram
                              symbol={liveGuitarChords.next}
                              width={132}
                              height={160}
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="dual-rest-box">
                        <Guitar size={34} />
                        <strong>No Chords Yet</strong>
                        <span>Add chords in Compose mode to see live fretboards here</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <SheetCanvas
              score={score}
              selection={selection}
              playingNoteId={playingNoteId}
              playingBackingNoteId={playingBackingNoteId}
              followPlayback={followPlayback}
              loopRange={
                isPlayMode && abLoopEnabled
                  ? {
                      startIdx: Math.min(abLoopStart, abLoopEnd) - 1,
                      endIdx: Math.max(abLoopStart, abLoopEnd) - 1,
                    }
                  : null
              }
              readOnly={isPlayMode}
              zoom={zoom}
              svgRef={sheetSvgRef}
              onSelectNote={(measureId, noteId, track) => {
                setSelection({ measureId, noteId, track });
                if (isPlayMode && isPlaying && !isCoachRecording && !waitModeActive) {
                  const idx = score.measures.findIndex((x) => x.id === measureId);
                  if (idx >= 0) {
                    startPlaybackFrom(idx);
                    return;
                  }
                }
                if (!isPlayMode) setInspectorTab("note");
                const m = score.measures.find((x) => x.id === measureId);
                const list = track === "backing" ? m?.backingNotes ?? [] : m?.notes ?? [];
                const n = list.find((x) => x.id === noteId);
                if (n && !n.isRest && n.midi !== null) {
                  handlePreviewMidi(
                    n.midi,
                    track === "backing"
                      ? "track2"
                      : m?.isBackingOnly || n.isCue
                      ? "cue"
                      : "lead"
                  );
                }
              }}
              onSelectMeasure={(measureId, track) => {
                setSelection({ measureId, noteId: null, track });
                if (isPlayMode && !isCoachRecording && !waitModeActive) {
                  const idx = score.measures.findIndex((x) => x.id === measureId);
                  if (idx >= 0) {
                    if (isPlaying) {
                      startPlaybackFrom(idx);
                    } else {
                      const now = Date.now();
                      const last = lastPlayTapRef.current;
                      if (last && last.measureId === measureId && now - last.ts <= 550) {
                        lastPlayTapRef.current = null;
                        startPlaybackFrom(idx);
                      } else {
                        lastPlayTapRef.current = { measureId, ts: now };
                      }
                    }
                  }
                }
              }}
              onStaffClickInsert={handleStaffClickInsert}
            />
          )}

          {/* Phone Contextual Selected-Note Quick Bar (Compose mode) */}
          {!isPlayMode && isPhoneViewport && selectedMeasure && selectedNote && (
            <div className="mobile-note-toolbar" role="toolbar" aria-label="Selected note quick controls">
              <button
                type="button"
                className="mnt-btn"
                onClick={() => navigateNote(-1)}
                title="Previous Note"
                aria-label="Previous Note"
              >
                ‹
              </button>
              <button
                type="button"
                className="mnt-btn"
                onClick={() => navigateNote(1)}
                title="Next Note"
                aria-label="Next Note"
              >
                ›
              </button>
              {!selectedNote.isRest && selectedNote.midi !== null && (
                <>
                  <button
                    type="button"
                    className="mnt-btn"
                    onClick={() => {
                      const nextMidi = Math.max(36, selectedNote.midi! - 1);
                      handleUpdateNote(selectedMeasure.id, selectedNote.id, { midi: nextMidi });
                      handlePreviewMidi(nextMidi, selection.track === "backing" ? "track2" : "lead");
                    }}
                    title="Lower 1 semitone"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="mnt-pill"
                    onClick={() => {
                      setInspectorTab("note");
                      openMobileInspector();
                    }}
                    title="Open Note Inspector"
                  >
                    {spellMidiNote(selectedNote.midi, score.keyFifths, selectedNote.accidentalPref).label}
                  </button>
                  <button
                    type="button"
                    className="mnt-btn"
                    onClick={() => {
                      const nextMidi = Math.min(108, selectedNote.midi! + 1);
                      handleUpdateNote(selectedMeasure.id, selectedNote.id, { midi: nextMidi });
                      handlePreviewMidi(nextMidi, selection.track === "backing" ? "track2" : "lead");
                    }}
                    title="Raise 1 semitone"
                  >
                    +
                  </button>
                </>
              )}
              {selectedNote.isRest && (
                <button
                  type="button"
                  className="mnt-pill"
                  onClick={() => {
                    setInspectorTab("note");
                    openMobileInspector();
                  }}
                >
                  Rest
                </button>
              )}
              <button
                type="button"
                className={`mnt-btn wide ${insertMode === "before" ? "is-active" : ""}`}
                onClick={() => setInsertMode((m) => (m === "before" ? "after" : "before"))}
                title="Toggle inserting before or after selected note"
              >
                {insertMode === "before" ? "←Ins" : "Ins→"}
              </button>
              <button
                type="button"
                className="mnt-btn danger"
                onClick={() => handleDeleteNote(selectedMeasure.id, selectedNote.id)}
                title="Delete Selected Note"
              >
                Del
              </button>
            </div>
          )}

          {!isPlayMode && (!isPhoneViewport || showMobilePitchPad) && (
            <PitchPalette
              instrument={score.instrument}
              instrumentKey={score.instrumentKey}
              notationMode={score.notationMode}
              keyFifths={score.keyFifths}
              selectedMidi={selectedNote?.midi ?? null}
              insertMode={insertMode}
              compact={isPhoneViewport}
              onChangeInsertMode={setInsertMode}
              onInsertRest={() => insertEvent({ midi: null, isRest: true })}
              onDeleteSelected={
                selectedMeasure && selectedNote
                  ? () => handleDeleteNote(selectedMeasure.id, selectedNote.id)
                  : undefined
              }
              canDelete={Boolean(selectedMeasure && selectedNote)}
              onPickMidi={(midi) => insertEvent({ midi, isRest: false })}
              onPreviewMidi={(midi) =>
                handlePreviewMidi(midi, selection.track === "backing" ? "track2" : "lead")
              }
            />
          )}

          {/* Live Recording Banner with Mic Level Meter */}
          {(isRecordingGuitar || recordCountdown !== null) && (
            <div className="recording-banner">
              <span className="rec-dot" />
              {recordCountdown !== null ? (
                <strong>Get Ready — Count-in: {recordCountdown}</strong>
              ) : (
                <>
                  <strong>Recording Guitar...</strong>
                  <div className="mic-meter-inline">
                    <div
                      className="mic-meter-fill"
                      style={{ width: `${Math.round(micLevel * 100)}%` }}
                    />
                  </div>
                </>
              )}
              <button
                type="button"
                className="rec-stop-pill"
                onClick={() => void handleToggleRecordGuitar()}
              >
                {recordCountdown !== null ? "Cancel" : "Stop & Save Take"}
              </button>
            </div>
          )}

          {/* Let's Play Live Guitar Chord HUD (Floating on Desktop, Docked Strip on Phone) */}
          {isPlayMode && !stageDualView && guitarPlayMode && showSpotlightHud && liveGuitarChords.current && (
            <div className={`guitar-hud ${isPhoneViewport ? "is-mobile-docked" : ""}`}>
              <div className="guitar-hud-col">
                <span className="guitar-hud-tag">
                  BAR {liveGuitarChords.barNum}
                  {(score.guitarCapo ?? 0) > 0 ? ` · CAPO ${score.guitarCapo}` : ""}
                </span>
                <GuitarChordDiagram
                  symbol={liveGuitarChords.current}
                  width={isPhoneViewport ? 72 : 106}
                  height={isPhoneViewport ? 86 : 128}
                  highlight
                />
              </div>
              {liveGuitarChords.next && (
                <div className="guitar-hud-col next-col">
                  <span className="guitar-hud-tag muted">NEXT</span>
                  <GuitarChordDiagram
                    symbol={liveGuitarChords.next}
                    width={isPhoneViewport ? 60 : 84}
                    height={isPhoneViewport ? 72 : 102}
                  />
                </div>
              )}
            </div>
          )}

          {/* Let's Play Live Fingering Spotlight HUD (NOW + NEXT, Floating on Desktop, Docked Strip on Phone) */}
          {isPlayMode && !stageDualView && !guitarPlayMode && showSpotlightHud && spotlightNote && spotlightNote.midi !== null && (
            <div className={`spotlight-hud ${isPhoneViewport ? "is-mobile-docked" : ""}`}>
              <div className="spotlight-hud-col">
                <div className="spotlight-hud-label">
                  <span>NOW</span>
                  <strong>
                    {spellMidiNote(spotlightNote.midi, score.keyFifths, spotlightNote.accidentalPref).label}
                  </strong>
                </div>
                <FingeringDiagram
                  midi={spotlightNote.midi}
                  instrument={score.instrument}
                  instrumentKey={score.instrumentKey}
                  notationMode={score.notationMode}
                  width={isPhoneViewport ? 104 : 142}
                  height={isPhoneViewport ? 69 : 94}
                  highlight
                />
                {!isPhoneViewport &&
                  getFingering(
                    spotlightNote.midi,
                    score.instrument,
                    score.instrumentKey,
                    score.notationMode ?? "transposing"
                  )?.hint && (
                  <div className="spotlight-hud-hint">
                    {
                      getFingering(
                        spotlightNote.midi,
                        score.instrument,
                        score.instrumentKey,
                        score.notationMode ?? "transposing"
                      )?.hint
                    }
                  </div>
                )}
              </div>

              {liveLeadNotes.next && liveLeadNotes.next.note.midi !== null && (
                <div className="spotlight-hud-col next-col">
                  <div className="spotlight-hud-label next-label">
                    <span>NEXT</span>
                    <strong>
                      {spellMidiNote(
                        liveLeadNotes.next.note.midi,
                        score.keyFifths,
                        liveLeadNotes.next.note.accidentalPref
                      ).label}
                    </strong>
                  </div>
                  <FingeringDiagram
                    midi={liveLeadNotes.next.note.midi}
                    instrument={score.instrument}
                    instrumentKey={score.instrumentKey}
                    notationMode={score.notationMode}
                    width={isPhoneViewport ? 82 : 104}
                    height={isPhoneViewport ? 54 : 69}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {!isPlayMode && (!isMobileViewport || showMobileInspector) && (
          <div
            className={`inspector-drawer-wrap ${isMobileViewport ? "is-mobile-drawer" : ""} ${
              inspectorDrag.dragging ? "is-dragging" : ""
            } ${inspectorClosing ? "is-closing" : ""}`}
            style={
              isMobileViewport
                ? ({
                    transform: inspectorDrag.dragging
                      ? isPhoneViewport
                        ? `translateY(${inspectorDrag.y}px)`
                        : `translateX(${inspectorDrag.x}px)`
                      : undefined,
                    "--drawer-exit-y": `${inspectorExitRef.current.y}px`,
                    "--drawer-exit-x": `${inspectorExitRef.current.x}px`,
                  } as React.CSSProperties)
                : undefined
            }
            onTouchStart={handleInspectorTouchStart}
            onTouchMove={handleInspectorTouchMove}
            onTouchEnd={handleInspectorTouchEnd}
            onTouchCancel={handleInspectorTouchEnd}
          >
            {isMobileViewport && (
              <div className="mobile-drawer-bar">
                <span>Inspector &amp; Mixer</span>
                <button
                  type="button"
                  className="icon-btn-sm"
                  onClick={() => closeMobileInspector()}
                  title="Close Inspector"
                >
                  <X size={14} />
                </button>
              </div>
            )}
            <InspectorPanel
              score={score}
              selectedMeasure={selectedMeasure}
              selectedNote={selectedNote}
              selectedTrack={selection.track}
              activeTab={inspectorTab}
              externalAudio={externalAudio}
              isRecordingGuitar={isRecordingGuitar}
              recordCountdown={recordCountdown}
              micLevel={micLevel}
              recordCountIn={recordCountIn}
              recordHearGuide={recordHearGuide}
              canDownloadRecording={Boolean(lastRecordedTake)}
              onTabChange={setInspectorTab}
              onUpdateScore={handleUpdateScore}
              onUpdateBacking={handleUpdateBacking}
              onMoveCuesToTrack2={handleMoveCuesToTrack2}
              onClearTrack2={handleClearTrack2}
              onToggleRecordGuitar={() => void handleToggleRecordGuitar()}
              onToggleRecordCountIn={() => setRecordCountIn((v) => !v)}
              onToggleRecordHearGuide={() => setRecordHearGuide((v) => !v)}
              onDownloadRecording={handleDownloadRecording}
              onLoadAudioFile={handleLoadAudioFile}
              onUpdateExternalAudio={handleUpdateExternalAudio}
              onRemoveExternalAudio={handleRemoveExternalAudio}
              autoRecognizeOnAudioUpload={autoRecognizeOnAudioUpload}
              onToggleAutoRecognizeOnAudioUpload={() =>
                setAutoRecognizeOnAudioUpload((v) => !v)
              }
              canRecognizeLoadedAudio={Boolean(uploadedAudioFile)}
              onOpenAudioRecognize={() => {
                synth.stop();
                setIsPlaying(false);
                setIsPaused(false);
                openAudioRecognizeModal();
              }}
              onUpdateNote={handleUpdateNote}
              onDeleteNote={handleDeleteNote}
              onAdvanceLyricNote={() => navigateNote(1)}
              onPreviewMidi={(midi, isCue) =>
                handlePreviewMidi(
                  midi,
                  selection.track === "backing" ? "track2" : isCue ? "cue" : "lead"
                )
              }
              onUpdateMeasure={handleUpdateMeasure}
              onAddMeasureAfter={handleAddMeasureAfter}
              onDuplicateMeasure={handleDuplicateMeasure}
              onClearMeasure={handleClearMeasure}
              onDeleteMeasure={handleDeleteMeasure}
              onPlayMeasureSynth={handlePlayMeasureSynth}
              onPlayMeasureAudio={handlePlayMeasureAudio}
              onCompareMeasureAB={handleCompareMeasureAB}
              onTranspose={handleTranspose}
              onAutoFit={handleAutoFit}
              onCollapseRepeats={handleCollapseRepeats}
              onExpandRepeats={handleExpandRepeats}
            />
          </div>
        )}
      </div>

      {/* Mobile Bottom Thumb Transport Dock (<= 768px) */}
      {isPhoneViewport && (
        <nav className="mobile-bottom-dock" aria-label="Playback controls">
          <button
            type="button"
            className={`mobile-play-btn ${
              isCoachRecording
                ? "is-recording"
                : isPlaying
                ? "is-playing"
                : ""
            }`}
            onClick={() => handleTogglePlay(false)}
          >
            {isPlayMode && coachEnabled ? (
              isCoachRecording || coachCountdown !== null ? (
                <>
                  <Square size={15} />
                  {coachCountdown !== null ? `${coachCountdown}` : "Review"}
                </>
              ) : (
                <>
                  <Mic size={16} /> Record
                </>
              )
            ) : (
              <>
                {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                {isPlaying ? "Pause" : isPaused ? "Resume" : "Play"}
              </>
            )}
          </button>

          {!isPlayMode ? (
            <>
              <button
                type="button"
                className="mobile-dock-btn"
                onClick={handleUndo}
                disabled={historyPast.length === 0}
                title="Undo"
              >
                <Undo2 size={17} />
              </button>
              <button
                type="button"
                className="mobile-dock-btn"
                onClick={() => handleAddMeasureAfter(selectedMeasure?.id)}
                title="Add Measure"
              >
                <Plus size={17} />
              </button>
              <button
                type="button"
                className={`mobile-dock-btn wide ${showMobileInspector ? "is-active" : ""}`}
                onClick={() => {
                  if (showMobileInspector) closeMobileInspector();
                  else openMobileInspector();
                }}
                title="Toggle Note & Measure Inspector"
              >
                <SlidersHorizontal size={15} />
                <span>Edit</span>
              </button>
              <button
                type="button"
                className={`mobile-dock-btn wide ${showMobilePitchPad ? "is-active" : ""}`}
                onClick={() => setShowMobilePitchPad((v) => !v)}
                title="Toggle Note Entry Keyboard"
              >
                <Keyboard size={15} />
                <span>Notes</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="mobile-dock-btn"
                onClick={handleRestartPlayback}
                title="Restart from Bar 1"
              >
                <RotateCcw size={17} />
              </button>

              {!isPlaying && selectedMeasure && (
                <button
                  type="button"
                  className="mobile-dock-btn"
                  onClick={() => handleTogglePlay(true)}
                  title="Play from Selected Measure"
                  aria-label="Play from Selected Measure"
                >
                  <SkipForward size={17} />
                </button>
              )}

              <button
                type="button"
                className={`mobile-dock-btn ${metronomeOn ? "is-active" : ""}`}
                onClick={() => setMetronomeOn((v) => !v)}
                title="Metronome"
              >
                <Timer size={17} />
              </button>

              <button
                type="button"
                className={`mobile-dock-btn ${loopOn ? "is-active" : ""}`}
                onClick={() => setLoopOn((v) => !v)}
                title="Loop"
              >
                <Repeat size={17} />
              </button>

              <button
                type="button"
                className={`mobile-dock-btn ${followPlayback ? "is-active" : ""}`}
                onClick={() => setFollowPlayback((v) => !v)}
                title="Follow Mode"
              >
                <LocateFixed size={17} />
              </button>

              <button
                type="button"
                className={`mobile-bpm-chip ${showRhythmWidget ? "is-active" : ""}`}
                onClick={() => setShowRhythmWidget((v) => !v)}
                title="Open 3D/2D Metronome & Drum Kit"
              >
                <Drum size={12} />
                <span>♩={Math.round(score.tempo * practiceSpeed)}</span>
              </button>
            </>
          )}
        </nav>
      )}

      {/* Modals */}
      <React.Suspense fallback={null}>
      {showQuickModal && (
        <QuickEntryModal
          currentScore={score}
          onClose={() => setShowQuickModal(false)}
          onApply={handleQuickApply}
          onImportScore={(imported) => {
            synth.stop();
            setIsPlaying(false);
            setIsPaused(false);
            setPlayingNoteId(null);
            setPlayingBackingNoteId(null);
            setScore(imported);
            setHistoryPast([]);
            setHistoryFuture([]);
            setSelection({
              measureId: imported.measures[0]?.id ?? null,
              noteId: null,
              track: "lead",
            });
            showToast(`Imported ABC score "${imported.title}" (${imported.measures.length} bars)`);
          }}
        />
      )}
      {(showAudioRecognizeModal || keepAudioRecognizeMounted) && (
        <AudioRecognizeModal
          isOpen={showAudioRecognizeModal}
          file={uploadedAudioFile}
          currentScore={score}
          onOpen={openAudioRecognizeModal}
          onSelectFile={(f) => {
            setUploadedAudioFile(f);
            setKeepAudioRecognizeMounted(true);
          }}
          onApply={handleApplyRecognizedAudio}
          onClose={() => setShowAudioRecognizeModal(false)}
          onCancel={() => {
            setShowAudioRecognizeModal(false);
            setKeepAudioRecognizeMounted(false);
            setUploadedAudioFile(null);
          }}
          onBackgroundReady={(fileName) =>
            showToast(`Audio ready: "${fileName}" — click the badge to review`)
          }
        />
      )}
      {showChartModal && (
        <FingeringChartModal
          instrument={score.instrument}
          instrumentKey={score.instrumentKey}
          notationMode={score.notationMode}
          keyFifths={score.keyFifths}
          onClose={() => setShowChartModal(false)}
          onPreviewMidi={handlePreviewMidi}
        />
      )}
      {showReviewModal && coachReport && (
        <PracticeReviewModal
          report={coachReport}
          externalAudio={externalAudio}
          previousTakeScore={
            prevTakeScore && prevTakeScore.scoreTitle === coachReport.scoreTitle
              ? prevTakeScore.score
              : null
          }
          onClose={() => setShowReviewModal(false)}
          onRecordAgain={() => {
            setShowReviewModal(false);
            void startCoachTakeFrom(0);
          }}
          onDrillMeasure={handleDrillMeasureFromReview}
          onLaunchTrainerDrill={handleLaunchTrainerFromReview}
          onRhythmDrill={handleRhythmDrillFromReview}
          onDownloadTake={handleDownloadCoachTake}
          onAttachGuitarAsBacking={handleAttachCoachGuitarAsBacking}
        />
      )}
      {showMidiModal && (
        <MidiImportModal
          defaultInstrument={score.instrument}
          defaultInstrumentKey={score.instrumentKey}
          onImport={(imported) => {
            setShowMidiModal(false);
            setShowCover(false);
            setScore(imported);
            setHistoryPast([]);
            setHistoryFuture([]);
            setSelection({
              measureId: imported.measures[0]?.id ?? null,
              noteId: null,
              track: "lead",
            });
            showToast(
              `Imported MIDI "${imported.title}" (${imported.measures.length} bars)`
            );
          }}
          onClose={() => setShowMidiModal(false)}
        />
      )}
      {showTunerModal && (
        <TunerModal
          instrument={score.instrument}
          instrumentKey={score.instrumentKey}
          notationMode={score.notationMode}
          onClose={() => setShowTunerModal(false)}
        />
      )}
      {showTrainerModal && (
        <PracticeTrainerModal
          instrument={score.instrument}
          instrumentKey={score.instrumentKey}
          notationMode={score.notationMode}
          keyFifths={score.keyFifths}
          prescription={trainerPrescription}
          onClearPrescription={() => setTrainerPrescription(null)}
          onReturnAndRecord={handleReturnAndRecordFromTrainer}
          onClose={() => {
            setShowTrainerModal(false);
            setTrainerPrescription(null);
          }}
        />
      )}
      {showRhythmWidget && (
        <MetronomeDrumWidget
          isOpen={showRhythmWidget}
          onClose={() => setShowRhythmWidget(false)}
          scoreTempo={score.tempo}
          effectiveScoreTempo={
            appMode === "play" && practiceSpeed !== 1
              ? Math.max(30, Math.min(260, Math.round(score.tempo * practiceSpeed)))
              : score.tempo
          }
          scoreTimeSig={score.timeSignature}
          isScorePlaying={isPlaying}
          metroEnabled={metronomeOn}
          onMetroEnabledChange={setMetronomeOn}
          onStartScorePlayback={() => {
            if (!isPlaying) {
              handleTogglePlay(false);
            }
          }}
          onStopScorePlayback={() => {
            synth.stop();
            setIsPlaying(false);
            setIsPaused(false);
            setPlayingNoteId(null);
            setPlayingBackingNoteId(null);
          }}
          onSyncedMetroActiveChange={setRhythmSyncedMetro}
          onApplyTempoToScore={(nextBpm) => {
            handleUpdateScore({ tempo: nextBpm });
            showToast(`Sheet tempo synced to ${nextBpm} BPM`);
          }}
        />
      )}
      {showUpdateModal && (
        <UpdateModal
          checking={checkingUpdate}
          error={updateError}
          result={updateResult}
          onRecheck={() => void handleCheckUpdates(true)}
          onClose={() => setShowUpdateModal(false)}
        />
      )}
      </React.Suspense>

      {/* Wait-for-Note Live HUD */}
      {waitModeActive && waitTargets[waitQueueIdx] && (
        <div className="wait-mode-hud" data-editor-only="true">
          <div className="wait-hud-target">
            <span className="wait-hud-label">PLAY</span>
            <strong>{waitTargets[waitQueueIdx].label}</strong>
            <span className="wait-hud-bar">Bar {waitTargets[waitQueueIdx].barNumber}</span>
          </div>
          <div className="wait-hud-heard">
            <span className="wait-hud-label">HEARD</span>
            <strong>{waitReading ? waitReading.noteLabel : "—"}</strong>
            <span className="wait-hud-cents">
              {waitReading
                ? `${waitReading.centsOff > 0 ? "+" : ""}${waitReading.centsOff}¢`
                : "Listening…"}
            </span>
          </div>
          <div className="wait-hud-progress">
            {waitQueueIdx + 1} / {waitTargets.length}
          </div>
          <button
            type="button"
            className="ab-chip-btn"
            onClick={() => setWaitQueueIdx((i) => i + 1)}
          >
            Skip
          </button>
          <button type="button" className="ab-chip-btn" onClick={stopWaitMode}>
            Stop
          </button>
        </div>
      )}

      {/* Toast Notification */}
      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
}
