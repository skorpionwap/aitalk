//! Canal Agenți — coaja nativă Tauri.
//!
//! Rust rămâne subțire și corect: pornește/oprește nucleul Python local
//! (lib/canal_server.py pe 127.0.0.1:8766) dacă nu rulează deja, ține
//! fereastra/meniul și livrează notificări de sistem pentru permisiuni și
//! blocaje. Toată logica (reguli, ACP, politici) e în nucleu; frontendul
//! React vorbește cu API-ul local v1 (docs/api-local.md). Frontendul e
//! propriu (src/), nu mai încarcă panoul web.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

/// Procesul nucleului pornit de noi (None dacă nucleul rula deja sau nu a fost găsit).
struct ServerGuard(Mutex<Option<Child>>);

impl ServerGuard {
    fn stop(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
    fn ours_alive(&self) -> bool {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(child) = guard.as_mut() {
                return matches!(child.try_wait(), Ok(None));
            }
        }
        false
    }
}

impl Drop for ServerGuard {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Nucleul răspunde pe :8766 și e al nostru (server_version CanalAgenti)?
fn is_canal_server() -> bool {
    let addr: SocketAddr = "127.0.0.1:8766".parse().unwrap();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    if stream
        .write_all(b"GET /api/v1/sanatate HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
        .is_err()
    {
        return false;
    }
    // citim în buclă până la sfârșitul header-elor: o singură citire putea prinde
    // header-ul fragmentat și dădea fals negativ
    let mut data: Vec<u8> = Vec::new();
    let mut buf = [0u8; 512];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                data.extend_from_slice(&buf[..n]);
                if data.windows(4).any(|w| w == b"\r\n\r\n".as_slice()) || data.len() >= 8192 {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let head = String::from_utf8_lossy(&data);
    head.starts_with("HTTP/1.") && head.contains("CanalAgenti")
}

fn find_server_script() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors().take(6) {
            candidates.push(anc.join("lib/canal_server.py"));
        }
    }
    if let Ok(root) = std::env::var("CANAL_ROOT") {
        candidates.push(PathBuf::from(root).join("lib/canal_server.py"));
    }
    #[cfg(debug_assertions)]
    {
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../lib/canal_server.py"));
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("lib/canal_server.py"));
            candidates.push(cwd.join("../lib/canal_server.py"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn start_core() -> Option<Child> {
    if is_canal_server() {
        return None; // nucleul rula deja — nu-l atingem, nu-l oprim la ieșire
    }
    let script = find_server_script()?;
    let mut cmd = Command::new("python3");
    cmd.arg(&script).arg("--port").arg("8766");
    if let Some(root) = script.parent().and_then(|p| p.parent()) {
        cmd.current_dir(root);
    }
    let spawned = cmd.spawn().ok();
    for _ in 0..30 {
        if is_canal_server() {
            break;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    spawned
}

#[derive(serde::Serialize)]
struct CoreStatus {
    responding: bool,
    started_by_us: bool,
}

/// Starea nucleului, pentru interfață (Doctor / banner).
#[tauri::command]
fn core_status(state: tauri::State<'_, ServerGuard>) -> CoreStatus {
    CoreStatus {
        responding: is_canal_server(),
        started_by_us: state.ours_alive(),
    }
}

/// Repornește nucleul pornit de noi (dacă l-am pornit noi).
#[tauri::command]
fn restart_core(state: tauri::State<'_, ServerGuard>) -> CoreStatus {
    state.stop();
    if let Ok(mut guard) = state.0.lock() {
        *guard = start_core();
    }
    core_status(state)
}

/// Notificare de sistem (permisiuni în așteptare, blocaje) cerută de frontend.
#[tauri::command]
fn notify(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let view = |id: &str, label: &str, accel: &str| {
        MenuItem::with_id(app, format!("view:{id}"), label, true, Some(accel))
    };
    let file = Submenu::with_items(
        app,
        "Canal",
        true,
        &[
            &MenuItem::with_id(app, "core:restart", "Repornește nucleul", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some("Ieși"))?,
        ],
    )?;
    let views = Submenu::with_items(
        app,
        "Ecrane",
        true,
        &[
            &view("agenti", "Agenți și modele", "Alt+1")?,
            &view("canal", "Canal", "Alt+2")?,
            &view("tablou", "Tablou", "Alt+3")?,
            &view("brainstorming", "Brainstorming", "Alt+4")?,
            &view("documente", "Documente", "Alt+5")?,
            &view("memorie", "Memorie", "Alt+6")?,
            &view("consum", "Consum", "Alt+7")?,
            &view("doctor", "Doctor", "Alt+8")?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Editare",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&file, &views, &edit])
}

fn main() {
    let guard = ServerGuard(Mutex::new(start_core()));

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(guard)
        .invoke_handler(tauri::generate_handler![core_status, restart_core, notify])
        .setup(|app| {
            let menu = build_menu(app.handle())?;
            app.set_menu(menu)?;
            // CANAL_MOCK=1: frontendul pornește pe date mock (dezvoltare/capturi),
            // cu banner vizibil — niciodată prezentat ca date reale.
            if std::env::var("CANAL_MOCK").as_deref() == Ok("1") {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.eval("localStorage.setItem('canal-mock','1'); location.reload()");
                }
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if let Some(view) = id.strip_prefix("view:") {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.eval(format!("location.hash = '/{view}'"));
                }
            } else if id == "core:restart" {
                let state = app.state::<ServerGuard>();
                state.stop();
                if let Ok(mut guard) = state.0.lock() {
                    *guard = start_core();
                }
                let _ = app.emit("core-restarted", ());
            }
        })
        .run(tauri::generate_context!())
        .expect("eroare la pornirea aplicației Tauri");
}
