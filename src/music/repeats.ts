import { Measure, NoteEvent, ScoreDocument, TimeSignature } from "../types/music";
import { createId, expandPlaybackOrder } from "./theory";

export interface ExpandRepeatsResult {
  score: ScoreDocument;
  beforeBars: number;
  afterBars: number;
  expanded: boolean;
}

export interface CollapseRepeatsOptions {
  minBlockBars?: number;
  allowVolta?: boolean;
  allowDs?: boolean;
}

export interface CollapseRepeatsResult {
  score: ScoreDocument;
  beforeBars: number;
  afterBars: number;
  collapsedBlocks: number;
  voltaBlocks: number;
  dsBlocks: number;
  savedBars: number;
}

export interface RepeatTransformPreview {
  hasRepeats: boolean;
  currentBars: number;
  expandedBars: number;
  collapsibleSavedBars: number;
  collapsibleBlocks: number;
  voltaBlocks: number;
  dsBlocks: number;
}

function cloneNoteWithFreshId(n: NoteEvent): NoteEvent {
  return {
    ...n,
    id: createId(),
    ...(n.graceNotes ? { graceNotes: [...n.graceNotes] } : {}),
    ...(n.harmonyMidis ? { harmonyMidis: [...n.harmonyMidis] } : {}),
  };
}

function cloneMeasureWithFreshIds(m: Measure): Measure {
  return {
    ...m,
    id: createId(),
    notes: m.notes.map(cloneNoteWithFreshId),
    ...(m.backingNotes ? { backingNotes: m.backingNotes.map(cloneNoteWithFreshId) } : {}),
    ...(m.timeSignature ? { timeSignature: { ...m.timeSignature } } : {}),
  };
}

function stripRepeatMeta(m: Measure): Measure {
  const copy = cloneMeasureWithFreshIds(m);
  delete copy.repeatStart;
  delete copy.repeatEnd;
  delete copy.repeatCount;
  delete copy.ending;
  delete copy.jump;
  delete copy.marker;
  return copy;
}

function sameTimeSig(a: TimeSignature, b: TimeSignature): boolean {
  return a.beats === b.beats && a.beatValue === b.beatValue;
}

function isFlatMeasure(m: Measure): boolean {
  return !(
    m.repeatStart ||
    m.repeatEnd ||
    m.ending ||
    m.jump ||
    m.marker
  );
}

function isFlatSpan(measures: Measure[], start: number, len: number): boolean {
  for (let idx = start; idx < start + len; idx++) {
    if (!measures[idx] || !isFlatMeasure(measures[idx])) return false;
  }
  return true;
}

function normalizeNoteSignature(n: NoteEvent): string {
  return JSON.stringify({
    isRest: Boolean(n.isRest),
    midi: n.isRest ? null : n.midi,
    duration: n.duration,
    dotted: Boolean(n.dotted),
    doubleDotted: Boolean(n.doubleDotted),
    tuplet: n.tuplet ?? null,
    tied: Boolean(n.tied),
    fermata: Boolean(n.fermata),
    slurStart: Boolean(n.slurStart),
    slurEnd: Boolean(n.slurEnd),
    articulation: n.articulation ?? null,
    ornament: n.ornament ?? null,
    dynamic: n.dynamic ?? null,
    hairpin: n.hairpin ?? null,
    expression: n.expression ?? null,
    octaveShift: n.octaveShift ?? null,
    arpeggio: Boolean(n.arpeggio),
    breathMark: Boolean(n.breathMark),
    graceNotes: n.graceNotes && n.graceNotes.length > 0 ? n.graceNotes : null,
    harmonyMidis: n.harmonyMidis && n.harmonyMidis.length > 0 ? n.harmonyMidis : null,
    isCue: Boolean(n.isCue),
    lyric: n.lyric ?? "",
  });
}

