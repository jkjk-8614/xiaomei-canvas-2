use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    process::{ChildStdin, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    time::Duration,
};
use tauri::{Manager, ipc::Channel};
use uuid::Uuid;

struct Session {
    token: String,
    chat: Option<ChildStdin>,
    id: String,
    pending: Option<(String, mpsc::Sender<Value>)>,
}

#[derive(Default, Clone)]
pub struct Bridge(Arc<Mutex<Option<Session>>>);

fn request(stream: &mut TcpStream, token: &str) -> Option<Value> {
    let mut line = String::new();
    BufReader::new(stream.take(131072))
        .read_line(&mut line)
        .ok()?;
    let mut value: Value = serde_json::from_str(&line).ok()?;
    if !line.ends_with('\n') || value.get_mut("token")?.take() != token {
        return None;
    }
    Some(value)
}

fn serve(
    listener: TcpListener,
    token: String,
    id: String,
    bridge: Bridge,
    channel: Channel<Value>,
) {
    loop {
        if !bridge
            .0
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|s| s.id == id)
        {
            break;
        }
        let (mut stream, _) = match listener.accept() {
            Ok(pair) => pair,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(60));
                continue;
            }
            Err(_) => break,
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
        let Some(mut req) = request(&mut stream, &token) else {
            continue;
        };
        let key = Uuid::new_v4().to_string();
        req["requestId"] = json!(key);
        req["expires"] = json!(chrono::Utc::now().timestamp_millis() + 5000);
        let (tx, rx) = mpsc::channel();
        {
            let mut state = bridge.0.lock().unwrap();
            let Some(session) = state.as_mut().filter(|s| s.id == id) else {
                break;
            };
            session.pending = Some((key, tx));
        }
        if channel.send(req).is_err() {
            break;
        }
        let result = rx
            .recv_timeout(Duration::from_secs(6))
            .unwrap_or_else(|_| json!({"error":"画布已断开或无响应，请先核对画布状态"}));
        let _ = stream.write_all(result.to_string().as_bytes());
    }
}

#[tauri::command]
pub fn canvas_mcp_start(
    app: tauri::AppHandle,
    bridge: tauri::State<'_, Bridge>,
    id: String,
    channel: Channel<Value>,
) -> Result<String, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("codex");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join("panel.mjs"), include_str!("canvas_panel.mjs"))
        .map_err(|e| e.to_string())?;
    let script = dir.join("canvas.mjs");
    fs::write(&script, include_str!("canvas_mcp.mjs")).map_err(|e| e.to_string())?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = Uuid::new_v4().to_string();
    let mut guard = bridge.0.lock().unwrap();
    fs::write(
        dir.join("session.json"),
        json!({"port":port,"token":token}).to_string(),
    )
    .map_err(|e| e.to_string())?;
    *guard = Some(Session {
        id: id.clone(),
        token: token.clone(),
        chat: None,
        pending: None,
    });
    let state = bridge.inner().clone();
    std::thread::spawn(move || serve(listener, token, id, state, channel));
    Ok(format!(
        "codex mcp add xiaomei_canvas -- node \"{}\"",
        script.display()
    ))
}

#[tauri::command]
pub fn canvas_mcp_stop(app: tauri::AppHandle, bridge: tauri::State<'_, Bridge>, id: String) {
    let mut guard = bridge.0.lock().unwrap();
    if guard.as_ref().is_some_and(|s| s.id == id) {
        *guard = None;
        if let Ok(dir) = app.path().app_local_data_dir() {
            let _ = fs::remove_file(dir.join("codex/session.json"));
        }
    }
}

#[tauri::command]
pub fn canvas_mcp_reply(bridge: tauri::State<'_, Bridge>, request_id: String, result: Value) {
    reply(&bridge, request_id, result);
}

fn reply(bridge: &Bridge, request_id: String, result: Value) {
    if let Some(s) = bridge.0.lock().unwrap().as_mut() {
        if let Some((_, tx)) = s.pending.take_if(|(key, _)| *key == request_id) {
            let _ = tx.send(result);
        }
    }
}

fn hidden(name: &str) -> Command {
    let mut cmd = Command::new(name);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Some(exe) = crate::local_cli::installer::installed(crate::providers::Transport::Codex) {
            if name == "codex" {
                cmd = Command::new(exe);
            } else if name == "node" {
                cmd.env("XIAOMEI_CODEX_EXE", exe);
            }
        }
        cmd.creation_flags(0x08000000);
    }
    cmd
}

