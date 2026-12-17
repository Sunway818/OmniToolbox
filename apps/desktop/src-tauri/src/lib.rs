use std::process::Command;
#[cfg(any(dev, not(windows)))]
use tauri::Manager;

#[cfg(all(windows, any(not(dev), test)))]
mod engine;

struct EngineSession(Option<(String, u16)>);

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
fn get_engine_session(
    window: tauri::WebviewWindow,
    session: tauri::State<'_, EngineSession>,
) -> Option<(String, u16)> {
    if window.label() != "main" {
        return None;
    }
    session.0.clone()
}

#[cfg(any(dev, not(windows)))]
fn launcher_session() -> Option<(String, u16)> {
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
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![open_in_folder, get_engine_session])
        .build(tauri::generate_context!())
        .expect("error while running OmniToolbox desktop application");

    #[cfg(any(dev, not(windows)))]
    {
        app.manage(EngineSession(launcher_session()));
        app.run(|_, _| {});
    }

    #[cfg(all(windows, not(dev)))]
    {
        // Start before the window exists: its first IPC call sees a ready session.
        let mut owner = match engine::start_desktop(&app) {
            Ok(Some(owner)) => Some(owner),
            Ok(None) => return,
            Err(err) => {
                engine::show_error(&format!(
                    "无法启动本地引擎，请检查安装文件和数据目录。\n{err}"
                ));
                return;
            }
        };
        let mut reported = false;
        app.run(move |handle, event| match event {
            tauri::RunEvent::Exit => drop(owner.take()),
            tauri::RunEvent::MainEventsCleared => {
                if !reported && owner.as_mut().is_some_and(engine::Engine::exited) {
                    reported = true;
                    engine::show_error("本地引擎已停止，请重新启动万能工具箱。");
                    handle.exit(1);
                }
            }
            _ => {}
        });
    }
}
