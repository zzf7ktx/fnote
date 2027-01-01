// Unified client for offline HD ONNX transcription models (RMVPE & YourMT3+).
// Tries native Tauri Desktop commands first (Rust `ort` backend in src-tauri/src/hd_onnx.rs),
// then falls back to the local Vite/Node ONNX middleware (/api/hd-onnx/*),
// and degrades cleanly to { available: false, runtime: "none" } on hosted Web / Android.

import { HdModelStatus, RmvpeRawOutput, YourMt3RawOutput } from "./hdHybridEngine";

const EMPTY_STATUS: HdModelStatus = {
  available: false,
  runtime: "none",
  modelsDir: "",
  directmlSupported: false,
  rmvpe: { downloaded: false, sizeBytes: 0, requiredBytes: 185800000 },
  yourmt3: { downloaded: false, sizeBytes: 0, requiredBytes: 190200000 },
  downloading: null,
};

function isTauriDesktop(): boolean {
  if (typeof window === "undefined") return false;
  return "__TAURI_INTERNALS__" in window && !/android/i.test(navigator.userAgent);
}

async function tryTauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isTauriDesktop()) return null;
  try {
    const mod = await import("@tauri-apps/api/core");
    return await mod.invoke<T>(cmd, args);
  } catch {
    return null;
  }
}

async function runWithTauriProgress<T>(
  eventName: string,
  cmd: string,
  args: Record<string, unknown>,
  options?: {
    onProgress?: (pct: number, stage: string) => void;
    signal?: AbortSignal;
  }
): Promise<T> {
  const [{ invoke }, { listen }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/event"),
  ]);

  const unlisten = await listen<{ pct: number; stage: string }>(eventName, (ev) => {
    options?.onProgress?.(ev.payload.pct ?? 0, ev.payload.stage ?? "");
  });
  const onAbort = () => {
    void invoke("hd_cancel_job").catch(() => {});
  };
  options?.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    if (options?.signal?.aborted) {
      onAbort();
      throw new DOMException("Aborted", "AbortError");
    }
    return await invoke<T>(cmd, args);
  } catch (err) {
    if (options?.signal?.aborted || (err instanceof Error && /cancel/i.test(err.message))) {
      throw new DOMException("Aborted", "AbortError");
    }
    throw err;
  } finally {
    unlisten();
    options?.signal?.removeEventListener("abort", onAbort);
  }
}

