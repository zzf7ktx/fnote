import type { CoachFeedbackTip, PracticeReviewReport } from "../audio/practiceCoach";
import type { InstrumentKey, InstrumentType } from "../types/music";

export type DrillFocusKind = "fingering" | "long-tone" | "flashcards";

export interface DrillPrescription {
  id: string;
  title: string;
  subtitle: string;
  kind: DrillFocusKind;
  midis: number[];
  sourceScoreTitle?: string;
  focusBar?: number;
  focusMeasureId?: string;
  previousBarScore?: number;
}

export interface WeakNoteRecord {
  midi: number;
  misses: number;
  streakCleared: number;
  avgCents: number | null;
  lastSeen: string;
}

const WEAK_NOTES_STORAGE_KEY = "fnote.weakNotes.v1";

export function getWeakNoteBucketKey(
  instrument: InstrumentType,
  instrumentKey: InstrumentKey
): string {
  return `${instrument}:${instrumentKey}`;
}

function readAllWeakNoteBuckets(): Record<string, Record<number, WeakNoteRecord>> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(WEAK_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, Record<number, WeakNoteRecord>>;
  } catch {
    return {};
  }
}

export function loadWeakNotes(
  instrument: InstrumentType,
  instrumentKey: InstrumentKey
): Record<number, WeakNoteRecord> {
  if (typeof localStorage === "undefined") return {};
  const buckets = readAllWeakNoteBuckets();
  const bucket = buckets[getWeakNoteBucketKey(instrument, instrumentKey)];
  if (!bucket || typeof bucket !== "object") return {};
  const clean: Record<number, WeakNoteRecord> = {};
  for (const [k, v] of Object.entries(bucket)) {
    const midi = Number(k);
    if (!Number.isFinite(midi) || !v || typeof v !== "object") continue;
    clean[midi] = {
      midi,
      misses: Math.max(0, Number(v.misses) || 0),
      streakCleared: Math.max(0, Number(v.streakCleared) || 0),
      avgCents: typeof v.avgCents === "number" && Number.isFinite(v.avgCents) ? v.avgCents : null,
      lastSeen: typeof v.lastSeen === "string" ? v.lastSeen : new Date().toISOString(),
    };
  }
  return clean;
}

