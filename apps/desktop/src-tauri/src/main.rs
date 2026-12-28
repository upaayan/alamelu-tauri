// Without this Windows opens a console window with the app, and closing it ends the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    alamelu_pi_tauri_lib::run()
}
