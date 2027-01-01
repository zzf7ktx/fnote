mod app_updater;
mod hd_onnx;

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LibraryEntry {
    file_name: String,
    file_path: String,
    format: String,
    title: String,
    subtitle: String,
    composer: String,
    instrument: String,
    instrument_key: String,
    tempo: u32,
    measure_count: usize,
    modified_ms: u64,
}

#[tauri::command]
fn save_text_file(path: String, contents: String) -> Result<(), String> {
    let pb = PathBuf::from(path);
    if let Some(parent) = pb.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(pb, contents).map_err(|e| format!("Failed to save file: {}", e))
}

#[tauri::command]
fn save_binary_file(path: String, contents: Vec<u8>) -> Result<(), String> {
    let pb = PathBuf::from(path);
    if let Some(parent) = pb.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(pb, contents).map_err(|e| format!("Failed to save binary file: {}", e))
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let pb = PathBuf::from(path);
    fs::read_to_string(pb).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
fn get_default_library_dir(app: tauri::AppHandle) -> Result<String, String> {
    if let Ok(cwd) = std::env::current_dir() {
        let candidates = [
            cwd.join("scores"),
            cwd.parent()
                .map(|p| p.join("scores"))
                .unwrap_or_else(|| cwd.join("scores")),
        ];
        for c in &candidates {
            if c.exists() {
                return Ok(c.to_string_lossy().to_string());
            }
        }
    }
    if let Ok(doc_dir) = app.path().document_dir() {
        let user_scores = doc_dir.join("FNote").join("scores");
        if fs::create_dir_all(&user_scores).is_ok() {
            return Ok(user_scores.to_string_lossy().to_string());
        }
    }
    if let Ok(data_dir) = app.path().app_data_dir() {
        let app_scores = data_dir.join("scores");
        let _ = fs::create_dir_all(&app_scores);
        return Ok(app_scores.to_string_lossy().to_string());
    }
    let fallback = std::env::current_dir()
        .map_err(|e| e.to_string())?
        .join("scores");
    let _ = fs::create_dir_all(&fallback);
    Ok(fallback.to_string_lossy().to_string())
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{}", tag);
    let close = format!("</{}>", tag);
    let start = xml.find(&open)?;
    let gt = xml[start..].find('>')? + start + 1;
    let end = xml[gt..].find(&close)? + gt;
    Some(xml[gt..end].trim().to_string())
}

fn parse_entry(path: &Path) -> Option<LibraryEntry> {
    let file_name = path.file_name()?.to_string_lossy().to_string();
    let lower = file_name.to_lowercase();
    let is_json = lower.ends_with(".json");
    let is_xml = lower.ends_with(".musicxml") || lower.ends_with(".xml");
    if !is_json && !is_xml {
        return None;
    }

    let text = fs::read_to_string(path).ok()?;
    let modified_ms = fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    if is_json {
        let v: serde_json::Value = serde_json::from_str(&text).ok()?;
        let measures = v.get("measures")?.as_array()?;
        Some(LibraryEntry {
            file_name: file_name.clone(),
            file_path: path.to_string_lossy().to_string(),
            format: "fnote".to_string(),
            title: v.get("title").and_then(|x| x.as_str()).unwrap_or(&file_name).to_string(),
            subtitle: v.get("subtitle").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            composer: v.get("composer").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            instrument: v.get("instrument").and_then(|x| x.as_str()).unwrap_or("ocarina-12").to_string(),
            instrument_key: v.get("instrumentKey").and_then(|x| x.as_str()).unwrap_or("AC").to_string(),
            tempo: v.get("tempo").and_then(|x| x.as_u64()).unwrap_or(100) as u32,
            measure_count: measures.len(),
            modified_ms,
        })
    } else {
        let title = extract_xml_tag(&text, "work-title")
            .or_else(|| extract_xml_tag(&text, "movement-title"))
            .unwrap_or_else(|| file_name.clone());
        let measure_count = text.matches("<measure ").count();
        Some(LibraryEntry {
            file_name,
            file_path: path.to_string_lossy().to_string(),
            format: "musicxml".to_string(),
            title,
            subtitle: "MusicXML Score".to_string(),
            composer: String::new(),
            instrument: "ocarina-12".to_string(),
            instrument_key: "AC".to_string(),
            tempo: 100,
            measure_count,
            modified_ms,
        })
    }
}

#[tauri::command]
fn list_library_scores(dir: String) -> Result<Vec<LibraryEntry>, String> {
    let pb = PathBuf::from(&dir);
    if !pb.exists() {
        return Ok(Vec::new());
    }
    let mut items = Vec::new();
    let entries = fs::read_dir(&pb).map_err(|e| format!("Failed to read folder: {}", e))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Some(item) = parse_entry(&p) {
                items.push(item);
            }
        }
    }
    items.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));
    Ok(items)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            save_text_file,
            save_binary_file,
            read_text_file,
            get_default_library_dir,
            list_library_scores,
            hd_onnx::hd_get_model_status,
            hd_onnx::hd_download_models,
            hd_onnx::hd_delete_models,
            hd_onnx::hd_cancel_job,
            hd_onnx::hd_run_rmvpe,
            hd_onnx::hd_run_yourmt3,
            app_updater::app_can_self_update,
            app_updater::app_download_and_install_update,
            app_updater::app_cancel_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
