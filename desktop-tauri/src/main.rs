//! Canal Agenți — coaja nativă Tauri.
//!
//! Rust rămâne subțire și corect: pornește/oprește nucleul Python local
//! (lib/canal_server.py pe 127.0.0.1:8766) dacă nu rulează deja, ține
//! fereastra/meniul și livrează notificări de sistem pentru permisiuni și
//! blocaje. Toată logica (reguli, ACP, politici) e în nucleu; frontendul
//! React vorbește cu API-ul local v1 (docs/api-local.md). Frontendul e
//! propriu (src/), nu mai încarcă panoul web.
//!
//! IPC (review 181f5092, pct. 10): `withGlobalTauri` e oprit; frontendul
//! folosește `@tauri-apps/api` (invoke/listen), iar capabilities sunt minime
//! (listen/unlisten + cele două comenzi proprii declarate în build.rs).
//! Riscul rezidual: orice script care ar ajunge să ruleze în webview poate
//! chema aceleași două comenzi prin internals — CSP-ul (script-src 'self')
//! și randarea markdown escapată sunt poarta reală, nu absența globalului.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

/// Portul nucleului local — contract FIX, nu configurabil din mediu.
/// `CANAL_PORT` a fost scos din Rust (review 181f5092, pct. 22): frontendul
/// și CSP-ul din tauri.conf.json sunt statice pe același port, deci variabila
/// setată rupea UI-ul în tăcere. Sursa de adevăr pe partea desktop e aici +
/// oglinda ei din `src/api/port.ts` + `connect-src` din tauri.conf.json;
/// schimbarea portului cere modificarea coordonată a celor trei (plus
/// implicitul din Python/CLI/extensie, în afara desktop-ului).
const CORE_PORT: u16 = 8766;

/// Semnal extern de închidere (SIGTERM/SIGINT/SIGHUP) — handlerul doar ridică
/// steagul (async-signal-safe); un fir paznic cere ieșirea curată prin Tauri,
/// ca oprirea nucleului să treacă prin același drum ca închiderea ferestrei.
#[cfg(unix)]
static SIGNAL_EXIT: AtomicBool = AtomicBool::new(false);

#[cfg(unix)]
extern "C" fn on_exit_signal(_sig: i32) {
    SIGNAL_EXIT.store(true, Ordering::SeqCst);
}

#[cfg(unix)]
fn install_signal_handlers() {
    extern "C" {
        fn signal(signum: i32, handler: extern "C" fn(i32)) -> usize;
    }
    // SIGTERM=15, SIGINT=2, SIGHUP=1 (Linux). Fără handler, un SIGTERM extern
    // către Tauri lăsa nucleul (și descendenții ACP) orfani.
    unsafe {
        signal(15, on_exit_signal);
        signal(2, on_exit_signal);
        signal(1, on_exit_signal);
    }
}

/// Trimite un semnal întregului grup de procese al nucleului (pgid = pid-ul
/// liderului, pornit cu process_group(0)). Descendenții ACP moștenesc grupul
/// (dacă nu-și fac singuri setsid), deci nu rămân orfani nici dacă Python-ul
/// moare cu SIGKILL înainte să-și închidă supervizorii.
#[cfg(unix)]
fn kill_group(pid: u32, sig: &str) {
    let _ = Command::new("kill")
        .arg(sig)
        .arg("--")
        .arg(format!("-{pid}"))
        .stderr(std::process::Stdio::null())
        .status();
}

