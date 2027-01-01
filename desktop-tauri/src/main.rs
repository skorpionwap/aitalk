//! AITalk — coaja nativă Tauri.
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
//! (listen/unlisten + comenzile proprii declarate în build.rs).
//! Riscul rezidual: orice script care ar ajunge să ruleze în webview poate
//! chema aceleași două comenzi prin internals — CSP-ul (script-src 'self')
//! și randarea markdown escapată sunt poarta reală, nu absența globalului.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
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
    /// Închidere în care portalul RĂMÂNE pornit (opțiunea «Portal la boot» din Setări):
    /// copilul nu e oprit, doar lăsat în urmă (nu îl ucide nimeni la ieșire).
    fn detach(&self) {
        self.exiting.store(true, Ordering::SeqCst);
        let _restart_guard = self.restart_lock.lock();
        if let Ok(mut guard) = self.child.lock() {
            let _ = guard.take(); // Child nu omoară procesul la drop
        }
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

/// Fiecare aplicație deschisă ține un lacăt partajat: la închidere, cine nu poate lua lacătul exclusiv
/// știe că mai e o fereastră AITalk deschisă și nu-i oprește agenții.
#[cfg(unix)]
mod ferestre {
    use std::fs::{File, OpenOptions};
    use std::os::unix::io::AsRawFd;
    use std::path::{Path, PathBuf};

    extern "C" {
        fn flock(fd: i32, operation: i32) -> i32;
    }
    const LOCK_SH: i32 = 1;
    const LOCK_EX: i32 = 2;
    const LOCK_NB: i32 = 4;
    const LOCK_UN: i32 = 8;

    pub fn inscrie(cale: &Path) -> Option<File> {
        let f = OpenOptions::new().create(true).truncate(false).write(true).open(cale).ok()?;
        (unsafe { flock(f.as_raw_fd(), LOCK_SH | LOCK_NB) } == 0).then_some(f)
    }

    /// Își retrage lacătul și spune dacă era ultima. Închiderile se serializează prin «poartă»: două
    /// ferestre închise în aceeași clipă nu se mai văd una pe alta. Poarta se ține până se termină oprirea.
    pub fn pleaca(f: &File, cale: &Path) -> (bool, Option<File>) {
        let poarta = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(PathBuf::from(format!("{}.inchidere", cale.display())))
            .ok()
            .filter(|p| unsafe { flock(p.as_raw_fd(), LOCK_EX) } == 0);
        unsafe { flock(f.as_raw_fd(), LOCK_UN) };
        let ultima = unsafe { flock(f.as_raw_fd(), LOCK_EX | LOCK_NB) } == 0;
        // lăsat liber: o aplicație pornită cât ne închidem trebuie să se poată înscrie
        unsafe { flock(f.as_raw_fd(), LOCK_UN) };
        (ultima, poarta)
    }

    pub fn cale_lacat() -> std::path::PathBuf {
        let dir = std::env::var_os("XDG_RUNTIME_DIR").or_else(|| std::env::var_os("HOME"));
        dir.map(std::path::PathBuf::from)
            .unwrap_or_else(std::env::temp_dir)
            .join(".aitalk-ferestre.lock")
    }
}

/// La închiderea aplicației se oprește tot portalul: agenții ACP (și cei ocupați),
/// apoi serverul, chiar dacă l-a pornit altcineva (`./canal start`).
fn stop_portal() {
    let addr: SocketAddr = ([127, 0, 0, 1], CORE_PORT).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return;
    };
    // nucleul așteaptă până la 20 s ca agenții să moară
    let _ = stream.set_read_timeout(Some(Duration::from_secs(25)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let body = r#"{"de":"owner","forteaza":true}"#;
    let req = format!(
        "POST /api/v1/opreste HTTP/1.0\r\nHost: 127.0.0.1:{CORE_PORT}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return;
    }
    let mut answer = String::new();
    let _ = stream.read_to_string(&mut answer);
}

/// Owner-ul a activat «Portal la boot»: atunci închiderea aplicației lasă portalul pornit
/// (accesul de la distanță merge și cu aplicația închisă). La orice eroare: fals, adică
/// comportamentul vechi (oprește portalul).
fn portal_permanent() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], CORE_PORT).into();
    for incercare in 0..2 {
        if incercare > 0 {
            std::thread::sleep(Duration::from_millis(100));
        }
        let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
            continue;
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let req = format!(
            "GET /api/v1/acces-distanta?scurt=1 HTTP/1.0\r\nHost: 127.0.0.1:{CORE_PORT}\r\n\r\n"
        );
        if stream.write_all(req.as_bytes()).is_err() {
            continue;
        }
        let mut answer = String::new();
        if stream.read_to_string(&mut answer).is_ok() && answer.starts_with("HTTP/1.") {
            return answer_says_permanent(&answer);
        }
    }
    false
}

