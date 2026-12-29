use super::*;
use reqwest::{
    blocking::{RequestBuilder, Response},
    header,
};
use std::{
    collections::HashMap,
    fs,
    io::{Seek, SeekFrom, Write},
    sync::{LazyLock, Mutex},
};

#[derive(Clone, Copy, Serialize)]
pub(crate) struct VideoDownload {
    received: u64,
    total: Option<u64>,
}

static DOWNLOADS: LazyLock<Mutex<HashMap<String, VideoDownload>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) fn download_snapshot() -> HashMap<String, VideoDownload> {
    DOWNLOADS.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

struct DownloadWriter<'a, W> {
    id: &'a str,
    output: W,
}

impl<'a, W> DownloadWriter<'a, W> {
    fn new(id: &'a str, output: W, received: u64, total: Option<u64>) -> Self {
        DOWNLOADS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.to_owned(), VideoDownload { received, total });
        Self { id, output }
    }
}

impl<W: Write> Write for DownloadWriter<'_, W> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        let written = self.output.write(bytes)?;
        if let Some(progress) = DOWNLOADS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_mut(self.id)
        {
            progress.received += written as u64;
        }
        Ok(written)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.output.flush()
    }
}

impl<W> Drop for DownloadWriter<'_, W> {
    fn drop(&mut self) {
        DOWNLOADS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(self.id);
    }
}

#[test]
fn download_tracks_written_bytes_and_clears_on_failure_or_finish() {
    let mut buffer = [0; 3];
    let mut writer = DownloadWriter::new("partial-test", &mut buffer[..], 4, Some(10));
    assert!(writer.write_all(b"abcd").is_err());
    let snapshot = download_snapshot();
    assert_eq!(snapshot["partial-test"].received, 7);
    assert_eq!(snapshot["partial-test"].total, Some(10));
    drop(writer);
    assert!(!download_snapshot().contains_key("partial-test"));
    let mut retry = DownloadWriter::new("partial-test", Vec::new(), 0, None);
    retry.write_all(b"ok").unwrap();
    assert_eq!(download_snapshot()["partial-test"].received, 2);
    assert_eq!(download_snapshot()["partial-test"].total, None);
    drop(retry);
    assert!(!download_snapshot().contains_key("partial-test"));
}

pub(super) fn download_video_file(
    client: &reqwest::blocking::Client,
    url: &str,
    output_dir: &Path,
    job: &VideoWorkbenchJob,
) -> Result<String, String> {
    receive_video(client.get(url), output_dir, &video_stem(job), &job.id)
}

pub(super) fn video_stem(job: &VideoWorkbenchJob) -> String {
    format!("video_{}_{}", job.id, job.attempts)
}

pub(crate) fn validate_video_response(resp: &reqwest::blocking::Response) -> Result<(), String> {
    let mime = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !resp.status().is_success()
        || resp.content_length() == Some(0)
        || mime.starts_with("text/")
        || mime.contains("json")
        || mime.contains("xml")
        || mime.starts_with("image/")
    {
        return Err("下载结果为空或不是视频，请重新查询原任务".into());
    }
    Ok(())
}

fn send(
    request: RequestBuilder,
    offset: Option<u64>,
    validator: Option<&str>,
) -> Result<Response, String> {
    let mut request = request.header(header::ACCEPT_ENCODING, "identity");
    if let Some(start) = offset {
        request = request.header(header::RANGE, format!("bytes={start}-"));
        if let Some(tag) = validator {
            request = request.header(header::IF_RANGE, tag);
        }
    }
    request
        .send()
        .map_err(|e| format!("下载视频失败：{}", e.without_url()))
}

fn fetch(
    request: RequestBuilder,
    offset: Option<u64>,
    validator: Option<&str>,
) -> Result<Response, String> {
    let resp = send(request, offset, validator)?;
    if !resp.status().is_redirection() {
        return Ok(resp);
    }
    let location = resp
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|h| h.to_str().ok())
        .ok_or_else(|| "成片重定向缺少下载地址，稍后继续查询".to_string())?;
    let resolved = resp
        .url()
        .join(location)
        .map_err(|_| "成片重定向地址无效".to_string())?;
    let allowed_scheme = resolved.scheme() == "https"
        || (resolved.scheme() == "http"
            && matches!(resolved.host_str(), Some("127.0.0.1" | "localhost")));
    if !allowed_scheme {
        return Err("成片重定向地址不安全，已阻止下载".into());
    }
    // Follow redirects without forwarding the Bearer API key.
    send(video_download_client()?.get(resolved), offset, validator)
}

#[derive(Serialize, Deserialize)]
struct Checkpoint {
    total: Option<u64>,
    validator: Option<String>,
    webm: bool,
}

