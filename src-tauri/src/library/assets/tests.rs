use super::*;
use crate::db::open_in_memory;

#[test]
fn library_routes_all_media_and_preserves_sources() {
    let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let root = temp.join("图片空间");
    ensure_layout(&root).unwrap();
    let conn = open_in_memory().unwrap();
    for bucket in BUCKETS {
        for (kind, ext) in [("图片", "PNG"), ("视频", "mp4"), ("音频", "wav")] {
            let dir = root.join(bucket).join(kind);
            assert!(dir.is_dir());
            let source = temp.join(format!("素材.{ext}"));
            fs::write(&source, b"test").unwrap();
            let asset = import_to_library(&conn, &root, &uuid::Uuid::new_v4().to_string(), AssetImportInput {
                path: source.to_string_lossy().into_owned(), name: None, folder: bucket.into(),
            }).unwrap();
            assert!(Path::new(&asset.path).starts_with(dir));
            assert_eq!(fs::read(&asset.path).unwrap(), fs::read(source).unwrap());
        }
    }
    assert_eq!(scan_directory(&root, &HashSet::new()).unwrap().0.len(), 9);
    assert!(import_to_library(&conn, &root, "bad", AssetImportInput {
        path: "bad.exe".into(), name: None, folder: "上传素材".into(),
    }).is_err());
    fs::remove_dir_all(temp).unwrap();
}

#[test]
fn phone_jpeg_keeps_portrait_orientation_when_resized_and_cached() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&root).unwrap();
    let path = root.join("phone.jpg");
    let cache = root.join("cache");
    let pixels = image::RgbImage::from_fn(1600, 800, |x, _| {
        image::Rgb([if x < 800 { 255 } else { 0 }, 0, 0])
    });
    let mut jpeg = Vec::new();
    JpegEncoder::new(&mut jpeg).encode_image(&pixels).unwrap();
    // APP1 with a little-endian TIFF orientation tag, 6 = 90 degrees clockwise.
    let exif = b"\xff\xe1\x00\x22Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
    jpeg.splice(2..2, exif.iter().copied());
    fs::write(&path, &jpeg).unwrap();
    assert_eq!(read_image_metadata(&path).unwrap(), (jpeg.len() as i64, Some(800), Some(1600)));
    let thumb = preview(&path, true).unwrap();
    assert_eq!((thumb.width, thumb.height), (800, 1600));
    for edge in [1200, 256, 256] {
        let result = canvas_preview(&path, &cache, edge).unwrap();
        assert_eq!((result.width, result.height), (800, 1600));
        let data = result.data_url.split_once(',').unwrap().1;
        let bytes = base64::engine::general_purpose::STANDARD.decode(data).unwrap();
        let img = image::load_from_memory(&bytes).unwrap().into_rgb8();
        assert_eq!(img.dimensions(), (edge / 2, edge));
        assert!(img.get_pixel(10, 10)[0] > 200);
        assert!(img.get_pixel(10, edge - 10)[0] < 50);
    }
    assert_eq!(fs::read(&path).unwrap(), jpeg);
    fs::remove_dir_all(root).unwrap();
}

fn tiny_png() -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(320, 240)
        .write_to(&mut bytes, ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}

#[test]
#[ignore = "requires ffmpeg on PATH"]
fn canvas_video_poster_reads_the_first_frame_and_bounds_its_size() {
    let path = std::env::temp_dir().join(format!("视频首帧-{}.mp4", uuid::Uuid::new_v4()));
    let status = Command::new("ffmpeg")
        .args([
            "-nostdin",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=red:size=320x640:duration=0.2",
            "-f",
            "lavfi",
            "-i",
            "color=blue:size=320x640:duration=0.2",
            "-filter_complex",
            "[0:v][1:v]concat=n=2:v=1:a=0",
            "-c:v",
            "mpeg4",
            "-threads",
            "1",
        ])
        .arg(&path)
        .status()
        .unwrap();
    assert!(status.success());
    let preview = canvas_video_poster(&path);
    fs::remove_file(path).unwrap();
    let preview = preview.unwrap();
    assert_eq!((preview.width, preview.height), (192, 384));
    let encoded = preview
        .data_url
        .strip_prefix("data:image/jpeg;base64,")
        .unwrap();
    let bytes = base64::engine::general_purpose::STANDARD.decode(encoded).unwrap();
    let image = image::load_from_memory(&bytes).unwrap().to_rgb8();
    let [red, green, blue] = image.get_pixel(96, 192).0;
    assert!(red > 220 && green < 30 && blue < 30);
}

