// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// The shell only hosts the game's static frontend in a WebView; all game
// logic lives in the embedded web build. No Tauri IPC, no plugins.
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
