import React from "react";
import { FingeringSpec, HoleState, InstrumentKey, InstrumentType, NotationMode } from "../types/music";
import { getFingering, getPlayableRange } from "../music/fingerings";

export const DIAGRAM_VB_W = 88;
export const DIAGRAM_VB_H = 58;

interface FingeringDiagramProps {
  midi: number | null;
  instrument: InstrumentType;
  instrumentKey: InstrumentKey;
  notationMode?: NotationMode;
  /** Optional width/height override; renders inside SVG <g> if asSvgGroup is true */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  asSvgGroup?: boolean;
  highlight?: boolean;
  /** Sáo Trúc sheet orientation: "angled" (60° diagonal nesting) vs "horizontal" (wide preview) */
  orientation?: "horizontal" | "angled";
}

/**
 * Renders an individual finger hole: open (0), closed (1), or half-covered (2).
 */
function HoleCircle({
  cx,
  cy,
  r,
  state,
  clipPrefix,
  stroke = "#1e293b",
  fillClosed = "#0f172a",
  strokeWidth = 1.3,
}: {
  cx: number;
  cy: number;
  r: number;
  state: HoleState;
  clipPrefix: string;
  stroke?: string;
  fillClosed?: string;
  strokeWidth?: number;
}) {
  const clipId = `${clipPrefix}-${Math.round(cx * 10)}-${Math.round(cy * 10)}`;

  if (state === 1) {
    return (
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={fillClosed}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
    );
  }
  if (state === 2) {
    return (
      <g>
        <defs>
          <clipPath id={clipId}>
            <rect x={cx - r - 1} y={cy - r - 1} width={r + 1} height={r * 2 + 2} />
          </clipPath>
        </defs>
        <circle cx={cx} cy={cy} r={r} fill="#ffffff" stroke={stroke} strokeWidth={strokeWidth} />
        <circle cx={cx} cy={cy} r={r} fill={fillClosed} clipPath={`url(#${clipId})`} />
        <circle cx={cx} cy={cy} r={r} fill="none" stroke={stroke} strokeWidth={strokeWidth} />
      </g>
    );
  }
  return (
    <circle
      cx={cx}
      cy={cy}
      r={r}
      fill="#ffffff"
      stroke={stroke}
      strokeWidth={strokeWidth}
    />
  );
}

/**
 * Classic 12-hole transverse ("sweet potato") ocarina diagram in an 88x58 viewBox,
 * matching standard published 12-hole fingering charts:
 * - Tilted sweet-potato body with rounded left bulb, upper-right tapered tail, and downward mouthpiece
 * - Left hand ascending L1 (index) -> L2 -> L3 -> L4 (pinky, top-right of left hand) + LS below L2
 * - Right hand ascending R1 (index) -> R2 -> R3 -> R4 (pinky, near tip) + RS above R1
 * - Left & Right underside thumb holes cleanly flanking the mouthpiece
 */
const OCARINA_SWEET_POTATO_PATH =
  "M 10 35 C 8 24, 19 13, 38 9 C 54 6, 70 4, 78 5 C 81 5.5, 81 8.5, 78 13 C 71 23, 59 34, 48 39 L 45.5 52 C 45 54.5, 42.5 55.5, 40 55 C 37.5 54.5, 36.5 52.5, 36 50 L 34.5 41.5 C 22 43, 11 41.5, 10 35 Z";

/**
 * Renders 2 (Double) or 3 (Triple) tiny mouthpiece windway indicators highlighting the active chamber.
 */
function renderWindwayDots(
  totalChambers: 2 | 3,
  activeChamber: 1 | 2 | 3,
  stroke: string,
  activeFill: string
) {
  const xs = totalChambers === 2 ? [39.2, 43.0] : [37.9, 41.1, 44.3];
  const r = totalChambers === 2 ? 1.45 : 1.25;
  return (
    <g>
      {xs.map((cx, idx) => {
        const ch = (idx + 1) as 1 | 2 | 3;
        const isActive = ch === activeChamber;
        return (
          <circle
            key={ch}
            cx={cx}
            cy={48.6}
            r={r}
            fill={isActive ? activeFill : "#fffdf9"}
            stroke={stroke}
            strokeWidth={isActive ? 0.95 : 0.75}
            strokeOpacity={isActive ? 1 : 0.45}
          />
        );
      })}
    </g>
  );
}