fn validator(resp: &Response) -> Option<String> {
    let headers = resp.headers();
    headers
        .get(header::ETAG)
        .and_then(|v| v.to_str().ok())
        .filter(|s| s.starts_with('"') && s.ends_with('"'))
        .or_else(|| headers.get(header::LAST_MODIFIED)?.to_str().ok())
        .map(str::to_owned)
}

fn range_size(resp: &Response, offset: u64) -> Option<u64> {
    let range = resp.headers().get(header::CONTENT_RANGE)?.to_str().ok()?;
    let (bounds, total) = range.strip_prefix("bytes ")?.split_once('/')?;
    let (first, last) = bounds.split_once('-')?;
    let total = total.parse::<u64>().ok()?;
    (first.parse::<u64>().ok()? == offset
        && total > offset
        && last.parse::<u64>().ok()? == total - 1
        && resp.content_length().is_none_or(|n| n == total - offset))
    .then_some(total)
}

fn save_error(e: std::io::Error) -> String {
    format!("保存成片失败：{e}")
}

fn clear_partial(path: &Path) {
    let _ = fs::remove_file(path);
    let _ = fs::remove_file(path.with_extension("part.json"));
}

pub(crate) fn discard_video_partial(dir: &Path, job: &VideoWorkbenchJob) {
    clear_partial(&dir.join(format!("{}.part", video_stem(job))));
}

