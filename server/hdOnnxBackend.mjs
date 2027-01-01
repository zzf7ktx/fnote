// Local Node.js ONNX Runtime middleware for FNote's HD offline transcription modes:
//   - RMVPE (Scicom-intl/rmvpe-onnx, MIT, 177 MB)
//   - YourMT3+ (ONLY4DarkKnight/YourMT3-plus-onnx, Apache-2.0, 181 MB)
// Mounted inside vite.config.ts for local dev. Never bundled into frontend browser builds.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MODELS_DIR =
  process.env.FNOTE_MODELS_DIR ||
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".fnote"), "FNote", "models");

const MODEL_FILES = {
  rmvpe: [
    {
      rel: path.join("rmvpe", "rmvpe.onnx"),
      url: "https://huggingface.co/Scicom-intl/rmvpe-onnx/resolve/main/rmvpe.onnx",
      minBytes: 150_000_000,
    },
  ],
  yourmt3: [
    {
      rel: path.join("yourmt3", "encoder.onnx"),
      url: "https://huggingface.co/ONLY4DarkKnight/YourMT3-plus-onnx/resolve/main/encoder.onnx",
      minBytes: 85_000_000,
    },
    {
      rel: path.join("yourmt3", "decoder_step.onnx"),
      url: "https://huggingface.co/ONLY4DarkKnight/YourMT3-plus-onnx/resolve/main/decoder_step.onnx",
      minBytes: 80_000_000,
    },
    {
      rel: path.join("yourmt3", "vocab.json"),
      url: "https://huggingface.co/ONLY4DarkKnight/YourMT3-plus-onnx/resolve/main/vocab.json",
      minBytes: 4_000,
    },
  ],
};

// Precompute RMVPE CREPE cents mapping (360 bins, 20 cents/bin)
const CREPE_CENTS = new Float64Array(360);
for (let i = 0; i < 360; i++) CREPE_CENTS[i] = 1997.3794084376191 + 20.0 * i;

// YourMT3+ constants & float64 FFT tables
const SR = 16000;
const RMVPE_HOP = 160;
const SEG_LEN = 32767;
const N_FFT = 2048;
const YMT3_HOP = 300;
const L_LAYERS = 8;
const H = 6;
const DK = 64;
const CH = 13;
const MAX_LEN = 256;
const EOS = 1;
const TPS = 100;

const WIN = new Float64Array(N_FFT);
for (let i = 0; i < N_FFT; i++) WIN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
const BITREV = new Uint16Array(N_FFT);
for (let i = 0; i < N_FFT; i++) {
  let x = i;
  let r = 0;
  for (let b = 0; b < 11; b++) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  BITREV[i] = r;
}
const COS_TAB = new Float64Array(N_FFT / 2);
const SIN_TAB = new Float64Array(N_FFT / 2);
for (let i = 0; i < N_FFT / 2; i++) {
  COS_TAB[i] = Math.cos((-2 * Math.PI * i) / N_FFT);
  SIN_TAB[i] = Math.sin((-2 * Math.PI * i) / N_FFT);
}
const _re = new Float64Array(N_FFT);
const _im = new Float64Array(N_FFT);

function fft2048InPlace() {
  for (let i = 0; i < N_FFT; i++) {
    const j = BITREV[i];
    if (j > i) {
      const tr = _re[i];
      _re[i] = _re[j];
      _re[j] = tr;
      const ti = _im[i];
      _im[i] = _im[j];
      _im[j] = ti;
    }
  }
  for (let size = 2; size <= N_FFT; size <<= 1) {
    const half = size >> 1;
    const step = N_FFT / size;
    for (let i = 0; i < N_FFT; i += size) {
      for (let k = 0; k < half; k++) {
        const tw = k * step;
        const c = COS_TAB[tw];
        const s = SIN_TAB[tw];
        const idx = i + k + half;
        const tr = c * _re[idx] - s * _im[idx];
        const ti = c * _im[idx] + s * _re[idx];
        _re[idx] = _re[i + k] - tr;
        _im[idx] = _im[i + k] - ti;
        _re[i + k] += tr;
        _im[i + k] += ti;
      }
    }
  }
}

