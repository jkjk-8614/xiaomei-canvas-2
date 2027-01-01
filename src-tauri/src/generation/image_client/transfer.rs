use std::cell::RefCell;
use std::time::Instant;

use reqwest::blocking::{Client, RequestBuilder, Response};

// Each queue worker runs one synchronous job at a time. Keep measurements
// local to that worker, including fallback requests, without logging payloads.
thread_local! {
    static ACTIVE: RefCell<Option<Trace>> = const { RefCell::new(None) };
}

struct Trace {
    last: Instant,
    lines: Vec<String>,
}

pub(crate) struct Recording;

impl Recording {
    pub(crate) fn start() -> Self {
        ACTIVE.set(Some(Trace {
            last: Instant::now(),
            lines: Vec::new(),
        }));
        Self
    }

    pub(crate) fn finish(self) -> Option<String> {
        ACTIVE.take().map(|trace| trace.lines.join("\n"))
    }
}

impl Drop for Recording {
    fn drop(&mut self) {
        ACTIVE.set(None);
    }
}

pub(super) fn append_slot(slot: usize, details: Option<String>) {
    ACTIVE.with_borrow_mut(|trace| {
        if let (Some(trace), Some(details)) = (trace, details) {
            trace.lines.push(format!("第 {} 张\n{details}", slot + 1));
            trace.last = Instant::now();
        }
    });
}

pub(crate) fn mark(stage: &'static str, bytes: Option<usize>) {
    ACTIVE.with_borrow_mut(|slot| {
        if let Some(trace) = slot {
            let now = Instant::now();
            let ms = now.duration_since(trace.last).as_millis();
            trace.last = now;
            let size = bytes
                .map(|n| format!(" · {:.2} MiB", n as f64 / 1048576.0))
                .unwrap_or_default();
            trace.lines.push(format!("{stage}  {ms} ms{size}"));
        }
    });
}

pub(super) fn send(
    client: &Client,
    builder: RequestBuilder,
    stage: &'static str,
) -> Result<Response, reqwest::Error> {
    let request = builder.build()?;
    mark(
        stage,
        request
            .body()
            .and_then(|body| body.as_bytes())
            .map(<[u8]>::len),
    );
    let response = client.execute(request);
    let stage = if response.is_ok() {
        "发送至收到响应头（含上传和平台等待）"
    } else {
        "发送或等待响应头失败"
    };
    mark(stage, None);
    response
}