function renderOcarina12Body(
  spec: FingeringSpec,
  uid: string,
  highlight: boolean,
  chamberBadge?: 1 | 2 | 3,
  totalChambers: 1 | 2 | 3 = 1
) {
  const h = spec.holes;
  const stroke = highlight ? "#0f766e" : "#1e1813";
  const closed = highlight ? "#115e59" : "#1c1714";
  const bodyFill = highlight ? "#eef8f6" : "#fffdf9";

  return (
    <g>
      {/* Optional multi-chamber badge tucked cleanly at top-left in warm archival tones */}
      {chamberBadge && (
        <g transform="translate(2, 1)">
          <rect
            x={0}
            y={0}
            width={24}
            height={11}
            rx={3.5}
            fill={highlight ? "#ccfbf1" : "#f5efe3"}
            stroke={highlight ? "#0f766e" : "#8c745c"}
            strokeWidth={0.9}
          />
          <text
            x={12}
            y={8}
            textAnchor="middle"
            fontSize={7.2}
            fontWeight={800}
            fontFamily="system-ui, sans-serif"
            fill={highlight ? "#115e59" : "#3b2d1f"}
          >
            CH{chamberBadge}
          </text>
        </g>
      )}

      {/* Classic tilted sweet-potato 12-hole ocarina contour */}
      <path
        d={OCARINA_SWEET_POTATO_PATH}
        fill={bodyFill}
        stroke={stroke}
        strokeWidth={1.65}
        strokeLinejoin="round"
      />

      {/* Left hand 4 main holes (L1 index bottom-left -> L4 pinky top-right of left hand) */}
      <HoleCircle cx={16.5} cy={34.0} r={3.0} state={h.L1 ?? 0} clipPrefix={`${uid}-L1`} stroke={stroke} fillClosed={closed} />
      <HoleCircle cx={23.0} cy={28.5} r={3.1} state={h.L2 ?? 0} clipPrefix={`${uid}-L2`} stroke={stroke} fillClosed={closed} />
      <HoleCircle cx={29.5} cy={23.0} r={3.1} state={h.L3 ?? 0} clipPrefix={`${uid}-L3`} stroke={stroke} fillClosed={closed} />
      <HoleCircle cx={36.5} cy={16.8} r={2.9} state={h.L4 ?? 0} clipPrefix={`${uid}-L4`} stroke={stroke} fillClosed={closed} />
      {/* Left subhole tucked below L2/L3 */}
      <HoleCircle cx={29.2} cy={33.2} r={1.85} state={h.LS ?? 0} clipPrefix={`${uid}-LS`} stroke={stroke} fillClosed={closed} strokeWidth={1.15} />

      {/* Right hand 4 main holes (R1 index -> R4 pinky near tip) */}
      <HoleCircle cx={47.0} cy={27.2} r={3.1} state={h.R1 ?? 0} clipPrefix={`${uid}-R1`} stroke={stroke} fillClosed={closed} />
      <HoleCircle cx={53.8} cy={21.8} r={3.1} state={h.R2 ?? 0} clipPrefix={`${uid}-R2`} stroke={stroke} fillClosed={closed} />
      <HoleCircle cx={60.8} cy={16.5} r={3.0} state={h.R3 ?? 0} clipPrefix={`${uid}-R3`} stroke={stroke} fillClosed={closed} />
      <HoleCircle cx={68.0} cy={11.5} r={2.6} state={h.R4 ?? 0} clipPrefix={`${uid}-R4`} stroke={stroke} fillClosed={closed} />
      {/* Right subhole tucked above-left of R2 */}
      <HoleCircle cx={49.4} cy={17.2} r={1.85} state={h.RS ?? 0} clipPrefix={`${uid}-RS`} stroke={stroke} fillClosed={closed} strokeWidth={1.15} />

      {/* Underside thumb holes flanking the mouthpiece */}
      <HoleCircle cx={28.0} cy={48.5} r={3.4} state={h.LT ?? 0} clipPrefix={`${uid}-LT`} stroke={stroke} fillClosed={closed} strokeWidth={1.45} />
      <HoleCircle cx={55.5} cy={43.0} r={3.4} state={h.RT ?? 0} clipPrefix={`${uid}-RT`} stroke={stroke} fillClosed={closed} strokeWidth={1.45} />

      {/* Mouthpiece windway indicator dots for Double (2) or Triple (3) ocarinas */}
      {totalChambers > 1 && renderWindwayDots(totalChambers as 2 | 3, chamberBadge ?? 1, stroke, closed)}
    </g>
  );
}

/**
 * Multi-chamber upper chambers (CH2 / CH3) rendered on the same unified diagonal sweet-potato
 * ocarina silhouette as CH1, showing the right-hand upper chamber holes & active mouthpiece windway.
 */
function renderMultiChamberUpper(
  spec: FingeringSpec,
  uid: string,
  highlight: boolean,
  totalChambers: 2 | 3
) {
  const h = spec.holes;
  const chamber = (spec.chamber ?? 2) as 2 | 3;
  const isCh2 = chamber === 2;
  const stroke = isCh2
    ? highlight
      ? "#0d9488"
      : "#0f766e"
    : highlight
    ? "#c2410c"
    : "#b45309";
  const closed = isCh2 ? "#115e59" : "#92400e";
  const bodyFill = isCh2
    ? highlight
      ? "#d7f5f0"
      : "#f0fdfa"
    : highlight
    ? "#fde8cc"
    : "#fffbeb";
  const badgeBg = isCh2 ? "#ccfbf1" : "#fef3c7";

  return (
    <g>
      {/* Consistent top-left chamber pill matching CH1 */}
      <g transform="translate(2, 1)">
        <rect
          x={0}
          y={0}
          width={24}
          height={11}
          rx={3.5}
          fill={badgeBg}
          stroke={stroke}
          strokeWidth={0.95}
        />
        <text
          x={12}
          y={8}
          textAnchor="middle"
          fontSize={7.2}
          fontWeight={800}
          fontFamily="system-ui, sans-serif"
          fill={closed}
        >
          CH{chamber}
        </text>
      </g>

      {/* Unified diagonal sweet-potato ocarina silhouette */}
      <path
        d={OCARINA_SWEET_POTATO_PATH}
        fill={bodyFill}
        stroke={stroke}
        strokeWidth={highlight ? 1.9 : 1.65}
        strokeLinejoin="round"
      />

      {/* Subtle chamber divider curve separating left-hand hold from active upper chamber */}
      <path
        d="M 41.0 9.4 C 39.8 19.5, 40.6 30.0, 43.0 39.6"
        fill="none"
        stroke={stroke}
        strokeWidth={1.0}
        strokeOpacity={0.35}
        strokeDasharray="2.2 1.8"
      />

      {/* Faint left-hand anchor reference dots so player keeps instant spatial orientation */}
      <g fill="none" stroke={stroke} strokeWidth={0.8} strokeOpacity={0.22}>
        <circle cx={16.5} cy={34.0} r={2.0} />
        <circle cx={23.0} cy={28.5} r={2.0} />
        <circle cx={29.5} cy={23.0} r={2.0} />
        <circle cx={36.0} cy={17.2} r={1.9} />
      </g>

      {isCh2 ? (
        <>
          {/* Chamber 2: 4 right-hand linear holes (index -> pinky) + right subhole */}
          <HoleCircle cx={47.2} cy={29.0} r={3.35} state={h.C2_1 ?? 0} clipPrefix={`${uid}-c21`} stroke={stroke} fillClosed={closed} strokeWidth={1.35} />
          <HoleCircle cx={54.8} cy={23.2} r={3.35} state={h.C2_2 ?? 0} clipPrefix={`${uid}-c22`} stroke={stroke} fillClosed={closed} strokeWidth={1.35} />
          <HoleCircle cx={62.4} cy={17.5} r={3.25} state={h.C2_3 ?? 0} clipPrefix={`${uid}-c23`} stroke={stroke} fillClosed={closed} strokeWidth={1.35} />
          <HoleCircle cx={69.8} cy={12.0} r={2.85} state={h.C2_4 ?? 0} clipPrefix={`${uid}-c24`} stroke={stroke} fillClosed={closed} strokeWidth={1.35} />
          <HoleCircle cx={50.0} cy={17.8} r={2.0} state={h.C2_S ?? 0} clipPrefix={`${uid}-c2s`} stroke={stroke} fillClosed={closed} strokeWidth={1.15} />
        </>
      ) : (
        <>
          {/* Chamber 3: 4 right-hand linear holes (index -> small pinky semitone hole) */}
          <HoleCircle cx={47.5} cy={28.8} r={3.4} state={h.C3_1 ?? 0} clipPrefix={`${uid}-c31`} stroke={stroke} fillClosed={closed} strokeWidth={1.35} />
          <HoleCircle cx={55.2} cy={23.0} r={3.4} state={h.C3_2 ?? 0} clipPrefix={`${uid}-c32`} stroke={stroke} fillClosed={closed} strokeWidth={1.35} />
          <HoleCircle cx={62.8} cy={17.2} r={3.2} state={h.C3_3 ?? 0} clipPrefix={`${uid}-c33`} stroke={stroke} fillClosed={closed} strokeWidth={1.35} />
          <HoleCircle cx={70.2} cy={11.8} r={2.5} state={h.C3_4 ?? 0} clipPrefix={`${uid}-c34`} stroke={stroke} fillClosed={closed} strokeWidth={1.3} />
        </>
      )}

      {/* Active mouthpiece windway indicator dots */}
      {renderWindwayDots(totalChambers, chamber, stroke, closed)}
    </g>
  );
}

