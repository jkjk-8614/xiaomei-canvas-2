pub(crate) fn blocking() -> reqwest::blocking::ClientBuilder {
    let builder = reqwest::blocking::Client::builder();
    #[cfg(windows)]
    let builder = builder.no_proxy().proxy(system_proxy());
    builder
}

pub(crate) fn asynchronous() -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder();
    #[cfg(windows)]
    let builder = builder.no_proxy().proxy(system_proxy());
    builder
}

// Resolve at request time so a running app follows Windows even if the
// launching shell inherited stale HTTP_PROXY / HTTPS_PROXY values.
#[cfg(windows)]
fn system_proxy() -> reqwest::Proxy {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    reqwest::Proxy::custom(|url| {
        let key = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
            .ok()?;
        let enabled = key.get_value::<u32, _>("ProxyEnable").unwrap_or_default() != 0;
        let servers: String = key.get_value("ProxyServer").unwrap_or_default();
        let exceptions: String = key.get_value("ProxyOverride").unwrap_or_default();
        route(url, enabled, &servers, &exceptions)
    })
}

#[cfg(windows)]
fn route(url: &reqwest::Url, enabled: bool, servers: &str, exceptions: &str) -> Option<String> {
    let host = url.host_str()?;
    if !enabled
        || host.eq_ignore_ascii_case("localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
    {
        return None;
    }
    for rule in exceptions
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if rule.eq_ignore_ascii_case("<local>") {
            if !host.contains(['.', ':']) {
                return None;
            }
            continue;
        }
        let target = if rule.contains("://") {
            url.origin().ascii_serialization()
        } else if rule.contains(':') && !rule.ends_with(']') {
            format!("{host}:{}", url.port_or_known_default()?)
        } else {
            host.to_owned()
        };
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<_>>();
        // SAFETY: both UTF-16 buffers are NUL-terminated and live through the call.
        if unsafe {
            windows_sys::Win32::UI::Shell::PathMatchSpecW(
                wide(&target).as_ptr(),
                wide(rule).as_ptr(),
            )
        } != 0
        {
            return None;
        }
    }
    let endpoint = if servers.contains('=') {
        servers.split(';').find_map(|entry| {
            let (name, value) = entry.split_once('=')?;
            name.trim()
                .eq_ignore_ascii_case(url.scheme())
                .then_some(value.trim())
        })?
    } else {
        servers.trim().trim_end_matches(';').trim()
    };
    (!endpoint.is_empty()).then(|| endpoint.to_owned())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn follows_switch_and_protocol() {
        let url = reqwest::Url::parse("https://example.org/v1").unwrap();
        let servers = "http=other:80; HTTPS = proxy:8080;";
        assert_eq!(route(&url, false, servers, ""), None);
        assert_eq!(
            route(&url, true, servers, "").as_deref(),
            Some("proxy:8080")
        );
        assert_eq!(route(&url, true, "http=other:80", ""), None);
        assert_eq!(route(&url, true, "https= ;http=other:80", ""), None);
        assert_eq!(
            route(&url, true, " 127.0.0.1:7890 ", "<local>;10.*").as_deref(),
            Some("127.0.0.1:7890")
        );
    }

    #[test]
    fn bypasses_local_services_and_windows_exceptions() {
        for host in [
            "localhost",
            "127.0.0.1",
            "[::1]",
            "printer",
            "192.168.1.3",
            "app.local",
            "example.org:8080",
        ] {
            let url = reqwest::Url::parse(&format!("http://{host}/")).unwrap();
            assert_eq!(
                route(
                    &url,
                    true,
                    "proxy:7890",
                    "<local>;192.168.*;*.local;example.org:8080"
                ),
                None
            );
        }
    }

    #[test]
    fn sends_requests_to_proxy_only_when_enabled() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        use std::time::Duration;
        for enabled in [true, false] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let client = reqwest::blocking::Client::builder()
                .no_proxy()
                .proxy(reqwest::Proxy::custom(move |url| {
                    route(url, enabled, &address.to_string(), "")
                }))
                .resolve("canvas.invalid", address)
                .timeout(Duration::from_secs(3))
                .build()
                .unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut first = String::new();
                BufReader::new(&stream).read_line(&mut first).unwrap();
                stream
                    .write_all(b"HTTP/1.1 204 No Content\r\n\r\n")
                    .unwrap();
                first
            });
            client.get("http://canvas.invalid/test").send().unwrap();
            let line = server.join().unwrap();
            assert_eq!(
                line,
                if enabled {
                    "GET http://canvas.invalid/test HTTP/1.1\r\n"
                } else {
                    "GET /test HTTP/1.1\r\n"
                }
            );
        }
    }
}