function measureSignature(m: Measure): string {
  const normChord = (m.chord ?? "").trim().replace(/\s+/g, " ");
  return JSON.stringify({
    isBackingOnly: Boolean(m.isBackingOnly),
    isPickup: Boolean(m.isPickup),
    multiRest: m.multiRest ?? 0,
    ts: m.timeSignature ? `${m.timeSignature.beats}/${m.timeSignature.beatValue}` : null,
    keyFifths: m.keyFifths ?? null,
    tempo: m.tempo ?? null,
    chord: normChord,
    notes: m.notes.map(normalizeNoteSignature),
    backingNotes:
      m.backingNotes && m.backingNotes.length > 0
        ? m.backingNotes.map(normalizeNoteSignature)
        : null,
  });
}

function hasPitchedContent(measures: Measure[], start: number, len: number): boolean {
  for (let idx = start; idx < start + len; idx++) {
    const m = measures[idx];
    if (!m) continue;
    if (m.notes.some((n) => !n.isRest && n.midi !== null)) return true;
    if (m.backingNotes?.some((n) => !n.isRest && n.midi !== null)) return true;
  }
  return false;
}

function lastNonRestOutgoingTie(notes: NoteEvent[] | undefined): boolean {
  if (!notes || notes.length === 0) return false;
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    if (!n.isRest && n.midi !== null) return Boolean(n.tied);
  }
  return false;
}

function hasOutgoingTie(m: Measure | undefined): boolean {
  if (!m) return false;
  return lastNonRestOutgoingTie(m.notes) || lastNonRestOutgoingTie(m.backingNotes);
}

function buildLcpTable(sigs: string[]): Int16Array[] {
  const n = sigs.length;
  const lcp: Int16Array[] = new Array(n);
  for (let i = 0; i < n; i++) {
    lcp[i] = new Int16Array(n);
  }
  for (let a = n - 1; a >= 0; a--) {
    const rowA = lcp[a];
    const nextRow = a + 1 < n ? lcp[a + 1] : null;
    const sigA = sigs[a];
    for (let b = n - 1; b >= 0; b--) {
      if (sigA === sigs[b]) {
        rowA[b] = (nextRow && b + 1 < n ? nextRow[b + 1] : 0) + 1;
      }
    }
  }
  return lcp;
}

function verifyLosslessRoundTrip(
  origMeasures: Measure[],
  outMeasures: Measure[],
  origSigs: string[]
): boolean {
  const origOrder = expandPlaybackOrder(origMeasures, 0);
  const newOrder = expandPlaybackOrder(outMeasures, 0);
  if (origOrder.length !== newOrder.length) return false;
  const outSigs = outMeasures.map(measureSignature);
  for (let k = 0; k < origOrder.length; k++) {
    if (outSigs[newOrder[k]] !== origSigs[origOrder[k]]) return false;
  }
  return true;
}

export function hasRepeatStructures(measures: Measure[]): boolean {
  return measures.some((m) => !isFlatMeasure(m));
}

export function getExpandedBarCount(measures: Measure[]): number {
  if (measures.length === 0) return 0;
  return expandPlaybackOrder(measures, 0).length;
}

/**
 * Compute running effective key/time/tempo context for every source measure index.
 */
function buildEffectiveContexts(score: ScoreDocument) {
  let key = score.keyFifths;
  let ts: TimeSignature = { ...score.timeSignature };
  let tempo = score.tempo;
  return score.measures.map((m) => {
    if (m.keyFifths !== undefined) key = m.keyFifths;
    if (m.timeSignature) ts = { ...m.timeSignature };
    if (m.tempo !== undefined) tempo = m.tempo;
    return { keyFifths: key, timeSignature: { ...ts }, tempo };
  });
}

/**
 * Unroll all repeats (|: :|), multi-pass counts, 1st/2nd volta endings,
 * D.C., D.S., Segno, Coda, and Fine into a clean linear sequence of bars.
 */
