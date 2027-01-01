use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "android"))]
use std::path::PathBuf;
#[cfg(not(target_os = "android"))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(not(target_os = "android"))]
use std::sync::Mutex;
#[cfg(not(target_os = "android"))]
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HdModelFileStatus {
    pub downloaded: bool,
    pub size_bytes: u64,
    pub required_bytes: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HdDownloadInfo {
    pub target: String,
    pub pct: u32,
    pub stage: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HdModelStatus {
    pub available: bool,
    pub runtime: String,
    pub models_dir: String,
    pub directml_supported: bool,
    pub rmvpe: HdModelFileStatus,
    pub yourmt3: HdModelFileStatus,
    pub downloading: Option<HdDownloadInfo>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RmvpeRawOutput {
    pub f0_hz: Vec<f32>,
    pub confidence: Vec<f32>,
    pub hop_sec: f32,
    pub duration_sec: f32,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YourMt3NoteEvent {
    pub program: i32,
    pub pitch: i32,
    pub start_sec: f32,
    pub end_sec: f32,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YourMt3RawOutput {
    pub notes: Vec<YourMt3NoteEvent>,
    pub duration_sec: f32,
}

#[cfg(not(target_os = "android"))]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressPayload {
    target: Option<String>,
    pct: u32,
    stage: String,
}

// ---------- Android stubs (keeps APK builds untouched & small) ----------

#[cfg(target_os = "android")]
fn empty_status() -> HdModelStatus {
    HdModelStatus {
        available: false,
        runtime: "none".to_string(),
        models_dir: String::new(),
        directml_supported: false,
        rmvpe: HdModelFileStatus {
            downloaded: false,
            size_bytes: 0,
            required_bytes: 150_000_000,
        },
        yourmt3: HdModelFileStatus {
            downloaded: false,
            size_bytes: 0,
            required_bytes: 165_004_000,
        },
        downloading: None,
    }
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn hd_get_model_status() -> HdModelStatus {
    empty_status()
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn hd_download_models(_target: String) -> Result<HdModelStatus, String> {
    Err("HD ONNX models are supported on Desktop only.".to_string())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn hd_delete_models(_target: String) -> Result<HdModelStatus, String> {
    Ok(empty_status())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn hd_cancel_job() {}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn hd_run_rmvpe(
    _pcm_bytes: Vec<u8>,
    _use_gpu: Option<bool>,
) -> Result<RmvpeRawOutput, String> {
    Err("HD ONNX models are supported on Desktop only.".to_string())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn hd_run_yourmt3(
    _pcm_bytes: Vec<u8>,
    _use_gpu: Option<bool>,
) -> Result<YourMt3RawOutput, String> {
    Err("HD ONNX models are supported on Desktop only.".to_string())
}

// ---------- Desktop native ONNX Runtime implementation ----------

#[cfg(not(target_os = "android"))]
mod desktop {
    use super::*;
    use futures_util::StreamExt;
    use ort::environment::Environment;
    use ort::session::builder::GraphOptimizationLevel;
    use ort::session::Session;
    use ort::value::{Tensor, Value};
    use rustfft::num_complex::Complex64;
    use rustfft::FftPlanner;
    use std::collections::{HashMap, HashSet};
    use std::fs;
    use std::path::Path;
    use std::sync::OnceLock;
    use tokio::io::AsyncWriteExt;

    const SR: usize = 16000;
    const RMVPE_HOP: usize = 160;
    const SEG_LEN: usize = 32767;
    const N_FFT: usize = 2048;
    const YMT3_HOP: usize = 300;
    const L_LAYERS: usize = 8;
    const H: usize = 6;
    const DK: usize = 64;
    const CH: usize = 13;
    const MAX_LEN: usize = 256;
    const EOS: i64 = 1;
    const TPS: f32 = 100.0;

    struct ModelFileSpec {
        rel: &'static str,
        url: &'static str,
        min_bytes: u64,
    }

    const RMVPE_FILES: &[ModelFileSpec] = &[ModelFileSpec {
        rel: "rmvpe/rmvpe.onnx",
        url: "https://huggingface.co/Scicom-intl/rmvpe-onnx/resolve/main/rmvpe.onnx",
        min_bytes: 150_000_000,
    }];

    const YMT3_FILES: &[ModelFileSpec] = &[
        ModelFileSpec {
            rel: "yourmt3/encoder.onnx",
            url: "https://huggingface.co/ONLY4DarkKnight/YourMT3-plus-onnx/resolve/main/encoder.onnx",
            min_bytes: 85_000_000,
        },
        ModelFileSpec {
            rel: "yourmt3/decoder_step.onnx",
            url: "https://huggingface.co/ONLY4DarkKnight/YourMT3-plus-onnx/resolve/main/decoder_step.onnx",
            min_bytes: 80_000_000,
        },
        ModelFileSpec {
            rel: "yourmt3/vocab.json",
            url: "https://huggingface.co/ONLY4DarkKnight/YourMT3-plus-onnx/resolve/main/vocab.json",
            min_bytes: 4_000,
        },
    ];

    static CANCEL_FLAG: AtomicBool = AtomicBool::new(false);
    static ACTIVE_DOWNLOAD: OnceLock<Mutex<Option<HdDownloadInfo>>> = OnceLock::new();
    static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();
    static RMVPE_SESSION: OnceLock<Mutex<Option<(Session, bool)>>> = OnceLock::new();
    static YMT3_SESSIONS: OnceLock<Mutex<Option<(Session, Session, Vec<(String, i32)>, bool)>>> =
        OnceLock::new();

    fn build_ort_session(
        env: &Environment,
        model_path: &Path,
        threads: usize,
        use_gpu: bool,
    ) -> Result<Session, String> {
        let mut builder = Session::builder(env)
            .map_err(|e| format!("ORT builder error: {}", e))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("ORT opt error: {}", e))?
            .with_intra_threads(threads)
            .map_err(|e| format!("ORT threads error: {}", e))?;

        #[cfg(target_os = "windows")]
        if use_gpu {
            match builder.with_execution_providers([ort::ep::DirectML::default().build()]) {
                Ok(b) => {
                    builder = b;
                }
                Err(e) => {
                    let msg = e.to_string();
                    builder = e.recover();
                    eprintln!("[FNote HD] DirectML unavailable, falling back to CPU: {}", msg);
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        let _ = use_gpu;

        builder
            .commit_from_file(model_path)
            .map_err(|e| format!("Failed to load {:?}: {}", model_path.file_name().unwrap_or_default(), e))
    }

    fn ort_env() -> Result<&'static Environment, String> {
        ORT_ENV
            .get_or_init(|| {
                ort::init()
                    .build()
                    .map_err(|e| format!("ORT environment init error: {}", e))
            })
            .as_ref()
            .map_err(|e| e.clone())
    }

    fn active_download_lock() -> &'static Mutex<Option<HdDownloadInfo>> {
        ACTIVE_DOWNLOAD.get_or_init(|| Mutex::new(None))
    }

    fn rmvpe_lock() -> &'static Mutex<Option<(Session, bool)>> {
        RMVPE_SESSION.get_or_init(|| Mutex::new(None))
    }

    fn ymt3_lock() -> &'static Mutex<Option<(Session, Session, Vec<(String, i32)>, bool)>> {
        YMT3_SESSIONS.get_or_init(|| Mutex::new(None))
    }

    pub fn resolve_models_dir(app: &AppHandle) -> PathBuf {
        if let Ok(env_dir) = std::env::var("FNOTE_MODELS_DIR") {
            let trimmed = env_dir.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        #[cfg(target_os = "windows")]
        {
            if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
                if !local_app_data.trim().is_empty() {
                    return PathBuf::from(local_app_data).join("FNote").join("models");
                }
            }
        }
        app.path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join("models")
    }

    fn group_status(models_dir: &Path, specs: &[ModelFileSpec]) -> HdModelFileStatus {
        let mut size_bytes = 0u64;
        let mut required_bytes = 0u64;
        let mut downloaded = true;
        for s in specs {
            required_bytes += s.min_bytes;
            let full = models_dir.join(s.rel);
            match fs::metadata(&full) {
                Ok(m) => {
                    size_bytes += m.len();
                    if m.len() < s.min_bytes {
                        downloaded = false;
                    }
                }
                Err(_) => downloaded = false,
            }
        }
        HdModelFileStatus {
            downloaded,
            size_bytes,
            required_bytes,
        }
    }

    pub fn build_status(app: &AppHandle) -> HdModelStatus {
        let dir = resolve_models_dir(app);
        let downloading = active_download_lock().lock().ok().and_then(|g| g.clone());
        HdModelStatus {
            available: true,
            runtime: "tauri".to_string(),
            models_dir: dir.to_string_lossy().to_string(),
            directml_supported: cfg!(target_os = "windows"),
            rmvpe: group_status(&dir, RMVPE_FILES),
            yourmt3: group_status(&dir, YMT3_FILES),
            downloading,
        }
    }

    fn emit_progress(app: &AppHandle, event: &str, target: Option<&str>, pct: u32, stage: &str) {
        let _ = app.emit(
            event,
            ProgressPayload {
                target: target.map(|s| s.to_string()),
                pct,
                stage: stage.to_string(),
            },
        );
    }

    fn decode_f32le(bytes: &[u8]) -> Vec<f32> {
        let n = bytes.len() / 4;
        let mut out = Vec::with_capacity(n);
        for i in 0..n {
            let b = [
                bytes[i * 4],
                bytes[i * 4 + 1],
                bytes[i * 4 + 2],
                bytes[i * 4 + 3],
            ];
            out.push(f32::from_le_bytes(b));
        }
        out
    }

    fn cpu_threads(cap: usize) -> usize {
        std::thread::available_parallelism()
            .map(|n| n.get().min(cap))
            .unwrap_or(4)
    }

    pub fn cancel_job() {
        CANCEL_FLAG.store(true, Ordering::SeqCst);
    }

    pub async fn download_models(app: AppHandle, target: String) -> Result<HdModelStatus, String> {
        CANCEL_FLAG.store(false, Ordering::SeqCst);
        let models_dir = resolve_models_dir(&app);
        let mut specs: Vec<&ModelFileSpec> = Vec::new();
        if target == "rmvpe" || target == "all" {
            specs.extend(RMVPE_FILES.iter());
        }
        if target == "yourmt3" || target == "all" {
            specs.extend(YMT3_FILES.iter());
        }
        if specs.is_empty() {
            return Err(format!("Unknown model target: {}", target));
        }

        let total_expected: u64 = specs.iter().map(|s| s.min_bytes).sum();
        let mut done_bytes = 0u64;
        let client = reqwest::Client::new();

        for spec in specs {
            if CANCEL_FLAG.load(Ordering::SeqCst) {
                if let Ok(mut g) = active_download_lock().lock() {
                    *g = None;
                }
                return Err("Download cancelled".to_string());
            }

            let dest = models_dir.join(spec.rel);
            let part = models_dir.join(format!("{}.part", spec.rel));
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {}", e))?;
            }
            if let Ok(meta) = fs::metadata(&dest) {
                if meta.len() >= spec.min_bytes {
                    done_bytes += meta.len();
                    continue;
                }
            }

            let fname = Path::new(spec.rel)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(spec.rel);
            let init_stage = format!("Downloading {}...", fname);
            if let Ok(mut g) = active_download_lock().lock() {
                *g = Some(HdDownloadInfo {
                    target: target.clone(),
                    pct: ((done_bytes * 100) / total_expected.max(1)).min(99) as u32,
                    stage: init_stage.clone(),
                });
            }
            emit_progress(&app, "hd-model-progress", Some(&target), 0, &init_stage);

            let resp = client
                .get(spec.url)
                .send()
                .await
                .map_err(|e| format!("Network error downloading {}: {}", fname, e))?;
            if !resp.status().is_success() {
                return Err(format!("HTTP {} downloading {}", resp.status(), fname));
            }
            let file_len = resp.content_length().unwrap_or(spec.min_bytes).max(1);
            let mut file = tokio::fs::File::create(&part)
                .await
                .map_err(|e| format!("Failed to create {}: {}", part.display(), e))?;
            let mut stream = resp.bytes_stream();
            let mut file_done = 0u64;

            while let Some(chunk_res) = stream.next().await {
                if CANCEL_FLAG.load(Ordering::SeqCst) {
                    drop(file);
                    let _ = fs::remove_file(&part);
                    if let Ok(mut g) = active_download_lock().lock() {
                        *g = None;
                    }
                    return Err("Download cancelled".to_string());
                }
                let chunk = chunk_res.map_err(|e| format!("Read error for {}: {}", fname, e))?;
                file.write_all(&chunk)
                    .await
                    .map_err(|e| format!("Write error for {}: {}", fname, e))?;
                file_done += chunk.len() as u64;
                let pct = (((done_bytes + file_done) * 100) / total_expected.max(1)).min(99) as u32;
                let stage = format!(
                    "Downloading {} ({}%)",
                    fname,
                    ((file_done * 100) / file_len).min(100)
                );
                if let Ok(mut g) = active_download_lock().lock() {
                    *g = Some(HdDownloadInfo {
                        target: target.clone(),
                        pct,
                        stage: stage.clone(),
                    });
                }
                emit_progress(&app, "hd-model-progress", Some(&target), pct, &stage);
            }
            file.flush()
                .await
                .map_err(|e| format!("Flush error for {}: {}", fname, e))?;
            drop(file);
            fs::rename(&part, &dest)
                .map_err(|e| format!("Failed to finalize {}: {}", dest.display(), e))?;
            done_bytes += file_done;
        }

        if let Ok(mut g) = active_download_lock().lock() {
            *g = None;
        }
        emit_progress(&app, "hd-model-progress", Some(&target), 100, "Models ready!");
        Ok(build_status(&app))
    }

    pub fn delete_models(app: &AppHandle, target: &str) -> Result<HdModelStatus, String> {
        let dir = resolve_models_dir(app);
        if target == "rmvpe" || target == "all" {
            if let Ok(mut g) = rmvpe_lock().lock() {
                *g = None;
            }
            let _ = fs::remove_dir_all(dir.join("rmvpe"));
        }
        if target == "yourmt3" || target == "all" {
            if let Ok(mut g) = ymt3_lock().lock() {
                *g = None;
            }
            let _ = fs::remove_dir_all(dir.join("yourmt3"));
        }
        Ok(build_status(app))
    }

    pub async fn run_rmvpe(
        app: AppHandle,
        pcm_bytes: Vec<u8>,
        use_gpu: bool,
    ) -> Result<RmvpeRawOutput, String> {
        CANCEL_FLAG.store(false, Ordering::SeqCst);
        let model_path = resolve_models_dir(&app).join(RMVPE_FILES[0].rel);
        if !model_path.exists() {
            return Err("RMVPE model not downloaded yet".to_string());
        }

        let want_gpu = cfg!(target_os = "windows") && use_gpu;
        tokio::task::spawn_blocking(move || -> Result<RmvpeRawOutput, String> {
            let audio = decode_f32le(&pcm_bytes);
            if audio.is_empty() {
                return Err("Empty audio buffer".to_string());
            }

            let mut guard = rmvpe_lock()
                .lock()
                .map_err(|_| "RMVPE session lock poisoned".to_string())?;
            if guard.as_ref().map(|(_, g)| *g) != Some(want_gpu) {
                let stage = if want_gpu {
                    "Loading RMVPE model (DirectML GPU)..."
                } else {
                    "Loading RMVPE model (CPU)..."
                };
                emit_progress(&app, "hd-transcribe-progress", None, 2, stage);
                *guard = None;
                let sess =
                    build_ort_session(ort_env()?, &model_path, cpu_threads(8), want_gpu)?;
                *guard = Some((sess, want_gpu));
            }
            let (sess, _) = guard.as_mut().unwrap();
            let input_name = sess.inputs()[0].name().to_string();

            let mut crepe_cents = [0.0f64; 360];
            for i in 0..360 {
                crepe_cents[i] = 1997.3794084376191 + 20.0 * (i as f64);
            }

            let chunk_samples = 20 * SR;
            let ovl_samples = SR / 2;
            let total_frames = audio.len() / RMVPE_HOP + 1;
            let mut f0_hz = vec![0.0f32; total_frames];
            let mut confidence = vec![0.0f32; total_frames];

            let total_chunks = ((audio.len() + chunk_samples - 1) / chunk_samples).max(1);
            let mut start = 0usize;
            let mut chunk_idx = 0usize;

            while start < audio.len() {
                if CANCEL_FLAG.load(Ordering::SeqCst) {
                    return Err("Cancelled".to_string());
                }
                let end = (start + chunk_samples).min(audio.len());
                let pad_start = start.saturating_sub(ovl_samples);
                let pad_end = (end + ovl_samples).min(audio.len());
                let seg = audio[pad_start..pad_end].to_vec();
                let seg_len = seg.len();

                let pct = ((chunk_idx * 96) / total_chunks) as u32;
                emit_progress(
                    &app,
                    "hd-transcribe-progress",
                    None,
                    pct,
                    &format!("Running RMVPE AI ({}/{})...", chunk_idx + 1, total_chunks),
                );

                let tensor = Tensor::from_array(([1usize, seg_len], seg))
                    .map_err(|e| format!("Tensor error: {}", e))?;
                let outputs = sess
                    .run(ort::inputs![input_name.as_str() => tensor])
                    .map_err(|e| format!("RMVPE inference error: {}", e))?;
                let (shape, data) = outputs[0]
                    .try_extract_tensor::<f32>()
                    .map_err(|e| format!("RMVPE output extract error: {}", e))?;
                let n_t = shape[1] as usize;
                let n_bins = shape[2] as usize;

                let keep_start = start / RMVPE_HOP;
                let keep_end = (end / RMVPE_HOP).min(total_frames);
                let off_frames = (start - pad_start) / RMVPE_HOP;

                for f in keep_start..keep_end {
                    let t = off_frames + (f - keep_start);
                    if t >= n_t {
                        continue;
                    }
                    let base = t * n_bins;
                    let mut max_v = -1.0f32;
                    let mut max_i = 0usize;
                    for b in 0..n_bins {
                        let v = data[base + b];
                        if v > max_v {
                            max_v = v;
                            max_i = b;
                        }
                    }
                    confidence[f] = max_v;
                    let lo = max_i.saturating_sub(4);
                    let hi = (max_i + 4).min(n_bins - 1);
                    let mut w_sum = 0.0f64;
                    let mut c_sum = 0.0f64;
                    for b in lo..=hi {
                        let w = (data[base + b] as f64).max(0.0);
                        w_sum += w;
                        c_sum += w * crepe_cents[b];
                    }
                    let cents = if w_sum > 1e-12 {
                        c_sum / w_sum
                    } else {
                        crepe_cents[max_i]
                    };
                    f0_hz[f] = (10.0 * 2.0f64.powf(cents / 1200.0)) as f32;
                }

                chunk_idx += 1;
                start = end;
            }

            emit_progress(&app, "hd-transcribe-progress", None, 100, "RMVPE complete!");
            Ok(RmvpeRawOutput {
                f0_hz,
                confidence,
                hop_sec: RMVPE_HOP as f32 / SR as f32,
                duration_sec: audio.len() as f32 / SR as f32,
            })
        })
        .await
        .map_err(|e| format!("RMVPE task panic: {}", e))?
    }

    fn compute_ymt3_spectrogram_batch(segs: &[Vec<f32>]) -> (Vec<f32>, usize) {
        let b_len = segs.len();
        let pad = 1024usize;
        let padded_len = SEG_LEN + 2 * pad;
        let n_t = 1 + (padded_len - N_FFT) / YMT3_HOP;
        let mut out = vec![0.0f32; b_len * n_t * 1024];

        let mut win = [0.0f64; N_FFT];
        for i in 0..N_FFT {
            win[i] = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * (i as f64) / (N_FFT as f64)).cos();
        }
        let mut planner = FftPlanner::<f64>::new();
        let fft = planner.plan_fft_forward(N_FFT);
        let mut padded = vec![0.0f64; padded_len];
        let mut buf = vec![Complex64::new(0.0, 0.0); N_FFT];
        let mut lg = vec![0.0f64; n_t * 1024];

        for (b, s) in segs.iter().enumerate() {
            for i in 0..pad {
                padded[i] = s[pad - i] as f64;
            }
            for i in 0..SEG_LEN {
                padded[pad + i] = s[i] as f64;
            }
            for i in 0..pad {
                padded[pad + SEG_LEN + i] = s[SEG_LEN - 2 - i] as f64;
            }

            let mut mn = f64::INFINITY;
            let mut mx = f64::NEG_INFINITY;
            for t in 0..n_t {
                let off = t * YMT3_HOP;
                for i in 0..N_FFT {
                    buf[i] = Complex64::new(padded[off + i] * win[i], 0.0);
                }
                fft.process(&mut buf);
                let row = t * 1024;
                for k in 1..=1024 {
                    let c = buf[k];
                    let mag = (c.re * c.re + c.im * c.im).sqrt();
                    let v = (mag + 1e-5).ln();
                    lg[row + k - 1] = v;
                    if v < mn {
                        mn = v;
                    }
                    if v > mx {
                        mx = v;
                    }
                }
            }
            let den = mx - mn + 0.008;
            let base = b * n_t * 1024;
            for i in 0..(n_t * 1024) {
                out[base + i] = ((lg[i] - mn) / den) as f32;
            }
        }
        (out, n_t)
    }

    fn slice_axis0(src: &[f32], keep: &[usize], stride: usize) -> Vec<f32> {
        let mut dst = vec![0.0f32; keep.len() * stride];
        for (j, &idx) in keep.iter().enumerate() {
            let s_off = idx * stride;
            let d_off = j * stride;
            dst[d_off..d_off + stride].copy_from_slice(&src[s_off..s_off + stride]);
        }
        dst
    }

    fn decode_ymt3_tokens(
        all_rows: &[Vec<Vec<i64>>],
        events: &[(String, i32)],
    ) -> Vec<YourMt3NoteEvent> {
        let seg_dur = SEG_LEN as f32 / SR as f32;
        let mut active: HashMap<(i32, i32), f32> = HashMap::new();
        let mut notes: Vec<YourMt3NoteEvent> = Vec::new();

        for (seg_idx, seg_channels) in all_rows.iter().enumerate() {
            let seg_offset = (seg_idx as f32) * seg_dur;
            let mut tied_this_seg: HashSet<(i32, i32)> = HashSet::new();

            for ch_toks in seg_channels {
                let mut cur_time = 0.0f32;
                let mut cur_prog = 0i32;
                let mut cur_vel = 1i32;
                let mut in_tie = false;

                for (ti, &id) in ch_toks.iter().enumerate() {
                    if ti >= 1 && id == EOS {
                        break;
                    }
                    if id <= 2 || (id as usize) >= events.len() {
                        continue;
                    }
                    let (ref etype, val) = events[id as usize];
                    match etype.as_str() {
                        "shift" => {
                            cur_time = (val as f32) / TPS;
                            in_tie = false;
                        }
                        "tie" => {
                            in_tie = true;
                        }
                        "program" => {
                            cur_prog = val;
                        }
                        "velocity" => {
                            cur_vel = val;
                        }
                        "pitch" => {
                            let t_abs = seg_offset + cur_time;
                            let key = (cur_prog, val);
                            if in_tie {
                                tied_this_seg.insert(key);
                            } else if cur_vel > 0 {
                                if let Some(start_sec) = active.insert(key, t_abs) {
                                    if t_abs > start_sec + 0.01 {
                                        notes.push(YourMt3NoteEvent {
                                            program: cur_prog,
                                            pitch: val,
                                            start_sec,
                                            end_sec: t_abs,
                                        });
                                    }
                                }
                            } else if let Some(start_sec) = active.remove(&key) {
                                if t_abs > start_sec + 0.01 {
                                    notes.push(YourMt3NoteEvent {
                                        program: cur_prog,
                                        pitch: val,
                                        start_sec,
                                        end_sec: t_abs,
                                    });
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }

            let to_close: Vec<(i32, i32)> = active
                .iter()
                .filter_map(|(&k, &start_sec)| {
                    if start_sec < seg_offset - 0.001 && !tied_this_seg.contains(&k) {
                        Some(k)
                    } else {
                        None
                    }
                })
                .collect();
            for key in to_close {
                if let Some(start_sec) = active.remove(&key) {
                    if seg_offset > start_sec + 0.01 {
                        notes.push(YourMt3NoteEvent {
                            program: key.0,
                            pitch: key.1,
                            start_sec,
                            end_sec: seg_offset,
                        });
                    }
                }
            }
        }

        let total_end = (all_rows.len() as f32) * seg_dur;
        for ((prog, pitch), start_sec) in active {
            notes.push(YourMt3NoteEvent {
                program: prog,
                pitch,
                start_sec,
                end_sec: total_end,
            });
        }
        notes.sort_by(|a, b| {
            a.start_sec
                .partial_cmp(&b.start_sec)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.program.cmp(&b.program))
                .then(a.pitch.cmp(&b.pitch))
        });
        notes
    }

    pub async fn run_yourmt3(
        app: AppHandle,
        pcm_bytes: Vec<u8>,
        use_gpu: bool,
    ) -> Result<YourMt3RawOutput, String> {
        CANCEL_FLAG.store(false, Ordering::SeqCst);
        let dir = resolve_models_dir(&app);
        let enc_path = dir.join(YMT3_FILES[0].rel);
        let dec_path = dir.join(YMT3_FILES[1].rel);
        let vocab_path = dir.join(YMT3_FILES[2].rel);
        if !enc_path.exists() || !dec_path.exists() || !vocab_path.exists() {
            return Err("YourMT3+ models not downloaded yet".to_string());
        }

        let want_gpu = cfg!(target_os = "windows") && use_gpu;
        tokio::task::spawn_blocking(move || -> Result<YourMt3RawOutput, String> {
            let audio = decode_f32le(&pcm_bytes);
            if audio.is_empty() {
                return Err("Empty audio buffer".to_string());
            }

            let mut guard = ymt3_lock()
                .lock()
                .map_err(|_| "YourMT3+ session lock poisoned".to_string())?;
            if guard.as_ref().map(|(_, _, _, g)| *g) != Some(want_gpu) {
                let stage = if want_gpu {
                    "Loading YourMT3+ models (DirectML GPU)..."
                } else {
                    "Loading YourMT3+ models (CPU)..."
                };
                emit_progress(&app, "hd-transcribe-progress", None, 2, stage);
                *guard = None;
                let threads = cpu_threads(12);
                let env = ort_env()?;
                let enc = build_ort_session(env, &enc_path, threads, want_gpu)?;
                let step = build_ort_session(env, &dec_path, threads, want_gpu)?;

                let vocab_text = fs::read_to_string(&vocab_path)
                    .map_err(|e| format!("Failed to read vocab.json: {}", e))?;
                let vocab_json: serde_json::Value = serde_json::from_str(&vocab_text)
                    .map_err(|e| format!("Invalid vocab.json: {}", e))?;
                let events_arr = vocab_json
                    .get("events")
                    .and_then(|v| v.as_array())
                    .ok_or_else(|| "Missing events array in vocab.json".to_string())?;
                let mut events = Vec::with_capacity(events_arr.len());
                for item in events_arr {
                    let pair = item.as_array().ok_or_else(|| "Bad vocab event".to_string())?;
                    let et = pair[0].as_str().unwrap_or("").to_string();
                    let ev = pair[1].as_i64().unwrap_or(0) as i32;
                    events.push((et, ev));
                }
                *guard = Some((enc, step, events, want_gpu));
            }

            let (enc, step, events, _) = guard.as_mut().unwrap();
            let enc_in_name = enc.inputs()[0].name().to_string();

            let n_segs = (audio.len() + SEG_LEN - 1) / SEG_LEN;
            let mut segs: Vec<Vec<f32>> = Vec::with_capacity(n_segs);
            for i in 0..n_segs {
                let mut seg = vec![0.0f32; SEG_LEN];
                let start = i * SEG_LEN;
                let len = SEG_LEN.min(audio.len().saturating_sub(start));
                if len > 0 {
                    seg[..len].copy_from_slice(&audio[start..start + len]);
                }
                segs.push(seg);
            }

            let bsz = 4usize;
            let mut all_rows: Vec<Vec<Vec<i64>>> = Vec::with_capacity(n_segs);

            let mut i = 0usize;
            while i < segs.len() {
                if CANCEL_FLAG.load(Ordering::SeqCst) {
                    return Err("Cancelled".to_string());
                }
                let batch_end = (i + bsz).min(segs.len());
                let batch = &segs[i..batch_end];
                let pct = ((i * 96) / n_segs.max(1)) as u32;
                emit_progress(
                    &app,
                    "hd-transcribe-progress",
                    None,
                    pct,
                    &format!("Running YourMT3+ Studio ({}/{} segments)...", i, n_segs),
                );

                let (spec_data, n_t) = compute_ymt3_spectrogram_batch(batch);
                let spec_tensor = Tensor::from_array(([batch.len(), n_t, 1024usize], spec_data))
                    .map_err(|e| format!("Spec tensor error: {}", e))?;
                let enc_out = enc
                    .run(ort::inputs![enc_in_name.as_str() => spec_tensor])
                    .map_err(|e| format!("YourMT3+ encoder run error: {}", e))?;

                let mut ck_dims: Vec<Vec<usize>> = Vec::with_capacity(L_LAYERS);
                let mut cv_dims: Vec<Vec<usize>> = Vec::with_capacity(L_LAYERS);
                let mut ck_data: Vec<Vec<f32>> = Vec::with_capacity(L_LAYERS);
                let mut cv_data: Vec<Vec<f32>> = Vec::with_capacity(L_LAYERS);

                for l in 0..L_LAYERS {
                    let (ks, kd) = enc_out[l]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("Extract ck_{} error: {}", l, e))?;
                    ck_dims.push(ks.iter().map(|&d| d as usize).collect());
                    ck_data.push(kd.to_vec());

                    let (vs, vd) = enc_out[L_LAYERS + l]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("Extract cv_{} error: {}", l, e))?;
                    cv_dims.push(vs.iter().map(|&d| d as usize).collect());
                    cv_data.push(vd.to_vec());
                }

                let n0 = ck_dims[0][0];
                let ck_strides: Vec<usize> = ck_data.iter().map(|v| v.len() / n0).collect();
                let cv_strides: Vec<usize> = cv_data.iter().map(|v| v.len() / n0).collect();
                let mut alive: Vec<usize> = (0..n0).collect();
                let mut rows: Vec<Vec<i64>> = vec![Vec::new(); n0];
                let mut s_cap = 64usize;
                let mut pk: Vec<Vec<f32>> =
                    (0..L_LAYERS).map(|_| vec![0.0f32; n0 * H * DK * s_cap]).collect();
                let mut pv: Vec<Vec<f32>> =
                    (0..L_LAYERS).map(|_| vec![0.0f32; n0 * H * s_cap * DK]).collect();
                let mut ids: Vec<i64> = vec![0i64; n0];

                for pos in 0..MAX_LEN {
                    let n = alive.len();
                    if pos >= s_cap {
                        let s2 = s_cap * 2;
                        for l in 0..L_LAYERS {
                            let mut new_k = vec![0.0f32; n * H * DK * s2];
                            for r in 0..(n * H * DK) {
                                new_k[r * s2..r * s2 + s_cap]
                                    .copy_from_slice(&pk[l][r * s_cap..r * s_cap + s_cap]);
                            }
                            pk[l] = new_k;

                            let mut new_v = vec![0.0f32; n * H * s2 * DK];
                            for r in 0..(n * H) {
                                new_v[r * s2 * DK..r * s2 * DK + s_cap * DK].copy_from_slice(
                                    &pv[l][r * s_cap * DK..r * s_cap * DK + s_cap * DK],
                                );
                            }
                            pv[l] = new_v;
                        }
                        s_cap = s2;
                    }

                    let mut feeds: Vec<(String, Value)> = Vec::with_capacity(2 + L_LAYERS * 4);
                    feeds.push((
                        "ids".to_string(),
                        Tensor::from_array(([n], ids.clone()))
                            .map_err(|e| format!("ids tensor error: {}", e))?
                            .into_dyn(),
                    ));
                    feeds.push((
                        "pos".to_string(),
                        Tensor::from_array(([1usize], vec![pos as i64]))
                            .map_err(|e| format!("pos tensor error: {}", e))?
                            .into_dyn(),
                    ));
                    for l in 0..L_LAYERS {
                        let mut ckd = ck_dims[l].clone();
                        ckd[0] = n;
                        let mut cvd = cv_dims[l].clone();
                        cvd[0] = n;
                        feeds.push((
                            format!("pk_{}", l),
                            Tensor::from_array(([n, H, DK, s_cap], pk[l].clone()))
                                .map_err(|e| format!("pk tensor error: {}", e))?
                                .into_dyn(),
                        ));
                        feeds.push((
                            format!("pv_{}", l),
                            Tensor::from_array(([n, H, s_cap, DK], pv[l].clone()))
                                .map_err(|e| format!("pv tensor error: {}", e))?
                                .into_dyn(),
                        ));
                        feeds.push((
                            format!("ck_{}", l),
                            Tensor::from_array((ckd, ck_data[l].clone()))
                                .map_err(|e| format!("ck tensor error: {}", e))?
                                .into_dyn(),
                        ));
                        feeds.push((
                            format!("cv_{}", l),
                            Tensor::from_array((cvd, cv_data[l].clone()))
                                .map_err(|e| format!("cv tensor error: {}", e))?
                                .into_dyn(),
                        ));
                    }

                    let dec_out = step
                        .run(feeds)
                        .map_err(|e| format!("YourMT3+ decoder step error: {}", e))?;
                    let (_, nxt) = dec_out[0]
                        .try_extract_tensor::<i64>()
                        .map_err(|e| format!("Extract next_id error: {}", e))?;

                    for l in 0..L_LAYERS {
                        let (_, k_new) = dec_out[2 + l]
                            .try_extract_tensor::<f32>()
                            .map_err(|e| format!("Extract nk_{} error: {}", l, e))?;
                        let (_, v_new) = dec_out[2 + L_LAYERS + l]
                            .try_extract_tensor::<f32>()
                            .map_err(|e| format!("Extract nv_{} error: {}", l, e))?;
                        for r in 0..(n * H * DK) {
                            pk[l][r * s_cap + pos] = k_new[r];
                        }
                        for r in 0..(n * H) {
                            let dst_off = r * s_cap * DK + pos * DK;
                            pv[l][dst_off..dst_off + DK]
                                .copy_from_slice(&v_new[r * DK..(r + 1) * DK]);
                        }
                    }

                    let mut keep_idx: Vec<usize> = Vec::with_capacity(n);
                    let mut next_alive: Vec<usize> = Vec::with_capacity(n);
                    let mut next_ids: Vec<i64> = Vec::with_capacity(n);
                    for j in 0..n {
                        let tok = nxt[j];
                        rows[alive[j]].push(tok);
                        if !(pos >= 1 && tok == EOS) {
                            keep_idx.push(j);
                            next_alive.push(alive[j]);
                            next_ids.push(tok);
                        }
                    }
                    if keep_idx.is_empty() {
                        break;
                    }
                    if keep_idx.len() < n {
                        let pk_stride = H * DK * s_cap;
                        let pv_stride = H * s_cap * DK;
                        for l in 0..L_LAYERS {
                            ck_data[l] = slice_axis0(&ck_data[l], &keep_idx, ck_strides[l]);
                            cv_data[l] = slice_axis0(&cv_data[l], &keep_idx, cv_strides[l]);
                            pk[l] = slice_axis0(&pk[l], &keep_idx, pk_stride);
                            pv[l] = slice_axis0(&pv[l], &keep_idx, pv_stride);
                        }
                    }
                    alive = next_alive;
                    ids = next_ids;
                }

                for b in 0..batch.len() {
                    all_rows.push(rows[b * CH..(b + 1) * CH].to_vec());
                }
                i = batch_end;
            }

            let notes = decode_ymt3_tokens(&all_rows, events);
            emit_progress(
                &app,
                "hd-transcribe-progress",
                None,
                100,
                "YourMT3+ complete!",
            );
            Ok(YourMt3RawOutput {
                notes,
                duration_sec: audio.len() as f32 / SR as f32,
            })
        })
        .await
        .map_err(|e| format!("YourMT3+ task panic: {}", e))?
    }
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn hd_get_model_status(app: AppHandle) -> HdModelStatus {
    desktop::build_status(&app)
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn hd_download_models(app: AppHandle, target: String) -> Result<HdModelStatus, String> {
    desktop::download_models(app, target).await
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn hd_delete_models(app: AppHandle, target: String) -> Result<HdModelStatus, String> {
    desktop::delete_models(&app, &target)
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn hd_cancel_job() {
    desktop::cancel_job();
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn hd_run_rmvpe(
    app: AppHandle,
    pcm_bytes: Vec<u8>,
    use_gpu: Option<bool>,
) -> Result<RmvpeRawOutput, String> {
    desktop::run_rmvpe(app, pcm_bytes, use_gpu.unwrap_or(false)).await
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn hd_run_yourmt3(
    app: AppHandle,
    pcm_bytes: Vec<u8>,
    use_gpu: Option<bool>,
) -> Result<YourMt3RawOutput, String> {
    desktop::run_yourmt3(app, pcm_bytes, use_gpu.unwrap_or(false)).await
}
