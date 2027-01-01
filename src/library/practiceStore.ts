import { ScoreDocument } from "../types/music";

export interface PracticeHistoryEntry {
  id: string;
  scoreKey: string;
  title: string;
  instrument: string;
  accuracyPct: number;
  grade: string;
  timestampMs: number;
  tempo: number;
}

export interface ScoreSetlist {
  id: string;
  name: string;
  scoreKeys: string[];
  createdAtMs: number;
}

export interface PracticeStoreData {
  version: 1;
  favorites: string[];
  setlists: ScoreSetlist[];
  history: PracticeHistoryEntry[];
}

export interface LibraryPackPayload {
  format: "fnote-pack";
  version: 1;
  exportedAtMs: number;
  practiceStore: PracticeStoreData;
  scores: Array<{ fileName: string; score: ScoreDocument }>;
}

const STORAGE_KEY = "fnote.practiceStore.v1";
const MAX_HISTORY_ENTRIES = 120;

export function emptyPracticeStore(): PracticeStoreData {
  return {
    version: 1,
    favorites: [],
    setlists: [],
    history: [],
  };
}

/**
 * Derive a normalized, cross-device key for matching open scores against library entries.
 */
export function getScoreKey(item: {
  fileName?: string;
  title?: string;
  id?: string;
}): string {
  const base = (item.title || item.fileName || item.id || "untitled")
    .replace(/\.(fnote\.json|json|musicxml|xml)$/i, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "untitled";
}

function makeUid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeStore(raw: unknown): PracticeStoreData {
  if (!raw || typeof raw !== "object") return emptyPracticeStore();
  const obj = raw as Partial<PracticeStoreData>;
  const favorites = Array.isArray(obj.favorites)
    ? Array.from(new Set(obj.favorites.filter((k): k is string => typeof k === "string" && k.length > 0)))
    : [];
  const setlists: ScoreSetlist[] = Array.isArray(obj.setlists)
    ? obj.setlists
        .filter((s): s is ScoreSetlist => Boolean(s && typeof s.id === "string" && typeof s.name === "string"))
        .map((s) => ({
          id: s.id,
          name: s.name.trim() || "Untitled Setlist",
          scoreKeys: Array.isArray(s.scoreKeys)
            ? Array.from(new Set(s.scoreKeys.filter((k): k is string => typeof k === "string")))
            : [],
          createdAtMs: typeof s.createdAtMs === "number" ? s.createdAtMs : Date.now(),
        }))
    : [];
  const history: PracticeHistoryEntry[] = Array.isArray(obj.history)
    ? obj.history
        .filter(
          (h): h is PracticeHistoryEntry =>
            Boolean(h && typeof h.scoreKey === "string" && typeof h.accuracyPct === "number")
        )
        .slice(0, MAX_HISTORY_ENTRIES)
    : [];
  return { version: 1, favorites, setlists, history };
}

export function loadPracticeStore(): PracticeStoreData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyPracticeStore();
    return normalizeStore(JSON.parse(raw));
  } catch {
    return emptyPracticeStore();
  }
}

export function savePracticeStore(store: PracticeStoreData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota/private mode errors
  }
}

export function toggleFavorite(
  store: PracticeStoreData,
  scoreKey: string
): PracticeStoreData {
  const exists = store.favorites.includes(scoreKey);
  return {
    ...store,
    favorites: exists
      ? store.favorites.filter((k) => k !== scoreKey)
      : [...store.favorites, scoreKey],
  };
}

export function createSetlist(
  store: PracticeStoreData,
  name: string
): { store: PracticeStoreData; setlist: ScoreSetlist } {
  const setlist: ScoreSetlist = {
    id: makeUid("set"),
    name: name.trim() || "New Setlist",
    scoreKeys: [],
    createdAtMs: Date.now(),
  };
  return {
    store: {
      ...store,
      setlists: [...store.setlists, setlist],
    },
    setlist,
  };
}

