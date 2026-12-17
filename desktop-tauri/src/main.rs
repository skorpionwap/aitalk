#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;

struct ServerGuard(Mutex<Option<Child>>);

impl Drop for ServerGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn port_open() -> bool {
    let addr: SocketAddr = "127.0.0.1:8766".parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn find_server_script() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("lib/canal_server.py"));
        candidates.push(cwd.join("../lib/canal_server.py"));
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../lib/canal_server.py"));
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors().take(5) {
            candidates.push(anc.join("lib/canal_server.py"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn main() {
    let child = if !port_open() {
        if let Some(script) = find_server_script() {
            let spawned = Command::new("python3")
                .arg(&script)
                .arg("--port")
                .arg("8766")
                .spawn()
                .ok();
            for _ in 0..20 {
                if port_open() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            spawned
        } else {
            None
        }
    } else {
        None
    };

    let guard = ServerGuard(Mutex::new(child));

    tauri::Builder::default()
        .manage(guard)
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                if port_open() {
                    let _ = win.navigate("http://127.0.0.1:8766/".parse().unwrap());
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("eroare la pornirea aplicației Tauri");
}