fn answer_says_permanent(answer: &str) -> bool {
    let compact: String = answer.chars().filter(|c| !c.is_whitespace()).collect();
    compact.starts_with("HTTP/1.") && compact.contains("\"portal_permanent\":true")
}

/// Redirecționează stdout/stderr ale portalului către `portal.log` (cu rotație la 5 MB).
fn attach_portal_log(cmd: &mut Command, canal_data: &Path) {
    let log_path = canal_data.join("portal.log");
    rotate_log(&log_path, 5 * 1024 * 1024);
    if let Ok(log) = std::fs::OpenOptions::new().create(true).append(true).open(&log_path) {
        if let Ok(log2) = log.try_clone() {
            cmd.stdout(Stdio::from(log)).stderr(Stdio::from(log2));
        }
    }
}

/// Jurnalul portalului nu crește la nesfârșit: peste [max] octeți, cel vechi devine `.1` (unul singur).
fn rotate_log(path: &Path, max: u64) {
    if std::fs::metadata(path).map(|m| m.len() > max).unwrap_or(false) {
        let mut vechi = path.as_os_str().to_owned();
        vechi.push(".1");
        let _ = std::fs::rename(path, PathBuf::from(vechi));
    }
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
    cmd.stdin(Stdio::null());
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
        // din arborele de dezvoltare, interfața construită e în desktop-tauri/dist (în pachet: web/, găsit singur)
        let dist = root.join("desktop-tauri/dist");
        if !is_packaged(app, &script) && dist.join("index.html").is_file() {
            cmd.env("CANAL_WEB", &dist);
        }
    }
    if is_packaged(app, &script) {
        // aplicația instalată conectează singură clienții (hook-uri, MCP, skiluri, comanda `canal`);
        // din arborele de dezvoltare sau din teste nu scrie nimic în $HOME
        cmd.env("AITALK_CONECTARE_AUTO", "1");
        if let Some(data_dir) = app.and_then(|a| a.path().app_data_dir().ok()) {
            let canal_data = data_dir.join("data");
            std::fs::create_dir_all(&canal_data).map_err(|e| {
                format!("nu pot crea folderul de date al aplicației ({}): {e}", canal_data.display())
            })?;
            cmd.env("CANAL_DATA", &canal_data);
            attach_portal_log(&mut cmd, &canal_data);
        }
    } else if let Some(dev_data) = std::env::var_os("CANAL_DATA").map(PathBuf::from)
        .or_else(|| app.and_then(|a| a.path().app_data_dir().ok()).map(|d| d.join("data")))
    {
        // și din dev, portalul poate rămâne pornit după închiderea aplicației: jurnal în fișier (cu rotație)
        if std::fs::create_dir_all(&dev_data).is_ok() {
            attach_portal_log(&mut cmd, &dev_data);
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

/// Închide aplicația după «Oprește portalul».
#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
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
            &view("lucru", "Acum", "Alt+1")?,
            &view("tablou", "Sarcini", "Alt+2")?,
            &view("git", "Modificări", "Alt+3")?,
            &view("documente", "Documente", "Alt+4")?,
            &view("brainstorm", "Idei", "Alt+5")?,
            &view("echipa", "Echipa", "Alt+6")?,
            &view("activitate", "Istoric", "Alt+7")?,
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
    // semnale externe (SIGTERM/SIGINT/SIGHUP) → ieșire curată prin Tauri,
    // nu moarte instantanee cu nucleul orfan
    #[cfg(unix)]
    install_signal_handlers();
    // nucleul se pornește în setup, unde avem AppHandle (resource_dir/app_data_dir)
    let guard = ServerGuard::new();
    #[cfg(unix)]
    let lacat = ferestre::cale_lacat();
    #[cfg(unix)]
    let fereastra = ferestre::inscrie(&lacat);
    #[cfg(unix)]
    if fereastra.is_none() {
        eprintln!("AITalk: nu pot ține lacătul {} — închiderea unei ferestre va opri agenții", lacat.display());
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(guard)
        .invoke_handler(tauri::generate_handler![notify, startup_flags, quit])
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
                    eprintln!("AITalk: {e}");
                    let _ = app
                        .notification()
                        .builder()
                        .title("AITalk — nucleul nu a pornit")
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
                                .title("AITalk — repornirea nucleului a eșuat")
                                .body(&e)
                                .show();
                        }
                    }
                });
            }
        })
        .build(tauri::generate_context!())
        .expect("eroare la construirea aplicației Tauri")
        .run(move |app, event| {
            #[cfg(unix)]
            let pleaca = || match fereastra.as_ref() {
                Some(f) => {
                    let (ultima, poarta) = ferestre::pleaca(f, &lacat);
                    (!ultima, poarta)
                }
                None => (false, None),
            };
            #[cfg(not(unix))]
            let pleaca = || (false, None::<std::fs::File>);
            // ExitRequested (închidere fereastră/meniu Ieși/exit programatic,
            // inclusiv din paznicul de semnale) și Exit: oprirea nucleului e
            // idempotentă, iar begin_exit blochează restart-urile ulterioare
            match event {
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                    let state = app.state::<ServerGuard>();
                    // o singură dată (ExitRequested e urmat de Exit). Stă aici, nu în
                    // begin_exit, ca testele să nu atingă nucleul real.
                    if !state.is_exiting() && is_canal_server() {
                        let (alta_fereastra, _poarta) = pleaca();
                        if portal_permanent() || alta_fereastra {
                            state.detach();
                        } else {
                            stop_portal();
                        }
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

    #[test]
    fn doar_ultima_fereastra_opreste_portalul() {
        let cale = std::env::temp_dir().join(format!("aitalk-test-{}.lock", std::process::id()));
        let prima = ferestre::inscrie(&cale).expect("lacăt");
        let a_doua = ferestre::inscrie(&cale).expect("al doilea lacăt");
        assert!(!ferestre::pleaca(&a_doua, &cale).0);
        // a doua și-a retras lacătul deși procesul încă trăiește: prima e acum ultima
        assert!(ferestre::pleaca(&prima, &cale).0);
        let _ = std::fs::remove_file(format!("{}.inchidere", cale.display()));
        let _ = std::fs::remove_file(cale);
    }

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
    fn raspunsul_portal_permanent_se_recunoaste() {
        assert!(answer_says_permanent("HTTP/1.0 200 OK\r\n\r\n{\"portal_permanent\": true}"));
        assert!(answer_says_permanent("HTTP/1.0 200 OK\r\n\r\n{\"portal_permanent\":true}"));
        assert!(!answer_says_permanent("HTTP/1.0 200 OK\r\n\r\n{\"portal_permanent\": false}"));
        assert!(!answer_says_permanent("HTTP/1.0 403 Forbidden\r\n\r\n{\"error\": \"portal_permanent true\"}"));
        assert!(!answer_says_permanent(""));
    }

    #[test]
    fn jurnalul_mare_se_roteste_si_cel_mic_ramane() {
        let dir = std::env::temp_dir().join(format!("aitalk-log-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let log = dir.join("portal.log");
        std::fs::write(&log, vec![b'x'; 100]).unwrap();
        rotate_log(&log, 1000);
        assert!(log.exists(), "sub prag rămâne");
        rotate_log(&log, 50);
        assert!(!log.exists() && dir.join("portal.log.1").exists(), "peste prag se rotește");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn detach_nu_omoara_copilul() {
        let mut cmd = Command::new("sleep");
        cmd.arg("30");
        let child = cmd.spawn().expect("spawn sleep");
        let pid = child.id();
        let guard = ServerGuard::new();
        *guard.child.lock().unwrap() = Some(child);
        guard.detach();
        assert!(guard.is_exiting());
        assert!(Path::new(&format!("/proc/{pid}")).exists(), "copilul trebuie să rămână viu");
        drop(guard); // drop-ul nu are voie să-l omoare
        assert!(Path::new(&format!("/proc/{pid}")).exists());
        let _ = Command::new("kill").arg(pid.to_string()).status(); // curățenia testului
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
