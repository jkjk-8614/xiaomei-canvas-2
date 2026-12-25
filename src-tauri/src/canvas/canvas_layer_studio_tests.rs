use super::*;
#[test]
fn original_colors_and_transparency_survive_mask() {
    let source = RgbaImage::from_pixel(3, 1, Rgba([23, 45, 78, 210]));
    let mask = RgbaImage::from_fn(3, 1, |x, _| Rgba([if x == 0 { 255 } else { 0 }; 4]));
    let out = extract(source.clone(), mask).unwrap();
    assert_eq!(out[(0, 0)], source[(0, 0)]);
    assert_eq!(out[(1, 0)][3], 0);
    for p in [[0, 0, 0, 255], [255; 4], [230, 10, 30, 255]] {
        assert!(extract(source.clone(), RgbaImage::from_pixel(3, 1, Rgba(p))).is_err())
    }
}
#[test]
fn transforms_visibility_and_zip_use_the_same_scene() {
    let dir =
        std::env::temp_dir().join(format!("xiaomei-studio-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = save(&dir, RgbaImage::from_pixel(6, 4, Rgba([99, 110, 21, 255]))).unwrap();
    let mut p = Plane {
        group: None,
        group_name: None,
        order: None,
        restore_at: None,
        kind: None,
        adjustments: None,
        text_data: None,
        uid: "0".into(),
        name: "物件/前景".into(),
        versions: vec![path.clone()],
        version: 0,
        hidden: false,
        locked: false,
        x: 1.,
        y: 0.,
        rotation: 0.,
        scale: 1.,
        feather: 0.,
        opacity: 0.5,
        sources: vec![],
    };
    p.validate(&dir).unwrap();
    let size = [6, 4];
    let out = p.raster(size).unwrap();
    assert_eq!(out[(0, 1)][3], 0);
    assert_eq!(out[(1, 1)], Rgba([99, 110, 21, 128]));
    let jpeg = dir.join("test.jpg");
    let png = dir.join("test.png");
    export_flat(&png, &[p.clone()], size, 3, false).unwrap();
    assert_eq!(image::image_dimensions(&png).unwrap(), (18, 12));
    assert_eq!(load(&png).unwrap().into_rgba8()[(0, 0)][3], 0);
    p.hidden = true;
    export_flat(&jpeg, &[p.clone()], size, 2, true).unwrap();
    assert_eq!(image::image_dimensions(&jpeg).unwrap(), (12, 8));
    assert_eq!(load(&jpeg).unwrap().into_rgb8()[(0, 0)][0], 255);
    assert!(export_flat(&png, &[p.clone()], [4096, 4096], 4, false).is_err());
    fs::remove_file(jpeg).unwrap();
    fs::remove_file(png).unwrap();
    let dest = dir.join("test.zip");
    with_render(&dir, size, &[p.clone()], |layers| {
        assert!(flatten(size, &layers)?.pixels().all(|p| p[3] == 0));
        export(&dest, "zip", None, size, layers)
    })
    .unwrap();
    let bytes = fs::read(&dest).unwrap();
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    assert_eq!(
        archive.by_index(0).unwrap().name().unwrap(),
        "01-物件_前景.png"
    );
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    p.version = 1;
    assert!(p.validate(&dir).is_err());
    fs::remove_file(dest).unwrap();
    fs::remove_file(path).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn background_uses_generated_content_only_under_the_foreground() {
    let dir = std::env::temp_dir().join(format!("xiaomei-bg-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let original = dir.join("source.png");
    let source = RgbaImage::from_pixel(4, 4, Rgba([70, 130, 10, 255]));
    source.save(&original).unwrap();
    let plate = save(&dir, RgbaImage::from_pixel(4, 4, Rgba([255; 4]))).unwrap();
    let front = save(
        &dir,
        RgbaImage::from_fn(
            4,
            4,
            |x, y| if x == y { source[(x, y)] } else { Rgba([0; 4]) },
        ),
    )
    .unwrap();
    let mut job:LayerJob=serde_json::from_value(serde_json::json!({
        "id":"test","updatedAt":0,"status":"complete","size":[4,4],
        "settings":{"analysis":{"providerId":"v","model":"v"},"image":{"providerId":"i","model":"i"},"preserve":true,"resolution":"auto","concurrency":1,"maxRetries":0},
        "layers":[{"name":"底图","description":"底图","background":true,"attempts":1,"path":plate},
        {"name":"主体","description":"主体","background":false,"attempts":1,"path":front}]
    })).unwrap();
    assert!(!job.settings.include_material_id);
    job.settings.include_material_id = true;
    let mut pass = job.layers[0].clone();
    pass.hidden = true;
    pass.background = false;
    pass.name = "材质 ID".into();
    job.layers.push(pass);
    let mut job = decode(&encode(&job).unwrap()).unwrap();
    assert!(job.settings.include_material_id && job.layers[2].hidden);
    restore_background(&mut job, &dir, None).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE canvas_layer_jobs(id TEXT PRIMARY KEY,active INTEGER,snapshot TEXT,updated_at INTEGER);INSERT INTO canvas_layer_jobs VALUES ('test',1,'{}',0);").unwrap();
    let mut pending = job.clone();
    job.revision = 1;
    job.status = JobStatus::Interrupted;
    update(&conn, &mut job).unwrap();
    assert!(update(&conn, &mut pending).is_err());
    let result = job.layers[0].path.clone().unwrap();
    let bg = load(&result).unwrap().into_rgba8();
    assert_eq!(bg[(1, 1)], Rgba([255; 4]));
    assert_eq!(bg[(2, 1)], source[(2, 1)]);
    assert_eq!(flatten([4, 4], &job.layers).unwrap(), source);
    for file in [original, plate.into(), front.into(), result.into()] {
        fs::remove_file(file).unwrap()
    }
    fs::remove_dir(dir).unwrap();
}

#[test]
fn color_adjustments_and_trim_preserve_transparency() {
    let mut img = RgbaImage::new(10, 10);
    img.put_pixel(4, 5, Rgba([100, 120, 140, 255]));
    let adj = ColorAdjustments {
        brightness: 20.0,
        contrast: 10.0,
        saturation: -50.0,
        hue: 0.0,
        temperature: 25.0,
    };
    assert!(!adj.is_neutral());
    apply_color_adjustments(&mut img, &adj);
    assert_eq!(img.get_pixel(0, 0)[3], 0);
    let edited = img.get_pixel(4, 5);
    assert_eq!(edited[3], 255);
    assert!(edited[0] > 100);
    let trimmed = trim_transparent_bounds(&img);
    assert!(trimmed.width() <= 10 && trimmed.height() <= 10);
    assert!(trimmed.pixels().any(|p| p[3] == 255));
}

#[test]
fn old_settings_keep_original_generation_behavior() {
    let settings:LayerJobSettings=serde_json::from_str(r#"{"analysis":{"providerId":"v","model":"v"},"image":{"providerId":"i","model":"i"},"layerCount":null,"resolution":"2K","concurrency":3,"maxRetries":1}"#).unwrap();
    assert!(!settings.preserve);
}
