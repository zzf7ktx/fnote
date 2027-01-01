#[cfg(not(target_os = "android"))]
use serde::Serialize;
#[cfg(not(target_os = "android"))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(not(target_os = "android"))]
use tauri::{AppHandle, Emitter};

#[cfg(not(target_os = "android"))]
const ALLOWED_RELEASE_PREFIX: &str = "https://github.com/zzf7ktx/fnote/releases/download/";

#[cfg(not(target_os = "android"))]
static CANCEL_UPDATE: AtomicBool = AtomicBool::new(false);

#[cfg(not(target_os = "android"))]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgressPayload {
    pct: u32,
    downloaded_bytes: u64,
    total_bytes: u64,
    stage: String,
}

#[cfg(not(target_os = "android"))]
fn emit_progress(app: &AppHandle, pct: u32, downloaded_bytes: u64, total_bytes: u64, stage: &str) {
    let _ = app.emit(
        "app-update-progress",
        UpdateProgressPayload {
            pct,
            downloaded_bytes,
            total_bytes,
            stage: stage.to_string(),
        },
    );
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn app_can_self_update() -> bool {
    false
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn app_cancel_update() {}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn app_download_and_install_update(
    _url: String,
    _file_name: String,
    _expected_sha256: Option<String>,
) -> Result<(), String> {
    Err("In-app auto-update is supported on Windows Desktop only.".to_string())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn app_can_self_update() -> bool {
    cfg!(target_os = "windows")
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn app_cancel_update() {
    CANCEL_UPDATE.store(true, Ordering::SeqCst);
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn app_download_and_install_update(
    app: AppHandle,
    url: String,
    file_name: String,
    expected_sha256: Option<String>,
) -> Result<(), String> {
    use futures_util::StreamExt;
    use sha2::{Digest, Sha256};
    use std::fs;
    use std::time::{Duration, Instant};
    use tokio::io::AsyncWriteExt;

    if !cfg!(target_os = "windows") {
        return Err("In-app auto-update is supported on Windows Desktop only.".to_string());
    }

    if !url.starts_with(ALLOWED_RELEASE_PREFIX) {
        return Err("Invalid update download URL (must be an official FNote GitHub release).".to_string());
    }

    let lower_name = file_name.to_ascii_lowercase();
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains("..")
        || (!lower_name.ends_with("-setup.exe") && !lower_name.ends_with(".msi"))
    {
        return Err("Invalid installer file name.".to_string());
    }

    CANCEL_UPDATE.store(false, Ordering::SeqCst);

    let update_dir = std::env::temp_dir().join("FNote-Update");
    fs::create_dir_all(&update_dir)
        .map_err(|e| format!("Failed to prepare update folder: {}", e))?;

    let dest = update_dir.join(&file_name);
    let part = update_dir.join(format!("{}.part", file_name));

    emit_progress(&app, 0, 0, 0, "Connecting to GitHub Releases...");

    let client = reqwest::Client::builder()
        .user_agent("FNote-Updater")
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {}", e))?;

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Network error downloading update: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub returned HTTP {} for update download.", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(&part)
        .await
        .map_err(|e| format!("Failed to create temporary installer file: {}", e))?;

    let mut stream = resp.bytes_stream();
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_millis(200);
    let mut last_pct: u32 = u32::MAX;

    while let Some(chunk_res) = stream.next().await {
        if CANCEL_UPDATE.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&part);
            return Err("Update cancelled".to_string());
        }

        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&part);
                return Err(format!("Download interrupted: {}", e));
            }
        };

        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = fs::remove_file(&part);
            return Err(format!("Failed writing update file: {}", e));
        }

        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        let pct = if total_bytes > 0 {
            ((downloaded.saturating_mul(96)) / total_bytes).min(96) as u32
        } else {
            0
        };

        if pct != last_pct || last_emit.elapsed() >= Duration::from_millis(80) {
            emit_progress(&app, pct, downloaded, total_bytes, "Downloading update...");
            last_pct = pct;
            last_emit = Instant::now();
        }
    }

    if let Err(e) = file.flush().await {
        drop(file);
        let _ = fs::remove_file(&part);
        return Err(format!("Failed finalizing update file: {}", e));
    }
    drop(file);

    emit_progress(
        &app,
        97,
        downloaded,
        total_bytes,
        "Verifying download integrity (SHA-256)...",
    );

    let actual_hex: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect();

    if let Some(raw_expected) = expected_sha256 {
        let trimmed = raw_expected.trim();
        let clean = trimmed
            .strip_prefix("sha256:")
            .or_else(|| trimmed.strip_prefix("SHA256:"))
            .unwrap_or(trimmed)
            .trim()
            .to_ascii_lowercase();
        if !clean.is_empty() && clean != actual_hex {
            let _ = fs::remove_file(&part);
            return Err("SHA-256 checksum mismatch — download may be corrupted.".to_string());
        }
    }

    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&part, &dest)
        .map_err(|e| format!("Failed to move verified installer into place: {}", e))?;

    emit_progress(
        &app,
        100,
        downloaded,
        total_bytes.max(downloaded),
        "Installing update & restarting FNote...",
    );

    tokio::time::sleep(Duration::from_millis(250)).await;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

        let spawn_res = if lower_name.ends_with(".msi") {
            let dest_str = dest.to_string_lossy().to_string();
            Command::new("msiexec")
                .args(["/i", &dest_str, "/passive"])
                .creation_flags(CREATE_NEW_PROCESS_GROUP)
                .spawn()
        } else {
            Command::new(&dest)
                .args(["/P", "/R", "/UPDATE", "/NS"])
                .creation_flags(CREATE_NEW_PROCESS_GROUP)
                .spawn()
        };

        spawn_res.map_err(|e| format!("Failed to launch installer: {}", e))?;
        app.exit(0);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = dest;
        return Err("In-app auto-update is supported on Windows Desktop only.".to_string());
    }

    #[allow(unreachable_code)]
    Ok(())
}