/**
 * 6-hole English Pendant ocarina in 88x58 viewBox.
 */
function renderPendant6(spec: FingeringSpec, uid: string, highlight: boolean) {
  const h = spec.holes;
  const stroke = highlight ? "#0f766e" : "#1e1813";
  const closed = highlight ? "#115e59" : "#1c1714";
  const fill = highlight ? "#eef8f6" : "#fffdf9";

  return (
    <g>
      {/* Classic ceramic teardrop pendant body */}
      <path
        d="M 44 3.5 C 47.5 3.5, 49.5 6.5, 49.5 10.5 C 58.5 13.5, 64.5 22.5, 64.5 33.5 C 64.5 46, 55.5 54.5, 44 54.5 C 32.5 54.5, 23.5 46, 23.5 33.5 C 23.5 22.5, 29.5 13.5, 38.5 10.5 C 38.5 6.5, 40.5 3.5, 44 3.5 Z"
        fill={fill}
        stroke={stroke}
        strokeWidth={1.65}
        strokeLinejoin="round"
      />
      {/* Mouthpiece lip line */}
      <line x1={40.5} y1={7.5} x2={47.5} y2={7.5} stroke={stroke} strokeWidth={1} strokeOpacity={0.35} />

      {/* Back thumb holes cleanly placed outside shoulders with subtle dashed ticks */}
      <line x1={20.5} y1={18.5} x2={27.5} y2={20.5} stroke={stroke} strokeWidth={0.95} strokeOpacity={0.45} strokeDasharray="1.6 1.4" />
      <line x1={67.5} y1={18.5} x2={60.5} y2={20.5} stroke={stroke} strokeWidth={0.95} strokeOpacity={0.45} strokeDasharray="1.6 1.4" />
      <HoleCircle cx={15.5} cy={17.5} r={3.8} state={h.LT ?? 0} clipPrefix={`${uid}-LT`} stroke={stroke} fillClosed={closed} strokeWidth={1.45} />
      <HoleCircle cx={72.5} cy={17.5} r={3.8} state={h.RT ?? 0} clipPrefix={`${uid}-RT`} stroke={stroke} fillClosed={closed} strokeWidth={1.45} />

      {/* 4 front holes (proportional English pendant sizing) */}
      <HoleCircle cx={35.8} cy={26.5} r={4.3} state={h.TL ?? 0} clipPrefix={`${uid}-TL`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
      <HoleCircle cx={52.2} cy={26.5} r={3.8} state={h.TR ?? 0} clipPrefix={`${uid}-TR`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
      <HoleCircle cx={35.8} cy={41.2} r={5.0} state={h.BL ?? 0} clipPrefix={`${uid}-BL`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
      <HoleCircle cx={52.2} cy={41.2} r={3.2} state={h.BR ?? 0} clipPrefix={`${uid}-BR`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
    </g>
  );
}

/**
 * 4-hole English Pendant ocarina in 88x58 viewBox.
 */
function renderPendant4(spec: FingeringSpec, uid: string, highlight: boolean) {
  const h = spec.holes;
  const stroke = highlight ? "#0f766e" : "#1e1813";
  const closed = highlight ? "#115e59" : "#1c1714";
  const fill = highlight ? "#eef8f6" : "#fffdf9";

  return (
    <g>
      <path
        d="M 44 3.5 C 47.5 3.5, 49.5 6.5, 49.5 10.5 C 58.5 13.5, 64.5 22.5, 64.5 33.5 C 64.5 46, 55.5 54.5, 44 54.5 C 32.5 54.5, 23.5 46, 23.5 33.5 C 23.5 22.5, 29.5 13.5, 38.5 10.5 C 38.5 6.5, 40.5 3.5, 44 3.5 Z"
        fill={fill}
        stroke={stroke}
        strokeWidth={1.65}
        strokeLinejoin="round"
      />
      <line x1={40.5} y1={7.5} x2={47.5} y2={7.5} stroke={stroke} strokeWidth={1} strokeOpacity={0.35} />
      <HoleCircle cx={35.8} cy={26.5} r={4.5} state={h.TL ?? 0} clipPrefix={`${uid}-TL`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
      <HoleCircle cx={52.2} cy={26.5} r={3.9} state={h.TR ?? 0} clipPrefix={`${uid}-TR`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
      <HoleCircle cx={35.8} cy={41.5} r={5.2} state={h.BL ?? 0} clipPrefix={`${uid}-BL`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
      <HoleCircle cx={52.2} cy={41.5} r={3.3} state={h.BR ?? 0} clipPrefix={`${uid}-BR`} stroke={stroke} fillClosed={closed} strokeWidth={1.4} />
    </g>
  );
}

/**
 * 8-hole vertical Baroque Recorder (Soprano / Alto) in 88x58 viewBox.
 * Features offset upper-left thumb hole (T), 5 single holes (H1..H5), and 2 double holes (H6, H7).
 */
function renderRecorder(spec: FingeringSpec, uid: string, highlight: boolean) {
  const h = spec.holes;
  const stroke = highlight ? "#0f766e" : "#432818";
  const closed = highlight ? "#115e59" : "#2b1910";
  const woodBody = highlight ? "#e8f6f2" : "#f5e3c6";
  const woodHead = highlight ? "#ccfbf1" : "#e3c598";
  const labiumFill = highlight ? "#0f766e" : "#6f4518";

  const renderDoubleHole = (cx: number, cy: number, state: HoleState, id: string) => {
    const leftClosed = state === 1 || state === 2;
    const rightClosed = state === 1;
    return (
      <g key={id}>
        <circle
          cx={cx - 2.1}
          cy={cy}
          r={1.75}
          fill={leftClosed ? closed : "#ffffff"}
          stroke={stroke}
          strokeWidth={1.05}
        />
        <circle
          cx={cx + 2.1}
          cy={cy}
          r={1.45}
          fill={rightClosed ? closed : "#ffffff"}
          stroke={stroke}
          strokeWidth={1.05}
        />
      </g>
    );
  };

  return (
    <g>
      {/* Curved Baroque wooden mouthpiece & headjoint */}
      <path
        d="M 39 1 L 49 1 L 51.5 9.5 L 36.5 9.5 Z"
        fill={woodHead}
        stroke={stroke}
        strokeWidth={1.35}
        strokeLinejoin="round"
      />
      {/* Windway window (labium) */}
      <rect x={41} y={4.8} width={6} height={3.2} rx={0.6} fill={labiumFill} />

      {/* Main wooden cylindrical barrel */}
      <rect
        x={35.5}
        y={9.5}
        width={17}
        height={47}
        rx={3}
        fill={woodBody}
        stroke={stroke}
        strokeWidth={1.4}
      />

      {/* Joint rings */}
      <line x1={34.5} y1={13} x2={53.5} y2={13} stroke={stroke} strokeWidth={1.1} strokeOpacity={0.55} />
      <line x1={34.5} y1={43.5} x2={53.5} y2={43.5} stroke={stroke} strokeWidth={1.1} strokeOpacity={0.55} />

      {/* Rear thumb hole (T) offset upper-left */}
      <HoleCircle
        cx={27}
        cy={16.5}
        r={3.2}
        state={h.T ?? 0}
        clipPrefix={`${uid}-T`}
        stroke={stroke}
        fillClosed={closed}
        strokeWidth={1.25}
      />
      <text
        x={27}
        y={25.5}
        textAnchor="middle"
        fontSize={6.2}
        fontWeight={700}
        fontFamily="system-ui, sans-serif"
        fill={stroke}
        opacity={0.75}
      >
        T
      </text>

      {/* Left hand front holes H1..H3 */}
      <HoleCircle cx={44} cy={17.2} r={2.55} state={h.H1 ?? 0} clipPrefix={`${uid}-H1`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
      <HoleCircle cx={44} cy={23.2} r={2.55} state={h.H2 ?? 0} clipPrefix={`${uid}-H2`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
      <HoleCircle cx={44} cy={29.2} r={2.55} state={h.H3 ?? 0} clipPrefix={`${uid}-H3`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />

      {/* Hand separator */}
      <line x1={33} y1={32.8} x2={55} y2={32.8} stroke={stroke} strokeWidth={1.0} strokeOpacity={0.7} />

      {/* Right hand front holes H4..H5 (single) + H6..H7 (double) */}
      <HoleCircle cx={44} cy={36.3} r={2.55} state={h.H4 ?? 0} clipPrefix={`${uid}-H4`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
      <HoleCircle cx={44} cy={41.6} r={2.2} state={h.H5 ?? 0} clipPrefix={`${uid}-H5`} stroke={stroke} fillClosed={closed} strokeWidth={1.15} />
      {renderDoubleHole(44, 47.4, h.H6 ?? 0, `${uid}-H6`)}
      {renderDoubleHole(44, 52.8, h.H7 ?? 0, `${uid}-H7`)}

      {/* High register / pinched thumb indicator */}
      {spec.octaveMark && spec.octaveMark > 0 && (
        <text
          x={57}
          y={17.5}
          fontSize={11.5}
          fontWeight={800}
          fontFamily="system-ui, sans-serif"
          fill={spec.octaveMark === 2 ? "#b45309" : "#0f766e"}
        >
          {spec.octaveMark === 2 ? "++" : "+"}
        </text>
      )}
    </g>
  );
}

/**
 * 6-hole vertical Tin Whistle (Irish pennywhistle) in 88x58 viewBox.
 */
function renderTinWhistle(spec: FingeringSpec, uid: string, highlight: boolean) {
  const h = spec.holes;
  const stroke = highlight ? "#0f766e" : "#1e1813";
  const closed = highlight ? "#115e59" : "#1c1714";
  const fill = highlight ? "#eef8f6" : "#fffdf9";

  return (
    <g>
      {/* Fipple mouthpiece cap */}
      <path
        d="M 37.5 1.5 L 50.5 1.5 L 52.5 8 L 35.5 8 Z"
        fill={highlight ? "#ccfbf1" : "#e5d5b3"}
        stroke={stroke}
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
      {/* Whistle cylindrical barrel */}
      <rect
        x={34.5}
        y={8}
        width={19}
        height={49}
        rx={3.4}
        fill={fill}
        stroke={stroke}
        strokeWidth={1.55}
      />

      {/* Left hand 3 holes */}
      <HoleCircle cx={44} cy={14.2} r={3.25} state={h.W1 ?? 0} clipPrefix={`${uid}-W1`} stroke={stroke} fillClosed={closed} strokeWidth={1.3} />
      <HoleCircle cx={44} cy={21.4} r={3.25} state={h.W2 ?? 0} clipPrefix={`${uid}-W2`} stroke={stroke} fillClosed={closed} strokeWidth={1.3} />
      <HoleCircle cx={44} cy={28.6} r={3.25} state={h.W3 ?? 0} clipPrefix={`${uid}-W3`} stroke={stroke} fillClosed={closed} strokeWidth={1.3} />

      {/* Hand separator line */}
      <line x1={32} y1={33.2} x2={56} y2={33.2} stroke={stroke} strokeWidth={1.2} />

      {/* Right hand 3 holes */}
      <HoleCircle cx={44} cy={37.8} r={3.25} state={h.W4 ?? 0} clipPrefix={`${uid}-W4`} stroke={stroke} fillClosed={closed} strokeWidth={1.3} />
      <HoleCircle cx={44} cy={45.0} r={3.25} state={h.W5 ?? 0} clipPrefix={`${uid}-W5`} stroke={stroke} fillClosed={closed} strokeWidth={1.3} />
      <HoleCircle cx={44} cy={52.2} r={3.25} state={h.W6 ?? 0} clipPrefix={`${uid}-W6`} stroke={stroke} fillClosed={closed} strokeWidth={1.3} />

      {/* Overblow octave indicator (+ / ++) */}
      {spec.octaveMark && spec.octaveMark > 0 && (
        <text
          x={57.5}
          y={17}
          fontSize={15}
          fontWeight={800}
          fontFamily="system-ui, sans-serif"
          fill={spec.octaveMark === 2 ? "#b45309" : "#0f766e"}
        >
          {spec.octaveMark === 2 ? "++" : "+"}
        </text>
      )}
    </g>
  );
}

/**
 * Mini 6-string Acoustic Guitar Fretboard in 88x58 viewBox (for Pitch Pad, HUD, Chart & Inspector).
 * Horizontal neck: strings 1 (high e, top) to 6 (low E, bottom) with glowing fret indicator.
 */
function renderGuitarFretboard(
  spec: FingeringSpec,
  highlight: boolean
) {
  const tab = spec.guitarTab;
  if (!tab) return null;
  const strLabels = ["e", "B", "G", "D", "A", "E"];
  const startFret = tab.fret > 4 ? tab.fret - 1 : 1;
  const neckX = 18;
  const neckY = 10;
  const neckW = 64;
  const neckH = 38;
  const fretW = neckW / 4;
  const strGap = neckH / 5;
  const activeY = neckY + (tab.string - 1) * strGap;
  const accent = highlight ? "#0f766e" : "#b45309";

  return (
    <g>
      {/* Rosewood fretboard wood */}
      <rect
        x={neckX}
        y={neckY}
        width={neckW}
        height={neckH}
        rx={3}
        fill={highlight ? "#3b2c22" : "#2f221a"}
        stroke={highlight ? "#0f766e" : "#5c4534"}
        strokeWidth={1.2}
      />
      {/* Ivory nut (when starting at fret 1) or position marker */}
      {startFret === 1 ? (
        <rect x={neckX - 1.5} y={neckY} width={3} height={neckH} rx={0.8} fill="#f7eedc" />
      ) : (
        <text
          x={neckX + fretW * 0.5}
          y={neckY - 2.5}
          textAnchor="middle"
          fontSize={7.5}
          fontWeight={700}
          fontFamily="system-ui, sans-serif"
          fill="#785e46"
        >
          {startFret}fr
        </text>
      )}
      {/* Fret wires */}
      {[1, 2, 3].map((fi) => (
        <line
          key={`fw-${fi}`}
          x1={neckX + fi * fretW}
          y1={neckY + 0.5}
          x2={neckX + fi * fretW}
          y2={neckY + neckH - 0.5}
          stroke="#d6c5ae"
          strokeWidth={1.0}
          opacity={0.75}
        />
      ))}
      {/* 6 horizontal strings (high e top -> low E bottom) */}
      {[0, 1, 2, 3, 4, 5].map((si) => {
        const sy = neckY + si * strGap;
        const isTarget = si + 1 === tab.string;
        return (
          <g key={`str-${si}`}>
            <text
              x={neckX - 9}
              y={sy + 2.5}
              textAnchor="middle"
              fontSize={7.2}
              fontWeight={isTarget ? 800 : 600}
              fontFamily="system-ui, sans-serif"
              fill={isTarget ? accent : "#78695a"}
            >
              {strLabels[si]}
            </text>
            <line
              x1={neckX}
              y1={sy}
              x2={neckX + neckW}
              y2={sy}
              stroke={isTarget ? "#fde68a" : "#e5d7c3"}
              strokeWidth={0.75 + si * 0.22}
              opacity={isTarget ? 1 : 0.72}
            />
          </g>
        );
      })}

      {/* Open string circle OR fretted finger dot with fret number */}
      {tab.fret === 0 ? (
        <g>
          <circle
            cx={neckX - 0.5}
            cy={activeY}
            r={5.2}
            fill="#fffdf8"
            stroke={accent}
            strokeWidth={1.8}
          />
          <text
            x={neckX - 0.5}
            y={activeY + 2.6}
            textAnchor="middle"
            fontSize={7.5}
            fontWeight={800}
            fontFamily="system-ui, sans-serif"
            fill={accent}
          >
            0
          </text>
        </g>
      ) : (() => {
        const relFret = tab.fret - startFret;
        const fx = neckX + (relFret + 0.5) * fretW;
        return (
          <g>
            <circle
              cx={fx}
              cy={activeY}
              r={6.2}
              fill={accent}
              stroke="#fffdf8"
              strokeWidth={1.2}
            />
            <text
              x={fx}
              y={activeY + 2.6}
              textAnchor="middle"
              fontSize={tab.fret >= 10 ? 7.0 : 8.0}
              fontWeight={800}
              fontFamily="system-ui, sans-serif"
              fill="#ffffff"
            >
              {tab.fret}
            </text>
          </g>
        );
      })()}
    </g>
  );
}

/**
 * Horizontal Vietnamese Bamboo Flute (Sáo Trúc 6-hole & 10-hole) in 88x58 viewBox.
 * Shows bamboo culm tube with natural bamboo nodes (đốt trúc), oval embouchure hole (lỗ thổi),
 * 6 main finger holes (plus 4 chromatic auxiliary holes for 10-hole), and + / ++ octave marks.
 */
function renderSaoTruc(
  spec: FingeringSpec,
  uid: string,
  highlight: boolean,
  is10Hole: boolean
) {
  const h = spec.holes;
  const stroke = highlight ? "#0f766e" : "#1e1813";
  const closed = highlight ? "#115e59" : "#1c1714";
  const bambooFill = highlight ? "#e8f6f2" : "#fbf4df";
  const nodeColor = highlight ? "#0d9488" : "#8c6d3b";

  return (
    <g>
      {/* Octave register badge (+ Quãng 2 / ++ Quãng 3) */}
      {spec.octaveMark && spec.octaveMark > 0 && (
        <g transform="translate(62, 2)">
          <rect
            x={0}
            y={0}
            width={22}
            height={12}
            rx={6}
            fill={spec.octaveMark === 2 ? "#fef3c7" : "#ccfbf1"}
            stroke={spec.octaveMark === 2 ? "#b45309" : "#0f766e"}
            strokeWidth={0.9}
          />
          <text
            x={11}
            y={9.2}
            textAnchor="middle"
            fontSize={9}
            fontWeight={800}
            fontFamily="system-ui, sans-serif"
            fill={spec.octaveMark === 2 ? "#92400e" : "#115e59"}
          >
            {spec.octaveMark === 2 ? "++" : "+"}
          </text>
        </g>
      )}

      {/* Horizontal bamboo flute culm */}
      <rect
        x={3}
        y={21}
        width={82}
        height={16}
        rx={4}
        fill={bambooFill}
        stroke={stroke}
        strokeWidth={1.5}
      />

      {/* Bamboo joint nodes (đốt trúc) near head & hand center */}
      <line x1={18.5} y1={20} x2={18.5} y2={38} stroke={nodeColor} strokeWidth={1.3} strokeLinecap="round" />
      <line x1={50.5} y1={20.5} x2={50.5} y2={37.5} stroke={nodeColor} strokeWidth={1.1} strokeOpacity={0.65} strokeLinecap="round" />

      {/* Oval embouchure hole (lỗ thổi) on the left */}
      <ellipse
        cx={11}
        cy={29}
        rx={3.4}
        ry={2.4}
        fill={highlight ? "#ccfbf1" : "#e5d5b3"}
        stroke={stroke}
        strokeWidth={1.15}
      />

      {/* 6 Main Finger Holes (L1..L3 | R1..R3) */}
      <HoleCircle cx={25.5} cy={29} r={3.1} state={h.S1 ?? 0} clipPrefix={`${uid}-S1`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
      <HoleCircle cx={34.5} cy={29} r={3.1} state={h.S2 ?? 0} clipPrefix={`${uid}-S2`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
      <HoleCircle cx={43.5} cy={29} r={3.1} state={h.S3 ?? 0} clipPrefix={`${uid}-S3`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />

      <HoleCircle cx={57.5} cy={29} r={3.1} state={h.S4 ?? 0} clipPrefix={`${uid}-S4`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
      <HoleCircle cx={66.5} cy={29} r={3.1} state={h.S5 ?? 0} clipPrefix={`${uid}-S5`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
      <HoleCircle cx={75.5} cy={29} r={3.1} state={h.S6 ?? 0} clipPrefix={`${uid}-S6`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />

      {/* 4 Chromatic Auxiliary Holes for Sáo Trúc 10 Lỗ */}
      {is10Hole && (
        <g>
          {/* A1: Left thumb hole (below S1) */}
          <HoleCircle cx={25.5} cy={44} r={2.7} state={h.A1 ?? 0} clipPrefix={`${uid}-A1`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
          {/* A2: Left pinky hole (above S2/S3) */}
          <HoleCircle cx={39} cy={14} r={2.5} state={h.A2 ?? 0} clipPrefix={`${uid}-A2`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
          {/* A3: Right thumb hole (below S4) */}
          <HoleCircle cx={57.5} cy={44} r={2.7} state={h.A3 ?? 0} clipPrefix={`${uid}-A3`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
          {/* A4: Right pinky hole (above/right of S6) */}
          <HoleCircle cx={81.5} cy={44} r={2.5} state={h.A4 ?? 0} clipPrefix={`${uid}-A4`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
        </g>
      )}
    </g>
  );
}

/**
 * 60° Steep Diagonal Vietnamese Bamboo Flute (Sáo Trúc 6-hole & 10-hole) for sheet music.
 * Parallel 60° nesting packs ~3.7x tighter horizontally than 0° so dense 8th/16th-note bars
 * on mobile never overlap while keeping finger holes crisp and unmistakably bamboo-flute shaped.
 */
function renderSaoTrucAngled(
  spec: FingeringSpec,
  uid: string,
  highlight: boolean,
  is10Hole: boolean
) {
  const h = spec.holes;
  const stroke = highlight ? "#0f766e" : "#1e1813";
  const closed = highlight ? "#115e59" : "#1c1714";
  const bambooFill = highlight ? "#e8f6f2" : "#fbf4df";
  const nodeColor = highlight ? "#0d9488" : "#8c6d3b";

  return (
    <g>
      {/* Upright octave register badge (+ / ++) tucked tight beside this flute's own embouchure so adjacent notes never overlap it */}
      {spec.octaveMark && spec.octaveMark > 0 && (() => {
        const badgeW = spec.octaveMark === 2 ? 16 : 12;
        return (
          <g transform="translate(34, 0)">
            <rect
              x={0}
              y={0}
              width={badgeW}
              height={10.5}
              rx={5.25}
              fill={spec.octaveMark === 2 ? "#fef3c7" : "#ccfbf1"}
              stroke={spec.octaveMark === 2 ? "#b45309" : "#0f766e"}
              strokeWidth={0.95}
            />
            <text
              x={badgeW / 2}
              y={8.1}
              textAnchor="middle"
              fontSize={8.5}
              fontWeight={800}
              fontFamily="system-ui, sans-serif"
              fill={spec.octaveMark === 2 ? "#92400e" : "#115e59"}
            >
              {spec.octaveMark === 2 ? "++" : "+"}
            </text>
          </g>
        );
      })()}

      {/* Bold bamboo flute body rotated 45° */}
      <g transform="rotate(45 44 29)">
        <rect
          x={12}
          y={22.25}
          width={64}
          height={13.5}
          rx={4.2}
          fill={bambooFill}
          stroke={stroke}
          strokeWidth={1.45}
        />

        {/* Bamboo nodes (đốt trúc) */}
        <line x1={23.8} y1={21.5} x2={23.8} y2={36.5} stroke={nodeColor} strokeWidth={1.25} strokeLinecap="round" />
        <line x1={49.8} y1={21.9} x2={49.8} y2={36.1} stroke={nodeColor} strokeWidth={1.05} strokeOpacity={0.68} strokeLinecap="round" />

        {/* Oval embouchure hole (lỗ thổi) at top-left end */}
        <ellipse
          cx={18.0}
          cy={29}
          rx={2.85}
          ry={2.1}
          fill={highlight ? "#ccfbf1" : "#e5d5b3"}
          stroke={stroke}
          strokeWidth={1.15}
        />

        {/* 6 Main Finger Holes (Left hand S1..S3 upper | Right hand S4..S6 lower) */}
        <HoleCircle cx={29.3} cy={29} r={3.0} state={h.S1 ?? 0} clipPrefix={`${uid}-S1`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
        <HoleCircle cx={37.0} cy={29} r={3.0} state={h.S2 ?? 0} clipPrefix={`${uid}-S2`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
        <HoleCircle cx={44.7} cy={29} r={3.0} state={h.S3 ?? 0} clipPrefix={`${uid}-S3`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />

        <HoleCircle cx={54.7} cy={29} r={3.0} state={h.S4 ?? 0} clipPrefix={`${uid}-S4`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
        <HoleCircle cx={62.4} cy={29} r={3.0} state={h.S5 ?? 0} clipPrefix={`${uid}-S5`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />
        <HoleCircle cx={70.1} cy={29} r={3.0} state={h.S6 ?? 0} clipPrefix={`${uid}-S6`} stroke={stroke} fillClosed={closed} strokeWidth={1.25} />

        {/* 4 Chromatic Auxiliary Holes tucked closely for Sáo Trúc 10 Lỗ */}
        {is10Hole && (
          <g>
            <HoleCircle cx={29.3} cy={40.4} r={2.3} state={h.A1 ?? 0} clipPrefix={`${uid}-A1`} stroke={stroke} fillClosed={closed} strokeWidth={1.1} />
            <HoleCircle cx={40.9} cy={17.6} r={2.2} state={h.A2 ?? 0} clipPrefix={`${uid}-A2`} stroke={stroke} fillClosed={closed} strokeWidth={1.1} />
            <HoleCircle cx={54.7} cy={40.4} r={2.3} state={h.A3 ?? 0} clipPrefix={`${uid}-A3`} stroke={stroke} fillClosed={closed} strokeWidth={1.1} />
            <HoleCircle cx={73.6} cy={40.0} r={2.2} state={h.A4 ?? 0} clipPrefix={`${uid}-A4`} stroke={stroke} fillClosed={closed} strokeWidth={1.1} />
          </g>
        )}
      </g>
    </g>
  );
}

function renderKalimba17(spec: FingeringSpec, highlight: boolean) {
  const activeIdx = spec.tineIndex ?? -1;
  const boardStroke = highlight ? "#0d9488" : "#6d4c32";
  const bodyFill = highlight ? "#f0fdfa" : "#f6ead7";
  const tineCount = 17;
  const startX = 11;
  const stepX = 4.1;

  return (
    <g>
      {/* Rounded wooden soundboard */}
      <rect
        x={6}
        y={5}
        width={76}
        height={48}
        rx={9}
        fill={bodyFill}
        stroke={boardStroke}
        strokeWidth={1.6}
      />
      {/* Soundhole */}
      <circle cx={44} cy={35} r={7.2} fill="#3e2718" stroke={boardStroke} strokeWidth={1} />
      {/* Bridge bar */}
      <rect x={8} y={10} width={72} height={3.2} rx={1.5} fill="#5c3d28" />
      {/* 17 metallic tines (longest at center index 8) */}
      {Array.from({ length: tineCount }, (_, i) => {
        const distFromCenter = Math.abs(i - 8);
        const len = 34 - distFromCenter * 2.15;
        const tx = startX + i * stepX;
        const isActive = i === activeIdx;
        return (
          <g key={i}>
            <rect
              x={tx - 1.35}
              y={10}
              width={isActive ? 3.2 : 2.7}
              height={len}
              rx={1.2}
              fill={isActive ? "#0f766e" : "#c7b8a1"}
              stroke={isActive ? "#f59e0b" : "#5a4e42"}
              strokeWidth={isActive ? 1.1 : 0.45}
            />
            {isActive && (
              <circle cx={tx + 0.25} cy={10 + len - 2.6} r={1.8} fill="#fde68a" />
            )}
          </g>
        );
      })}
      {spec.tineLabel && (
        <text
          x={44}
          y={51}
          textAnchor="middle"
          fontSize={8.5}
          fontWeight={800}
          fill="#0f766e"
          fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
        >
          {spec.tineLabel}
        </text>
      )}
    </g>
  );
}

function renderHulusi(spec: FingeringSpec, uid: string, highlight: boolean) {
  const h = spec.holes;
  const stroke = highlight ? "#0d9488" : "#4e3924";
  const bodyFill = highlight ? "#f0fdfa" : "#f5e6cc";
  const closed = highlight ? "#0f766e" : "#221a14";

  return (
    <g>
      {/* Left & right drone bamboo pipes */}
      <rect x={4} y={13} width={76} height={6.2} rx={3} fill="#e8d6b7" stroke={stroke} strokeWidth={1} opacity={0.72} />
      <rect x={4} y={38.8} width={76} height={6.2} rx={3} fill="#e8d6b7" stroke={stroke} strokeWidth={1} opacity={0.72} />
      {/* Calabash gourd resonator */}
      <path
        d="M 4,29 C 4,21 10,16 16,18 C 20,19.5 22,23 26,23 L 26,35 C 22,35 20,38.5 16,40 C 10,42 4,37 4,29 Z"
        fill="#d9a559"
        stroke={stroke}
        strokeWidth={1.3}
      />
      {/* Central melody bamboo pipe */}
      <rect x={24} y={22.5} width={60} height={13} rx={5} fill={bodyFill} stroke={stroke} strokeWidth={1.5} />
      {/* Back thumb hole (T) offset slightly above pipe */}
      <text x={29.5} y={15.5} textAnchor="middle" fontSize={6.5} fontWeight={700} fill="#6b5642">T</text>
      <HoleCircle cx={29.5} cy={20.2} r={2.8} state={h.T ?? 0} clipPrefix={`${uid}-HT`} stroke={stroke} fillClosed={closed} strokeWidth={1.2} />
      {/* 6 front finger holes H1..H6 */}
      {[34, 42.5, 51, 59.5, 68, 76.5].map((cx, idx) => {
        const id = `H${idx + 1}`;
        return (
          <HoleCircle
            key={id}
            cx={cx}
            cy={29}
            r={3.1}
            state={h[id] ?? 0}
            clipPrefix={`${uid}-${id}`}
            stroke={stroke}
            fillClosed={closed}
            strokeWidth={1.25}
          />
        );
      })}
    </g>
  );
}

export const FingeringDiagram: React.FC<FingeringDiagramProps> = ({
  midi,
  instrument,
  instrumentKey,
  notationMode = "transposing",
  x = 0,
  y = 0,
  width = 64,
  height = 42,
  asSvgGroup = false,
  highlight = false,
  orientation = "horizontal",
}) => {
  const uid = React.useId().replace(/:/g, "");

  if (midi === null) {
    return null;
  }

  const spec = getFingering(midi, instrument, instrumentKey, notationMode);
  const scaleX = width / DIAGRAM_VB_W;
  const scaleY = height / DIAGRAM_VB_H;

  let inner: React.ReactNode;
  if (!spec) {
    const { minMidi } = getPlayableRange(instrument, instrumentKey, notationMode);
    const arrow = midi < minMidi ? "↓" : "↑";
    inner = (
      <g>
        <rect
          x={10}
          y={12}
          width={68}
          height={34}
          rx={7}
          fill="#fef2f2"
          stroke="#ef4444"
          strokeWidth={1.3}
          strokeDasharray="3.5 2.5"
        />
        <text x={44} y={27} textAnchor="middle" fontSize={11.5} fontWeight={700} fill="#dc2626">
          {arrow} Range
        </text>
        <text x={44} y={39} textAnchor="middle" fontSize={8} fill="#b91c1c">
          Transpose
        </text>
      </g>
    );
  } else if (instrument === "ocarina-12") {
    inner = renderOcarina12Body(spec, uid, highlight);
  } else if (instrument === "ocarina-6") {
    inner = renderPendant6(spec, uid, highlight);
  } else if (instrument === "ocarina-4") {
    inner = renderPendant4(spec, uid, highlight);
  } else if (instrument === "ocarina-double" || instrument === "ocarina-triple") {
    const totalCh: 2 | 3 = instrument === "ocarina-double" ? 2 : 3;
    if (spec.chamber === 1) {
      inner = renderOcarina12Body(spec, uid, highlight, 1, totalCh);
    } else {
      inner = renderMultiChamberUpper(spec, uid, highlight, totalCh);
    }
  } else if (instrument === "sao-truc-6") {
    inner =
      orientation === "angled"
        ? renderSaoTrucAngled(spec, uid, highlight, false)
        : renderSaoTruc(spec, uid, highlight, false);
  } else if (instrument === "sao-truc-10") {
    inner =
      orientation === "angled"
        ? renderSaoTrucAngled(spec, uid, highlight, true)
        : renderSaoTruc(spec, uid, highlight, true);
  } else if (instrument === "guitar") {
    inner = renderGuitarFretboard(spec, highlight);
  } else if (instrument === "kalimba-17") {
    inner = renderKalimba17(spec, highlight);
  } else if (instrument === "hulusi") {
    inner = renderHulusi(spec, uid, highlight);
  } else if (instrument === "recorder") {
    inner = renderRecorder(spec, uid, highlight);
  } else {
    inner = renderTinWhistle(spec, uid, highlight);
  }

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
      viewBox={`0 0 ${DIAGRAM_VB_W} ${DIAGRAM_VB_H}`}
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: "block", overflow: "visible" }}
    >
      {inner}
    </svg>
  );
};