export function expandRepeats(score: ScoreDocument): ExpandRepeatsResult {
  const beforeBars = score.measures.length;
  if (beforeBars === 0 || !hasRepeatStructures(score.measures)) {
    return {
      score,
      beforeBars,
      afterBars: beforeBars,
      expanded: false,
    };
  }

  const order = expandPlaybackOrder(score.measures, 0);
  const srcCtx = buildEffectiveContexts(score);
  const sourceHadFinalBarline = score.measures.some((m) => m.barline === "final");
  const seenSource = new Set<number>();

  let prevKey = score.keyFifths;
  let prevTs: TimeSignature = { ...score.timeSignature };
  let prevTempo = score.tempo;

  const expandedMeasures: Measure[] = order.map((srcIdx, outIdx) => {
    const src = score.measures[srcIdx];
    const eff = srcCtx[srcIdx];
    const m = stripRepeatMeta(src);

    // Keep rehearsal/section label only on the first occurrence of each source bar
    if (seenSource.has(srcIdx)) {
      delete m.sectionLabel;
    } else {
      seenSource.add(srcIdx);
    }

    // Preserve final barline strictly on the final expanded measure
    if (m.barline === "final" && outIdx !== order.length - 1) {
      delete m.barline;
    }
    if (sourceHadFinalBarline && outIdx === order.length - 1) {
      m.barline = "final";
    }

    // Emit mid-score key/time/tempo overrides only when effective context changes
    if (outIdx === 0) {
      if (eff.keyFifths !== score.keyFifths) m.keyFifths = eff.keyFifths;
      else delete m.keyFifths;
      if (!sameTimeSig(eff.timeSignature, score.timeSignature)) m.timeSignature = eff.timeSignature;
      else delete m.timeSignature;
      if (eff.tempo !== score.tempo) m.tempo = eff.tempo;
      else delete m.tempo;
    } else {
      if (eff.keyFifths !== prevKey) m.keyFifths = eff.keyFifths;
      else delete m.keyFifths;
      if (!sameTimeSig(eff.timeSignature, prevTs)) m.timeSignature = eff.timeSignature;
      else delete m.timeSignature;
      if (eff.tempo !== prevTempo) m.tempo = eff.tempo;
      else delete m.tempo;
    }

    prevKey = eff.keyFifths;
    prevTs = eff.timeSignature;
    prevTempo = eff.tempo;
    return m;
  });

  return {
    score: {
      ...score,
      measures: expandedMeasures,
    },
    beforeBars,
    afterBars: expandedMeasures.length,
    expanded: true,
  };
}

interface Candidate {
  kind: "exact" | "volta";
  blockLen: number;
  passes: number;
  endingLen: number;
  e2Len: number;
  consumedBars: number;
  savedBars: number;
}

interface RangeCollapseResult {
  measures: Measure[];
  savedBars: number;
  collapsedBlocks: number;
  voltaBlocks: number;
}

