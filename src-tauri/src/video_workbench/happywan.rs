use sha2::{Digest, Sha256};
use std::{io::Read, path::Path, time::Duration};

/// Match the complete anonymous CDN response against the selected local file.
/// Do not persist signed URLs or pass provider credentials to the image host.
pub(super) fn verify(
    client: &reqwest::blocking::Client,
    url: &str,
    path: &Path,
    index: usize,
) -> Result<serde_json::Value, String> {
    let (role, field) = if index == 0 {
        ("首帧", "first_frame_image")
    } else {
        ("尾帧", "last_frame_image")
    };
    let fail = |why: &str| format!("Happywan {role}{why}，未提交视频。请检查原图或更换图床后重试");
    let file = std::fs::File::open(path).map_err(|_| fail("原图无法打开"))?;
    let mut bytes = Vec::new();
    const MAX: u64 = 200 * 1024 * 1024;
    file.take(MAX + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| fail("原图读取失败"))?;
    let size = bytes.len() as u64;
    if size == 0 || size > MAX {
        return Err(fail("需要 200 MiB 以内的非空图片"));
    }
    let image = image::load_from_memory(&bytes).map_err(|_| fail("原图无法解码"))?;
    let (width, height) = (image.width(), image.height());
    drop(image);
    let expected = Sha256::digest(&bytes);
    drop(bytes);
    let response = client
        .get(url)
        .timeout(Duration::from_secs(60))
        .send()
        .map_err(|_| fail("公网直链访问失败"))?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(fail(&format!(
            "公网直链返回 HTTP {}",
            response.status().as_u16()
        )));
    }
    let mut hash = Sha256::new();
    let count = std::io::copy(&mut response.take(size + 1), &mut hash)
        .map_err(|_| fail("公网图片下载不完整"))?;
    if count != size || hash.finalize() != expected {
        return Err(fail("公网文件与原图不一致，可能被压缩、截断或替换"));
    }
    Ok(serde_json::json!({
        "field": field, "width": width, "height": height,
        "bytes": size, "sha256": format!("{expected:x}")
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn validates_full_frame_and_rejects_same_header_wrong_content() {
        let path = std::env::temp_dir().join(format!("{}.png", uuid::Uuid::new_v4()));
        image::RgbImage::new(12, 20).save(&path).unwrap();
        let original = std::fs::read(&path).unwrap();
        let mut wrong = original.clone();
        wrong[34] ^= 1;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!(
            "http://{}/frame?private=secret",
            listener.local_addr().unwrap()
        );
        let worker = std::thread::spawn(move || {
            for bytes in [&original[..], &wrong[..], &original[..32]] {
                let (mut stream, _) = listener.accept().unwrap();
                let (headers, _) = crate::image_client::tests::read_http_request(&mut stream);
                assert!(!headers.to_lowercase().contains("authorization:"));
                assert!(!headers.to_lowercase().contains("range:"));
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bytes.len()
                )
                .unwrap();
                stream.write_all(bytes).unwrap();
            }
        });
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .build()
            .unwrap();
        let proof = verify(&client, &url, &path, 0).unwrap();
        assert_eq!(proof["field"], "first_frame_image");
        assert_eq!(proof["height"], 20);
        assert!(!proof.to_string().contains("secret"));
        for _ in 0..2 {
            assert!(
                verify(&client, &url, &path, 1)
                    .unwrap_err()
                    .contains("尾帧公网文件与原图不一致")
            );
        }
        worker.join().unwrap();
        std::fs::write(&path, b"broken").unwrap();
        assert!(
            verify(&client, &url, &path, 0)
                .unwrap_err()
                .contains("无法解码")
        );
        std::fs::remove_file(path).unwrap();
    }
}
