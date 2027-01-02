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
}

export interface CollapseRepeatsResult {
  score: ScoreDocument;
  beforeBars: number;
  afterBars: number;
  collapsedBlocks: number;
  voltaBlocks: number;
  savedBars: number;
}

export interface RepeatTransformPreview {
  hasRepeats: boolean;
  currentBars: number;
  expandedBars: number;
  collapsibleSavedBars: number;
  collapsibleBlocks: number;
  voltaBlocks: number;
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
    graceNotes: n.graceNotes ?? null,
    harmonyMidis: n.harmonyMidis ?? null,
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
    backingNotes: m.backingNotes ? m.backingNotes.map(normalizeNoteSignature) : null,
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

function spansEqual(sigs: string[], aStart: number, bStart: number, len: number): boolean {
  for (let k = 0; k < len; k++) {
    if (sigs[aStart + k] !== sigs[bStart + k]) return false;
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
  consumedBars: number;
  savedBars: number;
}

/**
 * Automatically detect exact consecutive repeated passages (A A, A A A, up to 4x)
 * and repeated phrases with 1st/2nd volta endings (A + E1 + A + E2),
 * folding them into compact publisher-style repeat barlines & brackets.
 */
export function collapseRepeats(
  score: ScoreDocument,
  options: CollapseRepeatsOptions = {}
): CollapseRepeatsResult {
  const minBlockBars = Math.max(1, options.minBlockBars ?? 2);
  const allowVolta = options.allowVolta ?? true;
  const measures = score.measures;
  const n = measures.length;

  if (n < minBlockBars * 2) {
    return {
      score,
      beforeBars: n,
      afterBars: n,
      collapsedBlocks: 0,
      voltaBlocks: 0,
      savedBars: 0,
    };
  }

  const alreadyHasRepeats = hasRepeatStructures(measures);
  const sigs = measures.map(measureSignature);
  const out: Measure[] = [];
  let collapsedBlocks = 0;
  let voltaBlocks = 0;
  let i = 0;

  while (i < n) {
    let best: Candidate | null = null;

    const consider = (cand: Candidate) => {
      if (cand.savedBars <= 0) return;
      if (!best) {
        best = cand;
        return;
      }
      if (cand.savedBars > best.savedBars) {
        best = cand;
        return;
      }
      if (cand.savedBars === best.savedBars) {
        // Tie-break: prefer exact repeat over volta, then larger block length
        if (cand.kind === "exact" && best.kind === "volta") {
          best = cand;
        } else if (cand.kind === best.kind && cand.blockLen > best.blockLen) {
          best = cand;
        }
      }
    };

    // 1. Exact consecutive repeats: A A, A A A, up to 4x
    const maxExactLen = Math.floor((n - i) / 2);
    for (let L = maxExactLen; L >= minBlockBars; L--) {
      if (!isFlatSpan(measures, i, L)) continue;
      if (!hasPitchedContent(measures, i, L)) continue;
      if (hasOutgoingTie(measures[i - 1]) !== hasOutgoingTie(measures[i + L - 1])) continue;

      let passes = 1;
      while (passes < 4 && i + (passes + 1) * L <= n) {
        const nextStart = i + passes * L;
        if (!isFlatSpan(measures, nextStart, L)) break;
        if (!spansEqual(sigs, i, nextStart, L)) break;
        if (hasOutgoingTie(measures[i - 1]) !== hasOutgoingTie(measures[nextStart + L - 1])) break;
        passes++;
      }

      if (passes >= 2) {
        consider({
          kind: "exact",
          blockLen: L,
          passes,
          endingLen: 0,
          consumedBars: passes * L,
          savedBars: (passes - 1) * L,
        });
      }
    }

    // 2. Repeated phrase with 1st & 2nd Volta Endings: A + E1 + A + E2
    if (allowVolta) {
      const maxVoltaA = Math.floor((n - i - 2) / 2);
      for (let A = maxVoltaA; A >= 3; A--) {
        if (!isFlatSpan(measures, i, A)) continue;
        if (!hasPitchedContent(measures, i, A)) continue;

        for (const E of [1, 2]) {
          const total = 2 * A + 2 * E;
          if (i + total > n) continue;
          if (!isFlatSpan(measures, i, total)) continue;

          const e1Start = i + A;
          const a2Start = i + A + E;
          const e2Start = i + 2 * A + E;

          if (!spansEqual(sigs, i, a2Start, A)) continue;
          if (spansEqual(sigs, e1Start, e2Start, E)) continue;
          if (hasOutgoingTie(measures[i - 1]) !== hasOutgoingTie(measures[a2Start - 1])) continue;

          consider({
            kind: "volta",
            blockLen: A,
            passes: 2,
            endingLen: E,
            consumedBars: total,
            savedBars: A,
          });
        }
      }
    }

    if (!best) {
      out.push(cloneMeasureWithFreshIds(measures[i]));
      i++;
      continue;
    }

    const chosen: Candidate = best;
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
      const E = chosen.endingLen;
      const e1Start = i + A;
      const e2Start = i + 2 * A + E;

      // Shared body A with |: on bar 0
      for (let k = 0; k < A; k++) {
        const cm = cloneMeasureWithFreshIds(measures[i + k]);
        if (k === 0) cm.repeatStart = true;
        out.push(cm);
      }
      // 1st ending E1 with :| on its final bar
      for (let k = 0; k < E; k++) {
        const cm = cloneMeasureWithFreshIds(measures[e1Start + k]);
        cm.ending = 1;
        if (k === E - 1) cm.repeatEnd = true;
        out.push(cm);
      }
      // 2nd ending E2
      for (let k = 0; k < E; k++) {
        const cm = cloneMeasureWithFreshIds(measures[e2Start + k]);
        cm.ending = 2;
        out.push(cm);
      }
      collapsedBlocks++;
      voltaBlocks++;
    }

    i += chosen.consumedBars;
  }

  const savedBars = n - out.length;
  if (savedBars <= 0) {
    return {
      score,
      beforeBars: n,
      afterBars: n,
      collapsedBlocks: 0,
      voltaBlocks: 0,
      savedBars: 0,
    };
  }

  // Round-trip safety guard: for initially flat scores, expanded playback must stay exact
  if (!alreadyHasRepeats && expandPlaybackOrder(out, 0).length !== n) {
    return {
      score,
      beforeBars: n,
      afterBars: n,
      collapsedBlocks: 0,
      voltaBlocks: 0,
      savedBars: 0,
    };
  }

  return {
    score: {
      ...score,
      measures: out,
    },
    beforeBars: n,
    afterBars: out.length,
    collapsedBlocks,
    voltaBlocks,
    savedBars,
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
  };
}