function collapseRangeWithDp(
  measures: Measure[],
  lcp: Int16Array[],
  rangeStart: number,
  rangeEnd: number,
  minBlockBars: number,
  allowVolta: boolean
): RangeCollapseResult {
  const len = rangeEnd - rangeStart;
  if (len <= 0) {
    return { measures: [], savedBars: 0, collapsedBlocks: 0, voltaBlocks: 0 };
  }

  const dpSaved = new Int32Array(len + 1);
  const dpBlocks = new Int32Array(len + 1);
  const dpVoltas = new Int32Array(len + 1);
  const choice: (Candidate | null)[] = new Array(len).fill(null);

  for (let i = rangeEnd - 1; i >= rangeStart; i--) {
    const idx = i - rangeStart;
    // Default option: keep bar i as-is
    let bestSaved = dpSaved[idx + 1];
    let bestBlocks = dpBlocks[idx + 1];
    let bestVoltas = dpVoltas[idx + 1];
    let bestBlockLen = 0;
    let bestCand: Candidate | null = null;

    const consider = (cand: Candidate) => {
      if (cand.savedBars <= 0) return;
      const nextIdx = i + cand.consumedBars - rangeStart;
      const totSaved = cand.savedBars + dpSaved[nextIdx];
      const totBlocks = 1 + dpBlocks[nextIdx];
      const totVoltas = (cand.kind === "volta" ? 1 : 0) + dpVoltas[nextIdx];

      const isBetter =
        totSaved > bestSaved ||
        (totSaved === bestSaved && totBlocks < bestBlocks) ||
        (totSaved === bestSaved && totBlocks === bestBlocks && totVoltas < bestVoltas) ||
        (totSaved === bestSaved &&
          totBlocks === bestBlocks &&
          totVoltas === bestVoltas &&
          cand.blockLen > bestBlockLen);

      if (isBetter) {
        bestSaved = totSaved;
        bestBlocks = totBlocks;
        bestVoltas = totVoltas;
        bestBlockLen = cand.blockLen;
        bestCand = cand;
      }
    };

    // 1. Exact consecutive repeats: A A, A A A, up to 4x
    const maxExactLen = Math.floor((rangeEnd - i) / 2);
    const prevTie = hasOutgoingTie(measures[i - 1]);
    for (let L = maxExactLen; L >= minBlockBars; L--) {
      if (!isFlatSpan(measures, i, L)) continue;
      if (!hasPitchedContent(measures, i, L)) continue;
      if (prevTie !== hasOutgoingTie(measures[i + L - 1])) continue;

      let passes = 1;
      while (passes < 4 && i + (passes + 1) * L <= rangeEnd) {
        const nextStart = i + passes * L;
        if (lcp[i][nextStart] < L) break;
        if (!isFlatSpan(measures, nextStart, L)) break;
        if (prevTie !== hasOutgoingTie(measures[nextStart + L - 1])) break;
        passes++;
      }

      if (passes >= 2) {
        consider({
          kind: "exact",
          blockLen: L,
          passes,
          endingLen: 0,
          e2Len: 0,
          consumedBars: passes * L,
          savedBars: (passes - 1) * L,
        });
      }
    }

    // 2. Multi-bar & asymmetric Volta repeat: A + E1 + A (+ optional open 2. ending)
    if (allowVolta) {
      for (let E1 = 1; E1 <= 8; E1++) {
        const minA = Math.max(minBlockBars, 2, E1);
        const maxA = Math.floor((rangeEnd - i - E1) / 2);
        for (let A = maxA; A >= minA; A--) {
          const e1Start = i + A;
          const a2Start = i + A + E1;
          const afterA2 = i + 2 * A + E1;

          if (lcp[i][a2Start] < A) continue;
          if (!isFlatSpan(measures, i, 2 * A + E1)) continue;
          if (!hasPitchedContent(measures, i, A)) continue;

          // Skip degenerate exact repeats so the exact candidate wins cleanly
          if (afterA2 + E1 <= rangeEnd && lcp[e1Start][afterA2] >= E1) continue;

          // Tie safety: matching entry tie & no dangling exit tie from A into E1/E2
          if (prevTie !== hasOutgoingTie(measures[a2Start - 1])) continue;
          if (hasOutgoingTie(measures[i + A - 1])) continue;

          const e2Len = afterA2 < rangeEnd && isFlatMeasure(measures[afterA2]) ? 1 : 0;
          consider({
            kind: "volta",
            blockLen: A,
            passes: 2,
            endingLen: E1,
            e2Len,
            consumedBars: 2 * A + E1 + e2Len,
            savedBars: A,
          });
        }
      }
    }

    dpSaved[idx] = bestSaved;
    dpBlocks[idx] = bestBlocks;
    dpVoltas[idx] = bestVoltas;
    choice[idx] = bestCand;
  }

  const out: Measure[] = [];
  let collapsedBlocks = 0;
  let voltaBlocks = 0;
  let i = rangeStart;
  while (i < rangeEnd) {
    const chosen = choice[i - rangeStart];
    if (!chosen) {
      out.push(cloneMeasureWithFreshIds(measures[i]));
      i++;
      continue;
    }

    if (chosen.kind === "exact") {
      const L = chosen.blockLen;
      for (let k = 0; k < L; k++) {
        const cm = cloneMeasureWithFreshIds(measures[i + k]);
        if (k === 0) cm.repeatStart = true;
        if (k === L - 1) {
          cm.repeatEnd = true;
          if (chosen.passes > 2) cm.repeatCount = chosen.passes;
        }
        out.push(cm);
      }
      collapsedBlocks++;
    } else {
      const A = chosen.blockLen;
      const E1 = chosen.endingLen;
      const e1Start = i + A;
      const afterA2 = i + 2 * A + E1;

      // Shared body A with |: on bar 0
      for (let k = 0; k < A; k++) {
        const cm = cloneMeasureWithFreshIds(measures[i + k]);
        if (k === 0) cm.repeatStart = true;
        out.push(cm);
      }
      // 1st ending E1 with :| on its final bar
      for (let k = 0; k < E1; k++) {
        const cm = cloneMeasureWithFreshIds(measures[e1Start + k]);
        cm.ending = 1;
        if (k === E1 - 1) cm.repeatEnd = true;
        out.push(cm);
      }
      // Optional open-ended 2nd ending bracket on the first continuation bar
      if (chosen.e2Len === 1) {
        const cm = cloneMeasureWithFreshIds(measures[afterA2]);
        cm.ending = 2;
        out.push(cm);
      }
      collapsedBlocks++;
      voltaBlocks++;
    }

    i += chosen.consumedBars;
  }

  return {
    measures: out,
    savedBars: len - out.length,
    collapsedBlocks,
    voltaBlocks,
  };
}

