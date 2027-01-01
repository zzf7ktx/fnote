import React, { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, Feather, FolderOpen, Music, RefreshCw, Sparkles } from "lucide-react";
import { LibraryItem } from "../library/libraryService";
import { INSTRUMENT_KEYS, INSTRUMENTS } from "../music/fingerings";
import { APP_VERSION } from "../services/updater";
import { InstrumentKey, InstrumentType } from "../types/music";

interface BookCoverProps {
  libraryDir: string;
  libraryItems: LibraryItem[];
  currentTitle: string;
  hasUpdate?: boolean;
  latestVersion?: string | null;
  onEnterPlay: () => void;
  onEnterCompose: () => void;
  onOpenLibraryItem: (item: LibraryItem, mode: "play" | "compose") => void;
  onChooseFolder: () => void;
  onCheckUpdates: () => void;
}

/**
 * Hand-crafted gold-foil crest illustrating a ceramic ocarina, brass tin whistle,
 * acoustic guitar rosette, and musical staff arc.
 */
function FolioEmblem() {
  return (
    <svg
      viewBox="0 0 220 148"
      width="210"
      height="140"
      className="folio-emblem-svg"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="goldFoil" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f6e2a8" />
          <stop offset="48%" stopColor="#d4a64a" />
          <stop offset="100%" stopColor="#9c7224" />
        </linearGradient>
        <linearGradient id="celadonFill" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#264b45" />
          <stop offset="100%" stopColor="#142d29" />
        </linearGradient>
      </defs>

      {/* Delicate acoustic rosette & celestial staff rings */}
      <circle cx="110" cy="74" r="64" fill="none" stroke="url(#goldFoil)" strokeWidth="0.9" strokeOpacity="0.45" />
      <circle className="folio-rosette-dashed" cx="110" cy="74" r="57" fill="none" stroke="url(#goldFoil)" strokeWidth="0.7" strokeDasharray="3 4" strokeOpacity="0.5" />
      <circle cx="110" cy="74" r="48" fill="none" stroke="url(#goldFoil)" strokeWidth="1.2" strokeOpacity="0.35" />

      {/* Flowing 5-line musical staff ribbon behind the instruments */}
      {[-8, -4, 0, 4, 8].map((dy) => (
        <path
          key={dy}
          d={`M 14 ${84 + dy} C 56 ${52 + dy}, 152 ${104 + dy}, 206 ${56 + dy}`}
          fill="none"
          stroke="url(#goldFoil)"
          strokeWidth="0.65"
          strokeOpacity="0.38"
        />
      ))}

      {/* Crossing Brass Tin Whistle (diagonal top-left to bottom-right) */}
      <g transform="rotate(28 110 74)">
        <rect
          x="36"
          y="69"
          width="148"
          height="9.5"
          rx="4.5"
          fill="#1b2a27"
          stroke="url(#goldFoil)"
          strokeWidth="1.4"
        />
        {/* Fipple mouthpiece */}
        <path
          d="M 36 69 L 22 70.5 L 22 77 L 36 78.5 Z"
          fill="url(#goldFoil)"
          fillOpacity="0.88"
        />
        {/* 6 whistle tone holes */}
        {[82, 95, 108, 126, 139, 152].map((cx) => (
          <circle
            key={cx}
            cx={cx}
            cy="73.7"
            r="2.1"
            fill="#0d1b18"
            stroke="url(#goldFoil)"
            strokeWidth="0.9"
          />
        ))}
      </g>

      {/* Centerpiece Ceramic 12-Hole Ocarina */}
      <g transform="translate(52, 27) scale(1.38)">
        <path
          d="M 10 35 C 8 24, 19 13, 38 9 C 54 6, 70 4, 78 5 C 81 5.5, 81 8.5, 78 13 C 71 23, 59 34, 48 39 L 45.5 52 C 45 54.5, 42.5 55.5, 40 55 C 37.5 54.5, 36.5 52.5, 36 50 L 34.5 41.5 C 22 43, 11 41.5, 10 35 Z"
          fill="url(#celadonFill)"
          stroke="url(#goldFoil)"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {/* Subtle kiln ceramic glaze highlight */}
        <path
          d="M 18 22 C 28 14, 48 10, 68 8"
          fill="none"
          stroke="#f6e2a8"
          strokeWidth="0.9"
          strokeOpacity="0.45"
          strokeLinecap="round"
        />
        {/* Left & Right ocarina holes */}
        {[
          [16.5, 34, 2.5],
          [23, 28.5, 2.6],
          [29.5, 23, 2.6],
          [36.5, 16.8, 2.4],
          [47, 27.2, 2.6],
          [53.8, 21.8, 2.6],
          [60.8, 16.5, 2.5],
          [68, 11.5, 2.1],
        ].map(([cx, cy, r], i) => (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r={r}
            fill="#0d1b18"
            stroke="url(#goldFoil)"
            strokeWidth="1.05"
          />
        ))}
        {/* Subholes */}
        <circle cx="29.2" cy="33.2" r="1.4" fill="#0d1b18" stroke="url(#goldFoil)" strokeWidth="0.85" />
        <circle cx="49.4" cy="17.2" r="1.4" fill="#0d1b18" stroke="url(#goldFoil)" strokeWidth="0.85" />
      </g>

      {/* Ornamental star flourishes */}
      <path className="folio-star folio-star-a" d="M 38 30 L 40 35 L 45 37 L 40 39 L 38 44 L 36 39 L 31 37 L 36 35 Z" fill="url(#goldFoil)" fillOpacity="0.75" />
      <path className="folio-star folio-star-b" d="M 184 106 L 185.5 110 L 189.5 111.5 L 185.5 113 L 184 117 L 182.5 113 L 178.5 111.5 L 182.5 110 Z" fill="url(#goldFoil)" fillOpacity="0.7" />
    </svg>
  );
}

