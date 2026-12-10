use std::process::Command;

#[tauri::command]
fn open_in_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .args(["/select,", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        let parent = std::path::Path::new(&path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or(path);
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn get_engine_session() -> Option<(String, u16)> {
    let token = std::env::var("OMNI_SESSION_TOKEN").ok()?;
    let port = match std::env::var("OMNI_PORT") {
        Ok(value) => value.parse::<u16>().ok()?,
        Err(_) => 18765,
    };
    if token.trim().is_empty() || port == 0 {
        return None;
    }
    Some((token.trim().to_string(), port))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![open_in_folder, get_engine_session])
        .run(tauri::generate_context!())
        .expect("error while running OmniToolbox desktop application");
}
