import React from "react";
import { getGuitarChordVoicing } from "../music/guitarChords";

interface GuitarChordDiagramProps {
  symbol: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  asSvgGroup?: boolean;
  highlight?: boolean;
}

/**
 * Crisp 6-string guitar chord fretboard diagram (viewBox 0 0 68 82).
 */
export const GuitarChordDiagram: React.FC<GuitarChordDiagramProps> = ({
  symbol,
  x = 0,
  y = 0,
  width = 68,
  height = 82,
  asSvgGroup = false,
  highlight = false,
}) => {
  const voicing = getGuitarChordVoicing(symbol);
  const scaleX = width / 68;
  const scaleY = height / 82;

  const gridLeft = 14;
  const gridTop = 26;
  const stringGap = 8.4; // 5 gaps = 42px wide (14..56)
  const fretGap = 12; // 4 frets = 48px tall (26..74)
  const gridW = stringGap * 5;
  const gridH = fretGap * 4;

  const accent = highlight ? "#0f766e" : "#9a3412";
  const ink = "#1c1714";

  const inner = (
    <g>
      {/* Chord Name */}
      <text
        x={35}
        y={13}
        textAnchor="middle"
        fontSize={12.5}
        fontWeight={800}
        fontFamily="system-ui, -apple-system, sans-serif"
        fill={accent}
      >
        {symbol}
      </text>

      {!voicing ? (
        <g>
          <rect
            x={gridLeft}
            y={gridTop}
            width={gridW}
            height={gridH}
            rx={4}
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth={1}
          />
          <text
            x={gridLeft + gridW / 2}
            y={gridTop + gridH / 2 + 4}
            textAnchor="middle"
            fontSize={9}
            fill="#64748b"
          >
            Custom
          </text>
        </g>
      ) : (
        <g>
          {/* Nut or Base Fret Label */}
          {voicing.baseFret === 1 ? (
            <line
              x1={gridLeft - 0.5}
              y1={gridTop}
              x2={gridLeft + gridW + 0.5}
              y2={gridTop}
              stroke={ink}
              strokeWidth={3.2}
            />
          ) : (
            <text
              x={gridLeft - 4}
              y={gridTop + fretGap * 0.72}
              textAnchor="end"
              fontSize={8.5}
              fontWeight={700}
              fontFamily="system-ui, sans-serif"
              fill="#475569"
            >
              {voicing.baseFret}fr
            </text>
          )}

          {/* Horizontal fret lines */}
          {[0, 1, 2, 3, 4].map((f) => (
            <line
              key={`f-${f}`}
              x1={gridLeft}
              y1={gridTop + f * fretGap}
              x2={gridLeft + gridW}
              y2={gridTop + f * fretGap}
              stroke="#64748b"
              strokeWidth={f === 0 ? 1.2 : 0.95}
            />
          ))}

          {/* Vertical string lines (6 strings, low E to high e) */}
          {[0, 1, 2, 3, 4, 5].map((s) => (
            <line
              key={`s-${s}`}
              x1={gridLeft + s * stringGap}
              y1={gridTop}
              x2={gridLeft + s * stringGap}
              y2={gridTop + gridH}
              stroke="#475569"
              strokeWidth={1.3 - s * 0.1}
            />
          ))}

          {/* Barre bar if present */}
          {voicing.barre && (() => {
            const relFret = voicing.barre.fret - voicing.baseFret + 1;
            if (relFret < 1 || relFret > 4) return null;
            // fromString=1 (high e -> index 5), toString=6 (low E -> index 0)
            const leftIdx = 6 - voicing.barre.toString;
            const rightIdx = 6 - voicing.barre.fromString;
            const bx = gridLeft + leftIdx * stringGap - 3.4;
            const bw = (rightIdx - leftIdx) * stringGap + 6.8;
            const by = gridTop + (relFret - 0.5) * fretGap - 3.4;
            return (
              <rect
                x={bx}
                y={by}
                width={bw}
                height={6.8}
                rx={3.4}
                fill={highlight ? "#0d9488" : "#0f172a"}
              />
            );
          })()}

          {/* Open / Muted / Finger Dots */}
          {voicing.frets.map((fret, strIdx) => {
            const sx = gridLeft + strIdx * stringGap;
            if (fret < 0) {
              return (
                <text
                  key={`x-${strIdx}`}
                  x={sx}
                  y={gridTop - 4.5}
                  textAnchor="middle"
                  fontSize={8.5}
                  fontWeight={700}
                  fill="#94a3b8"
                >
                  ×
                </text>
              );
            }
            if (fret === 0) {
              return (
                <circle
                  key={`o-${strIdx}`}
                  cx={sx}
                  cy={gridTop - 7}
                  r={2.5}
                  fill="#ffffff"
                  stroke="#334155"
                  strokeWidth={1.15}
                />
              );
            }
            const relFret = fret - voicing.baseFret + 1;
            if (relFret < 1 || relFret > 4) return null;
            const cy = gridTop + (relFret - 0.5) * fretGap;
            return (
              <circle
                key={`d-${strIdx}`}
                cx={sx}
                cy={cy}
                r={3.5}
                fill={highlight ? "#0d9488" : "#0f172a"}
              />
            );
          })}
        </g>
      )}
    </g>
  );

  if (asSvgGroup) {
    return (
      <g transform={`translate(${x}, ${y}) scale(${scaleX}, ${scaleY})`}>
        {inner}
      </g>
    );
  }

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 68 82"
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: "block", overflow: "visible" }}
    >
      {inner}
    </svg>
  );
};