export const BookCover: React.FC<BookCoverProps> = ({
  libraryDir,
  libraryItems,
  currentTitle,
  hasUpdate,
  latestVersion,
  onEnterPlay,
  onEnterCompose,
  onOpenLibraryItem,
  onChooseFolder,
  onCheckUpdates,
}) => {
  const featuredItems = libraryItems.slice(0, 4);
  const [isOpening, setIsOpening] = useState(false);
  const [openingTitle, setOpeningTitle] = useState<string>("");
  const openTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
      }
    };
  }, []);

  const triggerOpen = useCallback(
    (cb: () => void, targetTitle?: string) => {
      if (isOpening) return;
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduced) {
        cb();
        return;
      }
      setOpeningTitle(targetTitle || currentTitle || "FNote Songbook");
      setIsOpening(true);
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        cb();
      }, 760);
    },
    [currentTitle, isOpening]
  );

  return (
    <div className={`folio-cover-scene ${isOpening ? "is-opening" : ""}`}>
      {/* Warm desk ambient light & subtle wood table texture */}
      <div className="folio-book-wrapper">
        {/* Stacked creamy deckle page edges protruding on the right */}
        <div className="folio-page-edges" aria-hidden="true" />

        {/* Inner Archival Sheet Page revealed as the hardcover swings open */}
        <div className="folio-inside-page" aria-hidden="true">
          <div className="folio-inside-gutter" />
          <div className="folio-inside-shadow" />
          <div className="folio-inside-sheet">
            <div className="folio-inside-eyebrow">FNOTE · FOLIO SHEET</div>
            <div className="folio-inside-title">
              {openingTitle || currentTitle || "FNote Songbook"}
            </div>
            <div className="folio-inside-rule" />
            <svg
              viewBox="0 0 600 280"
              className="folio-inside-staves"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              {[24, 114, 204].map((y, idx) => (
                <g key={y} transform={`translate(0, ${y})`}>
                  {[0, 10, 20, 30, 40].map((dy) => (
                    <line
                      key={dy}
                      x1="28"
                      y1={dy}
                      x2="572"
                      y2={dy}
                      stroke="currentColor"
                      strokeWidth="1.05"
                      strokeOpacity="0.28"
                    />
                  ))}
                  {/* Left & right barlines */}
                  <line x1="28" y1="0" x2="28" y2="40" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.32" />
                  <line x1="210" y1="0" x2="210" y2="40" stroke="currentColor" strokeWidth="1" strokeOpacity="0.22" />
                  <line x1="392" y1="0" x2="392" y2="40" stroke="currentColor" strokeWidth="1" strokeOpacity="0.22" />
                  <line x1="572" y1="0" x2="572" y2="40" stroke="currentColor" strokeWidth={idx === 2 ? "2.2" : "1.2"} strokeOpacity="0.34" />
                  {/* Subtle clef curve */}
                  <path
                    d="M 48 44 C 52 38, 52 8, 49 -4 C 46 -8, 42 -1, 45 8 C 48 16, 56 20, 56 29 C 56 36, 48 40, 43 35 C 39 31, 41 24, 47 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeOpacity="0.3"
                    strokeLinecap="round"
                  />
                  {/* Faint engraved noteheads */}
                  {[
                    [92, 25 - (idx % 2) * 5],
                    [132, 20 - idx * 2],
                    [172, 15 + (idx % 2) * 5],
                    [248, 20],
                    [292, 15],
                    [336, 25],
                    [434, 15 + idx * 3],
                    [480, 20],
                    [526, 25 - idx * 3],
                  ].map(([cx, cy], nIdx) => (
                    <g key={nIdx}>
                      <ellipse
                        cx={cx}
                        cy={cy}
                        rx="5.2"
                        ry="3.8"
                        transform={`rotate(-18 ${cx} ${cy})`}
                        fill="currentColor"
                        fillOpacity="0.2"
                      />
                      <line
                        x1={cx + 4.4}
                        y1={cy}
                        x2={cx + 4.4}
                        y2={cy - 26}
                        stroke="currentColor"
                        strokeWidth="1.15"
                        strokeOpacity="0.2"
                      />
                    </g>
                  ))}
                </g>
              ))}
            </svg>
          </div>
        </div>

        {/* Staggered turning vellum flyleaf */}
        <div className="folio-turning-leaf" aria-hidden="true" />

        {/* 3D Hinged Cover Leaf (front hardcover + inside marbled endpaper back) */}
        <div className="folio-cover-leaf">
          {/* Hardcover Clothbound Book Front Face */}
          <div className="folio-hardcover">
          {/* Stitched Leather/Linen Spine on the left */}
          <div className="folio-spine" aria-hidden="true">
            <div className="spine-rib" />
            <div className="spine-rib" />
            <div className="spine-title-vertical">FNOTE · FOLIO</div>
            <div className="spine-rib" />
            <div className="spine-rib" />
          </div>

          {/* Brass Corner Clasps */}
          <span className="brass-corner tl" aria-hidden="true" />
          <span className="brass-corner tr" aria-hidden="true" />
          <span className="brass-corner bl" aria-hidden="true" />
          <span className="brass-corner br" aria-hidden="true" />

          {/* Main Embossed Cover Face */}
          <div className="folio-face">
            <div className="folio-inner-frame">
              {/* Top Edition Line */}
              <div className="folio-edition-bar">
                <span>EDITION I</span>
                <span className="folio-dot">✦</span>
                <span>OCARINA · SÁO TRÚC · TIN WHISTLE · GUITAR</span>
                <span className="folio-dot">✦</span>
                <span>ATELIER</span>
              </div>

              {/* Center Split: Left Crest & Title / Right Ex Libris Bookplate */}
              <div className="folio-content-grid">
                <div className="folio-hero-col">
                  <FolioEmblem />
                  <h1 className="folio-main-title">FNote</h1>
                  <p className="folio-tagline">
                    A Living Songbook &amp; Engraving Studio for Clay Winds and Acoustic Strings
                  </p>

                  <div className="folio-cta-row">
                    <button
                      type="button"
                      className="folio-btn-gold"
                      onClick={() => triggerOpen(onEnterPlay)}
                    >
                      <BookOpen size={16} />
                      <span>Open Songbook</span>
                      <small>Let&apos;s Play</small>
                    </button>
                    <button
                      type="button"
                      className="folio-btn-ghost"
                      onClick={() => triggerOpen(onEnterCompose)}
                    >
                      <Feather size={15} />
                      <span>Compose &amp; Engrave</span>
                    </button>
                  </div>
                </div>

                {/* Right Column: Archival Cream Vellum "Ex Libris" Bookplate with Library Sheets */}
                <div className="folio-bookplate">
                  <div className="bookplate-inner">
                    <div className="bookplate-header">
                      <span className="bookplate-latin">EX LIBRIS · SONGBOOK</span>
                      <button
                        type="button"
                        className="bookplate-folder-btn"
                        onClick={onChooseFolder}
                        title="Choose songbook folder"
                      >
                        <FolderOpen size={12} /> Change Folder
                      </button>
                    </div>

                    <div className="bookplate-path" title={libraryDir}>
                      {libraryDir || "scores/"}
                    </div>

                    <div className="bookplate-divider">
                      <span>Bound Sheets ({libraryItems.length})</span>
                    </div>

                    {featuredItems.length > 0 ? (
                      <div className="bookplate-list">
                        {featuredItems.map((item, idx) => {
                          const inst = INSTRUMENTS[item.instrument as InstrumentType];
                          const keyCfg = INSTRUMENT_KEYS[item.instrumentKey as InstrumentKey];
                          return (
                            <div
                              key={item.filePath}
                              className="bookplate-item"
                              style={{ "--item-idx": idx } as React.CSSProperties}
                            >
                              <button
                                type="button"
                                className="bookplate-item-main"
                                onClick={() => triggerOpen(() => onOpenLibraryItem(item, "play"), item.title)}
                              >
                                <span className="bookplate-item-title">{item.title}</span>
                                <span className="bookplate-item-meta">
                                  {inst?.shortName ?? item.instrument} ·{" "}
                                  {keyCfg?.shortLabel ?? item.instrumentKey} · {item.measureCount} bars
                                </span>
                              </button>
                              <button
                                type="button"
                                className="bookplate-edit-mini"
                                onClick={() => triggerOpen(() => onOpenLibraryItem(item, "compose"), item.title)}
                                title="Open in Compose mode"
                              >
                                <Feather size={12} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="bookplate-empty">
                        <Music size={18} />
                        <p>Your folio is ready for its first melody.</p>
                      </div>
                    )}

                    <div className="bookplate-footer">
                      <Sparkles size={12} />
                      <span>
                        Last opened: <strong>{currentTitle || "Untitled Melody"}</strong>
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Colophon */}
              <div className="folio-colophon">
                <span>
                  v{APP_VERSION} · 12-Hole · 6-Hole · 4-Hole · Sáo Trúc · Tin Whistle · Recorder · Live Guitar
                </span>
                <button
                  type="button"
                  className={`folio-update-btn ${hasUpdate ? "has-update" : ""}`}
                  onClick={onCheckUpdates}
                >
                  <RefreshCw size={11} />
                  {hasUpdate && latestVersion ? `Update v${latestVersion}` : "Check Updates"}
                </button>
              </div>
            </div>
          </div>
          </div>
          {/* Inside marbled linen endpaper (visible once cover swings past 90deg) */}
          <div className="folio-cover-back" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
};
