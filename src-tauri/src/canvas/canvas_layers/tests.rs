use super::*;

#[test]
fn material_map_keeps_hard_edges_and_black_background() {
    let raw = RgbaImage::from_raw(4, 1, vec![
        250, 9, 1, 255, 246, 3, 4, 255, 252, 251, 3, 255, 255, 255, 255, 0,
    ]).unwrap();
    let map = normalize_material(raw.into(), [8, 2]).unwrap();
    assert_eq!(map.dimensions(), (8, 2));
    for (x, _, pixel) in map.enumerate_pixels() {
        assert_eq!(pixel.0, match x {
            0..=3 => [255, 0, 0, 255],
            4..=5 => [255, 255, 0, 255],
            _ => [0, 0, 0, 255],
        });
    }
    assert!(normalize_material(RgbaImage::new(2, 2).into(), [2, 2]).is_err());
    let prompt = material_prompt("瓶盖单独分色");
    assert!(prompt.contains("瓶盖单独分色") && prompt.contains("#FF8000"));
}

fn jpeg_bytes(image: RgbaImage) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image)
        .to_rgb8()
        .write_to(&mut buf, image::ImageFormat::Jpeg)
        .unwrap();
    buf.into_inner()
}

fn webp_bytes(image: RgbaImage) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image)
        .write_to(&mut buf, image::ImageFormat::WebP)
        .unwrap();
    buf.into_inner()
}

fn has_saved_layer_pngs(dir: &Path) -> bool {
    fs::read_dir(dir)
        .unwrap()
        .filter_map(Result::ok)
        .any(|entry| entry.file_name().to_string_lossy().starts_with("layer-"))
}

#[test]
fn native_layers_keep_alpha_and_reject_flat_foregrounds() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let mut pixels = RgbaImage::from_pixel(2, 1, image::Rgba([10, 20, 30, 255]));
    let bg = png_bytes(pixels.clone()).unwrap();
    pixels.put_pixel(0, 0, image::Rgba([40, 50, 60, 0]));
    let fg = png_bytes(pixels.clone()).unwrap();
    let layers = save_native_layers(vec![bg.clone(), fg], [2, 1], &dir).unwrap();
    assert!(layers[0].background && !layers[1].background);
    assert_eq!(image::open(layers[1].path.as_ref().unwrap()).unwrap().into_rgba8(), pixels);
    assert!(!dir.join("raw-response").exists());

    let flat_dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&flat_dir).unwrap();
    let err = save_native_layers(vec![bg.clone(), bg.clone()], [2, 1], &flat_dir)
        .err()
        .unwrap()
        .to_string();
    assert!(err.contains("完全不透明") && err.contains("共 2 层：背景 PNG，前景 1 PNG"), "{err}");
    assert!(!has_saved_layer_pngs(&flat_dir));
    assert_eq!(fs::read(flat_dir.join("raw-response/layer-0-bg.png")).unwrap(), bg);
    assert_eq!(fs::read(flat_dir.join("raw-response/layer-1-fg.png")).unwrap(), bg);

    fs::remove_dir_all(dir).unwrap();
    fs::remove_dir_all(flat_dir).unwrap();
}