export function deleteSetlist(
  store: PracticeStoreData,
  setlistId: string
): PracticeStoreData {
  return {
    ...store,
    setlists: store.setlists.filter((s) => s.id !== setlistId),
  };
}

export function toggleScoreInSetlist(
  store: PracticeStoreData,
  setlistId: string,
  scoreKey: string
): PracticeStoreData {
  return {
    ...store,
    setlists: store.setlists.map((s) => {
      if (s.id !== setlistId) return s;
      const has = s.scoreKeys.includes(scoreKey);
      return {
        ...s,
        scoreKeys: has
          ? s.scoreKeys.filter((k) => k !== scoreKey)
          : [...s.scoreKeys, scoreKey],
      };
    }),
  };
}

export function recordPracticeResult(
  store: PracticeStoreData,
  entry: Omit<PracticeHistoryEntry, "id">
): PracticeStoreData {
  const nextEntry: PracticeHistoryEntry = {
    ...entry,
    id: makeUid("hist"),
  };
  return {
    ...store,
    history: [nextEntry, ...store.history].slice(0, MAX_HISTORY_ENTRIES),
  };
}

export function getBestHistoryForScore(
  store: PracticeStoreData,
  scoreKey: string
): PracticeHistoryEntry | null {
  let best: PracticeHistoryEntry | null = null;
  for (const h of store.history) {
    if (h.scoreKey !== scoreKey) continue;
    if (!best || h.accuracyPct > best.accuracyPct) {
      best = h;
    }
  }
  return best;
}

export function mergePracticeStores(
  base: PracticeStoreData,
  incoming: PracticeStoreData
): PracticeStoreData {
  const favorites = Array.from(new Set([...base.favorites, ...incoming.favorites]));

  const setlistByName = new Map<string, ScoreSetlist>();
  for (const s of base.setlists) {
    setlistByName.set(s.name.toLowerCase(), { ...s, scoreKeys: [...s.scoreKeys] });
  }
  for (const s of incoming.setlists) {
    const key = s.name.toLowerCase();
    const existing = setlistByName.get(key);
    if (existing) {
      existing.scoreKeys = Array.from(new Set([...existing.scoreKeys, ...s.scoreKeys]));
    } else {
      setlistByName.set(key, { ...s, scoreKeys: [...s.scoreKeys] });
    }
  }

  const seenHist = new Set<string>();
  const mergedHist: PracticeHistoryEntry[] = [];
  for (const h of [...base.history, ...incoming.history]) {
    const sig = `${h.scoreKey}|${h.timestampMs}|${h.accuracyPct}`;
    if (seenHist.has(sig)) continue;
    seenHist.add(sig);
    mergedHist.push(h);
  }
  mergedHist.sort((a, b) => b.timestampMs - a.timestampMs);

  return {
    version: 1,
    favorites,
    setlists: Array.from(setlistByName.values()),
    history: mergedHist.slice(0, MAX_HISTORY_ENTRIES),
  };
}

export function exportLibraryPack(
  store: PracticeStoreData,
  scores: Array<{ fileName: string; score: ScoreDocument }>
): string {
  const payload: LibraryPackPayload = {
    format: "fnote-pack",
    version: 1,
    exportedAtMs: Date.now(),
    practiceStore: store,
    scores,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseLibraryPack(rawText: string): LibraryPackPayload {
  const parsed = JSON.parse(rawText) as Partial<LibraryPackPayload>;
  if (!parsed || parsed.format !== "fnote-pack") {
    throw new Error("Invalid file: expected an .fnote-pack.json backup.");
  }
  const scores = Array.isArray(parsed.scores)
    ? parsed.scores.filter(
        (s): s is { fileName: string; score: ScoreDocument } =>
          Boolean(s && s.score && Array.isArray(s.score.measures))
      )
    : [];
  return {
    format: "fnote-pack",
    version: 1,
    exportedAtMs: typeof parsed.exportedAtMs === "number" ? parsed.exportedAtMs : Date.now(),
    practiceStore: normalizeStore(parsed.practiceStore),
    scores,
  };
}
