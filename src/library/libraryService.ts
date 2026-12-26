import { ScoreDocument } from "../types/music";
import { parseMusicXMLToScore } from "../export/exporters";

export interface LibraryItem {
  fileName: string;
  filePath: string;
  format: "fnote" | "musicxml";
  title: string;
  subtitle: string;
  composer: string;
  instrument: string;
  instrumentKey: string;
  tempo: number;
  measureCount: number;
  modifiedMs: number;
  sizeBytes?: number;
  source?: "local" | "shared";
  remoteId?: string;
  remoteBaseUrl?: string;
  /** When browsing via Browser File System Access API (showDirectoryPicker) */
  browserFileHandle?: FileSystemFileHandle;
}

const LIBRARY_DIR_KEY = "fnote_library_dir_v1";
const SHARED_URL_KEY = "fnote_shared_library_url_v1";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getSavedLibraryDir(): string | null {
  try {
    return localStorage.getItem(LIBRARY_DIR_KEY);
  } catch {
    return null;
  }
}

export function saveLibraryDir(dir: string | null): void {
  try {
    if (dir) localStorage.setItem(LIBRARY_DIR_KEY, dir);
    else localStorage.removeItem(LIBRARY_DIR_KEY);
  } catch {
    // ignore
  }
}

export function getDefaultSharedLibraryUrl(): string {
  const envUrl =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_SHARED_LIBRARY_URL || "";
  if (envUrl.trim()) return envUrl.trim().replace(/\/+$/, "");
  if (isTauriRuntime()) {
    return "https://ffnote.vercel.app";
  }
  // On web, same-origin works automatically
  return "";
}

export function getSavedSharedLibraryUrl(): string {
  try {
    const saved = localStorage.getItem(SHARED_URL_KEY);
    if (saved !== null) {
      const clean = saved.trim().replace(/\/+$/, "");
      // Migrate previous vercel subdomain to new canonical domain
      if (clean === "https://fnote-indol.vercel.app") {
        localStorage.setItem(SHARED_URL_KEY, "https://ffnote.vercel.app");
        return "https://ffnote.vercel.app";
      }
      return clean;
    }
  } catch {
    // ignore
  }
  return getDefaultSharedLibraryUrl();
}

export function saveSharedLibraryUrl(url: string | null): void {
  try {
    if (url === null) localStorage.removeItem(SHARED_URL_KEY);
    else localStorage.setItem(SHARED_URL_KEY, url.trim().replace(/\/+$/, ""));
  } catch {
    // ignore
  }
}

function buildSharedEndpoint(baseUrl: string, endpointPath: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, "");
  return cleanBase ? `${cleanBase}${endpointPath}` : endpointPath;
}

/**
 * List sheets published in the Admin-Curated Shared Library (works from both Web and Desktop App).
 */
export async function listSharedLibraryScores(
  baseUrl: string = getSavedSharedLibraryUrl()
): Promise<{ baseUrl: string; items: LibraryItem[] }> {
  const url = buildSharedEndpoint(baseUrl, "/api/shared-library/list");
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Shared library unavailable (${res.status})`);
  }
  const data = (await res.json()) as {
    items: Array<{
      id: string;
      fileName: string;
      format: "fnote" | "musicxml";
      title: string;
      subtitle: string;
      composer: string;
      instrument: string;
      instrumentKey: string;
      tempo: number;
      measureCount: number;
      sizeBytes?: number;
      modifiedMs: number;
    }>;
  };

  const items: LibraryItem[] = (data.items || []).map((entry) => ({
    fileName: entry.fileName,
    filePath: `shared://${entry.id}`,
    format: entry.format,
    title: entry.title,
    subtitle: entry.subtitle,
    composer: entry.composer,
    instrument: entry.instrument,
    instrumentKey: entry.instrumentKey,
    tempo: entry.tempo,
    measureCount: entry.measureCount,
    sizeBytes: entry.sizeBytes,
    modifiedMs: entry.modifiedMs,
    source: "shared",
    remoteId: entry.id,
    remoteBaseUrl: baseUrl,
  }));

  return { baseUrl, items };
}

export async function getDefaultLibraryDir(): Promise<string> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("get_default_library_dir");
  }
  try {
    const res = await fetch("/api/library/default-dir");
    if (res.ok) {
      const data = (await res.json()) as { dir: string };
      return data.dir;
    }
  } catch {
    // fallback
  }
  return "scores";
}

function extractXmlTag(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].trim() : null;
}

function parseEntryFromText(
  fileName: string,
  filePath: string,
  text: string,
  modifiedMs: number,
  browserFileHandle?: FileSystemFileHandle
): LibraryItem | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".json")) {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.measures)) return null;
      return {
        fileName,
        filePath,
        format: "fnote",
        title: parsed.title || fileName,
        subtitle: parsed.subtitle || "",
        composer: parsed.composer || "",
        instrument: parsed.instrument || "ocarina-12",
        instrumentKey: parsed.instrumentKey || "AC",
        tempo: parsed.tempo || 100,
        measureCount: parsed.measures.length,
        modifiedMs,
        source: "local",
        browserFileHandle,
      };
    } catch {
      return null;
    }
  }
  if (lower.endsWith(".musicxml") || lower.endsWith(".xml")) {
    const title =
      extractXmlTag(text, "work-title") ||
      extractXmlTag(text, "movement-title") ||
      fileName;
    const measureCount = (text.match(/<measure\b/g) || []).length;
    return {
      fileName,
      filePath,
      format: "musicxml",
      title,
      subtitle: "MusicXML Score",
      composer: "",
      instrument: "ocarina-12",
      instrumentKey: "AC",
      tempo: 100,
      measureCount,
      modifiedMs,
      source: "local",
      browserFileHandle,
    };
  }
  return null;
}

