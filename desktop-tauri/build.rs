// Comenzile proprii expuse frontendului sunt declarate explicit, ca ACL-ul
// Tauri să le poată restrânge prin capabilities (allow-notify,
// allow-startup-flags, …) în loc să fie accesibile implicit orice script din
// webview. «core_restart» e comandă de când meniul stă în bara aplicației.
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["notify", "startup_flags", "quit", "core_restart", "paste"]),
        ),
    )
    .expect("failed to run tauri-build");
}