#[tauri::command]
pub async fn canvas_mcp_install(app: tauri::AppHandle) -> Result<(), String> {
    let script = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("codex/canvas.mjs");
    tauri::async_runtime::spawn_blocking(move || {
        if !script.is_file()
            || !hidden("node")
                .arg("--version")
                .output()
                .is_ok_and(|o| o.status.success())
        {
            return Err("请先启用连接并安装 Node.js 18 或更高版本".to_string());
        }
        let status = hidden("codex")
            .args(["mcp", "add", "xiaomei_canvas", "--", "node"])
            .arg(script)
            .output()
            .map_err(|_| "找不到 Codex CLI，请复制配置命令后在终端执行".to_string())?;
        if status.status.success() {
            Ok(())
        } else {
            Err("配置失败，请复制命令在终端中检查".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn canvas_codex_send(
    app: tauri::AppHandle,
    bridge: tauri::State<'_, Bridge>,
    id: String,
    canvas_id: String,
    chat_id: String,
    action: String,
    prediction_id: Option<String>,
    refresh: bool,
    images: Vec<String>,
    text: String,
    history: Vec<Value>,
    model: Option<String>,
    effort: Option<String>,
    channel: Channel<Value>,
) -> Result<(), String> {
    if !matches!(action.as_str(), "warm" | "models" | "send" | "predict" | "cancelPrediction") {
        return Err("未知的面板请求".into());
    }
    if matches!(action.as_str(), "predict" | "cancelPrediction")
        && (prediction_id.as_deref().is_none_or(str::is_empty)
            || images.iter().any(|url| url.len() > 128 * 1024)
            || text.len() > 2048 || history.len() > 12)
    {
        return Err("无效的预测请求".into());
    }
    if images.iter().any(|url| {
        !url.starts_with("data:image/jpeg;base64,") || url.len() > 6 * 1024 * 1024
    }) {
        return Err("图片过大或格式不支持".into());
    }
    if action == "send" && (text.trim().is_empty() || text.len() > 64000) {
        return Err("请输入有效内容（最多 16000 字）".into());
    }
    let mut guard = bridge.0.lock().unwrap();
    let session = guard
        .as_mut()
        .filter(|s| s.id == id)
        .ok_or("画布连接已关闭")?;
    if action == "cancelPrediction" && session.chat.is_none() {
        return Ok(());
    }
    if session.chat.is_none() {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("codex");
        let mut child = hidden("node")
            .current_dir(&dir)
            .args(["canvas.mjs", "--panel"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "无法启动 Node.js，请安装 Node.js 18 或更高版本。")?;
        session.chat = child.stdin.take();
        let output = child.stdout.take().unwrap();
        let state = bridge.inner().clone();
        std::thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if let Ok(event) = serde_json::from_str::<Value>(&line) {
                    if channel.send(event).is_err() {
                        let _ = child.kill();
                        break;
                    }
                }
            }
            let _ = child.wait();
            let mut guard = state.0.lock().unwrap();
            if let Some(s) = guard.as_mut().filter(|s| s.id == id) {
                s.chat = None;
                let _ = channel.send(json!({"type":"closed"}));
            }
        });
    }
    let message = json!({"action":action,"refresh":refresh,"images":images,"chatId":chat_id,"text":text,"canvasId":canvas_id,"token":session.token,"history":history,
        "model":model,"effort":effort,"predictionId":prediction_id});
    writeln!(session.chat.as_mut().unwrap(), "{message}")
        .map_err(|_| "Codex 连接中断，请重试。".into())
}

#[tauri::command]
pub fn canvas_codex_interrupt(bridge: tauri::State<'_, Bridge>, id: String) -> Result<(), String> {
    let mut guard = bridge.0.lock().unwrap();
    let input = guard
        .as_mut()
        .filter(|s| s.id == id)
        .and_then(|s| s.chat.as_mut())
        .ok_or("会话已结束")?;
    writeln!(input, "{}", json!({"stop":true})).map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stdio_roundtrip_through_desktop_channel() {
        use std::process::Stdio;
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let script = dir.join("canvas.mjs");
        fs::write(&script, include_str!("canvas_mcp.mjs")).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let token = Uuid::new_v4().to_string();
        fs::write(
            dir.join("session.json"),
            json!({"port":port,"token":token}).to_string(),
        )
        .unwrap();
        let bridge = Bridge::default();
        *bridge.0.lock().unwrap() = Some(Session {
            id: "active".into(),
            token: token.clone(),
            chat: None,
            pending: None,
        });
        let handler = bridge.clone();
        let channel = Channel::new(move |body| {
            let tauri::ipc::InvokeResponseBody::Json(raw) = body else {
                panic!()
            };
            let req: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(req["name"], "get_canvas");
            reply(
                &handler,
                req["requestId"].as_str().unwrap().into(),
                json!({"data":{"title":"测试画布"}}),
            );
            Ok(())
        });
        let server = bridge.clone();
        let thread =
            std::thread::spawn(move || serve(listener, token, "active".into(), server, channel));
        let mut child = hidden("node")
            .arg(&script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut input = child.stdin.take().unwrap();
        for (id, method, params) in [
            (1, "initialize", json!({"protocolVersion":"2025-06-18"})),
            (2, "tools/list", json!({})),
            (
                3,
                "tools/call",
                json!({"name":"get_canvas","arguments":{"canvasId":"test"}}),
            ),
            (4, "tools/call", json!({"name":"get_canvas","arguments":{}})),
        ] {
            writeln!(
                input,
                "{}",
                json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})
            )
            .unwrap();
        }
        drop(input);
        let output = child.wait_with_output().unwrap();
        *bridge.0.lock().unwrap() = None;
        thread.join().unwrap();
        fs::remove_file(script).unwrap();
        fs::remove_file(dir.join("session.json")).unwrap();
        fs::remove_dir(dir).unwrap();
        let results: Vec<Value> = String::from_utf8(output.stdout)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(results[0]["result"]["protocolVersion"], "2025-06-18");
        let tools = results[1]["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 8);
        assert!(tools.iter().any(|tool| tool["name"] == "plan_video"));
        assert!(tools.iter().any(|tool| tool["name"] == "plan_commerce"));
        assert_eq!(
            results[2]["result"]["content"][0]["text"],
            r#"{"title":"测试画布"}"#
        );
        assert_eq!(results[3]["result"]["isError"], true);
    }
    #[test]
    fn local_session_checks_token_and_framing() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        for (token, newline, ok) in [
            ("bad", true, false),
            ("good", false, false),
            ("good", true, true),
        ] {
            let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            let (mut socket, _) = listener.accept().unwrap();
            write!(
                client,
                "{}{}",
                json!({"token":token,"name":"get_canvas"}),
                if newline { "\n" } else { "" }
            )
            .unwrap();
            drop(client);
            assert_eq!(request(&mut socket, "good").is_some(), ok);
        }
    }
}