/**
 * List scores from a filesystem path (Tauri Rust backend or Vite Dev API).
 */
export async function listLibraryScoresByPath(
  dir: string
): Promise<{ dir: string; items: LibraryItem[] }> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const items = await invoke<LibraryItem[]>("list_library_scores", { dir });
    return { dir, items: items.map((it) => ({ ...it, source: "local" })) };
  }
  const res = await fetch(`/api/library/list?dir=${encodeURIComponent(dir)}`);
  if (!res.ok) {
    throw new Error(`Could not read folder (${res.status})`);
  }
  const data = (await res.json()) as { dir: string; exists: boolean; items: LibraryItem[] };
  return { dir: data.dir, items: data.items.map((it) => ({ ...it, source: "local" })) };
}

/**
 * List scores from a browser FileSystemDirectoryHandle (Chrome/Edge showDirectoryPicker).
 */
export async function listLibraryScoresFromHandle(
  handle: FileSystemDirectoryHandle
): Promise<{ dir: string; items: LibraryItem[] }> {
  const items: LibraryItem[] = [];
  const iter = (handle as unknown as {
    values: () => AsyncIterable<FileSystemHandle>;
  }).values();

  for await (const entry of iter) {
    if (entry.kind !== "file") continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith(".json") && !lower.endsWith(".musicxml") && !lower.endsWith(".xml")) {
      continue;
    }
    const fh = entry as FileSystemFileHandle;
    try {
      const file = await fh.getFile();
      const text = await file.text();
      const parsed = parseEntryFromText(
        entry.name,
        `${handle.name}/${entry.name}`,
        text,
        file.lastModified,
        fh
      );
      if (parsed) items.push(parsed);
    } catch {
      // skip unreadable file
    }
  }
  items.sort((a, b) => b.modifiedMs - a.modifiedMs);
  return { dir: `[Folder] ${handle.name}`, items };
}

/**
 * Pick a library folder via Tauri native dialog or browser showDirectoryPicker.
 */
export async function pickLibraryFolder(): Promise<
  | { kind: "path"; dir: string }
  | { kind: "handle"; handle: FileSystemDirectoryHandle }
  | null
> {
  if (isTauriRuntime()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({ directory: true, multiple: false });
    if (!selected || Array.isArray(selected)) return null;
    return { kind: "path", dir: selected };
  }

  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker === "function") {
    try {
      const handle = await win.showDirectoryPicker({ mode: "readwrite" });
      return { kind: "handle", handle };
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Read and parse a LibraryItem (local or shared) into a full ScoreDocument.
 */
export async function loadLibraryItem(
  item: LibraryItem,
  fallbackScore: ScoreDocument
): Promise<ScoreDocument> {
  let text = "";

  if (item.source === "shared" && item.remoteId) {
    const base = item.remoteBaseUrl ?? getSavedSharedLibraryUrl();
    const url = buildSharedEndpoint(
      base,
      `/api/shared-library/file?id=${encodeURIComponent(item.remoteId)}`
    );
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch shared sheet (${res.status})`);
    const data = (await res.json()) as { content: string };
    text = data.content;
  } else if (item.browserFileHandle) {
    const file = await item.browserFileHandle.getFile();
    text = await file.text();
  } else if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    text = await invoke<string>("read_text_file", { path: item.filePath });
  } else {
    const res = await fetch(`/api/library/read?path=${encodeURIComponent(item.filePath)}`);
    if (!res.ok) throw new Error("Failed to read score file");
    const data = (await res.json()) as { content: string };
    text = data.content;
  }

  if (item.format === "fnote") {
    const parsed = JSON.parse(text) as ScoreDocument;
    if (!parsed || !Array.isArray(parsed.measures)) {
      throw new Error("Invalid FNote score file");
    }
    return parsed;
  }
  return parseMusicXMLToScore(text, fallbackScore);
}

function makeScoreFileName(title: string): string {
  const slug = (title || "untitled-score")
    .trim()
    .replace(/[<>:"/\\|?*]+/g, "")
    .replace(/\s+/g, "-")
    .toLowerCase();
  return `${slug || "untitled-score"}.fnote.json`;
}

/**
 * Save a ScoreDocument directly into the active local library folder.
 */
export async function saveScoreToLibrary(
  score: ScoreDocument,
  target: { kind: "path"; dir: string } | { kind: "handle"; handle: FileSystemDirectoryHandle }
): Promise<string> {
  const fileName = makeScoreFileName(score.title);
  const content = JSON.stringify(score, null, 2);

  if (target.kind === "handle") {
    const fh = await target.handle.getFileHandle(fileName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(content);
    await writable.close();
    return fileName;
  }

  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const sep = target.dir.includes("\\") ? "\\" : "/";
    const fullPath = `${target.dir.replace(/[\\/]+$/, "")}${sep}${fileName}`;
    await invoke("save_text_file", { path: fullPath, contents: content });
    return fileName;
  }

  const res = await fetch("/api/library/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dir: target.dir, fileName, content }),
  });
  if (!res.ok) {
    throw new Error("Failed to save score to library folder");
  }
  return fileName;
}