export function saveWeakNotes(
  instrument: InstrumentType,
  instrumentKey: InstrumentKey,
  records: Record<number, WeakNoteRecord>
): void {
  if (typeof localStorage === "undefined") return;
  try {
    const buckets = readAllWeakNoteBuckets();
    buckets[getWeakNoteBucketKey(instrument, instrumentKey)] = records;
    localStorage.setItem(WEAK_NOTES_STORAGE_KEY, JSON.stringify(buckets));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function mergeReportIntoWeakNotes(
  current: Record<number, WeakNoteRecord>,
  report: PracticeReviewReport
): Record<number, WeakNoteRecord> {
  if (report.mode !== "lead" || report.completionRate < 25) {
    return { ...current };
  }

  const nowIso = new Date().toISOString();
  const next: Record<number, WeakNoteRecord> = { ...current };

  for (const m of report.measures) {
    for (const n of m.notes) {
      const midi = n.expectedMidi;
      if (
        n.status === "missed" ||
        n.status === "wrong-note" ||
        n.status === "sharp" ||
        n.status === "flat"
      ) {
        const weight = n.status === "missed" || n.status === "wrong-note" ? 2 : 1;
        const prev = next[midi];
        let avgCents: number | null = prev?.avgCents ?? null;
        if (n.pitchErrorCents !== null && Number.isFinite(n.pitchErrorCents)) {
          avgCents =
            avgCents === null
              ? Math.round(n.pitchErrorCents)
              : Math.round(avgCents * 0.6 + n.pitchErrorCents * 0.4);
        }
        next[midi] = {
          midi,
          misses: (prev?.misses ?? 0) + weight,
          streakCleared: 0,
          avgCents,
          lastSeen: nowIso,
        };
      } else if (n.status === "perfect" && next[midi]) {
        const updatedStreak = next[midi].streakCleared + 1;
        if (updatedStreak >= 3) {
          delete next[midi];
        } else {
          next[midi] = {
            ...next[midi],
            streakCleared: updatedStreak,
            lastSeen: nowIso,
          };
        }
      }
    }
  }

  return next;
}

export function recordTrainerHit(
  current: Record<number, WeakNoteRecord>,
  midi: number,
  wasClean: boolean
): Record<number, WeakNoteRecord> {
  const next: Record<number, WeakNoteRecord> = { ...current };
  const nowIso = new Date().toISOString();

  if (wasClean) {
    const prev = next[midi];
    if (prev) {
      const updatedStreak = prev.streakCleared + 1;
      if (updatedStreak >= 3) {
        delete next[midi];
      } else {
        next[midi] = {
          ...prev,
          streakCleared: updatedStreak,
          lastSeen: nowIso,
        };
      }
    }
    return next;
  }

  const prev = next[midi];
  next[midi] = {
    midi,
    misses: (prev?.misses ?? 0) + 1,
    streakCleared: 0,
    avgCents: prev?.avgCents ?? null,
    lastSeen: nowIso,
  };
  return next;
}

export function getSortedWeakMidis(
  records: Record<number, WeakNoteRecord>,
  limit: number = 8
): number[] {
  return Object.values(records)
    .sort((a, b) => {
      if (b.misses !== a.misses) return b.misses - a.misses;
      const absDiff = Math.abs(b.avgCents ?? 0) - Math.abs(a.avgCents ?? 0);
      if (absDiff !== 0) return absDiff;
      return a.midi - b.midi;
    })
    .slice(0, Math.max(0, limit))
    .map((r) => r.midi);
}

export function buildWeakNotePrescription(
  report: PracticeReviewReport
): DrillPrescription | null {
  if (report.mode !== "lead" || report.completionRate < 25) return null;

  const severityByMidi = new Map<number, number>();
  for (const m of report.measures) {
    for (const n of m.notes) {
      let sev = 0;
      if (n.status === "wrong-note" || n.status === "missed") sev += 3;
      else if (n.status === "sharp" || n.status === "flat") sev += 2;
      if (n.octaveIssue) sev += 2;
      if (sev > 0) {
        severityByMidi.set(n.expectedMidi, (severityByMidi.get(n.expectedMidi) ?? 0) + sev);
      }
    }
  }

  const midis = Array.from(severityByMidi.entries())
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 8)
    .map(([midi]) => midi);

  if (midis.length === 0) return null;

  const isIntonationOrBreath =
    report.steadinessScore < 72 ||
    (report.avgCentsBias !== null && Math.abs(report.avgCentsBias) >= 16);
  const kind: DrillFocusKind = isIntonationOrBreath ? "long-tone" : "fingering";

  const worstMeasure = [...report.measures]
    .filter((m) => m.notes.length > 0)
    .sort((a, b) => a.score - b.score)[0];

  return {
    id: `review-weak-${Date.now()}`,
    title: isIntonationOrBreath ? "Tune Weak Notes" : "Fix Weak Notes",
    subtitle: `From ${report.scoreTitle} · ${midis.length} weak note${midis.length > 1 ? "s" : ""}`,
    kind,
    midis,
    sourceScoreTitle: report.scoreTitle,
    ...(worstMeasure
      ? {
          focusBar: worstMeasure.barNumber,
          focusMeasureId: worstMeasure.measureId,
          previousBarScore: worstMeasure.score,
        }
      : {}),
  };
}

export function buildMeasureFingeringPrescription(
  report: PracticeReviewReport,
  measureId: string
): DrillPrescription | null {
  if (report.mode !== "lead") return null;
  const m = report.measures.find((item) => item.measureId === measureId);
  if (!m || m.notes.length === 0) return null;

  const midis: number[] = [];
  for (const n of m.notes) {
    if (midis[midis.length - 1] !== n.expectedMidi) {
      midis.push(n.expectedMidi);
    }
    if (midis.length >= 12) break;
  }

  if (midis.length === 0) return null;

  return {
    id: `review-bar-${m.barNumber}-${Date.now()}`,
    title: `Bar ${m.barNumber} Fingering Drill`,
    subtitle: `From ${report.scoreTitle} · Bar ${m.barNumber} (${m.score}%)`,
    kind: "fingering",
    midis,
    sourceScoreTitle: report.scoreTitle,
    focusBar: m.barNumber,
    focusMeasureId: m.measureId,
    previousBarScore: m.score,
  };
}

export function buildTipPrescription(
  report: PracticeReviewReport,
  tip: CoachFeedbackTip
): DrillPrescription | null {
  if (report.mode !== "lead" || report.completionRate < 25) return null;

  if (tip.kind === "focus" && tip.focusMeasureId) {
    return buildMeasureFingeringPrescription(report, tip.focusMeasureId);
  }

  if (tip.kind === "pitch") {
    const worstPitch = new Map<number, number>();
    for (const m of report.measures) {
      for (const n of m.notes) {
        const absErr = Math.abs(n.pitchErrorCents ?? 0);
        if (absErr >= 15) {
          worstPitch.set(n.expectedMidi, Math.max(worstPitch.get(n.expectedMidi) ?? 0, absErr));
        }
      }
    }
    let midis = Array.from(worstPitch.entries())
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, 6)
      .map(([midi]) => midi);
    if (midis.length === 0) {
      midis = buildWeakNotePrescription(report)?.midis.slice(0, 6) ?? [];
    }
    if (midis.length === 0) return null;
    return {
      id: `review-pitch-${Date.now()}`,
      title: "Intonation Long-Tone Drill",
      subtitle: `From ${report.scoreTitle} · ${midis.length} note${midis.length > 1 ? "s" : ""} off pitch`,
      kind: "long-tone",
      midis,
      sourceScoreTitle: report.scoreTitle,
    };
  }

  if (tip.kind === "breath") {
    const shaky = new Map<number, number>();
    for (const m of report.measures) {
      for (const n of m.notes) {
        const stab = n.stabilityCents ?? 0;
        if (stab >= 18 || n.octaveIssue) {
          const score = stab + (n.octaveIssue ? 30 : 0);
          shaky.set(n.expectedMidi, Math.max(shaky.get(n.expectedMidi) ?? 0, score));
        }
      }
    }
    let midis = Array.from(shaky.entries())
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, 6)
      .map(([midi]) => midi);
    if (midis.length === 0) {
      midis = buildWeakNotePrescription(report)?.midis.slice(0, 6) ?? [];
    }
    if (midis.length === 0) return null;
    return {
      id: `review-breath-${Date.now()}`,
      title: "Breath Control Long-Tone",
      subtitle: `From ${report.scoreTitle} · Hold ${midis.length} note${midis.length > 1 ? "s" : ""} steady`,
      kind: "long-tone",
      midis,
      sourceScoreTitle: report.scoreTitle,
    };
  }

  return null;
}