#[test]
fn import_update_trash_restore_purge() {
    let dir = std::env::temp_dir().join(format!("xm-asset-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("商品图.png");
    std::fs::write(&file, tiny_png()).unwrap();

    let conn = open_in_memory().unwrap();
    let asset = import(
        &conn,
        "a1",
        AssetImportInput {
            path: file.to_string_lossy().into_owned(),
            name: None,
            folder: "美妆".into(),
        },
    )
    .unwrap();
    assert_eq!(asset.name, "商品图.png");
    assert_eq!(asset.folder, "美妆");
    assert_eq!(asset.width, Some(320));
    assert_eq!(asset.height, Some(240));

    let updated = update(
        &conn,
        "a1",
        AssetUpdateInput {
            name: "精华液主图".into(),
            folder: "护肤".into(),
            favorite: Some(true),
        },
    )
    .unwrap();
    assert_eq!(updated.name, "精华液主图");
    assert_eq!(updated.folder, "护肤");

    trash(&conn, "a1").unwrap();
    assert!(list(&conn, false).unwrap().is_empty());
    assert_eq!(list(&conn, true).unwrap().len(), 1);

    restore(&conn, "a1").unwrap();
    assert_eq!(list(&conn, false).unwrap().len(), 1);

    purge(&conn, "a1").unwrap();
    assert!(list(&conn, true).unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn folder_actions_preserve_siblings_empty_subfolders_and_unconfirmed_assets() {
    let conn = open_in_memory().unwrap();
    conn.execute_batch(r"
        INSERT INTO assets (id, name, path, folder, imported_at) VALUES
            ('a','a','a.png','本地素材/图_%/商品',1),
            ('b','b','b.png','本地素材\图_%备份',1),
            ('c','c','c.png','本地素材\图12\商品',1);").unwrap();
    save_folder(&conn, "本地素材/图_%/空", None).unwrap();
    save_folder(&conn, "本地素材/商品集", Some(r"本地素材\图_%")).unwrap();
    assert!(list_folders(&conn).unwrap().contains(&r"本地素材\商品集\空".to_string()));
    assert_eq!(get(&conn, "a").unwrap().folder, r"本地素材\商品集\商品");
    assert_eq!(get(&conn, "b").unwrap().folder, r"本地素材\图_%备份");
    assert_eq!(get(&conn, "c").unwrap().folder, r"本地素材\图12\商品");
    assert!(trash_folder(&conn, "本地素材", &[]).is_err());
    assert!(trash_folder(&conn, "本地素材/商品集", &["a".into(), "b".into()]).is_err());
    assert!(get(&conn, "a").unwrap().deleted_at.is_none());
    trash_folder(&conn, "本地素材/商品集", &["a".into()]).unwrap();
    assert!(!list_folders(&conn).unwrap().iter().any(|folder| folder.contains("商品集")));
    restore(&conn, "a").unwrap();
    assert!(list_folders(&conn).unwrap().contains(&r"本地素材\商品集\商品".to_string()));
}

#[test]
fn canvas_assets_keep_a_copy_and_can_rename_the_folder() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&root).unwrap();
    let original = root.join("画布结果.png");
    let destination = root.join("favorites");
    fs::write(&original, tiny_png()).unwrap();
    let conn = open_in_memory().unwrap();
    save_folder(&conn, "素材", None).unwrap();
    let asset = save_canvas_image(&conn, &destination, &original, "素材".into(), Some("people")).unwrap();
    assert_eq!(get(&conn, &asset.id).unwrap().collection_project_id.as_deref(), Some("people"));
    let moved = move_collection_asset(&conn, &asset.id, "landscape").unwrap();
    assert_eq!(moved.path, asset.path);
    assert_eq!(get(&conn, &asset.id).unwrap().collection_project_id.as_deref(), Some("landscape"));
    assert_eq!(move_collection_asset(&conn, &asset.id, "").unwrap().collection_project_id.as_deref(), Some(""));
    assert!(move_collection_asset(&conn, "missing", "people").is_err());
    assert_eq!(fs::read(&asset.path).unwrap(), fs::read(&original).unwrap());
    assert_ne!(Path::new(&asset.path), original);
    save_folder(&conn, "精选", Some("素材")).unwrap();
    assert_eq!(get(&conn, &asset.id).unwrap().folder, "精选");
    assert_eq!(list_folders(&conn).unwrap(), vec!["精选"]);
    assert!(save_folder(&conn, "精选", None).is_err());

    let nested_file = root.join("嵌套.png");
    fs::write(&nested_file, tiny_png()).unwrap();
    let nested = import(&conn, "nested-1", AssetImportInput {
        path: nested_file.to_string_lossy().into_owned(),
        name: None,
        folder: "本地素材\\ps相框\\图片".into(),
    }).unwrap();
    save_folder(&conn, "本地素材\\PS精选相框", Some("本地素材\\ps相框")).unwrap();
    assert_eq!(get(&conn, &nested.id).unwrap().folder, "本地素材\\PS精选相框\\图片");
    fs::remove_file(nested_file).unwrap();
    fs::remove_file(original).unwrap();
    assert!(Path::new(&asset.path).is_file());
    fs::remove_file(&asset.path).unwrap();
    fs::remove_dir(destination).unwrap();
    fs::remove_dir(root).unwrap();
}

#[test]
fn external_deletion_hides_only_live_files_and_preserves_the_index() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&root).unwrap();
    let path = root.join("商品.png");
    fs::write(&path, tiny_png()).unwrap();
    let conn = open_in_memory().unwrap();
    let (images, _) = scan_directory(&root, &HashSet::new()).unwrap();
    register_discovered(&conn, images).unwrap();
    let visible = || {
        let mut items = list(&conn, true).unwrap();
        retain_available(&mut items);
        items
    };
    let original = visible().pop().unwrap();
    fs::remove_file(&path).unwrap();
    assert!(visible().is_empty());
    fs::write(&path, tiny_png()).unwrap();
    assert_eq!(visible(), vec![original.clone()]);
    trash(&conn, &original.id).unwrap();
    fs::remove_file(&path).unwrap();
    assert!(visible()[0].deleted_at.is_some());
    fs::remove_dir(root).unwrap();
}

#[test]
fn directory_scan_indexes_videos_once_and_preserves_exclusions() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let generated = root.join("生成素材");
    let outputs = root.join("video_workbench").join("outputs");
    fs::create_dir_all(&generated).unwrap();
    fs::create_dir_all(&outputs).unwrap();
    for ext in ["MP4", "mov", "mkv", "avi", "m4v"] {
        fs::write(generated.join(format!("clip.{ext}")), b"video").unwrap();
    }
    fs::write(outputs.join("result.webm"), b"video").unwrap();
    fs::write(outputs.join("empty.mp4"), b"").unwrap();
    let conn = open_in_memory().unwrap();
    let (files, skipped) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
    assert_eq!(skipped, 1);
    conn.execute(
        "INSERT INTO asset_index_exclusions (path) VALUES (?1)",
        [generated.join("clip.avi").to_string_lossy()],
    ).unwrap();
    assert_eq!(register_discovered(&conn, files).unwrap(), 5);
    let items = list(&conn, false).unwrap();
    assert_eq!(items.iter().filter(|a| a.folder == "生成素材").count(), 4);
    assert!(items.iter().any(|a| a.name == "result.webm"));
    let (rescan, _) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
    assert!(rescan.is_empty());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn directory_scan_preserves_existing_assets_and_removed_indexes() {
    let root = std::env::temp_dir().join(format!("xm-图片空间-{}", uuid::Uuid::new_v4()));
    let folder = root.join("素材 子目录");
    fs::create_dir_all(&folder).unwrap();
    let path = folder.join("商品图.PNG");
    fs::write(&path, tiny_png()).unwrap();
    fs::write(folder.join("空文件.png"), b"").unwrap();
    fs::write(root.join("说明.txt"), b"text").unwrap();

    let conn = open_in_memory().unwrap();
    let (images, skipped) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
    assert_eq!(skipped, 1);
    assert_eq!(register_discovered(&conn, images).unwrap(), 1);
    let asset = list(&conn, false).unwrap().pop().unwrap();
    assert_eq!(asset.folder, "素材 子目录");
    assert!(asset.size > 0);

    let thumbnail = preview(&path, true).unwrap();
    assert_eq!((thumbnail.width, thumbnail.height), (320, 240));
    let png = thumbnail
        .data_url
        .strip_prefix("data:image/png;base64,")
        .unwrap();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png)
        .unwrap();
    let rendered = image::load_from_memory(&bytes).unwrap();
    assert_eq!((rendered.width(), rendered.height()), (256, 192));

    update(
        &conn,
        &asset.id,
        AssetUpdateInput {
            name: "已重命名".into(),
            folder: "自定义分类".into(),
            favorite: None,
        },
    )
    .unwrap();
    trash(&conn, &asset.id).unwrap();
    let (rescan, _) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
    assert_eq!(register_discovered(&conn, rescan).unwrap(), 0);
    let unchanged = get(&conn, &asset.id).unwrap();
    assert_eq!(unchanged.name, "已重命名");
    assert_eq!(unchanged.folder, "自定义分类");
    assert!(unchanged.deleted_at.is_some());

    let (stale_scan, _) = scan_directory(&root, &HashSet::new()).unwrap();
    purge(&conn, &asset.id).unwrap();
    assert_eq!(register_discovered(&conn, stale_scan).unwrap(), 0);
    let (rescan, _) = scan_directory(&root, &indexed_paths(&conn).unwrap()).unwrap();
    assert!(rescan.is_empty());
    assert!(path.is_file());
    import(
        &conn,
        "manual",
        AssetImportInput {
            path: path.to_string_lossy().into_owned(),
            name: None,
            folder: String::new(),
        },
    )
    .unwrap();
    assert_eq!(list(&conn, false).unwrap().len(), 1);
    assert!(scan_directory(&root.join("不存在"), &HashSet::new()).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn zoom_preview_keeps_long_image_detail_within_pixel_budget() {
    assert_eq!(canvas_preview_edge(1603, 39900, 1200), 1200);
    assert_eq!(canvas_preview_edge(1603, 39900, 16384), 16384);
    assert_eq!(canvas_preview_edge(39900, 1603, u32::MAX), 16384);
    assert_eq!(canvas_preview_edge(9480, 11283, u32::MAX), 4096);
    assert_eq!(canvas_preview_edge(1, u32::MAX, u32::MAX), 32768);

    let root = std::env::temp_dir().join(format!("xm-zoom-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let path = root.join("detail.png");
    image::GrayImage::from_pixel(256, 6400, image::Luma([60]))
        .save(&path)
        .unwrap();
    let cache = root.join("cache");
    let registry = PreviewRegistry::default();
    for (edge, expected) in [(1200, (48, 1200)), (4096, (164, 4096))] {
        let preview = canvas_preview_for_protocol(&path, &cache, edge, &registry).unwrap();
        assert_eq!((preview.width, preview.height), (256, 6400));
        let entry = registry.resolve(preview.preview_token.as_deref().unwrap()).unwrap();
        assert_eq!(image::image_dimensions(entry.path).unwrap(), expected);
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn canvas_preview_preserves_original_dimensions_and_file_size() {
    let root = std::env::temp_dir().join(format!("xm-preview-{}", uuid::Uuid::new_v4()));
    let cache = root.join("cache");
    fs::create_dir_all(&root).unwrap();

    let small_path = root.join("small.png");
    image::RgbImage::from_pixel(32, 24, image::Rgb([220, 140, 80]))
        .save(&small_path)
        .unwrap();
    let small = canvas_preview(&small_path, &cache, 1024).unwrap();
    assert_eq!((small.width, small.height), (32, 24));
    assert_eq!(
        small.file_size_bytes,
        Some(fs::metadata(&small_path).unwrap().len())
    );

    let opaque_path = root.join("large-opaque.png");
    let mut opaque_img = image::RgbaImage::from_pixel(2400, 1600, image::Rgba([220, 140, 80, 255]));
    opaque_img.put_pixel(10, 10, image::Rgba([30, 60, 90, 255]));
    image::DynamicImage::ImageRgba8(opaque_img)
        .save_with_format(&opaque_path, ImageFormat::Png)
        .unwrap();

    let first = canvas_preview(&opaque_path, &cache, 1024).unwrap();
    assert_eq!((first.width, first.height), (2400, 1600));
    assert_eq!(
        first.file_size_bytes,
        Some(fs::metadata(&opaque_path).unwrap().len())
    );
    assert!(first.data_url.starts_with("data:image/jpeg;base64,"));
    let decoded = image::load_from_memory(
        &base64::engine::general_purpose::STANDARD
            .decode(first.data_url.strip_prefix("data:image/jpeg;base64,").unwrap())
            .unwrap(),
    )
    .unwrap();
    assert!(decoded.width() <= 1024 && decoded.height() <= 1024);

    let cached = canvas_preview(&opaque_path, &cache, 1024).unwrap();
    assert_eq!((cached.width, cached.height), (2400, 1600));
    assert_eq!(cached.file_size_bytes, first.file_size_bytes);
    assert_eq!(cached.data_url, first.data_url);

    let transparent_path = root.join("large-alpha.png");
    let mut alpha_img = image::RgbaImage::from_pixel(1600, 1600, image::Rgba([120, 200, 150, 255]));
    alpha_img.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
    image::DynamicImage::ImageRgba8(alpha_img)
        .save_with_format(&transparent_path, ImageFormat::Png)
        .unwrap();
    let alpha_preview = canvas_preview(&transparent_path, &cache, 1024).unwrap();
    assert_eq!((alpha_preview.width, alpha_preview.height), (1600, 1600));
    assert_eq!(
        alpha_preview.file_size_bytes,
        Some(fs::metadata(&transparent_path).unwrap().len())
    );
    assert!(alpha_preview.data_url.starts_with("data:image/png;base64,"));

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn canvas_preview_protocol_registers_tokens_without_base64_and_bounds_registry() {
    let root = std::env::temp_dir().join(format!("xm-proto-{}", uuid::Uuid::new_v4()));
    let cache = root.join("cache");
    fs::create_dir_all(&root).unwrap();
    let registry = PreviewRegistry::default();

    let small_path = root.join("small.png");
    image::RgbImage::from_pixel(48, 36, image::Rgb([180, 120, 90]))
        .save(&small_path)
        .unwrap();
    let small = canvas_preview_for_protocol(&small_path, &cache, 1024, &registry).unwrap();
    assert!(small.data_url.is_empty());
    let small_token = small.preview_token.as_deref().unwrap();
    assert!(small_token.ends_with(".png"));
    let resolved_small = registry.resolve(small_token).unwrap();
    assert_eq!(resolved_small.path, small_path);
    assert_eq!(resolved_small.mime, "image/png");

    let large_path = root.join("large.png");
    let mut large_img = image::RgbaImage::from_pixel(1800, 1200, image::Rgba([20, 80, 160, 255]));
    large_img.put_pixel(1, 1, image::Rgba([200, 10, 40, 255]));
    image::DynamicImage::ImageRgba8(large_img)
        .save_with_format(&large_path, ImageFormat::Png)
        .unwrap();
    let large = canvas_preview_for_protocol(&large_path, &cache, 1024, &registry).unwrap();
    assert!(large.data_url.is_empty());
    assert_eq!((large.width, large.height), (1800, 1200));
    let large_token = large.preview_token.as_deref().unwrap();
    let original = register_canvas_original(&large_path, &registry).unwrap();
    assert_ne!(original, large_token);
    assert_eq!(registry.resolve(&original).unwrap().path, large_path);
    assert_eq!(register_canvas_original(&large_path, &registry).unwrap(), original);
    assert!(large_token.ends_with(".jpg"));
    let resolved_large = registry.resolve(large_token).unwrap();
    assert!(resolved_large.path.starts_with(&cache));
    assert!(resolved_large.path.is_file());
    assert_eq!(resolved_large.mime, "image/jpeg");

    // 非法 token 必须被拒绝
    assert!(registry.resolve("../secret.png").is_none());
    assert!(registry.resolve("a/b.png").is_none());
    assert!(registry.resolve("").is_none());

    // 注册表容量上限淘汰最旧条目
    let bounded = PreviewRegistry::default();
    bounded.register_with_limit("a.jpg".into(), PreviewFileEntry { path: small_path.clone(), mime: "image/jpeg" }, 2);
    bounded.register_with_limit("b.jpg".into(), PreviewFileEntry { path: small_path.clone(), mime: "image/jpeg" }, 2);
    bounded.register_with_limit("a.jpg".into(), PreviewFileEntry { path: small_path.clone(), mime: "image/jpeg" }, 2);
    bounded.register_with_limit("c.jpg".into(), PreviewFileEntry { path: small_path, mime: "image/jpeg" }, 2);
    assert!(bounded.resolve("a.jpg").is_none());
    assert!(bounded.resolve("b.jpg").is_some());
    assert!(bounded.resolve("c.jpg").is_some());

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn canvas_preview_thumb_reuses_1200_cache_and_keeps_original_metadata() {
    let root = std::env::temp_dir().join(format!("xm-lod-{}", uuid::Uuid::new_v4()));
    let cache = root.join("cache");
    fs::create_dir_all(&root).unwrap();
    let registry = PreviewRegistry::default();

    let opaque_path = root.join("hero-4k.png");
    let mut opaque_img = image::RgbaImage::from_pixel(2400, 1600, image::Rgba([60, 120, 210, 255]));
    opaque_img.put_pixel(100, 100, image::Rgba([240, 80, 40, 255]));
    image::DynamicImage::ImageRgba8(opaque_img)
        .save_with_format(&opaque_path, ImageFormat::Png)
        .unwrap();
    let orig_size = fs::metadata(&opaque_path).unwrap().len();

    let full = canvas_preview_for_protocol(&opaque_path, &cache, 1200, &registry).unwrap();
    let thumb = canvas_preview_for_protocol(&opaque_path, &cache, 384, &registry).unwrap();
    assert_eq!((full.width, full.height), (2400, 1600));
    assert_eq!((thumb.width, thumb.height), (2400, 1600));
    assert_eq!(thumb.file_size_bytes, Some(orig_size));

    let full_entry = registry.resolve(full.preview_token.as_deref().unwrap()).unwrap();
    let thumb_entry = registry.resolve(thumb.preview_token.as_deref().unwrap()).unwrap();
    assert_ne!(full_entry.path, thumb_entry.path);
    assert_eq!(thumb_entry.mime, "image/jpeg");

    let thumb_decoded = image::open(&thumb_entry.path).unwrap();
    assert!(thumb_decoded.width() <= 384 && thumb_decoded.height() <= 384);
    assert_eq!((thumb_decoded.width(), thumb_decoded.height()), (384, 256));

    let alpha_path = root.join("sticker.png");
    let mut alpha_img = image::RgbaImage::from_pixel(1600, 1600, image::Rgba([100, 180, 120, 255]));
    alpha_img.put_pixel(5, 5, image::Rgba([0, 0, 0, 0]));
    image::DynamicImage::ImageRgba8(alpha_img)
        .save_with_format(&alpha_path, ImageFormat::Png)
        .unwrap();
    let _full_alpha = canvas_preview_for_protocol(&alpha_path, &cache, 1200, &registry).unwrap();
    let thumb_alpha = canvas_preview_for_protocol(&alpha_path, &cache, 384, &registry).unwrap();
    let alpha_entry = registry.resolve(thumb_alpha.preview_token.as_deref().unwrap()).unwrap();
    assert_eq!(alpha_entry.mime, "image/png");
    let alpha_decoded = image::open(&alpha_entry.path).unwrap();
    assert_eq!((alpha_decoded.width(), alpha_decoded.height()), (384, 384));

    fs::remove_dir_all(root).unwrap();
}
