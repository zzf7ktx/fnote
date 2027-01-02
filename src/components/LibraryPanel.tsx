import React, { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FolderCog,
  FolderOpen,
  Globe,
  History,
  Link2,
  ListMusic,
  Music2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { LibraryItem } from "../library/libraryService";
import {
  getBestHistoryForScore,
  getScoreKey,
  PracticeStoreData,
} from "../library/practiceStore";
import { INSTRUMENT_KEYS, INSTRUMENTS } from "../music/fingerings";
import { InstrumentKey, InstrumentType } from "../types/music";

export type LibrarySourceTab = "shared" | "local";

interface LibraryPanelProps {
  activeSource: LibrarySourceTab;
  onChangeSource: (src: LibrarySourceTab) => void;
  folderLabel: string;
  isCustomHandle: boolean;
  localItems: LibraryItem[];
  localLoading: boolean;
  sharedItems: LibraryItem[];
  sharedLoading: boolean;
  sharedError: string | null;
  sharedServerUrl: string;
  onSetSharedServerUrl: (url: string) => void;
  onResetSharedServerUrl: () => void;
  activeFilePath: string | null;
  onClose: () => void;
  onOpenItem: (item: LibraryItem) => void;
  onChooseFolder: () => void;
  onSetFolderPath: (dir: string) => void;
  onResetDefaultFolder: () => void;
  onRefresh: () => void;
  onSaveCurrentToLibrary: () => void;
  practiceStore: PracticeStoreData;
  onToggleFavorite: (scoreKey: string) => void;
  onCreateSetlist: (name: string) => void;
  onDeleteSetlist: (setlistId: string) => void;
  onToggleScoreInSetlist: (setlistId: string, scoreKey: string) => void;
  onExportPack: () => void;
  onImportPack: (file: File) => void;
}

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  activeSource,
  onChangeSource,
  folderLabel,
  isCustomHandle,
  localItems,
  localLoading,
  sharedItems,
  sharedLoading,
  sharedError,
  sharedServerUrl,
  onSetSharedServerUrl,
  onResetSharedServerUrl,
  activeFilePath,
  onClose,
  onOpenItem,
  onChooseFolder,
  onSetFolderPath,
  onResetDefaultFolder,
  onRefresh,
  onSaveCurrentToLibrary,
  practiceStore,
  onToggleFavorite,
  onCreateSetlist,
  onDeleteSetlist,
  onToggleScoreInSetlist,
  onExportPack,
  onImportPack,
}) => {
  const [query, setQuery] = useState("");
  const [filterCat, setFilterCat] = useState<"all" | "fav" | "ocarina" | "flute" | "whistle" | "guitar">("all");
  const [selectedSetlistId, setSelectedSetlistId] = useState<string>("");
  const [addingSetlist, setAddingSetlist] = useState(false);
  const [newSetlistName, setNewSetlistName] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(folderLabel);
  const [editingServer, setEditingServer] = useState(false);
  const [serverDraft, setServerDraft] = useState(sharedServerUrl);
  const packInputRef = useRef<HTMLInputElement | null>(null);

  const items = activeSource === "shared" ? sharedItems : localItems;
  const loading = activeSource === "shared" ? sharedLoading : localLoading;
  const activeSetlist = useMemo(
    () => practiceStore.setlists.find((s) => s.id === selectedSetlistId) ?? null,
    [practiceStore.setlists, selectedSetlistId]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const sk = getScoreKey(item);
      if (filterCat === "fav" && !practiceStore.favorites.includes(sk)) return false;
      if (activeSetlist && !activeSetlist.scoreKeys.includes(sk)) return false;
      const isFlute = item.instrument === "sao-truc-6" || item.instrument === "sao-truc-10";
      const isWhistle =
        item.instrument === "tin-whistle" ||
        item.instrument === "recorder" ||
        item.instrument === "hulusi";
      const isGuitar = item.instrument === "guitar" || item.instrument === "kalimba-17";
      if (filterCat === "ocarina" && (isFlute || isWhistle || isGuitar)) return false;
      if (filterCat === "flute" && !isFlute) return false;
      if (filterCat === "whistle" && !isWhistle) return false;
      if (filterCat === "guitar" && !isGuitar) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.composer.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q)
      );
    });
  }, [activeSetlist, filterCat, items, practiceStore.favorites, query]);

  const serverDisplay =
    sharedServerUrl ||
    (typeof window !== "undefined" ? window.location.origin : "This Web Server");

  return (
    <aside className="library-sidebar">
      <div className="library-header">
        <div className="library-title-row">
          <div className="library-heading">
            <Music2 size={16} />
            <span>Song Library</span>
            <span className="library-count">{items.length}</span>
          </div>
          <div className="inline-actions">
            <button
              type="button"
              className="icon-btn-sm"
              onClick={onRefresh}
              title="Refresh library"
            >
              <RefreshCw size={13} className={loading ? "spin" : ""} />
            </button>
            <button
              type="button"
              className="icon-btn-sm"
              onClick={onClose}
              title="Close Library"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Source Switcher: Shared Online Library vs Local Folder */}
        <div className="library-source-tabs" role="tablist" aria-label="Library source">
          <button
            type="button"
            role="tab"
            aria-selected={activeSource === "shared"}
            className={`lib-source-tab ${activeSource === "shared" ? "is-active" : ""}`}
            onClick={() => onChangeSource("shared")}
            title="Curated shared sheet library accessible from web & desktop app"
          >
            <Globe size={13} /> Shared ({sharedItems.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSource === "local"}
            className={`lib-source-tab ${activeSource === "local" ? "is-active" : ""}`}
            onClick={() => onChangeSource("local")}
            title="Your local folder of sheets on this computer"
          >
            <FolderOpen size={13} /> Local ({localItems.length})
          </button>
        </div>

        {activeSource === "shared" ? (
          <div className="library-folder-box">
            <div className="library-folder-path" title={serverDisplay}>
              {serverDisplay}
            </div>
            <div className="library-folder-actions lib-shared-actions">
              <button
                type="button"
                className="btn-chip"
                onClick={() => {
                  setServerDraft(sharedServerUrl);
                  setEditingServer((v) => !v);
                }}
                title="Connect to a different FNote Shared Library server URL (for desktop app)"
              >
                <Link2 size={12} /> Server
              </button>
              <button
                type="button"
                className="btn-chip"
                onClick={onResetSharedServerUrl}
                title="Reset to default shared library server"
              >
                <RotateCcw size={12} /> Default
              </button>
            </div>

            {editingServer && (
              <form
                className="path-edit-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSetSharedServerUrl(serverDraft.trim());
                  setEditingServer(false);
                }}
              >
                <input
                  type="url"
                  className="text-input"
                  value={serverDraft}
                  onChange={(e) => setServerDraft(e.target.value)}
                  placeholder="https://your-fnote-server.com"
                  autoFocus
                />
                <button type="submit" className="btn-chip is-active">
                  Connect
                </button>
              </form>
            )}
          </div>
        ) : (
          <>
            {/* Local Folder bar */}
            <div className="library-folder-box">
              <div className="library-folder-path" title={folderLabel}>
                {folderLabel}
              </div>
              <div className="library-folder-actions">
                <button
                  type="button"
                  className="btn-chip"
                  onClick={onChooseFolder}
                  title="Choose any folder on your computer"
                >
                  <FolderOpen size={12} /> Folder
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={() => {
                    setPathDraft(isCustomHandle ? "" : folderLabel);
                    setEditingPath((v) => !v);
                  }}
                  title="Enter a folder path manually"
                >
                  <FolderCog size={12} /> Path
                </button>
                <button
                  type="button"
                  className="btn-chip"
                  onClick={onResetDefaultFolder}
                  title="Reset to default scores folder"
                >
                  <RotateCcw size={12} /> Default
                </button>
              </div>

              {editingPath && (
                <form
                  className="path-edit-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pathDraft.trim()) {
                      onSetFolderPath(pathDraft.trim());
                      setEditingPath(false);
                    }
                  }}
                >
                  <input
                    type="text"
                    className="text-input"
                    value={pathDraft}
                    onChange={(e) => setPathDraft(e.target.value)}
                    placeholder="C:\path\to\scores"
                    autoFocus
                  />
                  <button type="submit" className="btn-chip is-active">
                    Go
                  </button>
                </form>
              )}
            </div>

            {/* Save current score directly into active local folder */}
            <button
              type="button"
              className="btn-primary-soft full-width"
              style={{ marginTop: 8 }}
              onClick={onSaveCurrentToLibrary}
            >
              <Save size={14} /> Save Current Sheet to Library
            </button>
          </>
        )}

        {/* Search & filter */}
        <div className="library-search-wrap">
          <Search size={13} className="search-icon" />
          <input
            type="text"
            className="text-input library-search"
            placeholder={
              activeSource === "shared" ? "Search shared songs..." : "Search local songs..."
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="btn-grid-5 lib-cat-row" style={{ marginTop: 6 }}>
          <button
            type="button"
            className={`btn-chip ${filterCat === "all" ? "is-active" : ""}`}
            onClick={() => setFilterCat("all")}
          >
            All
          </button>
          <button
            type="button"
            className={`btn-chip ${filterCat === "fav" ? "is-active" : ""}`}
            onClick={() => setFilterCat("fav")}
            title="Show favorited songs"
          >
            ★ Fav
          </button>
          <button
            type="button"
            className={`btn-chip ${filterCat === "ocarina" ? "is-active" : ""}`}
            onClick={() => setFilterCat("ocarina")}
          >
            Ocarina
          </button>
          <button
            type="button"
            className={`btn-chip ${filterCat === "flute" ? "is-active" : ""}`}
            onClick={() => setFilterCat("flute")}
          >
            Sáo
          </button>
          <button
            type="button"
            className={`btn-chip ${filterCat === "whistle" ? "is-active" : ""}`}
            onClick={() => setFilterCat("whistle")}
          >
            Wind
          </button>
          <button
            type="button"
            className={`btn-chip ${filterCat === "guitar" ? "is-active" : ""}`}
            onClick={() => setFilterCat("guitar")}
          >
            Guitar
          </button>
        </div>

        {/* Setlists Bar */}
        <div className="lib-setlist-bar">
          <ListMusic size={12} className="lib-setlist-icon" />
          <select
            className="lib-setlist-select"
            value={selectedSetlistId}
            onChange={(e) => setSelectedSetlistId(e.target.value)}
            aria-label="Filter by Setlist"
          >
            <option value="">All Setlists</option>
            {practiceStore.setlists.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.scoreKeys.length})
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn-sm"
            onClick={() => setAddingSetlist((v) => !v)}
            title="Create a new setlist"
          >
            <Plus size={12} />
          </button>
          {activeSetlist && (
            <button
              type="button"
              className="icon-btn-sm"
              onClick={() => {
                onDeleteSetlist(activeSetlist.id);
                setSelectedSetlistId("");
              }}
              title={`Delete setlist "${activeSetlist.name}"`}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
        {addingSetlist && (
          <form
            className="path-edit-form"
            style={{ marginTop: 5 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (newSetlistName.trim()) {
                onCreateSetlist(newSetlistName.trim());
                setNewSetlistName("");
                setAddingSetlist(false);
              }
            }}
          >
            <input
              type="text"
              className="text-input"
              placeholder="Setlist name (e.g. Ghibli Night)"
              value={newSetlistName}
              onChange={(e) => setNewSetlistName(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn-chip is-active">
              Add
            </button>
          </form>
        )}
      </div>

      {/* Song List */}
      <div className="library-list">
        {loading ? (
          <div className="library-empty">
            {activeSource === "shared" ? "Loading shared library..." : "Scanning folder..."}
          </div>
        ) : activeSource === "shared" && sharedError ? (
          <div className="library-empty">
            <strong>Could not reach Shared Library</strong>
            <br />
            <span>{sharedError}</span>
            <br />
            <small>Click &ldquo;Server&rdquo; above to set your hosted FNote server URL.</small>
          </div>
        ) : filtered.length === 0 ? (
          <div className="library-empty">
            {activeSource === "shared" ? (
              <>No matching shared sheets.</>
            ) : (
              <>
                No matching sheets found.
                <br />
                Click <strong>Save Current Sheet to Library</strong> or drop{" "}
                <code>.fnote.json</code> / <code>.musicxml</code> files here.
              </>
            )}
          </div>
        ) : (
          filtered.map((item) => {
            const isActive = activeFilePath === item.filePath;
            const instDef = INSTRUMENTS[item.instrument as InstrumentType];
            const keyCfg = INSTRUMENT_KEYS[item.instrumentKey as InstrumentKey];
            const sk = getScoreKey(item);
            const isFav = practiceStore.favorites.includes(sk);
            const inSetlist = activeSetlist ? activeSetlist.scoreKeys.includes(sk) : false;
            const best = getBestHistoryForScore(practiceStore, sk);
            return (
              <div
                key={item.filePath}
                role="button"
                tabIndex={0}
                className={`library-card ${isActive ? "is-active" : ""}`}
                onClick={() => onOpenItem(item)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenItem(item);
                  }
                }}
              >
                <div className="library-card-top">
                  <span className="library-card-title">{item.title}</span>
                  <div className="lib-card-badges">
                    {best && (
                      <span
                        className="lib-grade-pill"
                        title={`Best Coach Take: Grade ${best.grade} (${best.accuracyPct}%) at ${best.tempo} BPM`}
                      >
                        {best.grade} · {best.accuracyPct}%
                      </span>
                    )}
                    <button
                      type="button"
                      className={`lib-fav-btn ${isFav ? "is-fav" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(sk);
                      }}
                      title={isFav ? "Remove from Favorites" : "Add to Favorites"}
                    >
                      <Star size={12} fill={isFav ? "currentColor" : "none"} />
                    </button>
                    {activeSetlist && (
                      <button
                        type="button"
                        className={`lib-fav-btn ${inSetlist ? "is-fav" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleScoreInSetlist(activeSetlist.id, sk);
                        }}
                        title={
                          inSetlist
                            ? `Remove from "${activeSetlist.name}"`
                            : `Add to "${activeSetlist.name}"`
                        }
                      >
                        {inSetlist ? "✓" : "+"}
                      </button>
                    )}
                    <span className={`format-pill fmt-${item.format}`}>
                      {item.format === "fnote" ? "FNote" : "XML"}
                    </span>
                  </div>
                </div>
                {item.subtitle && (
                  <div className="library-card-sub">{item.subtitle}</div>
                )}
                <div className="library-card-meta">
                  <span>
                    {instDef?.shortName ?? item.instrument} ·{" "}
                    {keyCfg?.shortLabel ?? item.instrumentKey}
                  </span>
                  <span>
                    ♩={item.tempo} · {item.measureCount} bars
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Collapsible Recent Practice History + Library Pack Backup */}
      <div className="lib-footer-box">
        {practiceStore.history.length > 0 && (
          <div className="lib-history-wrap">
            <button
              type="button"
              className="lib-history-toggle"
              onClick={() => setShowHistory((v) => !v)}
            >
              {showHistory ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <History size={12} />
              <span>Practice History ({practiceStore.history.length})</span>
            </button>
            {showHistory && (
              <div className="lib-history-list">
                {practiceStore.history.slice(0, 5).map((h) => (
                  <div key={h.id} className="lib-history-row">
                    <span className="lib-history-title">{h.title}</span>
                    <span className="lib-grade-pill">
                      {h.grade} · {h.accuracyPct}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="lib-pack-actions">
          <button
            type="button"
            className="btn-chip"
            onClick={onExportPack}
            title="Export Favorites, Setlists, Practice History, and current score to a portable .fnote-pack.json backup"
          >
            <Download size={12} /> Export Pack
          </button>
          <button
            type="button"
            className="btn-chip"
            onClick={() => packInputRef.current?.click()}
            title="Import a .fnote-pack.json backup from another device (Windows ↔ Android)"
          >
            <Upload size={12} /> Import Pack
          </button>
          <input
            ref={packInputRef}
            type="file"
            accept=".json,.fnote-pack.json"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportPack(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </aside>
  );
};
