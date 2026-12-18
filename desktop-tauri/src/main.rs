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
use std::path::{Path, PathBuf};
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
                // SIGTERM întâi (nucleul își închide curat supervizorii), SIGKILL fallback
                #[cfg(unix)]
                {
                    let _ = Command::new("kill").arg("-TERM").arg(child.id().to_string()).status();
                    for _ in 0..20 {
                        if matches!(child.try_wait(), Ok(Some(_))) { break; }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                }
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

/// Unde e nucleul Python: întâi în resursele împachetate (bundle.resources din
/// tauri.conf.json — .deb/AppImage includ lib/*.py + lib/ui + canal + REGULI.md),
/// apoi lângă executabil / CANAL_ROOT / arborele de dezvoltare.
fn find_server_script(app: Option<&tauri::AppHandle>) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(app) = app {
        if let Ok(resource_dir) = app.path().resource_dir() {
            candidates.push(resource_dir.join("lib/canal_server.py"));
        }
    }
    if let Ok(root) = std::env::var("CANAL_ROOT") {
        candidates.push(PathBuf::from(root).join("lib/canal_server.py"));
    }
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors().take(6) {
            candidates.push(anc.join("lib/canal_server.py"));
        }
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

fn is_packaged(app: Option<&tauri::AppHandle>, script: &Path) -> bool {
    // scriptul din resource_dir = instalare împachetată: datele (SQLite, loguri)
    // merg în app_data_dir, nu lângă resurse (read-only în .deb)
    match app.and_then(|a| a.path().resource_dir().ok()) {
        Some(resource_dir) => script.starts_with(&resource_dir),
        None => false,
    }
}

/// Pornește nucleul dacă nu rulează. Ok(Some) = pornit de noi, Ok(None) = rula
/// deja (nu-l atingem), Err = nu am putut porni (mesaj pentru om, nu tăcere).
fn start_core(app: Option<&tauri::AppHandle>) -> Result<Option<Child>, String> {
    if is_canal_server() {
        return Ok(None);
    }
    let script = find_server_script(app).ok_or_else(|| {
        "nucleul Python (lib/canal_server.py) nu a fost găsit nici în resursele          aplicației, nici lângă executabil, nici în CANAL_ROOT"
            .to_string()
    })?;
    let mut cmd = Command::new("python3");
    cmd.arg(&script).arg("--port").arg("8766");
    cmd.env("PYTHONDONTWRITEBYTECODE", "1");
    if let Some(root) = script.parent().and_then(|p| p.parent()) {
        cmd.current_dir(root);
    }
    if is_packaged(app, &script) {
        if let Some(data_dir) = app.and_then(|a| a.path().app_data_dir().ok()) {
            let canal_data = data_dir.join("data");
            let _ = std::fs::create_dir_all(&canal_data);
            cmd.env("CANAL_DATA", &canal_data);
        }
    }
    let mut spawned = cmd
        .spawn()
        .map_err(|e| format!("nucleul Python nu a pornit ({}): {e}", script.display()))?;
    for _ in 0..30 {
        if is_canal_server() {
            return Ok(Some(spawned));
        }
        if let Ok(Some(status)) = spawned.try_wait() {
            return Err(format!(
                "nucleul Python s-a închis imediat ({status}) — verifică python3 și {}",
                script.display()
            ));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    // nu lăsăm orfan procesul pornit care nu răspunde
    #[cfg(unix)]
    {
        let _ = Command::new("kill").arg("-TERM").arg(spawned.id().to_string()).status();
        std::thread::sleep(Duration::from_millis(300));
    }
    let _ = spawned.kill();
    let _ = spawned.wait();
    Err("nucleul Python a pornit, dar nu răspunde pe 127.0.0.1:8766 după ~4,5s (procesul pornit a fost oprit)".to_string())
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

/// Repornește nucleul. Niciodată no-op tăcut: dacă nucleul rulează dar nu a
/// fost pornit de aplicație, întoarcem eroare vizibilă; dacă nu rulează, îl
/// pornim cu adevărat; dacă pornirea eșuează, eroarea ajunge la interfață.
#[tauri::command]
fn restart_core(
    app: tauri::AppHandle,
    state: tauri::State<'_, ServerGuard>,
) -> Result<CoreStatus, String> {
    if is_canal_server() && !state.ours_alive() {
        return Err(
            "nucleul rulează, dar nu a fost pornit de aplicație — nu-l pot reporni de aici; \
             oprește-l din CLI (`./canal opreste`) sau din panoul web, apoi repornește-l"
                .to_string(),
        );
    }
    state.stop();
    let started = start_core(Some(&app))?;
    if let Ok(mut guard) = state.0.lock() {
        *guard = started;
    }
    let status = core_status(state);
    if !status.responding {
        return Err("nucleul nu răspunde după repornire (127.0.0.1:8766)".to_string());
    }
    Ok(status)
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
            &view("acum", "Acum", "Alt+1")?,
            &view("agenti", "Agenți ACP", "Alt+2")?,
            &view("docs", "Documente", "Alt+3")?,
            &view("tablou", "Tablou & Recenzii", "Alt+4")?,
            &view("brainstorm", "Brainstorming", "Alt+5")?,
            &view("activitate", "Activitate", "Alt+6")?,
            &view("consum", "Consum", "Alt+7")?,
            &view("control", "Setări", "Alt+8")?,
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
    // nucleul se pornește în setup, unde avem AppHandle (resource_dir/app_data_dir)
    let guard = ServerGuard(Mutex::new(None));

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(guard)
        .invoke_handler(tauri::generate_handler![core_status, restart_core, notify])
        .setup(|app| {
            let menu = build_menu(app.handle())?;
            app.set_menu(menu)?;
            match start_core(Some(app.handle())) {
                Ok(child) => {
                    if let Ok(mut guard) = app.state::<ServerGuard>().0.lock() {
                        *guard = child;
                    }
                }
                Err(e) => {
                    eprintln!("Canal Agenți: {e}");
                    let _ = app
                        .notification()
                        .builder()
                        .title("Canal Agenți — nucleul nu a pornit")
                        .body(&e)
                        .show();
                }
            }
            // CANAL_MOCK=1: frontendul pornește pe date mock (dezvoltare/capturi),
            // cu banner vizibil — niciodată prezentat ca date reale. Mock-ul NU
            // persistă: sessionStorage + ?mock=1, iar vechiul localStorage se
            // șterge mereu (altfel o rulare mock rămânea lipită de aplicație).
            if let Some(win) = app.get_webview_window("main") {
                if std::env::var("CANAL_MOCK").as_deref() == Ok("1") {
                    let _ = win.eval(
                        "localStorage.removeItem('canal-mock'); \
                         sessionStorage.setItem('canal-mock','1'); \
                         if (!location.search.includes('mock=1')) location.search = '?mock=1';",
                    );
                } else {
                    let _ = win.eval("localStorage.removeItem('canal-mock');");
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
                match restart_core(app.clone(), state) {
                    Ok(_) => {
                        let _ = app.emit("core-restarted", ());
                    }
                    Err(e) => {
                        // eroare vizibilă, nu no-op tăcut
                        let _ = app.emit("core-restart-error", &e);
                        let _ = app
                            .notification()
                            .builder()
                            .title("Canal Agenți — repornirea nucleului a eșuat")
                            .body(&e)
                            .show();
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("eroare la pornirea aplicației Tauri");
}
