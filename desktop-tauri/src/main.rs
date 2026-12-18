#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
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

fn is_canal_server() -> bool {
    let addr: SocketAddr = "127.0.0.1:8766".parse().unwrap();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    if stream
        .write_all(b"GET /api/sessions HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
        .is_err()
    {
        return false;
    }
    // citim în buclă până la sfârșitul header-elor: o singură citire de 512 octeți putea prinde
    // header-ul fragmentat (CanalAgenti dincolo de prima bucată) și dădea fals negativ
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
        for anc in exe.ancestors().take(5) {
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

fn main() {
    let child = if !is_canal_server() {
        if let Some(script) = find_server_script() {
            let mut cmd = Command::new("python3");
            cmd.arg(&script).arg("--port").arg("8766");
            if let Some(root) = script.parent().and_then(|p| p.parent()) {
                cmd.current_dir(root);
            }
            let spawned = cmd.spawn().ok();
            for _ in 0..20 {
                if is_canal_server() {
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
                if is_canal_server() {
                    let _ = win.navigate("http://127.0.0.1:8766/".parse().unwrap());
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("eroare la pornirea aplicației Tauri");
}
