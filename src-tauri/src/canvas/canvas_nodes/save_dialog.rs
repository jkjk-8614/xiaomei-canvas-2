// rfd opens each modal dialog on a new STA thread. An obscured modal still
// disables the canvas. Locate it by owner and title only while save_file awaits.
use std::{sync::mpsc, thread, time::Duration};
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindow, GetWindowRect, GetWindowTextW, IsWindowVisible,
        SetForegroundWindow, SetWindowPos, GW_ENABLEDPOPUP, GW_OWNER, HWND_TOP, SWP_NOACTIVATE,
        SWP_NOSIZE,
    },
};

pub(super) const TITLE: &str = "另存为 · 画布素材";

pub(super) fn watch(owner: usize) -> Option<mpsc::Sender<()>> {
    let (stop, closed) = mpsc::channel();
    thread::Builder::new()
        .name("canvas-save-dialog".into())
        .spawn(move || {
            let owner = owner as HWND;
            let title: Vec<_> = TITLE.encode_utf16().collect();
            for _ in 0..200 {
                if closed.recv_timeout(Duration::from_millis(50))
                    != Err(mpsc::RecvTimeoutError::Timeout)
                {
                    break;
                }
                // Only act once, so dragging the dialog or switching apps stays possible.
                unsafe {
                    let popup = GetWindow(owner, GW_ENABLEDPOPUP);
                    if popup.is_null()
                        || popup == owner
                        || GetWindow(popup, GW_OWNER) != owner
                        || IsWindowVisible(popup) == 0
                    {
                        continue;
                    }
                    let mut text = [0u16; 64];
                    let len = GetWindowTextW(popup, text.as_mut_ptr(), text.len() as i32);
                    if text[..len as usize] != title
                        || closed.try_recv() != Err(mpsc::TryRecvError::Empty)
                    {
                        continue;
                    }
                    let mut parent = RECT::default();
                    let mut rect = RECT::default();
                    let mut monitor = MONITORINFO {
                        cbSize: size_of::<MONITORINFO>() as u32,
                        ..Default::default()
                    };
                    if GetWindowRect(owner, &mut parent) != 0
                        && GetWindowRect(popup, &mut rect) != 0
                        && GetMonitorInfoW(
                            MonitorFromWindow(owner, MONITOR_DEFAULTTONEAREST),
                            &mut monitor,
                        ) != 0
                    {
                        let work = monitor.rcWork;
                        let x = centered(
                            parent.left,
                            parent.right,
                            rect.right - rect.left,
                            work.left,
                            work.right,
                        );
                        let y = centered(
                            parent.top,
                            parent.bottom,
                            rect.bottom - rect.top,
                            work.top,
                            work.bottom,
                        );
                        SetWindowPos(popup, HWND_TOP, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE);
                    }
                    let front = GetForegroundWindow();
                    if front == owner || front.is_null() {
                        SetForegroundWindow(popup);
                    }
                    break;
                }
            }
        })
        .ok()?;
    Some(stop)
}

fn centered(start: i32, end: i32, size: i32, low: i32, high: i32) -> i32 {
    (start + (end - start - size) / 2).clamp(low, low.max(high - size))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_dialog_stays_on_owner_monitor() {
        assert_eq!(centered(100, 1100, 600, 0, 1920), 300);
        assert_eq!(centered(-600, 400, 800, -1920, 0), -800);
        assert_eq!(centered(-200, 300, 400, 40, 1040), 40);
        assert_eq!(centered(0, 800, 1200, 0, 760), 0);
    }
}