interface DsCandidate {
  s: number;
  j: number;
  aLen: number;
}

/**
 * Automatically detect exact consecutive repeated passages (A A, A A A, up to 4x),
 * multi-bar/asymmetric repeated phrases with 1st/2nd volta endings (A + E1 + A + E2),
 * and long non-adjacent section repeats (D.S. al Coda / D.S. al Fine),
 * choosing an optimal lossless folding via Dynamic Programming.
 */
export function collapseRepeats(
  score: ScoreDocument,
  options: CollapseRepeatsOptions = {}
): CollapseRepeatsResult {
  const minBlockBars = Math.max(1, options.minBlockBars ?? 2);
  const allowVolta = options.allowVolta ?? true;
  const allowDs = options.allowDs ?? true;
  const measures = score.measures;
  const n = measures.length;

  const noOp: CollapseRepeatsResult = {
    score,
    beforeBars: n,
    afterBars: n,
    collapsedBlocks: 0,
    voltaBlocks: 0,
    dsBlocks: 0,
    savedBars: 0,
  };

  if (n < minBlockBars * 2) {
    return noOp;
  }

  const alreadyHasRepeats = hasRepeatStructures(measures);
  const sigs = measures.map(measureSignature);
  const lcp = buildLcpTable(sigs);

  // Baseline: optimal Exact + Volta DP over the full score
  let bestOut = collapseRangeWithDp(measures, lcp, 0, n, minBlockBars, allowVolta);
  let bestDsBlocks = 0;

  // Verify baseline round-trip safety on initially flat scores
  if (
    !alreadyHasRepeats &&
    bestOut.savedBars > 0 &&
    !verifyLosslessRoundTrip(measures, bestOut.measures, sigs)
  ) {
    bestOut = {
      measures: measures.map(cloneMeasureWithFreshIds),
      savedBars: 0,
      collapsedBlocks: 0,
      voltaBlocks: 0,
    };
  }

  // Optional single-use D.S. al Coda / D.S. al Fine pass
  const hasExistingJumpOrMarker = measures.some((m) => Boolean(m.marker || m.jump));
  if (allowDs && !hasExistingJumpOrMarker && n >= 25) {
    const byStart = new Map<number, DsCandidate>();

    for (let s = 0; s < n; s++) {
      for (let j = s + 17; j < n; j++) {
        const A = Math.min(lcp[s][j], j - s - 9);
        if (A < 8) continue;
        const afterA2 = j + A;
        if (afterA2 > n) continue;
        if (!isFlatSpan(measures, s, A)) continue;
        if (!isFlatSpan(measures, j, A)) continue;
        if (!isFlatMeasure(measures[j - 1])) continue;
        if (!hasPitchedContent(measures, s, A)) continue;
        if (hasOutgoingTie(measures[s - 1]) !== hasOutgoingTie(measures[j - 1])) continue;
        if (hasOutgoingTie(measures[s + A - 1])) continue;
        if (afterA2 < n && !isFlatSpan(measures, afterA2, n - afterA2)) continue;

        const prev = byStart.get(s);
        if (!prev || A > prev.aLen || (A === prev.aLen && j < prev.j)) {
          byStart.set(s, { s, j, aLen: A });
        }
      }
    }

    const topDs = Array.from(byStart.values())
      .sort((a, b) => b.aLen - a.aLen || a.s - b.s)
      .slice(0, 5);

    const sourceHasFinalBarline = measures[n - 1]?.barline === "final";

    for (const cand of topDs) {
      const { s, j, aLen } = cand;
      const afterA2 = j + aLen;
      const isCoda = afterA2 < n;

      const pre = collapseRangeWithDp(measures, lcp, 0, s, minBlockBars, allowVolta);
      const bridge = collapseRangeWithDp(measures, lcp, s + aLen, j - 1, minBlockBars, allowVolta);

      const segMeasures: Measure[] = [];
      for (let k = 0; k < aLen; k++) {
        const cm = cloneMeasureWithFreshIds(measures[s + k]);
        if (k === 0) cm.marker = "segno";
        if (k === aLen - 1) {
          cm.jump = isCoda ? "to-coda" : "fine";
          if (!isCoda && sourceHasFinalBarline) cm.barline = "final";
        }
        segMeasures.push(cm);
      }

      const dsBar = cloneMeasureWithFreshIds(measures[j - 1]);
      dsBar.jump = isCoda ? "ds-coda" : "ds";
      if (dsBar.barline === "final") delete dsBar.barline;

      const codaMeasures: Measure[] = [];
      if (isCoda) {
        for (let idx = afterA2; idx < n; idx++) {
          const cm = cloneMeasureWithFreshIds(measures[idx]);
          if (idx === afterA2) cm.marker = "coda";
          codaMeasures.push(cm);
        }
      }

      const combined = [
        ...pre.measures,
        ...segMeasures,
        ...bridge.measures,
        dsBar,
        ...codaMeasures,
      ];
      const combinedSaved = n - combined.length;

      // Require at least 4 extra bars saved over the pure Exact+Volta DP plan
      if (combinedSaved < bestOut.savedBars + 4) continue;
      if (!verifyLosslessRoundTrip(measures, combined, sigs)) continue;

      bestOut = {
        measures: combined,
        savedBars: combinedSaved,
        collapsedBlocks: pre.collapsedBlocks + bridge.collapsedBlocks + 1,
        voltaBlocks: pre.voltaBlocks + bridge.voltaBlocks,
      };
      bestDsBlocks = 1;
    }
  }

  if (bestOut.savedBars <= 0) {
    return noOp;
  }

  return {
    score: {
      ...score,
      measures: bestOut.measures,
    },
    beforeBars: n,
    afterBars: bestOut.measures.length,
    collapsedBlocks: bestOut.collapsedBlocks,
    voltaBlocks: bestOut.voltaBlocks,
    dsBlocks: bestDsBlocks,
    savedBars: bestOut.savedBars,
  };
}

export function previewRepeatTransform(score: ScoreDocument): RepeatTransformPreview {
  const currentBars = score.measures.length;
  const hasRepeats = hasRepeatStructures(score.measures);
  const expandedBars = hasRepeats ? getExpandedBarCount(score.measures) : currentBars;
  const collapsed = collapseRepeats(score);
  return {
    hasRepeats,
    currentBars,
    expandedBars,
    collapsibleSavedBars: collapsed.savedBars,
    collapsibleBlocks: collapsed.collapsedBlocks,
    voltaBlocks: collapsed.voltaBlocks,
    dsBlocks: collapsed.dsBlocks,
  };
}