/// Oprește un copil pornit de noi: SIGTERM pe grup (nucleul își închide
/// curat supervizorii), așteptare scurtă, SIGKILL pe grup pentru ce a rămas.
fn stop_child(child: &mut Child) {
    #[cfg(unix)]
    {
        kill_group(child.id(), "-TERM");
        for _ in 0..20 {
            if matches!(child.try_wait(), Ok(Some(_))) {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        // chiar dacă liderul a ieșit, descendenții pot ignora SIGTERM
        kill_group(child.id(), "-KILL");
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Procesul nucleului pornit de noi (None dacă nucleul rula deja sau nu a fost găsit).
struct ServerGuard {
    child: Mutex<Option<Child>>,
    restart_lock: Mutex<()>,
    /// Aplicația se închide: restart-ul nu mai are voie să pornească nucleul
    /// (cursa restart-vs-Exit lăsa un nucleu orfan după ieșire).
    exiting: AtomicBool,
}

impl ServerGuard {
    fn new() -> Self {
        Self {
            child: Mutex::new(None),
            restart_lock: Mutex::new(()),
            exiting: AtomicBool::new(false),
        }
    }
    fn is_exiting(&self) -> bool {
        self.exiting.load(Ordering::SeqCst)
    }
    fn stop(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                stop_child(&mut child);
            }
        }
    }
    /// Închidere definitivă: ridică steagul ÎNAINTE de oprire și așteaptă un
    /// restart aflat în zbor (restart_lock), ca procesul să nu iasă în timp ce
    /// firul de restart tocmai a spawn-at un nucleu nou. Restart-ul verifică
    /// steagul după ce ia lock-ul și sub lock-ul copilului la stocare.
    fn begin_exit(&self) {
        self.exiting.store(true, Ordering::SeqCst);
        let _restart_guard = self.restart_lock.lock();
        self.stop();
    }
    fn ours_alive(&self) -> bool {
        if let Ok(mut guard) = self.child.lock() {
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

/// La închiderea aplicației: cere nucleului să oprească agenții ACP liberi (au grup
/// de procese propriu, deci oprirea nucleului nu-i atinge). Cei ocupați rămân porniți.
/// Întoarce `true` dacă a rămas vreunul. Se cheamă doar pentru un nucleu pornit de noi.
fn stop_free_agents() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], CORE_PORT).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return false;
    };
    // nucleul așteaptă până la 20 s ca agenții să moară
    let _ = stream.set_read_timeout(Some(Duration::from_secs(25)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let body = r#"{"de":"owner","doar_libere":true}"#;
    let req = format!(
        "POST /api/v1/opreste HTTP/1.0\r\nHost: 127.0.0.1:{CORE_PORT}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut answer = String::new();
    let _ = stream.read_to_string(&mut answer);
    agents_left(&answer)
}

/// Răspunsul la oprire spune că au rămas agenți porniți?
fn agents_left(answer: &str) -> bool {
    answer.contains("\"agenti_ramasi\": [\"")
}

/// Nucleul răspunde pe CORE_PORT și e al nostru (server_version CanalAgenti)?
fn is_canal_server() -> bool {
    let port = CORE_PORT;
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    let req = format!("GET /api/v1/sanatate HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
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
/// tauri.conf.json — .deb/AppImage includ lib/*.py + canal + REGULI.md),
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
        Some(resource_dir) => match (std::fs::canonicalize(script), std::fs::canonicalize(&resource_dir)) {
            (Ok(s), Ok(r)) => s.starts_with(&r),
            _ => script.starts_with(&resource_dir),
        },
        None => false,
    }
}

/// Pornește nucleul dacă nu rulează. Ok(Some) = pornit de noi, Ok(None) = rula
/// deja (nu-l atingem), Err = nu am putut porni (mesaj pentru om, nu tăcere).
fn start_core(app: Option<&tauri::AppHandle>) -> Result<Option<Child>, String> {
    if is_canal_server() {
        return Ok(None);
    }
    let port = CORE_PORT;
    let script = find_server_script(app).ok_or_else(|| {
        "nucleul Python (lib/canal_server.py) nu a fost găsit nici în resursele aplicației, nici lângă executabil, nici în CANAL_ROOT"
            .to_string()
    })?;
    let mut cmd = Command::new("python3");
    cmd.arg(&script).arg("--port").arg(port.to_string());
    cmd.env("PYTHONDONTWRITEBYTECODE", "1");
    // fixăm și mediul copilului: un CANAL_PORT moștenit din shell nu are voie
    // să mute nucleul de pe portul pe care îl știe frontendul/CSP-ul
    cmd.env("CANAL_PORT", port.to_string());
    #[cfg(unix)]
    {
        // grup de procese propriu: oprirea omoară grupul întreg (nucleu +
        // descendenți ACP), nu doar liderul Python
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    if let Some(root) = script.parent().and_then(|p| p.parent()) {
        cmd.current_dir(root);
    }
    if is_packaged(app, &script) {
        if let Some(data_dir) = app.and_then(|a| a.path().app_data_dir().ok()) {
            let canal_data = data_dir.join("data");
            std::fs::create_dir_all(&canal_data).map_err(|e| {
                format!("nu pot crea folderul de date al aplicației ({}): {e}", canal_data.display())
            })?;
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
    // nu lăsăm orfan procesul pornit care nu răspunde (nici descendenții lui)
    stop_child(&mut spawned);
    Err(format!("nucleul Python a pornit, dar nu răspunde pe 127.0.0.1:{port} după ~4,5s (procesul pornit a fost oprit)"))
}

/// Repornește nucleul (doar din meniul nativ — frontendul nu are comandă IPC
/// de restart/stare; suprafața IPC rămâne notify + startup_flags).
/// Gardă restart-vs-Exit: steagul de închidere se verifică după luarea
/// restart_lock-ului, după oprire și sub lock-ul copilului la stocare, ca un
/// restart aflat în zbor la închidere să nu lase un nucleu orfan.
fn restart_core_sync(app: &tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<ServerGuard>();
    let _restart_guard = state
        .restart_lock
        .lock()
        .map_err(|_| "eroare internă lock".to_string())?;
    if state.is_exiting() {
        return Err("aplicația se închide — nucleul nu se repornește".to_string());
    }
    if is_canal_server() && !state.ours_alive() {
        return Err("nucleul rulează, dar nu a fost pornit de aplicație — nu-l pot reporni de aici; \
             oprește-l din CLI (`./canal opreste`) apoi repornește-l"
            .to_string());
    }
    state.stop();
    if state.is_exiting() {
        return Err("aplicația se închide — nucleul nu se repornește".to_string());
    }
    let mut started = start_core(Some(app))?;
    // begin_exit ridică steagul apoi așteaptă restart_lock-ul (ținut de noi
    // tot restart-ul): ori steagul e deja sus și oprim copilul aici, ori
    // stocăm și begin_exit îl oprește imediat după ce eliberăm lock-ul
    let stored = match state.child.lock() {
        Ok(mut guard) => {
            if state.is_exiting() {
                false
            } else {
                *guard = started.take();
                true
            }
        }
        Err(_) => false,
    };
    if !stored {
        if let Some(mut child) = started.take() {
            stop_child(&mut child);
        }
        return Err("aplicația se închide — nucleul pornit a fost oprit".to_string());
    }
    if !is_canal_server() {
        return Err(format!("nucleul nu răspunde după repornire (127.0.0.1:{CORE_PORT})"));
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct StartupFlags {
    /// CANAL_MOCK=1 la pornirea nativă (dezvoltare/capturi): frontendul
    /// pornește pe date mock cu banner vizibil. Înlocuiește vechiul
    /// evaluarea de JS din Rust care scria sessionStorage (review pct. 25).
    mock: bool,
}

#[tauri::command]
fn startup_flags() -> StartupFlags {
    StartupFlags {
        mock: std::env::var("CANAL_MOCK").as_deref() == Ok("1"),
    }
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
            &view("lucru", "Acum & Echipa", "Alt+1")?,
            &view("tablou", "Sarcini & Recenzii", "Alt+2")?,
            &view("documente", "Documente", "Alt+3")?,
            &view("brainstorm", "Brainstorming", "Alt+4")?,
            &view("activitate", "Activitate", "Alt+5")?,
            &view("consum", "Bugete & context", "Alt+6")?,
            &view("control", "Setări", "Alt+7")?,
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
    // semnale externe (SIGTERM/SIGINT/SIGHUP) → ieșire curată prin Tauri,
    // nu moarte instantanee cu nucleul orfan
    #[cfg(unix)]
    install_signal_handlers();
    // nucleul se pornește în setup, unde avem AppHandle (resource_dir/app_data_dir)
    let guard = ServerGuard::new();

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(guard)
        .invoke_handler(tauri::generate_handler![notify, startup_flags])
        .setup(|app| {
            let menu = build_menu(app.handle())?;
            app.set_menu(menu)?;
            match start_core(Some(app.handle())) {
                Ok(child) => {
                    let sg = app.state::<ServerGuard>();
                    // punct-și-virgulă explicit: temporarul din
                    // `if let ... = lock()` trăia peste `sg` (E0597)
                    if let Ok(mut guard) = sg.child.lock() {
                        *guard = child;
                    };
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
            // CANAL_MOCK=1 ajunge la frontend prin comanda startup_flags
            // (invoke), fără evaluare de JS din Rust; mock-ul nu persistă.
            #[cfg(unix)]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    if SIGNAL_EXIT.load(Ordering::SeqCst) {
                        handle.exit(0);
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                });
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if let Some(view) = id.strip_prefix("view:") {
                let _ = app.emit("navigate", view.to_string());
            } else if id == "core:restart" {
                let app_h = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    match restart_core_sync(&app_h) {
                        Ok(()) => {
                            let _ = app_h.emit("core-restarted", ());
                        }
                        Err(e) => {
                            // eroare vizibilă, nu no-op tăcut
                            let _ = app_h.emit("core-restart-error", &e);
                            let _ = app_h
                                .notification()
                                .builder()
                                .title("Canal Agenți — repornirea nucleului a eșuat")
                                .body(&e)
                                .show();
                        }
                    }
                });
            }
        })
        .build(tauri::generate_context!())
        .expect("eroare la construirea aplicației Tauri")
        .run(|app, event| {
            // ExitRequested (închidere fereastră/meniu Ieși/exit programatic,
            // inclusiv din paznicul de semnale) și Exit: oprirea nucleului e
            // idempotentă, iar begin_exit blochează restart-urile ulterioare
            match event {
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                    let state = app.state::<ServerGuard>();
                    // o singură dată: după begin_exit nucleul nostru nu mai e viu.
                    // Stă aici, nu în begin_exit, ca testele să nu atingă nucleul real.
                    if state.ours_alive() && stop_free_agents() {
                        let _ = app
                            .notification()
                            .builder()
                            .title("Canal Agenți — au rămas agenți porniți")
                            .body("Unii agenți încă lucrau și nu au fost opriți. Îi vezi la următoarea deschidere.")
                            .show();
                    }
                    state.begin_exit();
                }
                _ => {}
            }
        });
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::process::CommandExt;

    /// Lider cu descendent în același grup (ca nucleul Python cu supervizori
    /// ACP): stop_child trebuie să omoare grupul întreg, nu doar liderul.
    #[test]
    fn stop_child_omoara_grupul_intreg() {
        let mut cmd = Command::new("sh");
        cmd.arg("-c")
            .arg("sleep 30 & echo $!; wait")
            .stdout(std::process::Stdio::piped())
            .process_group(0);
        let mut child = cmd.spawn().expect("spawn sh");
        let mut out = String::new();
        let mut stdout = child.stdout.take().expect("stdout");
        // citește pid-ul descendentului (prima linie)
        let mut buf = [0u8; 64];
        let n = stdout.read(&mut buf).expect("read pid");
        out.push_str(&String::from_utf8_lossy(&buf[..n]));
        let descendant: u32 = out.trim().lines().next().unwrap().parse().expect("pid");
        assert!(Path::new(&format!("/proc/{descendant}")).exists());

        stop_child(&mut child);

        // descendentul moare cu grupul (poll scurt: reap-ul e al init-ului)
        for _ in 0..30 {
            if !Path::new(&format!("/proc/{descendant}")).exists() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        panic!("descendentul {descendant} a rămas orfan după stop_child");
    }

    #[test]
    fn agents_left_citeste_raspunsul_nucleului() {
        assert!(agents_left(r#"{"ok": true, "agenti_ramasi": ["s/a"]}"#));
        assert!(!agents_left(r#"{"ok": true, "agenti_ramasi": []}"#));
        assert!(!agents_left(""));
    }

    #[test]
    fn begin_exit_ridica_steagul_si_opreste_copilul() {
        let guard = ServerGuard::new();
        assert!(!guard.is_exiting());
        let mut cmd = Command::new("sleep");
        cmd.arg("30").process_group(0);
        let child = cmd.spawn().expect("spawn sleep");
        let pid = child.id();
        *guard.child.lock().unwrap() = Some(child);
        guard.begin_exit();
        assert!(guard.is_exiting());
        assert!(!Path::new(&format!("/proc/{pid}")).exists());
        // idempotent: a doua chemare (Exit după ExitRequested) nu crapă
        guard.begin_exit();
    }
}
