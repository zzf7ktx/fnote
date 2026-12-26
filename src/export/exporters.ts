import { jsPDF } from "jspdf";
import { Measure, NoteDuration, NoteEvent, ScoreDocument } from "../types/music";
import { createId, getDurationBeats, spellMidiNote } from "../music/theory";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function sanitizeFileName(name: string, ext: string): string {
  const base = (name || "untitled-score")
    .trim()
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\s+/g, "-")
    .toLowerCase();
  return `${base || "score"}.${ext}`;
}

async function saveTextSmart(
  contents: string,
  defaultName: string,
  filterName: string,
  extensions: string[],
  mimeType: string
): Promise<boolean> {
  if (isTauriRuntime()) {
    const [{ save }, { invoke }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/api/core"),
    ]);
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: filterName, extensions }],
    });
    if (!path) return false;
    await invoke("save_text_file", { path, contents });
    return true;
  }

  const blob = new Blob([contents], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

async function saveBinarySmart(
  bytes: Uint8Array,
  defaultName: string,
  filterName: string,
  extensions: string[],
  mimeType: string
): Promise<boolean> {
  if (isTauriRuntime()) {
    const [{ save }, { invoke }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/api/core"),
    ]);
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: filterName, extensions }],
    });
    if (!path) return false;
    await invoke("save_binary_file", { path, contents: Array.from(bytes) });
    return true;
  }

  const blob = new Blob([bytes.slice().buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/**
 * Clone the live sheet SVG, strip editor-only UI highlights, and rasterize to a high-DPI canvas.
 */
async function renderSheetToCanvas(
  svgElement: SVGSVGElement,
  scale: number = 2.5
): Promise<HTMLCanvasElement> {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('[data-editor-only="true"]').forEach((el) => el.remove());

  const vb = svgElement.viewBox.baseVal;
  const width = vb && vb.width ? vb.width : 960;
  const height = vb && vb.height ? vb.height : 600;

  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");

  const svgStr = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportScorePNG(
  svgElement: SVGSVGElement,
  score: ScoreDocument
): Promise<boolean> {
  const canvas = await renderSheetToCanvas(svgElement, 2.5);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png");
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return saveBinarySmart(
    bytes,
    sanitizeFileName(score.title, "png"),
    "PNG Image",
    ["png"],
    "image/png"
  );
}

export async function exportScorePDF(
  svgElement: SVGSVGElement,
  score: ScoreDocument
): Promise<boolean> {
  const canvas = await renderSheetToCanvas(svgElement, 2.2);
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: "letter",
  });

  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 24;
  const printableW = pageW - margin * 2;
  const printableH = pageH - margin * 2;

  const imgW = canvas.width;
  const imgH = canvas.height;
  const pxPerPt = imgW / printableW;
  const slicePxH = Math.floor(printableH * pxPerPt);

  let yOffset = 0;
  let pageIndex = 0;
  while (yOffset < imgH) {
    if (pageIndex > 0) pdf.addPage();
    const currentSliceH = Math.min(slicePxH, imgH - yOffset);
    const sliceCanvas = document.createElement("canvas");
    sliceCanvas.width = imgW;
    sliceCanvas.height = currentSliceH;
    const sctx = sliceCanvas.getContext("2d")!;
    sctx.fillStyle = "#ffffff";
    sctx.fillRect(0, 0, imgW, currentSliceH);
    sctx.drawImage(
      canvas,
      0,
      yOffset,
      imgW,
      currentSliceH,
      0,
      0,
      imgW,
      currentSliceH
    );

    const dataUrl = sliceCanvas.toDataURL("image/png");
    const drawH = currentSliceH / pxPerPt;
    pdf.addImage(dataUrl, "PNG", margin, margin, printableW, drawH);

    yOffset += currentSliceH;
    pageIndex++;
  }

  const arrayBuf = pdf.output("arraybuffer");
  return saveBinarySmart(
    new Uint8Array(arrayBuf),
    sanitizeFileName(score.title, "pdf"),
    "PDF Document",
    ["pdf"],
    "application/pdf"
  );
}

export async function exportScoreJSON(score: ScoreDocument): Promise<boolean> {
  const json = JSON.stringify(score, null, 2);
  return saveTextSmart(
    json,
    sanitizeFileName(score.title, "fnote.json"),
    "FNote Project JSON",
    ["json"],
    "application/json"
  );
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function durationToXmlType(d: NoteDuration): string {
  switch (d) {
    case "whole":
      return "whole";
    case "half":
      return "half";
    case "quarter":
      return "quarter";
    case "eighth":
      return "eighth";
    case "sixteenth":
      return "16th";
  }
}

export function generateMusicXML(score: ScoreDocument): string {
  const divisions = 16; // quarter note = 16 divisions -> 16th = 4, dotted 16th = 6
  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(
    `<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">`
  );
  lines.push(`<score-partwise version="3.1">`);
  lines.push(`  <work><work-title>${escapeXml(score.title || "Untitled")}</work-title></work>`);
  lines.push(`  <identification>`);
  if (score.composer) {
    lines.push(`    <creator type="composer">${escapeXml(score.composer)}</creator>`);
  }
  if (score.arranger) {
    lines.push(`    <creator type="arranger">${escapeXml(score.arranger)}</creator>`);
  }
  lines.push(`    <encoding><software>FNote Studio</software></encoding>`);
  lines.push(`  </identification>`);
  const hasTrack2 = score.measures.some((m) => (m.backingNotes?.length ?? 0) > 0);
  lines.push(`  <part-list>`);
  lines.push(`    <score-part id="P1">`);
  lines.push(`      <part-name>${escapeXml(score.instrument)} (${escapeXml(score.instrumentKey)})</part-name>`);
  lines.push(`    </score-part>`);
  if (hasTrack2) {
    lines.push(`    <score-part id="P2">`);
    lines.push(`      <part-name>${escapeXml(score.backingTrackVoice ?? score.backing?.instrument ?? "piano")} (Backing)</part-name>`);
    lines.push(`    </score-part>`);
  }
  lines.push(`  </part-list>`);
  lines.push(`  <part id="P1">`);

  score.measures.forEach((measure, idx) => {
    lines.push(`    <measure number="${idx + 1}">`);
    if (idx === 0) {
      lines.push(`      <attributes>`);
      lines.push(`        <divisions>${divisions}</divisions>`);
      lines.push(`        <key><fifths>${score.keyFifths}</fifths></key>`);
      lines.push(
        `        <time><beats>${score.timeSignature.beats}</beats><beat-type>${score.timeSignature.beatValue}</beat-type></time>`
      );
      lines.push(`        <clef><sign>G</sign><line>2</line></clef>`);
      lines.push(`      </attributes>`);
      lines.push(`      <direction placement="above">`);
      lines.push(`        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${score.tempo}</per-minute></metronome></direction-type>`);
      lines.push(`        <sound tempo="${score.tempo}"/>`);
      lines.push(`      </direction>`);
    }

    if (measure.sectionLabel) {
      lines.push(`      <direction placement="above">`);
      lines.push(`        <direction-type><rehearsal>${escapeXml(measure.sectionLabel)}</rehearsal></direction-type>`);
      lines.push(`      </direction>`);
    }

    for (const ev of measure.notes) {
      const xmlDur = Math.round(getDurationBeats(ev.duration, ev.dotted) * divisions);
      lines.push(`      <note>`);
      if (ev.isRest || ev.midi === null) {
        lines.push(`        <rest/>`);
      } else {
        const sp = spellMidiNote(ev.midi, score.keyFifths, ev.accidentalPref);
        const alter = sp.accidental === "#" ? 1 : sp.accidental === "b" ? -1 : 0;
        lines.push(`        <pitch>`);
        lines.push(`          <step>${sp.letter}</step>`);
        if (alter !== 0) lines.push(`          <alter>${alter}</alter>`);
        lines.push(`          <octave>${sp.octave}</octave>`);
        lines.push(`        </pitch>`);
      }
      lines.push(`        <duration>${xmlDur}</duration>`);
      if (ev.tied) lines.push(`        <tie type="start"/>`);
      lines.push(`        <type>${durationToXmlType(ev.duration)}</type>`);
      if (ev.dotted) lines.push(`        <dot/>`);
      if (ev.lyric) {
        lines.push(
          `        <lyric number="1"><syllabic>single</syllabic><text>${escapeXml(ev.lyric)}</text></lyric>`
        );
      }
      lines.push(`      </note>`);
    }

    lines.push(`    </measure>`);
  });

  lines.push(`  </part>`);

  if (hasTrack2) {
    lines.push(`  <part id="P2">`);
    score.measures.forEach((measure, idx) => {
      lines.push(`    <measure number="${idx + 1}">`);
      if (idx === 0) {
        lines.push(`      <attributes>`);
        lines.push(`        <divisions>${divisions}</divisions>`);
        lines.push(`        <key><fifths>${score.keyFifths}</fifths></key>`);
        lines.push(
          `        <time><beats>${score.timeSignature.beats}</beats><beat-type>${score.timeSignature.beatValue}</beat-type></time>`
        );
        lines.push(`        <clef><sign>G</sign><line>2</line></clef>`);
        lines.push(`      </attributes>`);
      }
      for (const ev of measure.backingNotes ?? []) {
        const xmlDur = Math.round(getDurationBeats(ev.duration, ev.dotted) * divisions);
        lines.push(`      <note>`);
        if (ev.isRest || ev.midi === null) {
          lines.push(`        <rest/>`);
        } else {
          const sp = spellMidiNote(ev.midi, score.keyFifths, ev.accidentalPref);
          const alter = sp.accidental === "#" ? 1 : sp.accidental === "b" ? -1 : 0;
          lines.push(`        <pitch>`);
          lines.push(`          <step>${sp.letter}</step>`);
          if (alter !== 0) lines.push(`          <alter>${alter}</alter>`);
          lines.push(`          <octave>${sp.octave}</octave>`);
          lines.push(`        </pitch>`);
        }
        lines.push(`        <duration>${xmlDur}</duration>`);
        if (ev.tied) lines.push(`        <tie type="start"/>`);
        lines.push(`        <type>${durationToXmlType(ev.duration)}</type>`);
        if (ev.dotted) lines.push(`        <dot/>`);
        lines.push(`      </note>`);
      }
      lines.push(`    </measure>`);
    });
    lines.push(`  </part>`);
  }

  lines.push(`</score-partwise>`);
  return lines.join("\n");
}

export async function exportScoreMusicXML(score: ScoreDocument): Promise<boolean> {
  const xml = generateMusicXML(score);
  return saveTextSmart(
    xml,
    sanitizeFileName(score.title, "musicxml"),
    "MusicXML Score",
    ["musicxml", "xml"],
    "application/vnd.recordare.musicxml+xml"
  );
}

const STEP_TO_PC: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function parseXmlDuration(typeStr: string | null): NoteDuration {
  switch (typeStr) {
    case "whole":
      return "whole";
    case "half":
      return "half";
    case "eighth":
      return "eighth";
    case "16th":
      return "sixteenth";
    default:
      return "quarter";
  }
}

export function parseMusicXMLToScore(
  xmlText: string,
  baseScore: ScoreDocument
): ScoreDocument {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Invalid MusicXML document");
  }

  const title =
    doc.querySelector("work-title")?.textContent?.trim() ||
    doc.querySelector("movement-title")?.textContent?.trim() ||
    "Imported Score";
  const composer =
    doc.querySelector('creator[type="composer"]')?.textContent?.trim() || "";
  const arranger =
    doc.querySelector('creator[type="arranger"]')?.textContent?.trim() || "";

  const fifths = parseInt(doc.querySelector("key > fifths")?.textContent || "0", 10) || 0;
  const beats = parseInt(doc.querySelector("time > beats")?.textContent || "4", 10) || 4;
  const beatValue =
    parseInt(doc.querySelector("time > beat-type")?.textContent || "4", 10) || 4;
  const tempoAttr = doc.querySelector("sound[tempo]")?.getAttribute("tempo");
  const tempo = tempoAttr ? Math.round(parseFloat(tempoAttr)) || 100 : 100;

  const part = doc.querySelector("part");
  const xmlMeasures = part ? Array.from(part.querySelectorAll("measure")) : [];

  const measures: Measure[] = xmlMeasures.map((xm) => {
    const rehearsal = xm.querySelector("rehearsal")?.textContent?.trim();
    const notes: NoteEvent[] = [];
    xm.querySelectorAll("note").forEach((xn) => {
      // Skip chord secondary notes for monophonic wind instruments
      if (xn.querySelector("chord")) return;

      const isRest = Boolean(xn.querySelector("rest"));
      const typeStr = xn.querySelector("type")?.textContent?.trim() ?? null;
      const dotted = Boolean(xn.querySelector("dot"));
      const tied = Boolean(xn.querySelector('tie[type="start"]'));
      const lyric = xn.querySelector("lyric > text")?.textContent?.trim() || undefined;

      if (isRest) {
        notes.push({
          id: createId(),
          midi: null,
          isRest: true,
          duration: parseXmlDuration(typeStr),
          dotted,
        });
      } else {
        const step = xn.querySelector("pitch > step")?.textContent?.trim()?.toUpperCase() || "C";
        const alter = parseInt(xn.querySelector("pitch > alter")?.textContent || "0", 10) || 0;
        const octave = parseInt(xn.querySelector("pitch > octave")?.textContent || "5", 10) || 5;
        const midi = (octave + 1) * 12 + (STEP_TO_PC[step] ?? 0) + alter;
        notes.push({
          id: createId(),
          midi: Math.max(48, Math.min(108, midi)),
          isRest: false,
          duration: parseXmlDuration(typeStr),
          dotted,
          tied,
          lyric,
          accidentalPref: alter < 0 ? "flat" : alter > 0 ? "sharp" : undefined,
        });
      }
    });
    return {
      id: createId(),
      notes,
      sectionLabel: rehearsal || undefined,
    };
  });

  return {
    ...baseScore,
    id: createId(),
    title,
    subtitle: "Imported from MusicXML",
    composer,
    arranger,
    tempo,
    keyFifths: Math.max(-5, Math.min(5, fifths)),
    timeSignature: { beats, beatValue },
    measures: measures.length > 0 ? measures : [{ id: createId(), notes: [] }],
  };
}

/**
 * Open a `.fnote.json` or `.musicxml`/`.xml` file using Tauri native Open dialog or browser picker.
 */
export async function openScoreFileSmart(
  currentScore: ScoreDocument
): Promise<ScoreDocument | null> {
  let fileName = "";
  let text = "";

  if (isTauriRuntime()) {
    const [{ open }, { invoke }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/api/core"),
    ]);
    const selected = await open({
      multiple: false,
      filters: [
        { name: "FNote / MusicXML Scores", extensions: ["json", "musicxml", "xml"] },
      ],
    });
    if (!selected || Array.isArray(selected)) return null;
    fileName = selected;
    text = await invoke<string>("read_text_file", { path: selected });
  } else {
    const picked = await new Promise<{ name: string; content: string } | null>((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,.musicxml,.xml";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        const content = await file.text();
        resolve({ name: file.name, content });
      };
      input.click();
    });
    if (!picked) return null;
    fileName = picked.name;
    text = picked.content;
  }

  if (fileName.toLowerCase().endsWith(".json")) {
    const parsed = JSON.parse(text) as ScoreDocument;
    if (!parsed || !Array.isArray(parsed.measures)) {
      throw new Error("Invalid FNote JSON file");
    }
    return parsed;
  }

  return parseMusicXMLToScore(text, currentScore);
}
