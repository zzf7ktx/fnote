import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileUp,
  Globe,
  KeyRound,
  LogOut,
  Music2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { INSTRUMENT_KEYS, INSTRUMENTS } from "../music/fingerings";
import { InstrumentKey, InstrumentType } from "../types/music";

interface SharedSheetMeta {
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
}

const ADMIN_TOKEN_KEY = "fnote_admin_token_v1";
const MAX_BATCH_FILES = 6;
const MAX_BATCH_BYTES = 2.2 * 1024 * 1024; // stay well below Vercel's 4.5 MB limit
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

interface UploadItemState {
  file: File;
  fileName: string;
  status: "pending" | "uploading" | "done" | "error";
  error?: string;
}

interface UploadPayloadItem {
  file: File;
  fileName: string;
  content: string;
  payloadBytes: number;
}

async function parseJsonSafe<T>(res: Response): Promise<{ ok: boolean; data: T | null; error?: string }> {
  const text = await res.text();
  if (!text) {
    return { ok: false, data: null, error: `HTTP ${res.status} ${res.statusText}`.trim() };
  }
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    const snippet = text.replace(/\s+/g, " ").trim().slice(0, 140);
    return {
      ok: false,
      data: null,
      error: `HTTP ${res.status}: ${snippet || res.statusText || "Invalid response"}`,
    };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const AdminPage: React.FC = () => {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(ADMIN_TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [checkingSession, setCheckingSession] = useState(Boolean(token));
  const [usingDefaultPassword, setUsingDefaultPassword] = useState(false);
  const [storageMode, setStorageMode] = useState<string>("local-disk");

  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [items, setItems] = useState<SharedSheetMeta[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [query, setQuery] = useState("");
  const [uploading, setUploading] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<UploadItemState[]>([]);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [banner, setBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadingRef = useRef(false);

  const showBanner = useCallback((kind: "ok" | "err", text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, kind === "err" ? 8000 : 4500);
  }, []);

  const fetchCatalog = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetch("/api/shared-library/list", { cache: "no-store" });
      const parsed = await parseJsonSafe<{ items?: SharedSheetMeta[]; error?: string }>(res);
      if (!res.ok) {
        throw new Error(parsed.data?.error || parsed.error || `Failed to load catalog (${res.status})`);
      }
      setItems(parsed.data?.items || []);
    } catch (err) {
      showBanner("err", err instanceof Error ? err.message : "Failed to load shared library");
    } finally {
      setLoadingList(false);
    }
  }, [showBanner]);

  const handleRebuildCatalog = useCallback(async () => {
    if (!token || syncingCatalog || uploadingRef.current) return;
    setSyncingCatalog(true);
    try {
      const res = await fetch("/api/admin/rebuild-catalog", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const parsed = await parseJsonSafe<{ items?: SharedSheetMeta[]; error?: string }>(res);
      if (res.status === 401) {
        handleLogout();
        setLoginError("Session expired. Please sign in again.");
        return;
      }
      if (!res.ok) {
        showBanner("err", parsed.data?.error || parsed.error || "Failed to sync catalog");
        return;
      }
      setItems(parsed.data?.items || []);
      showBanner("ok", `Catalog synced (${parsed.data?.items?.length ?? 0} sheets).`);
    } catch (err) {
      showBanner("err", err instanceof Error ? err.message : "Failed to sync catalog");
    } finally {
      setSyncingCatalog(false);
    }
  }, [showBanner, syncingCatalog, token]);

  // Verify existing session token on mount
  useEffect(() => {
    if (!token) {
      setCheckingSession(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/admin/session", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error("Expired");
        const data = (await res.json()) as {
          authenticated: boolean;
          usingDefaultPassword?: boolean;
          storageMode?: string;
        };
        if (!cancelled) {
          setUsingDefaultPassword(Boolean(data.usingDefaultPassword));
          if (data.storageMode) setStorageMode(data.storageMode);
          setCheckingSession(false);
          void fetchCatalog();
        }
      } catch {
        if (!cancelled) {
          try {
            sessionStorage.removeItem(ADMIN_TOKEN_KEY);
          } catch {
            // ignore
          }
          setToken(null);
          setCheckingSession(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchCatalog, token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) return;
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        token?: string;
        usingDefaultPassword?: boolean;
        storageMode?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setLoginError(data.error || "Invalid admin password");
        return;
      }
      try {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
      } catch {
        // ignore
      }
      setToken(data.token);
      setUsingDefaultPassword(Boolean(data.usingDefaultPassword));
      if (data.storageMode) setStorageMode(data.storageMode);
      setPassword("");
      void fetchCatalog();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Could not reach admin server");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = () => {
    try {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      // ignore
    }
    setToken(null);
    setItems([]);
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    if (!token || uploadingRef.current) return;
    const rawFiles = Array.from(fileList);
    if (rawFiles.length === 0) return;

    // Deduplicate by filename (last selected copy wins)
    const deduped = new Map<string, File>();
    for (const file of rawFiles) {
      deduped.set(file.name, file);
    }
    const files = Array.from(deduped.values());

    uploadingRef.current = true;
    setUploading(true);
    setUploadQueue(files.map((file) => ({ file, fileName: file.name, status: "pending" })));
    setUploadProgress({ done: 0, total: files.length });

    const setFileStatus = (fileName: string, status: UploadItemState["status"], error?: string) => {
      setUploadQueue((prev) =>
        prev.map((entry) =>
          entry.fileName === fileName ? { ...entry, status, error } : entry
        )
      );
    };

    const readItems: UploadPayloadItem[] = [];
    let okCount = 0;
    let errCount = 0;
    let firstError = "";

    const markDone = (fileName: string) => {
      okCount++;
      setFileStatus(fileName, "done");
      setUploadProgress({ done: okCount + errCount, total: files.length });
    };
    const markError = (fileName: string, error: string) => {
      errCount++;
      if (!firstError) firstError = `${fileName}: ${error}`;
      setFileStatus(fileName, "error", error);
      setUploadProgress({ done: okCount + errCount, total: files.length });
    };

    for (const file of files) {
      try {
        const content = await file.text();
        const payloadBytes = new Blob([JSON.stringify({ fileName: file.name, content })]).size;
        readItems.push({ file, fileName: file.name, content, payloadBytes });
      } catch (err) {
        markError(file.name, err instanceof Error ? err.message : "Could not read file");
      }
    }

    // Group into payload-safe chunks (<= 6 files and <= 2.2 MB JSON body)
    const chunks: UploadPayloadItem[][] = [];
    let curChunk: UploadPayloadItem[] = [];
    let curBytes = 0;
    for (const entry of readItems) {
      if (
        curChunk.length > 0 &&
        (curChunk.length >= MAX_BATCH_FILES || curBytes + entry.payloadBytes > MAX_BATCH_BYTES)
      ) {
        chunks.push(curChunk);
        curChunk = [];
        curBytes = 0;
      }
      curChunk.push(entry);
      curBytes += entry.payloadBytes;
    }
    if (curChunk.length > 0) chunks.push(curChunk);

    type BatchResponse = {
      items?: SharedSheetMeta[];
      errors?: Array<{ fileName: string; error: string }>;
      catalog?: SharedSheetMeta[];
      error?: string;
    };

    const postChunkWithRetry = async (
      chunk: UploadPayloadItem[]
    ): Promise<
      | { kind: "auth-expired" }
      | { kind: "ok"; data: BatchResponse }
      | { kind: "fail"; status: number; error: string }
    > => {
      const payload = JSON.stringify({
        files: chunk.map(({ fileName, content }) => ({ fileName, content })),
      });
      let lastStatus = 0;
      let lastError = "Upload failed";
      const delays = [400, 1000];

      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          const res = await fetch("/api/admin/upload", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            cache: "no-store",
            body: payload,
          });
          if (res.status === 401) {
            return { kind: "auth-expired" };
          }
          const parsed = await parseJsonSafe<BatchResponse>(res);
          if (res.ok && parsed.ok && parsed.data) {
            return { kind: "ok", data: parsed.data };
          }
          lastStatus = res.status;
          lastError = parsed.data?.error || parsed.error || `Upload failed (${res.status})`;
          if (!RETRYABLE_STATUSES.has(res.status) || attempt === delays.length) {
            return { kind: "fail", status: lastStatus, error: lastError };
          }
        } catch (err) {
          lastStatus = 0;
          lastError = err instanceof Error ? err.message : "Network error";
          if (attempt === delays.length) {
            return { kind: "fail", status: lastStatus, error: lastError };
          }
        }
        await sleep(delays[attempt]);
      }
      return { kind: "fail", status: lastStatus, error: lastError };
    };

    const processChunk = async (chunk: UploadPayloadItem[]): Promise<boolean> => {
      for (const entry of chunk) setFileStatus(entry.fileName, "uploading");
      const result = await postChunkWithRetry(chunk);
      if (result.kind === "auth-expired") {
        handleLogout();
        setLoginError("Session expired. Please sign in again.");
        return false;
      }
      if (result.kind === "ok") {
        const errByName = new Map<string, string>();
        for (const e of result.data.errors || []) {
          errByName.set(e.fileName, e.error);
        }
        const okSet = new Set((result.data.items || []).map((it) => it.fileName));
        for (const entry of chunk) {
          const errMsg = errByName.get(entry.fileName);
          if (errMsg) {
            markError(entry.fileName, errMsg);
          } else if (okSet.has(entry.fileName) || errByName.size === 0) {
            markDone(entry.fileName);
          } else {
            markError(entry.fileName, "Upload did not confirm this file");
          }
        }
        if (Array.isArray(result.data.catalog)) {
          setItems(result.data.catalog);
        }
        return true;
      }

      // If a multi-file chunk failed (413 or transient 5xx), isolate by retrying individually
      if (chunk.length > 1 && (result.status === 413 || result.status >= 500 || result.status === 0)) {
        for (const single of chunk) {
          const ok = await processChunk([single]);
          if (!ok) return false;
        }
        return true;
      }

      for (const entry of chunk) {
        markError(entry.fileName, result.error);
      }
      return true;
    };

    let completedAll = true;
    for (const chunk of chunks) {
      const ok = await processChunk(chunk);
      if (!ok) {
        completedAll = false;
        break;
      }
    }

    uploadingRef.current = false;
    setUploading(false);

    if (!completedAll) return;

    await fetchCatalog();

    if (errCount === 0) {
      showBanner("ok", `Published ${okCount} sheet${okCount === 1 ? "" : "s"} to Shared Library!`);
    } else if (okCount > 0) {
      showBanner("err", `Uploaded ${okCount}, failed ${errCount}: ${firstError}`);
    } else {
      showBanner("err", firstError || "Upload failed");
    }
  };

  const handleRetryFailed = () => {
    const failedFiles = uploadQueue
      .filter((entry) => entry.status === "error")
      .map((entry) => entry.file);
    if (failedFiles.length > 0) {
      void handleUploadFiles(failedFiles);
    }
  };

  const handleDeleteSheet = async (id: string) => {
    if (!token) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/admin/sheet?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { deleted?: string; error?: string };
      if (res.status === 401) {
        handleLogout();
        setLoginError("Session expired. Please sign in again.");
        return;
      }
      if (!res.ok) {
        showBanner("err", data.error || "Failed to remove sheet");
        return;
      }
      setConfirmDeleteId(null);
      setItems((prev) => prev.filter((x) => x.id !== id));
      showBanner("ok", `Removed "${id}" from Shared Library`);
    } catch (err) {
      showBanner("err", err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  };

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.subtitle.toLowerCase().includes(q) ||
        it.composer.toLowerCase().includes(q) ||
        it.fileName.toLowerCase().includes(q)
    );
  }, [items, query]);

  const totalBytes = useMemo(
    () => items.reduce((sum, it) => sum + (it.sizeBytes || 0), 0),
    [items]
  );

  const serverOrigin = typeof window !== "undefined" ? window.location.origin : "";

  const handleCopyServerUrl = () => {
    if (!serverOrigin) return;
    void navigator.clipboard?.writeText(serverOrigin);
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1800);
  };

  if (checkingSession) {
    return (
      <div className="admin-shell">
        <div className="admin-login-card">
          <div className="admin-vault-emblem">
            <ShieldCheck size={28} />
          </div>
          <h1>Verifying Admin Session…</h1>
        </div>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="admin-shell">
        <form className="admin-login-card" onSubmit={handleLogin}>
          <div className="admin-vault-emblem">
            <KeyRound size={26} />
          </div>
          <span className="admin-eyebrow">WEB-ONLY PRIVATE VAULT</span>
          <h1>FNote Library Admin</h1>
          <p className="admin-login-sub">
            Sign in to upload or remove sheets in the public Shared Library accessible by web and
            desktop app users.
          </p>

          <label className="admin-field">
            <span>Admin Password</span>
            <input
              type="password"
              className="text-input admin-pw-input"
              placeholder="Enter admin password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
          </label>

          {loginError && <div className="admin-error-box">{loginError}</div>}

          <button
            type="submit"
            className="admin-primary-btn full-width"
            disabled={loggingIn || !password.trim()}
          >
            <ShieldCheck size={15} />
            {loggingIn ? "Signing in…" : "Unlock Admin Vault"}
          </button>

          <a href="/" className="admin-back-link">
            ← Return to FNote Sheet Studio
          </a>
        </form>
      </div>
    );
  }

  return (
    <div className="admin-shell admin-dashboard-shell">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <img src="/favicon.svg" alt="" className="brand-icon" />
          <div>
            <div className="admin-topbar-title">FNote Shared Library — Admin Vault</div>
            <div className="admin-topbar-sub">
              Private Web Management · Upload &amp; Curate Public Sheets
            </div>
          </div>
        </div>
        <div className="admin-topbar-right">
          <a href="/" className="top-btn" style={{ textDecoration: "none" }}>
            <ExternalLink size={14} /> Open Public App
          </a>
          <button type="button" className="top-btn" onClick={handleLogout}>
            <LogOut size={14} /> Sign Out
          </button>
        </div>
      </header>

      <main className="admin-main">
        {storageMode === "readonly-vercel" && (
          <div className="admin-warning-banner">
            <AlertTriangle size={16} />
            <span>
              <strong>Read-only on Vercel:</strong> Connect a free{" "}
              <strong>Vercel Blob Store</strong> in your Vercel Project Dashboard (
              <code>Storage → Create Database → Blob → Connect to Project</code>) and redeploy to
              enable persistent sheet uploads &amp; removals.
            </span>
          </div>
        )}

        {usingDefaultPassword && (
          <div className="admin-warning-banner">
            <AlertTriangle size={16} />
            <span>
              Using default local password (<code>fnote-admin</code>). Set environment variable{" "}
              <code>FNOTE_ADMIN_PASSWORD</code> before hosting publicly.
            </span>
          </div>
        )}

        {banner && (
          <div className={`admin-status-banner kind-${banner.kind}`}>{banner.text}</div>
        )}

        {/* Stats + Connection URL Strip */}
        <section className="admin-stats-grid">
          <div className="admin-stat-card">
            <span className="metric-label">Published Sheets</span>
            <strong className="metric-val">{items.length}</strong>
            <span className="metric-sub">Live in Shared Library</span>
          </div>
          <div className="admin-stat-card">
            <span className="metric-label">Catalog Size</span>
            <strong className="metric-val">{formatBytes(totalBytes)}</strong>
            <span className="metric-sub">JSON &amp; MusicXML files</span>
          </div>
          <div className="admin-stat-card admin-stat-wide">
            <span className="metric-label">
              <Globe size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
              Desktop App Server URL
            </span>
            <div className="admin-url-row">
              <code>{serverOrigin}</code>
              <button
                type="button"
                className="btn-chip"
                onClick={handleCopyServerUrl}
                title="Copy server URL for Desktop App users"
              >
                {copiedUrl ? <Check size={12} /> : <Copy size={12} />}
                {copiedUrl ? "Copied" : "Copy"}
              </button>
            </div>
            <span className="metric-sub">
              Desktop users can paste this URL in Library → Shared → Server
            </span>
          </div>
        </section>

        {/* Upload Dropzone */}
        <section
          className={`admin-dropzone ${isDragging ? "is-dragging" : ""} ${uploading ? "is-uploading" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploadingRef.current) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (!uploadingRef.current && e.dataTransfer.files?.length) {
              void handleUploadFiles(e.dataTransfer.files);
            }
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.fnote.json,.musicxml,.xml"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              if (!uploadingRef.current && e.target.files?.length) {
                void handleUploadFiles(e.target.files);
              }
              e.target.value = "";
            }}
          />
          <div className="admin-drop-icon">
            <UploadCloud size={28} />
          </div>
          <div className="admin-drop-copy">
            <strong>
              {uploading && uploadProgress
                ? `Uploading ${uploadProgress.done} / ${uploadProgress.total} Sheet${uploadProgress.total === 1 ? "" : "s"}…`
                : "Drop FNote or MusicXML Sheets Here"}
            </strong>
            <span>
              Accepts <code>.fnote.json</code>, <code>.json</code>, and <code>.musicxml</code>{" "}
              (batched safely with automatic retries).
            </span>
          </div>
          <button
            type="button"
            className="admin-primary-btn"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <FileUp size={15} /> {uploading ? "Uploading…" : "Choose Sheet File(s)"}
          </button>
        </section>

        {uploadQueue.length > 0 && (() => {
          const failedCount = uploadQueue.filter((q) => q.status === "error").length;
          const pct = uploadProgress && uploadProgress.total > 0
            ? Math.round((uploadProgress.done / uploadProgress.total) * 100)
            : 0;
          return (
            <section className="admin-upload-queue">
              <div className="admin-upload-queue-header">
                <span>
                  {uploading
                    ? `Uploading batch (${uploadProgress?.done ?? 0}/${uploadProgress?.total ?? uploadQueue.length})…`
                    : failedCount > 0
                    ? `Upload finished with ${failedCount} failure${failedCount === 1 ? "" : "s"}`
                    : `Uploaded ${uploadQueue.length} sheet${uploadQueue.length === 1 ? "" : "s"}`}
                </span>
                <div className="admin-upload-queue-actions">
                  {!uploading && failedCount > 0 && (
                    <button type="button" className="btn-chip" onClick={handleRetryFailed}>
                      <RefreshCw size={12} /> Retry Failed ({failedCount})
                    </button>
                  )}
                  {!uploading && (
                    <button
                      type="button"
                      className="btn-chip"
                      onClick={() => {
                        setUploadQueue([]);
                        setUploadProgress(null);
                      }}
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
              {uploading && (
                <div className="admin-upload-progress-track">
                  <div className="admin-upload-progress-fill" style={{ width: `${pct}%` }} />
                </div>
              )}
              <ul className="admin-upload-queue-list">
                {uploadQueue.map((entry) => (
                  <li key={entry.fileName} className={`is-${entry.status}`}>
                    <span className="admin-upload-file">{entry.fileName}</span>
                    <span className="admin-upload-state">
                      {entry.status === "done"
                        ? "Published"
                        : entry.status === "uploading"
                        ? "Uploading…"
                        : entry.status === "pending"
                        ? "Queued"
                        : entry.error || "Failed"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })()}

        {/* Published Catalog */}
        <section className="admin-catalog-card">
          <div className="admin-catalog-header">
            <div className="admin-catalog-title">
              <Music2 size={16} />
              <h2>Published Shared Library ({filteredItems.length})</h2>
            </div>
            <div className="admin-catalog-tools">
              <div className="library-search-wrap" style={{ marginTop: 0, width: 240 }}>
                <Search size={13} className="search-icon" />
                <input
                  type="text"
                  className="text-input library-search"
                  placeholder="Filter catalog..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn-chip"
                disabled={syncingCatalog || uploading}
                onClick={() => void handleRebuildCatalog()}
                title="Rebuild catalog index from stored sheet files"
              >
                <RefreshCw size={12} className={syncingCatalog ? "spin" : ""} /> Sync Catalog
              </button>
              <button
                type="button"
                className="btn-chip"
                onClick={() => void fetchCatalog()}
                title="Refresh catalog"
              >
                <RefreshCw size={12} className={loadingList ? "spin" : ""} /> Refresh
              </button>
            </div>
          </div>

          {loadingList && items.length === 0 ? (
            <div className="admin-empty">Loading shared library…</div>
          ) : filteredItems.length === 0 ? (
            <div className="admin-empty">
              No sheets in the Shared Library yet. Upload a <code>.fnote.json</code> or{" "}
              <code>.musicxml</code> file above!
            </div>
          ) : (
            <div className="admin-sheet-list">
              {filteredItems.map((item) => {
                const instDef = INSTRUMENTS[item.instrument as InstrumentType];
                const keyCfg = INSTRUMENT_KEYS[item.instrumentKey as InstrumentKey];
                const isConfirming = confirmDeleteId === item.id;
                return (
                  <div key={item.id} className="admin-sheet-row">
                    <div className="admin-sheet-info">
                      <div className="admin-sheet-title-row">
                        <strong>{item.title}</strong>
                        <span className={`format-pill fmt-${item.format}`}>
                          {item.format === "fnote" ? "FNote" : "XML"}
                        </span>
                        <span className="admin-file-pill">{item.fileName}</span>
                      </div>
                      {item.subtitle && (
                        <div className="admin-sheet-sub">{item.subtitle}</div>
                      )}
                      <div className="admin-sheet-meta">
                        <span>
                          {instDef?.name ?? item.instrument} ·{" "}
                          {keyCfg?.shortLabel ?? item.instrumentKey}
                        </span>
                        <span>♩={item.tempo}</span>
                        <span>{item.measureCount} bars</span>
                        <span>{formatBytes(item.sizeBytes)}</span>
                        <span>
                          Updated {new Date(item.modifiedMs).toLocaleDateString()}
                        </span>
                      </div>
                    </div>

                    <div className="admin-sheet-actions">
                      <a
                        href={`/?sheet=${encodeURIComponent(item.id)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-chip"
                        style={{ textDecoration: "none" }}
                        title="Open this sheet in the public FNote app"
                      >
                        <ExternalLink size={12} /> Open
                      </a>

                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            className="admin-danger-btn"
                            disabled={deletingId === item.id}
                            onClick={() => void handleDeleteSheet(item.id)}
                          >
                            {deletingId === item.id ? "Removing…" : "Confirm Remove"}
                          </button>
                          <button
                            type="button"
                            className="btn-chip"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn-chip danger"
                          onClick={() => setConfirmDeleteId(item.id)}
                          title="Remove from Shared Library"
                        >
                          <Trash2 size={12} /> Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