function spectrogramBatch(segs) {
  const B = segs.length;
  const pad = 1024;
  const paddedLen = SEG_LEN + 2 * pad;
  const T = 1 + Math.floor((paddedLen - N_FFT) / YMT3_HOP);
  const out = new Float32Array(B * T * 1024);
  const padded = new Float64Array(paddedLen);
  const lg = new Float64Array(T * 1024);

  for (let b = 0; b < B; b++) {
    const s = segs[b];
    for (let i = 0; i < pad; i++) padded[i] = s[pad - i];
    for (let i = 0; i < SEG_LEN; i++) padded[pad + i] = s[i];
    for (let i = 0; i < pad; i++) padded[pad + SEG_LEN + i] = s[SEG_LEN - 2 - i];

    let mn = Infinity;
    let mx = -Infinity;
    for (let t = 0; t < T; t++) {
      const off = t * YMT3_HOP;
      for (let i = 0; i < N_FFT; i++) {
        _re[i] = padded[off + i] * WIN[i];
        _im[i] = 0;
      }
      fft2048InPlace();
      const row = t * 1024;
      for (let k = 1; k <= 1024; k++) {
        const mag = Math.hypot(_re[k], _im[k]);
        const v = Math.log(mag + 1e-5);
        lg[row + k - 1] = v;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    const den = mx - mn + 0.008;
    const base = b * T * 1024;
    for (let i = 0; i < T * 1024; i++) out[base + i] = (lg[i] - mn) / den;
  }
  return { data: out, T };
}

function getGroupStatus(groupKey) {
  const files = MODEL_FILES[groupKey];
  let totalSize = 0;
  let allPresent = true;
  let requiredBytes = 0;
  for (const f of files) {
    requiredBytes += f.minBytes;
    const full = path.join(MODELS_DIR, f.rel);
    if (fs.existsSync(full)) {
      const st = fs.statSync(full);
      totalSize += st.size;
      if (st.size < f.minBytes) allPresent = false;
    } else {
      allPresent = false;
    }
  }
  return { downloaded: allPresent, sizeBytes: totalSize, requiredBytes };
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(obj));
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function decodeYourMt3TokensToNotes(allRows, vocab) {
  const events = vocab.events;
  const segDur = SEG_LEN / SR;
  const active = new Map();
  const notes = [];

  for (let segIdx = 0; segIdx < allRows.length; segIdx++) {
    const segOffset = segIdx * segDur;
    const tiedThisSeg = new Set();

    for (let ch = 0; ch < CH; ch++) {
      const toks = allRows[segIdx][ch];
      let curTime = 0;
      let curProg = 0;
      let curVel = 1;
      let inTie = false;

      for (let ti = 0; ti < toks.length; ti++) {
        const id = toks[ti];
        if (ti >= 1 && id === EOS) break;
        if (id <= 2 || id >= events.length) continue;
        const [type, val] = events[id];
        if (type === "shift") {
          curTime = val / TPS;
          inTie = false;
        } else if (type === "tie") {
          inTie = true;
        } else if (type === "program") {
          curProg = val;
        } else if (type === "velocity") {
          curVel = val;
        } else if (type === "pitch") {
          const tAbs = segOffset + curTime;
          const k = `${curProg}:${val}`;
          if (inTie) {
            tiedThisSeg.add(k);
          } else if (curVel > 0) {
            if (active.has(k)) {
              const prev = active.get(k);
              if (tAbs > prev.startSec + 0.01) notes.push({ ...prev, endSec: tAbs });
            }
            active.set(k, { program: curProg, pitch: val, startSec: tAbs });
          } else if (active.has(k)) {
            const prev = active.get(k);
            if (tAbs > prev.startSec + 0.01) notes.push({ ...prev, endSec: tAbs });
            active.delete(k);
          }
        }
      }
    }

    for (const [k, st] of active.entries()) {
      if (st.startSec < segOffset - 0.001 && !tiedThisSeg.has(k)) {
        if (segOffset > st.startSec + 0.01) notes.push({ ...st, endSec: segOffset });
        active.delete(k);
      }
    }
  }

  const totalEnd = allRows.length * segDur;
  for (const st of active.values()) {
    notes.push({ ...st, endSec: totalEnd });
  }
  notes.sort((a, b) => a.startSec - b.startSec || a.program - b.program || a.pitch - b.pitch);
  return notes;
}

export function createHdOnnxMiddleware() {
  let ortPromise = null;
  let rmvpeSession = null;
  let ymt3Sessions = null;
  const jobs = new Map();
  let activeDownload = null;

  async function loadOrt() {
    if (!ortPromise) {
      ortPromise = import("onnxruntime-node").catch(() => null);
    }
    return ortPromise;
  }

  async function getStatus() {
    const ort = await loadOrt();
    return {
      available: Boolean(ort),
      runtime: ort ? "local-server" : "none",
      modelsDir: MODELS_DIR,
      rmvpe: getGroupStatus("rmvpe"),
      yourmt3: getGroupStatus("yourmt3"),
      downloading: activeDownload,
    };
  }

  function createJob(initialStage) {
    const id = crypto.randomUUID();
    const job = { id, status: "running", pct: 0, stage: initialStage, cancelled: false, result: null, error: null };
    jobs.set(id, job);
    // Prune finished jobs older than 10 entries
    if (jobs.size > 16) {
      const oldest = [...jobs.keys()].find((k) => jobs.get(k)?.status !== "running");
      if (oldest) jobs.delete(oldest);
    }
    return job;
  }

  async function runDownloadJob(job, target) {
    const keys = target === "all" ? ["rmvpe", "yourmt3"] : [target];
    const files = keys.flatMap((k) => MODEL_FILES[k]);
    const totalExpected = files.reduce((s, f) => s + f.minBytes, 0);
    let doneBytes = 0;

    activeDownload = { target, pct: 0, stage: "Starting download..." };
    try {
      for (const f of files) {
        if (job.cancelled) {
          job.status = "cancelled";
          return;
        }
        const dest = path.join(MODELS_DIR, f.rel);
        const part = `${dest}.part`;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (fs.existsSync(dest) && fs.statSync(dest).size >= f.minBytes) {
          doneBytes += fs.statSync(dest).size;
          continue;
        }
        job.stage = `Downloading ${path.basename(f.rel)}...`;
        activeDownload = { target, pct: job.pct, stage: job.stage };

        const resp = await fetch(f.url);
        if (!resp.ok || !resp.body) {
          throw new Error(`Failed to download ${path.basename(f.rel)} (${resp.status})`);
        }
        const fileLen = Number(resp.headers.get("content-length")) || f.minBytes;
        const ws = fs.createWriteStream(part);
        const reader = resp.body.getReader();
        let fileDone = 0;
        while (true) {
          if (job.cancelled) {
            reader.cancel().catch(() => {});
            ws.close();
            try {
              fs.unlinkSync(part);
            } catch {}
            job.status = "cancelled";
            return;
          }
          const { done, value } = await reader.read();
          if (done) break;
          ws.write(value);
          fileDone += value.byteLength;
          const pct = Math.min(99, Math.round(((doneBytes + fileDone) / Math.max(1, totalExpected)) * 100));
          job.pct = pct;
          job.stage = `Downloading ${path.basename(f.rel)} (${Math.round((fileDone / Math.max(1, fileLen)) * 100)}%)`;
          activeDownload = { target, pct, stage: job.stage };
        }
        await new Promise((res, rej) => ws.end((err) => (err ? rej(err) : res())));
        fs.renameSync(part, dest);
        doneBytes += fileDone;
      }
      job.pct = 100;
      job.stage = "Models ready!";
      job.status = "done";
      job.result = await getStatus();
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? err.message : String(err);
    } finally {
      activeDownload = null;
    }
  }

  async function runRmvpeJob(job, audio) {
    try {
      const ort = await loadOrt();
      if (!ort) throw new Error("onnxruntime-node is not installed");
      const modelPath = path.join(MODELS_DIR, MODEL_FILES.rmvpe[0].rel);
      if (!getGroupStatus("rmvpe").downloaded) throw new Error("RMVPE model not downloaded yet");

      if (!rmvpeSession) {
        job.stage = "Loading RMVPE model...";
        rmvpeSession = await ort.InferenceSession.create(modelPath, {
          executionProviders: ["cpu"],
          graphOptimizationLevel: "all",
          intraOpNumThreads: Math.min(8, os.cpus().length || 4),
        });
      }

      const chunkSamples = 20 * SR;
      const ovlSamples = Math.round(0.5 * SR);
      const totalFrames = Math.floor(audio.length / RMVPE_HOP) + 1;
      const f0Hz = new Array(totalFrames).fill(0);
      const confidence = new Array(totalFrames).fill(0);

      let start = 0;
      let chunkIdx = 0;
      const totalChunks = Math.max(1, Math.ceil(audio.length / chunkSamples));

      while (start < audio.length) {
        if (job.cancelled) {
          job.status = "cancelled";
          return;
        }
        const end = Math.min(audio.length, start + chunkSamples);
        const padStart = Math.max(0, start - ovlSamples);
        const padEnd = Math.min(audio.length, end + ovlSamples);
        const seg = audio.subarray(padStart, padEnd);
        job.stage = `Running RMVPE AI (${chunkIdx + 1}/${totalChunks})...`;
        job.pct = Math.round((chunkIdx / totalChunks) * 96);

        const res = await rmvpeSession.run({
          [rmvpeSession.inputNames[0]]: new ort.Tensor("float32", seg, [1, seg.length]),
        });
        const outTensor = res[rmvpeSession.outputNames[0]];
        const data = outTensor.data;
        const nT = outTensor.dims[1];
        const nBins = outTensor.dims[2];

        const keepStart = Math.floor(start / RMVPE_HOP);
        const keepEnd = Math.min(totalFrames, Math.floor(end / RMVPE_HOP));
        const offFrames = Math.floor((start - padStart) / RMVPE_HOP);

        for (let f = keepStart; f < keepEnd; f++) {
          const t = offFrames + (f - keepStart);
          if (t < 0 || t >= nT) continue;
          const base = t * nBins;
          let maxV = -1;
          let maxI = 0;
          for (let b = 0; b < nBins; b++) {
            const v = data[base + b];
            if (v > maxV) {
              maxV = v;
              maxI = b;
            }
          }
          confidence[f] = Number(maxV.toFixed(4));
          let wSum = 0;
          let cSum = 0;
          const lo = Math.max(0, maxI - 4);
          const hi = Math.min(nBins - 1, maxI + 4);
          for (let b = lo; b <= hi; b++) {
            const w = Math.max(0, data[base + b]);
            wSum += w;
            cSum += w * CREPE_CENTS[b];
          }
          const cents = wSum > 1e-12 ? cSum / wSum : CREPE_CENTS[maxI];
          f0Hz[f] = Number((10.0 * Math.pow(2, cents / 1200.0)).toFixed(2));
        }

        chunkIdx++;
        start = end;
      }

      job.pct = 100;
      job.stage = "RMVPE complete!";
      job.result = { f0Hz, confidence, hopSec: RMVPE_HOP / SR, durationSec: audio.length / SR };
      job.status = "done";
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? err.message : String(err);
    }
  }

  async function runYourMt3Job(job, audio) {
    try {
      const ort = await loadOrt();
      if (!ort) throw new Error("onnxruntime-node is not installed");
      if (!getGroupStatus("yourmt3").downloaded) throw new Error("YourMT3+ models not downloaded yet");

      if (!ymt3Sessions) {
        job.stage = "Loading YourMT3+ models...";
        const opts = {
          executionProviders: ["cpu"],
          graphOptimizationLevel: "all",
          intraOpNumThreads: Math.min(12, os.cpus().length || 4),
        };
        const enc = await ort.InferenceSession.create(
          path.join(MODELS_DIR, MODEL_FILES.yourmt3[0].rel),
          opts
        );
        const step = await ort.InferenceSession.create(
          path.join(MODELS_DIR, MODEL_FILES.yourmt3[1].rel),
          opts
        );
        const vocab = JSON.parse(
          fs.readFileSync(path.join(MODELS_DIR, MODEL_FILES.yourmt3[2].rel), "utf8")
        );
        ymt3Sessions = { enc, step, vocab };
      }

      const { enc, step, vocab } = ymt3Sessions;
      const nSegs = Math.ceil(audio.length / SEG_LEN);
      const segs = [];
      for (let i = 0; i < nSegs; i++) {
        const seg = new Float32Array(SEG_LEN);
        const start = i * SEG_LEN;
        const len = Math.min(SEG_LEN, audio.length - start);
        if (len > 0) seg.set(audio.subarray(start, start + len));
        segs.push(seg);
      }

      const sliceFloat = (tensor, keepIndices, axis0Stride) => {
        const src = tensor.data;
        const dst = new Float32Array(keepIndices.length * axis0Stride);
        for (let j = 0; j < keepIndices.length; j++) {
          const off = keepIndices[j] * axis0Stride;
          dst.set(src.subarray(off, off + axis0Stride), j * axis0Stride);
        }
        return new ort.Tensor("float32", dst, [keepIndices.length, ...tensor.dims.slice(1)]);
      };

      const BSZ = 4;
      const allRows = [];
      for (let i = 0; i < segs.length; i += BSZ) {
        if (job.cancelled) {
          job.status = "cancelled";
          return;
        }
        const batch = segs.slice(i, i + BSZ);
        const doneSegs = Math.min(segs.length, i + batch.length);
        job.pct = Math.round((i / Math.max(1, segs.length)) * 96);
        job.stage = `Running YourMT3+ Studio (${i}/${segs.length} segments)...`;

        const spec = spectrogramBatch(batch);
        const kv = await enc.run({
          [enc.inputNames[0]]: new ort.Tensor("float32", spec.data, [batch.length, spec.T, 1024]),
        });
        const outNames = enc.outputNames;
        let ck = Array.from({ length: L_LAYERS }, (_, l) => kv[outNames[l]]);
        let cv = Array.from({ length: L_LAYERS }, (_, l) => kv[outNames[L_LAYERS + l]]);

        const n0 = ck[0].dims[0];
        const ckStrides = ck.map((t) => t.size / n0);
        const cvStrides = cv.map((t) => t.size / n0);
        let alive = Array.from({ length: n0 }, (_, idx) => idx);
        const rows = Array.from({ length: n0 }, () => []);
        let S = 64;
        let pk = Array.from({ length: L_LAYERS }, () => new Float32Array(n0 * H * DK * S));
        let pv = Array.from({ length: L_LAYERS }, () => new Float32Array(n0 * H * S * DK));
        let ids = new BigInt64Array(n0);

        for (let pos = 0; pos < MAX_LEN; pos++) {
          const n = alive.length;
          if (pos >= S) {
            const S2 = S * 2;
            for (let l = 0; l < L_LAYERS; l++) {
              const oldK = pk[l];
              const newK = new Float32Array(n * H * DK * S2);
              for (let r = 0; r < n * H * DK; r++) newK.set(oldK.subarray(r * S, r * S + S), r * S2);
              pk[l] = newK;

              const oldV = pv[l];
              const newV = new Float32Array(n * H * S2 * DK);
              for (let r = 0; r < n * H; r++)
                newV.set(oldV.subarray(r * S * DK, (r + 1) * S * DK), r * S2 * DK);
              pv[l] = newV;
            }
            S = S2;
          }

          const feeds = {
            ids: new ort.Tensor("int64", ids, [n]),
            pos: new ort.Tensor("int64", new BigInt64Array([BigInt(pos)]), [1]),
          };
          for (let l = 0; l < L_LAYERS; l++) {
            feeds[`pk_${l}`] = new ort.Tensor("float32", pk[l], [n, H, DK, S]);
            feeds[`pv_${l}`] = new ort.Tensor("float32", pv[l], [n, H, S, DK]);
            feeds[`ck_${l}`] = ck[l];
            feeds[`cv_${l}`] = cv[l];
          }
          const res = await step.run(feeds);
          const sOut = step.outputNames;
          const nxt = res[sOut[0]].data;

          for (let l = 0; l < L_LAYERS; l++) {
            const kNew = res[sOut[2 + l]].data;
            const vNew = res[sOut[2 + L_LAYERS + l]].data;
            for (let r = 0; r < n * H * DK; r++) pk[l][r * S + pos] = kNew[r];
            for (let r = 0; r < n * H; r++) pv[l].set(vNew.subarray(r * DK, (r + 1) * DK), r * S * DK + pos * DK);
          }

          const keepIdx = [];
          const nextIds = [];
          const nextAlive = [];
          for (let j = 0; j < n; j++) {
            const tok = Number(nxt[j]);
            rows[alive[j]].push(tok);
            if (!(pos >= 1 && tok === EOS)) {
              keepIdx.push(j);
              nextAlive.push(alive[j]);
              nextIds.push(BigInt(tok));
            }
          }
          if (keepIdx.length === 0) break;
          if (keepIdx.length < n) {
            const kn = keepIdx.length;
            ck = ck.map((t, l) => sliceFloat(t, keepIdx, ckStrides[l]));
            cv = cv.map((t, l) => sliceFloat(t, keepIdx, cvStrides[l]));
            pk = pk.map((arr) => {
              const dst = new Float32Array(kn * H * DK * S);
              const stride = H * DK * S;
              for (let j = 0; j < kn; j++)
                dst.set(arr.subarray(keepIdx[j] * stride, (keepIdx[j] + 1) * stride), j * stride);
              return dst;
            });
            pv = pv.map((arr) => {
              const dst = new Float32Array(kn * H * S * DK);
              const stride = H * S * DK;
              for (let j = 0; j < kn; j++)
                dst.set(arr.subarray(keepIdx[j] * stride, (keepIdx[j] + 1) * stride), j * stride);
              return dst;
            });
          }
          alive = nextAlive;
          ids = new BigInt64Array(nextIds);
        }

        for (let b = 0; b < batch.length; b++) {
          allRows.push(rows.slice(b * CH, (b + 1) * CH));
        }
        job.pct = Math.round((doneSegs / Math.max(1, segs.length)) * 96);
      }

      const notes = decodeYourMt3TokensToNotes(allRows, vocab);
      job.pct = 100;
      job.stage = "YourMT3+ complete!";
      job.result = { notes, durationSec: audio.length / SR };
      job.status = "done";
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? err.message : String(err);
    }
  }

  return async function hdOnnxMiddleware(req, res, next) {
    const urlPath = (req.url || "").split("?")[0];
    if (!urlPath.startsWith("/api/hd-onnx/")) {
      return next();
    }

    try {
      if (req.method === "GET" && urlPath === "/api/hd-onnx/status") {
        return sendJson(res, 200, await getStatus());
      }

      if (req.method === "POST" && urlPath === "/api/hd-onnx/download") {
        const body = JSON.parse((await readRawBody(req)).toString("utf8") || "{}");
        const target = ["rmvpe", "yourmt3", "all"].includes(body.target) ? body.target : "all";
        const job = createJob("Preparing download...");
        void runDownloadJob(job, target);
        return sendJson(res, 200, { jobId: job.id });
      }

      if (req.method === "POST" && urlPath === "/api/hd-onnx/delete") {
        const body = JSON.parse((await readRawBody(req)).toString("utf8") || "{}");
        const keys = body.target === "all" ? ["rmvpe", "yourmt3"] : [body.target];
        for (const k of keys) {
          if (k === "rmvpe") rmvpeSession = null;
          if (k === "yourmt3") ymt3Sessions = null;
          if (MODEL_FILES[k]) {
            fs.rmSync(path.join(MODELS_DIR, k), { recursive: true, force: true });
          }
        }
        return sendJson(res, 200, await getStatus());
      }

      if (req.method === "POST" && urlPath === "/api/hd-onnx/run-rmvpe") {
        const buf = await readRawBody(req);
        const audio = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        const job = createJob("Queued RMVPE...");
        void runRmvpeJob(job, audio);
        return sendJson(res, 200, { jobId: job.id });
      }

      if (req.method === "POST" && urlPath === "/api/hd-onnx/run-yourmt3") {
        const buf = await readRawBody(req);
        const audio = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        const job = createJob("Queued YourMT3+...");
        void runYourMt3Job(job, audio);
        return sendJson(res, 200, { jobId: job.id });
      }

      const jobMatch = urlPath.match(/^\/api\/hd-onnx\/job\/([^/]+)(\/cancel)?$/);
      if (jobMatch) {
        const job = jobs.get(decodeURIComponent(jobMatch[1]));
        if (!job) return sendJson(res, 404, { error: "Job not found" });
        if (jobMatch[2] === "/cancel" && req.method === "POST") {
          job.cancelled = true;
          job.status = "cancelled";
          return sendJson(res, 200, { ok: true });
        }
        if (req.method === "GET") {
          return sendJson(res, 200, {
            id: job.id,
            status: job.status,
            pct: job.pct,
            stage: job.stage,
            ...(job.status === "done" ? { result: job.result } : {}),
            ...(job.error ? { error: job.error } : {}),
          });
        }
      }

      return sendJson(res, 404, { error: "Unknown HD ONNX endpoint" });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
}
