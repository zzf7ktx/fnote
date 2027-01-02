import { jsPDF } from "jspdf";
import { Measure, NoteDuration, NoteEvent, ScoreDocument } from "../types/music";
import { createId, getDurationBeats, spellMidiNote } from "../music/theory";
import { parseAbcToScore } from "../music/abcImporter";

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
    case "thirty-second":
      return "32nd";
  }
}

export function generateMusicXML(score: ScoreDocument): string {
  const divisions = 24; // quarter note = 24 -> cleanly divides 8ths, 16ths, 32nds & triplets!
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
    if (measure.repeatStart || measure.ending) {
      lines.push(`      <barline location="left">`);
      if (measure.repeatStart) lines.push(`        <bar-style>heavy-light</bar-style><repeat direction="forward"/>`);
      if (measure.ending) lines.push(`        <ending number="${measure.ending}" type="start"/>`);
      lines.push(`      </barline>`);
    }
    if (idx === 0) {
      lines.push(`      <attributes>`);
      lines.push(`        <divisions>${divisions}</divisions>`);
      lines.push(`        <key><fifths>${score.keyFifths}</fifths></key>`);
      lines.push(
        `        <time><beats>${score.timeSignature.beats}</beats><beat-type>${score.timeSignature.beatValue}</beat-type></time>`
      );
      lines.push(
        score.clef === "bass"
          ? `        <clef><sign>F</sign><line>4</line></clef>`
          : score.clef === "alto"
          ? `        <clef><sign>C</sign><line>3</line></clef>`
          : score.clef === "tenor"
          ? `        <clef><sign>C</sign><line>4</line></clef>`
          : `        <clef><sign>G</sign><line>2</line></clef>`
      );
      lines.push(`      </attributes>`);
      lines.push(`      <direction placement="above">`);
      lines.push(`        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${score.tempo}</per-minute></metronome></direction-type>`);
      lines.push(`        <sound tempo="${score.tempo}"/>`);
      lines.push(`      </direction>`);
    } else if (measure.keyFifths !== undefined || measure.timeSignature || measure.clef) {
      lines.push(`      <attributes>`);
      if (measure.keyFifths !== undefined) lines.push(`        <key><fifths>${measure.keyFifths}</fifths></key>`);
      if (measure.timeSignature) {
        lines.push(`        <time><beats>${measure.timeSignature.beats}</beats><beat-type>${measure.timeSignature.beatValue}</beat-type></time>`);
      }
      if (measure.clef) {
        lines.push(
          measure.clef === "bass"
            ? `        <clef><sign>F</sign><line>4</line></clef>`
            : measure.clef === "alto"
            ? `        <clef><sign>C</sign><line>3</line></clef>`
            : measure.clef === "tenor"
            ? `        <clef><sign>C</sign><line>4</line></clef>`
            : `        <clef><sign>G</sign><line>2</line></clef>`
        );
      }
      lines.push(`      </attributes>`);
    }

    if (measure.tempo) {
      lines.push(`      <direction placement="above">`);
      lines.push(`        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${measure.tempo}</per-minute></metronome></direction-type>`);
      lines.push(`        <sound tempo="${measure.tempo}"/>`);
      lines.push(`      </direction>`);
    }

    if (measure.sectionLabel) {
      lines.push(`      <direction placement="above">`);
      lines.push(`        <direction-type><rehearsal>${escapeXml(measure.sectionLabel)}</rehearsal></direction-type>`);
      lines.push(`      </direction>`);
    }

    for (const ev of measure.notes) {
      if (ev.dynamic) {
        lines.push(`      <direction placement="below"><direction-type><dynamics><${ev.dynamic}/></dynamics></direction-type></direction>`);
      }
      if (!ev.isRest && ev.graceNotes?.length) {
        for (const gMidi of ev.graceNotes) {
          const gsp = spellMidiNote(gMidi, score.keyFifths);
          const gAlter = gsp.accidental === "#" ? 1 : gsp.accidental === "b" ? -1 : 0;
          lines.push(`      <note>`);
          lines.push(`        <grace slash="yes"/>`);
          lines.push(`        <pitch>`);
          lines.push(`          <step>${gsp.letter}</step>`);
          if (gAlter !== 0) lines.push(`          <alter>${gAlter}</alter>`);
          lines.push(`          <octave>${gsp.octave}</octave>`);
          lines.push(`        </pitch>`);
          lines.push(`        <type>eighth</type>`);
          lines.push(`      </note>`);
        }
      }
      const xmlDur = Math.max(
        1,
        Math.round(getDurationBeats(ev.duration, ev.dotted, ev.doubleDotted, ev.tuplet) * divisions)
      );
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
      if (ev.dotted || ev.doubleDotted) lines.push(`        <dot/>`);
      if (ev.doubleDotted) lines.push(`        <dot/>`);
      if (ev.tuplet === 3) {
        lines.push(`        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>`);
      }
      const hasNotations = Boolean(
        ev.fermata || ev.slurStart || ev.slurEnd || ev.articulation || ev.ornament || ev.arpeggio
      );
      if (hasNotations) {
        lines.push(`        <notations>`);
        if (ev.fermata) lines.push(`          <fermata type="upright"/>`);
        if (ev.slurStart) lines.push(`          <slur type="start" number="1"/>`);
        if (ev.slurEnd) lines.push(`          <slur type="stop" number="1"/>`);
        if (ev.arpeggio) lines.push(`          <arpeggiate/>`);
        if (ev.articulation) {
          const tag =
            ev.articulation === "marcato" ? "strong-accent" : ev.articulation;
          lines.push(`          <articulations><${tag}/></articulations>`);
        }
        if (ev.ornament === "trill") lines.push(`          <ornaments><trill-mark/></ornaments>`);
        else if (ev.ornament === "mordent") lines.push(`          <ornaments><mordent/></ornaments>`);
        else if (ev.ornament === "turn") lines.push(`          <ornaments><turn/></ornaments>`);
        lines.push(`        </notations>`);
      }
      if (ev.lyric) {
        lines.push(
          `        <lyric number="1"><syllabic>single</syllabic><text>${escapeXml(ev.lyric)}</text></lyric>`
        );
      }
      lines.push(`      </note>`);

      // Vertical chord harmony notes (<chord/>)
      if (!ev.isRest && ev.harmonyMidis?.length) {
        for (const hm of ev.harmonyMidis) {
          const hsp = spellMidiNote(hm, score.keyFifths);
          const hAlter = hsp.accidental === "#" ? 1 : hsp.accidental === "b" ? -1 : 0;
          lines.push(`      <note>`);
          lines.push(`        <chord/>`);
          lines.push(`        <pitch><step>${hsp.letter}</step>${hAlter ? `<alter>${hAlter}</alter>` : ""}<octave>${hsp.octave}</octave></pitch>`);
          lines.push(`        <duration>${xmlDur}</duration>`);
          lines.push(`        <type>${durationToXmlType(ev.duration)}</type>`);
          lines.push(`      </note>`);
        }
      }
    }

    if (measure.repeatEnd || measure.ending || measure.barline === "double" || measure.barline === "final") {
      lines.push(`      <barline location="right">`);
      if (measure.repeatEnd) {
        lines.push(`        <bar-style>light-heavy</bar-style><repeat direction="backward"/>`);
      } else if (measure.barline === "final") {
        lines.push(`        <bar-style>light-heavy</bar-style>`);
      } else if (measure.barline === "double") {
        lines.push(`        <bar-style>light-light</bar-style>`);
      }
      if (measure.ending) {
        lines.push(`        <ending number="${measure.ending}" type="${measure.repeatEnd ? "stop" : "discontinue"}"/>`);
      }
      lines.push(`      </barline>`);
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
    case "32nd":
      return "thirty-second";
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
    const repeatStart = Boolean(xm.querySelector('repeat[direction="forward"]'));
    const repeatEnd = Boolean(xm.querySelector('repeat[direction="backward"]'));
    const endingEl = xm.querySelector('ending[type="start"]');
    const endingNum = endingEl ? parseInt(endingEl.getAttribute("number") || "0", 10) : 0;
    const ending =
      endingNum === 1 || endingNum === 2 || endingNum === 3
        ? (endingNum as 1 | 2 | 3)
        : undefined;
    const notes: NoteEvent[] = [];
    let pendingGrace: number[] = [];
    xm.querySelectorAll("note").forEach((xn) => {
      const isGrace = Boolean(xn.querySelector("grace"));
      const isChord = Boolean(xn.querySelector("chord"));
      const isRest = Boolean(xn.querySelector("rest"));
      const typeStr = xn.querySelector("type")?.textContent?.trim() ?? null;
      const dotCount = xn.querySelectorAll("dot").length;
      const dotted = dotCount === 1;
      const doubleDotted = dotCount >= 2;
      const actualNotes = parseInt(xn.querySelector("time-modification > actual-notes")?.textContent || "0", 10);
      const tuplet = actualNotes === 3 ? (3 as const) : undefined;
      const tied = Boolean(xn.querySelector('tie[type="start"]'));
      const fermata = Boolean(xn.querySelector("fermata"));
      const slurStart = Boolean(xn.querySelector('slur[type="start"]'));
      const slurEnd = Boolean(xn.querySelector('slur[type="stop"]'));
      const arpeggio = Boolean(xn.querySelector("arpeggiate"));
      const articulation = xn.querySelector("articulations > staccato")
        ? ("staccato" as const)
        : xn.querySelector("articulations > accent")
        ? ("accent" as const)
        : xn.querySelector("articulations > tenuto")
        ? ("tenuto" as const)
        : xn.querySelector("articulations > strong-accent")
        ? ("marcato" as const)
        : undefined;
      const ornament = xn.querySelector("ornaments > trill-mark")
        ? ("trill" as const)
        : xn.querySelector("ornaments > mordent")
        ? ("mordent" as const)
        : xn.querySelector("ornaments > turn")
        ? ("turn" as const)
        : undefined;
      const lyric = xn.querySelector("lyric > text")?.textContent?.trim() || undefined;

      if (isChord && !isRest && notes.length > 0) {
        const step = xn.querySelector("pitch > step")?.textContent?.trim()?.toUpperCase() || "C";
        const alter = parseInt(xn.querySelector("pitch > alter")?.textContent || "0", 10) || 0;
        const octave = parseInt(xn.querySelector("pitch > octave")?.textContent || "5", 10) || 5;
        const hMidi = Math.max(36, Math.min(108, (octave + 1) * 12 + (STEP_TO_PC[step] ?? 0) + alter));
        const host = notes[notes.length - 1];
        if (!host.isRest) {
          host.harmonyMidis = [...(host.harmonyMidis ?? []), hMidi];
        }
        return;
      }

      if (isGrace && !isRest) {
        const step = xn.querySelector("pitch > step")?.textContent?.trim()?.toUpperCase() || "C";
        const alter = parseInt(xn.querySelector("pitch > alter")?.textContent || "0", 10) || 0;
        const octave = parseInt(xn.querySelector("pitch > octave")?.textContent || "5", 10) || 5;
        const gMidi = (octave + 1) * 12 + (STEP_TO_PC[step] ?? 0) + alter;
        pendingGrace.push(Math.max(36, Math.min(108, gMidi)));
        return;
      }

      if (isRest) {
        pendingGrace = [];
        notes.push({
          id: createId(),
          midi: null,
          isRest: true,
          duration: parseXmlDuration(typeStr),
          dotted,
          ...(doubleDotted ? { doubleDotted } : {}),
          ...(tuplet ? { tuplet } : {}),
          ...(fermata ? { fermata } : {}),
        });
      } else {
        const step = xn.querySelector("pitch > step")?.textContent?.trim()?.toUpperCase() || "C";
        const alter = parseInt(xn.querySelector("pitch > alter")?.textContent || "0", 10) || 0;
        const octave = parseInt(xn.querySelector("pitch > octave")?.textContent || "5", 10) || 5;
        const midi = (octave + 1) * 12 + (STEP_TO_PC[step] ?? 0) + alter;
        notes.push({
          id: createId(),
          midi: Math.max(36, Math.min(108, midi)),
          isRest: false,
          duration: parseXmlDuration(typeStr),
          dotted,
          ...(doubleDotted ? { doubleDotted } : {}),
          ...(tuplet ? { tuplet } : {}),
          tied,
          ...(fermata ? { fermata } : {}),
          ...(slurStart ? { slurStart } : {}),
          ...(slurEnd ? { slurEnd } : {}),
          ...(arpeggio ? { arpeggio } : {}),
          ...(articulation ? { articulation } : {}),
          ...(ornament ? { ornament } : {}),
          lyric,
          accidentalPref: alter < 0 ? "flat" : alter > 0 ? "sharp" : undefined,
          ...(pendingGrace.length ? { graceNotes: pendingGrace } : {}),
        });
        pendingGrace = [];
      }
    });
    return {
      id: createId(),
      notes,
      sectionLabel: rehearsal || undefined,
      ...(repeatStart ? { repeatStart } : {}),
      ...(repeatEnd ? { repeatEnd } : {}),
      ...(ending ? { ending } : {}),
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

async function decompressDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Compressed .mxl requires a browser/runtime with DecompressionStream support.");
  }
  const copy = new Uint8Array(data);
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  void writer.write(copy);
  void writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Zero-dependency `.mxl` (compressed MusicXML ZIP) extractor.
 * Reads `META-INF/container.xml` to locate the main MusicXML score entry,
 * supporting both stored (method 0) and deflate-raw (method 8) ZIP entries.
 */
export async function extractMusicXmlFromMxl(bytes: Uint8Array): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");

  // Locate End of Central Directory (signature 0x06054b50)
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let p = bytes.length - 22; p >= minEocdOffset; p--) {
    if (view.getUint32(p, true) === 0x06054b50) {
      eocdOffset = p;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid .mxl file (ZIP End of Central Directory not found).");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  interface ZipEntryMeta {
    name: string;
    method: number;
    compressedSize: number;
    localHeaderOffset: number;
  }

  const entries: ZipEntryMeta[] = [];
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries && ptr + 46 <= bytes.length; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    entries.push({ name, method, compressedSize, localHeaderOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }

  const readEntryBytes = async (entry: ZipEntryMeta): Promise<Uint8Array> => {
    const lh = entry.localHeaderOffset;
    if (lh + 30 > bytes.length || view.getUint32(lh, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for "${entry.name}".`);
    }
    const localNameLen = view.getUint16(lh + 26, true);
    const localExtraLen = view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + entry.compressedSize);
    if (entry.method === 0) return rawSlice;
    if (entry.method === 8) return decompressDeflateRaw(rawSlice);
    throw new Error(`Unsupported ZIP compression method (${entry.method}) for "${entry.name}".`);
  };

  let targetPath: string | null = null;
  const containerEntry = entries.find(
    (e) => e.name.toLowerCase() === "meta-inf/container.xml"
  );
  if (containerEntry) {
    const containerXml = decoder.decode(await readEntryBytes(containerEntry));
    const doc = new DOMParser().parseFromString(containerXml, "application/xml");
    const rootfile = doc.querySelector("rootfile");
    const fp = rootfile?.getAttribute("full-path")?.trim();
    if (fp) targetPath = fp;
  }

  const scoreEntry =
    (targetPath
      ? entries.find((e) => e.name === targetPath || e.name.toLowerCase() === targetPath!.toLowerCase())
      : undefined) ??
    entries.find((e) => {
      const lower = e.name.toLowerCase();
      return (
        !lower.startsWith("meta-inf/") &&
        (lower.endsWith(".musicxml") || lower.endsWith(".xml"))
      );
    });

  if (!scoreEntry) {
    throw new Error("No MusicXML score found inside the .mxl archive.");
  }

  return decoder.decode(await readEntryBytes(scoreEntry));
}

/**
 * Open a `.fnote.json`, `.musicxml`/`.xml`, `.mxl`, or `.abc` file using Tauri native Open dialog or browser picker.
 */
export async function openScoreFileSmart(
  currentScore: ScoreDocument
): Promise<ScoreDocument | null> {
  let fileName = "";
  let text = "";
  let binaryBytes: Uint8Array | null = null;

  if (isTauriRuntime()) {
    const [{ open }, { invoke }, { readFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/api/core"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const selected = await open({
      multiple: false,
      filters: [
        {
          name: "FNote / MusicXML / ABC Scores",
          extensions: ["json", "musicxml", "xml", "mxl", "abc"],
        },
      ],
    });
    if (!selected || Array.isArray(selected)) return null;
    fileName = selected;
    if (fileName.toLowerCase().endsWith(".mxl")) {
      binaryBytes = await readFile(selected);
    } else {
      text = await invoke<string>("read_text_file", { path: selected });
    }
  } else {
    const picked = await new Promise<{
      name: string;
      content: string;
      bytes: Uint8Array | null;
    } | null>((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,.musicxml,.xml,.mxl,.abc";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        if (file.name.toLowerCase().endsWith(".mxl")) {
          const ab = await file.arrayBuffer();
          resolve({ name: file.name, content: "", bytes: new Uint8Array(ab) });
        } else {
          const content = await file.text();
          resolve({ name: file.name, content, bytes: null });
        }
      };
      input.click();
    });
    if (!picked) return null;
    fileName = picked.name;
    text = picked.content;
    binaryBytes = picked.bytes;
  }

  const lower = fileName.toLowerCase();
  if (lower.endsWith(".json")) {
    const parsed = JSON.parse(text) as ScoreDocument;
    if (!parsed || !Array.isArray(parsed.measures)) {
      throw new Error("Invalid FNote JSON file");
    }
    return parsed;
  }

  if (lower.endsWith(".mxl")) {
    if (!binaryBytes) throw new Error("Failed to read .mxl file bytes.");
    const xmlText = await extractMusicXmlFromMxl(binaryBytes);
    return parseMusicXMLToScore(xmlText, currentScore);
  }

  if (lower.endsWith(".abc")) {
    return parseAbcToScore(text, currentScore);
  }

  return parseMusicXMLToScore(text, currentScore);
}