#[test]
fn native_layers_accept_jpeg_background_and_webp_alpha_foreground() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let bg_img = RgbaImage::from_pixel(4, 2, image::Rgba([120, 140, 160, 255]));
    let mut fg_png_img = RgbaImage::from_pixel(4, 2, image::Rgba([20, 30, 40, 255]));
    fg_png_img.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
    let mut fg_webp_img = RgbaImage::from_pixel(4, 2, image::Rgba([200, 100, 50, 255]));
    fg_webp_img.put_pixel(1, 1, image::Rgba([0, 0, 0, 0]));

    let layers = save_native_layers(
        vec![
            jpeg_bytes(bg_img),
            png_bytes(fg_png_img.clone()).unwrap(),
            webp_bytes(fg_webp_img.clone()),
        ],
        [4, 2],
        &dir,
    )
    .unwrap();
    assert_eq!(layers.len(), 3);
    assert!(layers[0].background);
    assert!(layers.iter().all(|layer| {
        let path = layer.path.as_ref().unwrap();
        fs::read(path).unwrap().starts_with(b"\x89PNG\r\n\x1a\n")
    }));
    assert_eq!(image::open(layers[1].path.as_ref().unwrap()).unwrap().into_rgba8(), fg_png_img);
    assert_eq!(image::open(layers[2].path.as_ref().unwrap()).unwrap().into_rgba8(), fg_webp_img);
    assert!(!dir.join("raw-response").exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn native_layers_report_formats_and_preserve_raw_files_on_failure() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let bg_jpg = jpeg_bytes(RgbaImage::from_pixel(2, 2, image::Rgba([10, 20, 30, 255])));
    let fg_jpg = jpeg_bytes(RgbaImage::from_pixel(2, 2, image::Rgba([40, 50, 60, 255])));
    let err = save_native_layers(
        vec![bg_jpg.clone(), fg_jpg.clone(), fg_jpg.clone()],
        [2, 2],
        &dir,
    )
    .err()
    .unwrap()
    .to_string();
    assert!(err.contains("支持透明的 PNG 或 WebP"), "{err}");
    assert!(err.contains("共 3 层：背景 JPEG，前景 1–2 均为 JPEG"), "{err}");
    assert!(err.contains("raw-response"), "{err}");
    assert_eq!(fs::read(dir.join("raw-response/layer-0-bg.jpg")).unwrap(), bg_jpg);
    assert_eq!(fs::read(dir.join("raw-response/layer-1-fg.jpg")).unwrap(), fg_jpg);
    assert_eq!(fs::read(dir.join("raw-response/layer-2-fg.jpg")).unwrap(), fg_jpg);

    let html_dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&html_dir).unwrap();
    let html = b"<html><body>502</body></html>".to_vec();
    let mut fg = RgbaImage::from_pixel(2, 2, image::Rgba([1, 2, 3, 255]));
    fg.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
    let fg_png = png_bytes(fg).unwrap();
    let html_err = save_native_layers(vec![html.clone(), fg_png.clone()], [2, 2], &html_dir)
        .err()
        .unwrap()
        .to_string();
    assert!(html_err.contains("未收到有效的图层图片") && html_err.contains("背景 HTML，前景 1 PNG"), "{html_err}");
    assert_eq!(fs::read(html_dir.join("raw-response/layer-0-bg.html")).unwrap(), html);

    let size_dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&size_dir).unwrap();
    let bg_png = png_bytes(RgbaImage::from_pixel(2, 1, image::Rgba([10, 20, 30, 255]))).unwrap();
    let size_err = save_native_layers(vec![bg_png.clone(), fg_png.clone()], [2, 1], &size_dir)
        .err()
        .unwrap()
        .to_string();
    assert!(size_err.contains("尺寸不一致") && size_err.contains("2×2") && size_err.contains("2×1"), "{size_err}");
    assert!(!has_saved_layer_pngs(&size_dir));
    assert_eq!(fs::read(size_dir.join("raw-response/layer-0-bg.png")).unwrap(), bg_png);
    assert_eq!(fs::read(size_dir.join("raw-response/layer-1-fg.png")).unwrap(), fg_png);

    fs::remove_dir_all(dir).unwrap();
    fs::remove_dir_all(html_dir).unwrap();
    fs::remove_dir_all(size_dir).unwrap();
}

#[test]
fn reads_a_fenced_plan_in_background_to_foreground_order() {
    let reply = "```json\n{\"layers\":[{\"name\":\"背景\",\"description\":\"浅灰桌面\"},{\"name\":\" 商品 \",\"description\":\"中心\"}]}\n```";
    let plan = read_plan(reply, Some(2)).unwrap();
    assert!(plan[0].background);
    assert_eq!(plan[1].name, "商品");
    assert!(!plan[1].background);
    assert!(read_plan(reply, Some(3)).is_err());
}

#[test]
fn output_resolution_preserves_the_source_ratio() {
    assert_eq!(output_size(160, 120, Resolution::Auto), [160, 120]);
    assert_eq!(output_size(120, 160, Resolution::TwoK), [1536, 2048]);
    assert_eq!(output_size(12000, 1, Resolution::Auto), [4096, 1]);
}
