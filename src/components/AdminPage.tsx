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
  const [isDragging, setIsDragging] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [banner, setBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const showBanner = useCallback((kind: "ok" | "err", text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const fetchCatalog = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetch("/api/shared-library/list");
      if (!res.ok) throw new Error(`Failed to load catalog (${res.status})`);
      const data = (await res.json()) as { items: SharedSheetMeta[] };
      setItems(data.items || []);
    } catch (err) {
      showBanner("err", err instanceof Error ? err.message : "Failed to load shared library");
    } finally {
      setLoadingList(false);
    }
  }, [showBanner]);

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
    if (!token) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setUploading(true);
    let okCount = 0;
    const errors: string[] = [];

    for (const file of files) {
      try {
        const content = await file.text();
        const res = await fetch("/api/admin/upload", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ fileName: file.name, content }),
        });
        const data = (await res.json()) as { item?: SharedSheetMeta; error?: string };
        if (res.status === 401) {
          handleLogout();
          setLoginError("Session expired. Please sign in again.");
          setUploading(false);
          return;
        }
        if (!res.ok) {
          errors.push(`${file.name}: ${data.error || "Upload failed"}`);
        } else {
          okCount++;
        }
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : "Read failed"}`);
      }
    }

    setUploading(false);
    await fetchCatalog();

    if (errors.length === 0) {
      showBanner("ok", `Published ${okCount} sheet${okCount === 1 ? "" : "s"} to Shared Library!`);
    } else if (okCount > 0) {
      showBanner("err", `Uploaded ${okCount}, failed ${errors.length}: ${errors[0]}`);
    } else {
      showBanner("err", errors[0]);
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
          className={`admin-dropzone ${isDragging ? "is-dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files?.length) {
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
              if (e.target.files?.length) {
                void handleUploadFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
          <div className="admin-drop-icon">
            <UploadCloud size={28} />
          </div>
          <div className="admin-drop-copy">
            <strong>
              {uploading ? "Uploading & Validating Sheet(s)…" : "Drop FNote or MusicXML Sheets Here"}
            </strong>
            <span>
              Accepts <code>.fnote.json</code>, <code>.json</code>, and <code>.musicxml</code>{" "}
              (uploading an existing filename updates that sheet in place).
            </span>
          </div>
          <button
            type="button"
            className="admin-primary-btn"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <FileUp size={15} /> Choose Sheet File(s)
          </button>
        </section>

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