export async function getHdModelStatus(): Promise<HdModelStatus> {
  const tauriStatus = await tryTauriInvoke<HdModelStatus>("hd_get_model_status");
  if (tauriStatus) return tauriStatus;

  try {
    const res = await fetch("/api/hd-onnx/status", { cache: "no-store" });
    if (!res.ok) return EMPTY_STATUS;
    const data = (await res.json()) as HdModelStatus;
    return data && typeof data.available === "boolean" ? data : EMPTY_STATUS;
  } catch {
    return EMPTY_STATUS;
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function pollHttpJob<T>(
  jobId: string,
  options?: {
    onProgress?: (pct: number, stage: string) => void;
    signal?: AbortSignal;
  }
): Promise<T> {
  const onAbort = () => {
    void fetch(`/api/hd-onnx/job/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }).catch(() => {});
  };
  options?.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    while (true) {
      if (options?.signal?.aborted) {
        onAbort();
        throw new DOMException("Aborted", "AbortError");
      }
      await sleep(450);
      const res = await fetch(`/api/hd-onnx/job/${encodeURIComponent(jobId)}`, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`HD job status failed (${res.status})`);
      }
      const job = (await res.json()) as {
        status: "running" | "done" | "error" | "cancelled";
        pct: number;
        stage: string;
        result?: T;
        error?: string;
      };
      options?.onProgress?.(job.pct ?? 0, job.stage ?? "");
      if (job.status === "done") return job.result as T;
      if (job.status === "cancelled") throw new DOMException("Aborted", "AbortError");
      if (job.status === "error") throw new Error(job.error || "HD transcription failed");
    }
  } finally {
    options?.signal?.removeEventListener("abort", onAbort);
  }
}

export async function downloadHdModels(
  target: "rmvpe" | "yourmt3" | "all",
  onProgress?: (pct: number, stage: string) => void,
  signal?: AbortSignal
): Promise<HdModelStatus> {
  if (isTauriDesktop()) {
    return runWithTauriProgress<HdModelStatus>(
      "hd-model-progress",
      "hd_download_models",
      { target },
      { onProgress, signal }
    );
  }

  const res = await fetch("/api/hd-onnx/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Could not start HD model download (${res.status})`);
  }
  const { jobId } = (await res.json()) as { jobId: string };
  await pollHttpJob<HdModelStatus>(jobId, { onProgress, signal });
  return getHdModelStatus();
}

export async function deleteHdModels(target: "rmvpe" | "yourmt3" | "all"): Promise<HdModelStatus> {
  if (isTauriDesktop()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<HdModelStatus>("hd_delete_models", { target });
  }

  const res = await fetch("/api/hd-onnx/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target }),
  });
  if (!res.ok) {
    throw new Error(`Could not delete HD models (${res.status})`);
  }
  return (await res.json()) as HdModelStatus;
}

export async function runHdRmvpe(
  mono16k: Float32Array,
  options?: {
    useGpu?: boolean;
    onProgress?: (frac: number, stage: string) => void;
    signal?: AbortSignal;
  }
): Promise<RmvpeRawOutput> {
  const copy = new Float32Array(mono16k);
  if (isTauriDesktop()) {
    const bytes = Array.from(new Uint8Array(copy.buffer));
    const raw = await runWithTauriProgress<{
      f0Hz: number[];
      confidence: number[];
      hopSec: number;
      durationSec: number;
    }>("hd-transcribe-progress", "hd_run_rmvpe", { pcmBytes: bytes, useGpu: Boolean(options?.useGpu) }, {
      signal: options?.signal,
      onProgress: (pct, stage) => options?.onProgress?.(pct / 100, stage),
    });
    return {
      f0Hz: Float32Array.from(raw.f0Hz),
      confidence: Float32Array.from(raw.confidence),
      hopSec: raw.hopSec,
      durationSec: raw.durationSec,
    };
  }

  const res = await fetch("/api/hd-onnx/run-rmvpe", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: copy.buffer as ArrayBuffer,
    signal: options?.signal,
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(msg || `RMVPE failed (${res.status})`);
  }
  const { jobId } = (await res.json()) as { jobId: string };
  const raw = await pollHttpJob<{
    f0Hz: number[];
    confidence: number[];
    hopSec: number;
    durationSec: number;
  }>(jobId, {
    signal: options?.signal,
    onProgress: (pct, stage) => options?.onProgress?.(pct / 100, stage),
  });

  return {
    f0Hz: Float32Array.from(raw.f0Hz),
    confidence: Float32Array.from(raw.confidence),
    hopSec: raw.hopSec,
    durationSec: raw.durationSec,
  };
}

export async function runHdYourMt3(
  mono16k: Float32Array,
  options?: {
    useGpu?: boolean;
    onProgress?: (frac: number, stage: string) => void;
    signal?: AbortSignal;
  }
): Promise<YourMt3RawOutput> {
  const copy = new Float32Array(mono16k);
  if (isTauriDesktop()) {
    const bytes = Array.from(new Uint8Array(copy.buffer));
    return runWithTauriProgress<YourMt3RawOutput>(
      "hd-transcribe-progress",
      "hd_run_yourmt3",
      { pcmBytes: bytes, useGpu: Boolean(options?.useGpu) },
      {
        signal: options?.signal,
        onProgress: (pct, stage) => options?.onProgress?.(pct / 100, stage),
      }
    );
  }

  const res = await fetch("/api/hd-onnx/run-yourmt3", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: copy.buffer as ArrayBuffer,
    signal: options?.signal,
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(msg || `YourMT3+ failed (${res.status})`);
  }
  const { jobId } = (await res.json()) as { jobId: string };
  return pollHttpJob<YourMt3RawOutput>(jobId, {
    signal: options?.signal,
    onProgress: (pct, stage) => options?.onProgress?.(pct / 100, stage),
  });
}
