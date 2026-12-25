use crate::commands::AppState;
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};
use tauri::State;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quote {
    id: String,
    task_id: String,
    credits: u64,
    resolution: Option<String>,
    team: Option<String>,
}

#[derive(Default)]
pub struct Approvals(Mutex<VecDeque<(Quote, mpsc::Sender<bool>)>>);

impl Approvals {
    pub fn request(
        &self,
        task_id: &str,
        credits: u64,
        resolution: Option<&str>,
        team: Option<&str>,
        cancelled: impl Fn() -> bool,
    ) -> Result<bool, String> {
        let id = uuid::Uuid::new_v4().to_string();
        let quote = Quote {
            id: id.clone(),
            task_id: task_id.into(),
            credits,
            resolution: resolution.map(str::to_owned),
            team: team.map(str::to_owned),
        };
        let (tx, rx) = mpsc::channel();
        self.0
            .lock()
            .map_err(|_| "无法显示积分报价")?
            .push_back((quote, tx));
        let start = Instant::now();
        let result = loop {
            if cancelled() {
                break Ok(false);
            }
            if start.elapsed() >= Duration::from_secs(300) {
                break Err("积分报价确认超时，未提交生成。请重新获取报价。".into());
            }
            match rx.recv_timeout(Duration::from_millis(300)) {
                Ok(answer) => break Ok(answer),
                Err(mpsc::RecvTimeoutError::Disconnected) => break Ok(false),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        };
        self.0
            .lock()
            .map_err(|_| "积分报价已失效")?
            .retain(|(q, _)| q.id != id);
        result
    }

    fn first(&self) -> Option<Quote> {
        self.0.lock().ok()?.front().map(|(q, _)| q.clone())
    }

    fn answer(&self, id: &str, approved: bool) -> Result<(), String> {
        let mut queue = self.0.lock().map_err(|_| "积分报价不可用")?;
        if !queue.front().is_some_and(|(quote, _)| quote.id == id) {
            return Err("这份报价已失效，请查看最新任务状态。".into());
        }
        let (_, sender) = queue.pop_front().unwrap();
        sender.send(approved).map_err(|_| "任务已结束".into())
    }
}

#[tauri::command]
pub fn dreamina_pending_quote(state: State<'_, AppState>) -> Option<Quote> {
    state.0.dreamina_approvals.first()
}

#[tauri::command]
pub fn answer_dreamina_quote(
    state: State<'_, AppState>,
    id: String,
    approved: bool,
) -> Result<(), String> {
    state.0.dreamina_approvals.answer(&id, approved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decisions_are_scoped_to_one_attempt() {
        let queue = Approvals::default();
        assert!(!queue.request("cancelled", 4, None, None, || true).unwrap());
        assert!(queue.first().is_none());
        std::thread::scope(|scope| {
            for approved in [false, true] {
                let worker = scope.spawn(|| queue.request("task", 4, Some("1.5K"), None, || false));
                let quote = (0..200)
                    .find_map(|_| {
                        std::thread::sleep(Duration::from_millis(5));
                        queue.first()
                    })
                    .unwrap();
                assert!(queue.answer("wrong", true).is_err());
                queue.answer(&quote.id, approved).unwrap();
                assert!(queue.answer(&quote.id, true).is_err());
                assert_eq!(worker.join().unwrap().unwrap(), approved);
            }
        });
    }
}