pub(crate) fn receive_video(
    request: RequestBuilder,
    dir: &Path,
    stem: &str,
    id: &str,
) -> Result<String, String> {
    fs::create_dir_all(dir).map_err(save_error)?;
    let path = dir.join(format!("{stem}.part"));
    let meta = path.with_extension("part.json");
    let mut file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&path)
        .map_err(save_error)?;
    file.try_lock()
        .map_err(|_| "下载视频失败：该成片正在下载".to_string())?;
    let mut received = file.metadata().map_err(save_error)?.len();
    let previous = fs::read(&meta)
        .ok()
        .and_then(|b| serde_json::from_slice::<Checkpoint>(&b).ok())
        .filter(|p| received > 0 && p.total.is_none_or(|n| received < n));
    // For immutable task results without an HTTP validator, compare the join
    // against the saved tail before appending. Never persist signed URLs.
    let tag = previous.as_ref().and_then(|p| p.validator.as_deref());
    let offset = previous.as_ref().map(|_| {
        if tag.is_some() {
            received
        } else {
            received.saturating_sub(65536)
        }
    });
    let mut resp = fetch(
        request.try_clone().ok_or("下载视频失败：无法复制请求")?,
        offset,
        tag,
    )?;
    let mut resumed = None;
    if let (Some(start), Some(old)) = (offset, previous.as_ref()) {
        if resp.status().as_u16() == 206 {
            validate_video_response(&resp)?;
            if let Some(total) = range_size(&resp, start)
                && total > received
                && old.total.is_none_or(|n| n == total)
                && validator(&resp)
                    .as_deref()
                    .is_none_or(|v| tag.is_none_or(|t| t == v))
            {
                let mut tail = vec![0; (received - start) as usize];
                let mut overlap = vec![0; tail.len()];
                file.seek(SeekFrom::Start(start)).map_err(save_error)?;
                file.read_exact(&mut tail).map_err(save_error)?;
                resp.read_exact(&mut overlap).map_err(save_error)?;
                if tail == overlap {
                    resumed = Some(Checkpoint {
                        total: Some(total),
                        validator: old.validator.clone(),
                        webm: old.webm,
                    });
                }
            }
        }
        if resumed.is_none() && matches!(resp.status().as_u16(), 206 | 416) {
            drop(resp);
            resp = fetch(request, None, None)?;
        }
    }
    if resp
        .headers()
        .get(header::CONTENT_ENCODING)
        .is_some_and(|v| v != "identity")
    {
        return Err("下载视频失败：成片编码不支持按字节保存".into());
    }
    let checkpoint = if let Some(p) = resumed {
        p
    } else {
        if resp.status().as_u16() != 200 || validate_video_response(&resp).is_err() {
            return Err(format!(
                "成片暂不可用（HTTP {}），稍后继续查询",
                resp.status()
            ));
        }
        let p = Checkpoint {
            total: resp.content_length(),
            validator: validator(&resp),
            webm: resp
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.to_ascii_lowercase().starts_with("video/webm")),
        };
        file.set_len(0).map_err(save_error)?;
        received = 0;
        fs::write(&meta, serde_json::to_vec(&p).map_err(|e| e.to_string())?).map_err(save_error)?;
        p
    };
    file.seek(SeekFrom::Start(received)).map_err(save_error)?;
    let mut writer = DownloadWriter::new(id, &mut file, received, checkpoint.total);
    let copied = resp
        .copy_to(&mut writer)
        .map_err(|e| format!("保存成片失败：{}", e.without_url()))?;
    drop(writer);
    if copied == 0 || checkpoint.total.is_some_and(|n| n != received + copied) {
        return Err("保存成片失败：视频长度不完整".into());
    }
    file.seek(SeekFrom::Start(0)).map_err(save_error)?;
    let mut head = [0u8; 64];
    let n = file.read(&mut head).map_err(save_error)?;
    let trimmed = String::from_utf8_lossy(&head[..n])
        .trim_start()
        .to_ascii_lowercase();
    if [
        "<!doctype",
        "<html",
        "<?xml",
        "{\"error",
        "{\"code\"",
        "{\"message\"",
    ]
    .iter()
    .any(|prefix| trimmed.starts_with(prefix))
    {
        drop(file);
        clear_partial(&path);
        return Err("下载结果不是有效视频，请重新查询原任务".into());
    }
    file.sync_all().map_err(save_error)?;
    let extension = if checkpoint.webm { "webm" } else { "mp4" };
    let final_path = dir.join(format!("{stem}.{extension}"));
    fs::rename(&path, &final_path).map_err(save_error)?;
    drop(file);
    let _ = fs::remove_file(path.with_extension("part.json"));
    Ok(final_path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod resume_tests {
    use super::*;
    use std::io::{BufRead, BufReader};

    #[test]
    fn resumes_or_restarts_without_mixing_representations() {
        for scenario in [
            "continue",
            "ignored",
            "changed",
            "wrong-offset",
            "unsatisfiable",
            "overlap",
            "different-tail",
        ] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/file", listener.local_addr().unwrap());
            let tagged = !matches!(scenario, "overlap" | "different-tail");
            let server = std::thread::spawn(move || {
                let respond = |expected: Option<u64>,
                               status: &str,
                               extra: &str,
                               length: usize,
                               body: &[u8]| {
                    let (mut stream, _) = listener.accept().unwrap();
                    let headers: Vec<_> = BufReader::new(&stream)
                        .lines()
                        .map(Result::unwrap)
                        .take_while(|s| !s.is_empty())
                        .map(|s| s.to_ascii_lowercase())
                        .collect();
                    assert_eq!(
                        headers.iter().find(|h| h.starts_with("range: ")).cloned(),
                        expected.map(|n| format!("range: bytes={n}-"))
                    );
                    assert_eq!(
                        headers.contains(&"if-range: \"v1\"".to_string()),
                        expected.is_some() && tagged
                    );
                    write!(stream, "HTTP/1.1 {status}\r\nContent-Type: video/mp4\r\nContent-Length: {length}\r\n{extra}Connection: close\r\n\r\n").unwrap();
                    stream.write_all(body).unwrap();
                };
                let tag = if tagged { "ETag: \"v1\"\r\n" } else { "" };
                respond(None, "200 OK", tag, 70003, &vec![b'a'; 70000]);
                match scenario {
                    "continue" => {
                        return respond(
                            Some(70000),
                            "206 Partial Content",
                            "Content-Range: bytes 70000-70002/70003\r\nETag: \"v1\"\r\n",
                            3,
                            b"end",
                        );
                    }
                    "ignored" => return respond(Some(70000), "200 OK", "", 5, b"fresh"),
                    "changed" => respond(
                        Some(70000),
                        "206 Partial Content",
                        "Content-Range: bytes 70000-70002/70003\r\nETag: \"v2\"\r\n",
                        3,
                        b"bad",
                    ),
                    "wrong-offset" => respond(
                        Some(70000),
                        "206 Partial Content",
                        "Content-Range: bytes 69999-70002/70003\r\n",
                        4,
                        b"oops",
                    ),
                    "unsatisfiable" => {
                        respond(Some(70000), "416 Range Not Satisfiable", "", 0, b"")
                    }
                    _ => {
                        let mut body = vec![if scenario == "overlap" { b'a' } else { b'b' }; 65536];
                        body.extend_from_slice(b"end");
                        respond(
                            Some(4464),
                            "206 Partial Content",
                            "Content-Range: bytes 4464-70002/70003\r\n",
                            body.len(),
                            &body,
                        );
                        if scenario == "overlap" {
                            return;
                        }
                    }
                }
                respond(None, "200 OK", "", 5, b"fresh");
            });
            let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
            let download =
                || receive_video(video_client().unwrap().get(&url), &dir, "test", scenario);
            assert!(download().is_err());
            assert!(!dir.join("test.mp4").exists());
            assert_eq!(fs::metadata(dir.join("test.part")).unwrap().len(), 70000);
            let path = download().unwrap();
            let expected = if matches!(scenario, "continue" | "overlap") {
                let mut data = vec![b'a'; 70000];
                data.extend_from_slice(b"end");
                data
            } else {
                b"fresh".to_vec()
            };
            assert!(fs::read(&path).unwrap() == expected, "{scenario}");
            assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
            fs::remove_file(path).unwrap();
            fs::remove_dir(dir).unwrap();
            server.join().unwrap();
        }
    }
}
