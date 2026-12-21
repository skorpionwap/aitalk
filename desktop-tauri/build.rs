// Comenzile proprii expuse frontendului sunt declarate explicit, ca ACL-ul
// Tauri să le poată restrânge prin capabilities (allow-notify,
// allow-startup-flags) în loc să fie accesibile implicit orice script din
// webview. Restart-ul nucleului NU e comandă IPC (doar meniu nativ).
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["notify", "startup_flags", "quit"]),
        ),
    )
    .expect("failed to run tauri-build");
}
