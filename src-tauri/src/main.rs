// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    {
        use windows_sys::{Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID, w};

        // Match the installed shortcuts before WebView2 creates its windows.
        unsafe { SetCurrentProcessExplicitAppUserModelID(w!("com.xiaomei.canvas")) };
    }

    app_lib::run();
}
