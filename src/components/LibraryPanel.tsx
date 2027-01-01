import React, { useMemo, useState } from "react";
import {
  FolderCog,
  FolderOpen,
  Globe,
  Link2,
  Music2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  X,
} from "lucide-react";
import { LibraryItem } from "../library/libraryService";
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
}) => {
  const [query, setQuery] = useState("");
  const [filterCat, setFilterCat] = useState<"all" | "ocarina" | "flute" | "whistle" | "guitar">("all");
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(folderLabel);
  const [editingServer, setEditingServer] = useState(false);
  const [serverDraft, setServerDraft] = useState(sharedServerUrl);

  const items = activeSource === "shared" ? sharedItems : localItems;
  const loading = activeSource === "shared" ? sharedLoading : localLoading;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const isFlute = item.instrument === "sao-truc-6" || item.instrument === "sao-truc-10";
      const isWhistle = item.instrument === "tin-whistle" || item.instrument === "recorder";
      const isGuitar = item.instrument === "guitar";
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
  }, [filterCat, items, query]);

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
        <div className="btn-grid-5" style={{ marginTop: 6 }}>
          <button
            type="button"
            className={`btn-chip ${filterCat === "all" ? "is-active" : ""}`}
            onClick={() => setFilterCat("all")}
          >
            All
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
            Whistle
          </button>
          <button
            type="button"
            className={`btn-chip ${filterCat === "guitar" ? "is-active" : ""}`}
            onClick={() => setFilterCat("guitar")}
          >
            Guitar
          </button>
        </div>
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
              <>No shared sheets published yet.</>
            ) : (
              <>
                No sheets found in this folder.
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
            return (
              <button
                key={item.filePath}
                type="button"
                className={`library-card ${isActive ? "is-active" : ""}`}
                onClick={() => onOpenItem(item)}
              >
                <div className="library-card-top">
                  <span className="library-card-title">{item.title}</span>
                  <span className={`format-pill fmt-${item.format}`}>
                    {item.format === "fnote" ? "FNote" : "XML"}
                  </span>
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
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
