use super::*;

#[test]
fn history_drag_rejects_missing_and_non_image_files() {
    let file = std::env::temp_dir().join(format!("{}.txt", uuid::Uuid::new_v4()));
    fs::write(&file, b"text").unwrap();
    assert!(history_image_file(&file).is_err());
    fs::remove_file(&file).unwrap();
    assert!(history_image_file(&file.with_extension("png")).is_err());
}

#[cfg(windows)]
#[test]
fn history_drag_offers_original_files_at_each_resolution() {
    use windows::Win32::{
        System::{
            Com::{CoTaskMemFree, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
            Ole::{CF_HDROP, OleInitialize, OleUninitialize},
        },
        UI::Shell::{IShellItemArray, SHCreateShellItemArrayFromDataObject, SIGDN_FILESYSPATH},
    };
    unsafe { OleInitialize(None).unwrap() };
    for edge in [1024, 2048, 4096] {
        let file = std::env::temp_dir().join(format!("原图 {}.png", uuid::Uuid::new_v4()));
        let height = edge * 9 / 16;
        image::GrayImage::new(edge, height).save(&file).unwrap();
        let original = history_image_file(&file).unwrap();
        let data = history_drag_data(&original).unwrap();
        let format = FORMATETC {
            cfFormat: CF_HDROP.0,
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
            ptd: std::ptr::null_mut(),
        };
        let received = unsafe {
            data.QueryGetData(&format).ok().unwrap();
            let items: IShellItemArray = SHCreateShellItemArrayFromDataObject(&data).unwrap();
            assert_eq!(items.GetCount().unwrap(), 1);
            let name = items.GetItemAt(0).unwrap().GetDisplayName(SIGDN_FILESYSPATH).unwrap();
            let path = PathBuf::from(name.to_string().unwrap());
            CoTaskMemFree(Some(name.0.cast()));
            path
        };
        assert_eq!(fs::canonicalize(&received).unwrap(), original);
        assert_eq!(image::image_dimensions(received).unwrap(), (edge, height));
        fs::remove_file(file).unwrap();
    }
    unsafe { OleUninitialize() };
}

#[test]
fn canvas_reads_image_content_even_with_a_png_suffix() {
    let file = std::env::temp_dir().join(format!("canvas-{}.png", uuid::Uuid::new_v4()));
    let path = file.to_str().unwrap();
    let image = image::RgbImage::new(9, 5);
    for format in [ImageFormat::Jpeg, ImageFormat::WebP, ImageFormat::Png] {
        image.save_with_format(&file, format).unwrap();
        assert_eq!(canvas_dimensions(path).unwrap(), (9, 5));
        assert_eq!(open_image(path).unwrap().dimensions(), (9, 5));
    }
    fs::write(&file, b"invalid image").unwrap();
    assert!(canvas_dimensions(path).is_err());
    assert!(open_image(path).unwrap_err().to_string().contains(path));
    fs::remove_file(file).unwrap();
}

#[test]
fn erase_upload_is_transparent_only_on_strokes() {
    let strokes = serde_json::from_value::<Vec<MaskStroke>>(json!([{
        "erase": false, "size": 0.18, "points": [{"x": 0.4, "y": 0.5}, {"x": 0.6, "y": 0.5}]
    }])).unwrap();
    let mask = rasterize_mask(80, 60, &strokes, 0.0..=1.0, None).unwrap();
    let png = png_bytes(&DynamicImage::ImageRgba8(erase_upload_mask(&mask))).unwrap();
    let encoded = read_canvas_edit_image(Cursor::new(png)).unwrap().into_rgba8();
    assert_eq!(encoded.dimensions(), (80, 60));
    assert_eq!(encoded.get_pixel(40, 30)[3], 0);
    assert_eq!(encoded.get_pixel(0, 0)[3], 255);
    assert_eq!(encoded.get_pixel(40, 40)[3], 255);
}

#[test]
fn erase_preserves_unmarked_rgba_when_model_changes_size() {
    let mut image = RgbaImage::from_pixel(5, 4, Rgba([1, 3, 5, 7]));
    let original = image.clone();
    let mut mask = image::GrayImage::new(5, 4);
    mask.put_pixel(0, 0, image::Luma([255]));
    mask.put_pixel(3, 2, image::Luma([255]));
    let generated = RgbaImage::from_pixel(2, 2, Rgba([70, 71, 72, 255]));
    apply_erase_result(&mut image, &mask, &generated);
    assert_eq!(image.dimensions(), (5, 4));
    for (x, y, pixel) in image.enumerate_pixels() {
        let expected = if mask.get_pixel(x, y)[0] == 255 { generated.get_pixel(0, 0) }
            else { original.get_pixel(x, y) };
        assert_eq!(pixel, expected);
    }
}

#[test]
fn color_adjustment_preserves_light_and_alpha() {
    let original = Rgba([45, 130, 80, 190]);
    let mut source = RgbaImage::from_pixel(2, 2, original);
    let reference = RgbaImage::from_pixel(2, 2, Rgba([160, 95, 90, 255]));
    source.put_pixel(1, 1, Rgba([50, 60, 70, 0]));
    transfer_color(&mut source, &reference, 0.8, true);
    let adjusted = source.get_pixel(0, 0);
    assert_ne!(adjusted, &original);
    let codes = srgb_linear_codes();
    assert!((srgb_to_lab(adjusted, &codes)[0] - srgb_to_lab(&original, &codes)[0]).abs() < 0.5);
    assert_eq!(adjusted[3], original[3]);
    assert_eq!(source.get_pixel(1, 1), &Rgba([50, 60, 70, 0]));
}

#[test]
fn color_adjustment_matches_reference_statistics_and_strength() {
    let source = RgbaImage::from_fn(4, 1, |x, _| {
        if x == 3 { Rgba([255; 4]) } else { Rgba([0, 126, 127, 255]) }
    });
    let reference = RgbaImage::from_fn(80, 60, |x, y| {
        match y * 80 + x {
            0..3520 => Rgba([254, 164, 0, 255]),
            3520..4720 => Rgba([253, 253, 0, 255]),
            _ => Rgba([201, 201, 0, 255]),
        }
    });
    let mut adjusted = source.clone();
    transfer_color(&mut adjusted, &reference, 0., false);
    assert_eq!(adjusted, source);
    transfer_color(&mut adjusted, &reference, 0.8, true);
    assert_eq!(*adjusted.get_pixel(0, 0), Rgba([128, 113, 0, 255]));
    assert_eq!(*adjusted.get_pixel(3, 0), Rgba([255, 224, 105, 255]));
    let mut adjusted = source;
    transfer_color(&mut adjusted, &reference, 1., false);
    assert_eq!(*adjusted.get_pixel(0, 0), Rgba([219, 180, 0, 255]));
    assert_eq!(*adjusted.get_pixel(3, 0), Rgba([255, 205, 40, 255]));
}

#[test]
fn fusion_updates_only_the_selected_region() {
    let old = Rgba([6, 40, 90, 255]);
    let new = Rgba([99, 88, 77, 255]);
    let mut image = RgbaImage::from_pixel(10, 10, old);
    let patch = RgbaImage::from_pixel(2, 2, new);
    merge_patch(
        &mut image,
        &patch,
        Region {
            x: 0.2,
            y: 0.2,
            width: 0.6,
            height: 0.6,
        },
        0.5,
        None,
    )
    .unwrap();
    assert_eq!(*image.get_pixel(5, 5), new);
    assert_eq!(*image.get_pixel(1, 5), old);
    assert_eq!(*image.get_pixel(2, 5), old);
}

#[test]
fn fusion_locates_an_edited_crop_and_rejects_an_ambiguous_patch() {
    let base = RgbaImage::from_fn(100, 76, |x, y| {
        Rgba([
            (x * 19 + y * 11) as u8,
            (x * x + y * 31) as u8,
            (y * y + x * 5) as u8,
            255,
        ])
    });
    let mut crop = image::imageops::crop_imm(&base, 37, 23, 24, 22).to_image();
    crop.put_pixel(12, 11, Rgba([255, 0, 0, 255]));
    let region = locate_fusion_patch(&base, &crop, None).unwrap();
    assert_eq!(region.pixels(100, 76).unwrap(), (37, 23, 24, 22));

    let mut repeated = RgbaImage::new(100, 76);
    image::imageops::replace(&mut repeated, &crop, 4, 5);
    image::imageops::replace(&mut repeated, &crop, 59, 43);
    assert!(locate_fusion_patch(&repeated, &crop, None).is_none());
    assert!(
        locate_fusion_patch(&base, &RgbaImage::from_pixel(24, 22, Rgba([40, 50, 60, 255])), None)
            .is_none()
    );
}

#[test]
fn fusion_overlays_ordered_regions_in_one_full_size_image() {
    let folder = std::env::temp_dir().join(format!("canvas-fusion-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&folder).unwrap();
    let red = Rgba([250, 15, 10, 255]);
    let blue = Rgba([15, 10, 250, 255]);
    let background = Rgba([225, 225, 225, 255]);
    let make_patch = |name: &str, color, x, y| {
        let path = folder.join(name);
        RgbaImage::from_pixel(6, 6, color).save(&path).unwrap();
        FusionPatch {
            path: path.to_string_lossy().into_owned(),
            region: Some(Region { x, y, width: 0.5, height: 0.5 }),
            adjustment: None,
            mask: None,
        }
    };
    let result = merge_fusion_patches(
        RgbaImage::from_pixel(12, 12, background),
        vec![make_patch("a.png", red, 0.0, 0.0), make_patch("b.png", blue, 0.25, 0.25)],
        FusionOverlap::Ordered,
        FusionRender { feather_pixels: Some(1.0), ..Default::default() },
    );
    fs::remove_dir_all(&folder).unwrap();
    let result = result.unwrap();
    assert_eq!(result.dimensions(), (12, 12));
    assert_eq!(*result.get_pixel(2, 2), red);
    assert_eq!(*result.get_pixel(4, 4), blue);
    assert_eq!(*result.get_pixel(11, 11), background);
    assert_eq!(*result.get_pixel(0, 0), background);
}

#[test]
fn fusion_transforms_the_region_and_preserves_the_rest_of_the_image() {
    let base = RgbaImage::from_pixel(12, 12, Rgba([230, 230, 230, 255]));
    let red = Rgba([220, 30, 60, 255]);
    let patch = RgbaImage::from_pixel(4, 2, red);
    let region = Region {
        x: 2. / 12., y: 2. / 12., width: 4. / 12., height: 2. / 12.,
    };
    let mut output = base.clone();
    merge_adjusted_patch(
        &mut output, &base, &patch, region,
        (Some(&FusionAdjustment { offset_x: 3., offset_y: 2., rotation: 90., ..Default::default() }), None),
        FusionRender { feather_pixels: Some(0.), ..Default::default() }, None,
    ).unwrap();
    for (x, y, actual) in output.enumerate_pixels() {
        let expected = if (6..8).contains(&x) && (3..7).contains(&y) { &red } else { base.get_pixel(x, y) };
        assert_eq!(actual, expected, "pixel ({x}, {y})");
    }
}

#[test]
fn fusion_checks_actual_changed_pixels_for_overlap() {
    let white = Rgba([240, 240, 240, 255]);
    let red = Rgba([220, 30, 60, 255]);
    let blue = Rgba([20, 50, 210, 255]);
    let original = RgbaImage::from_pixel(8, 8, white);
    let mut output = original.clone();
    let mut occupied = image::GrayImage::new(8, 8);
    let region = Region { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    let adjustment = FusionAdjustment { changed_only: true, ..Default::default() };
    let mut first = RgbaImage::from_pixel(4, 4, white);
    first.put_pixel(1, 1, red);
    let mut second = RgbaImage::from_pixel(4, 4, white);
    second.put_pixel(2, 2, blue);
    for patch in [&first, &second] {
        merge_adjusted_patch(&mut output, &original, patch, region, (Some(&adjustment), None), FusionRender { feather_pixels: Some(0.), ..Default::default() }, Some(&mut occupied)).unwrap();
    }
    assert_eq!(*output.get_pixel(3, 3), red);
    assert_eq!(*output.get_pixel(4, 4), blue);
    assert_eq!(*output.get_pixel(2, 2), white);
    assert!(merge_adjusted_patch(&mut output, &original, &first, region, (Some(&adjustment), None), FusionRender { feather_pixels: Some(0.), ..Default::default() }, Some(&mut occupied)).is_err());
}

#[test]
fn fusion_applies_a_saved_mask_in_original_coordinates() {
    let background = Rgba([30, 70, 90, 255]);
    let foreground = Rgba([235, 111, 28, 255]);
    let original = RgbaImage::from_pixel(100, 80, background);
    let patch = RgbaImage::from_pixel(60, 40, foreground);
    let region = Region { x: 0.2, y: 0.25, width: 0.6, height: 0.5 };
    let mask: Vec<MaskStroke> = serde_json::from_value(json!([
        {"erase":false,"size":0.8,"points":[{"x":0.23,"y":0.5},{"x":0.75,"y":0.5}]},
        {"erase":true,"size":0.25,"points":[{"x":0.5,"y":0.3},{"x":0.5,"y":0.7}]}
    ])).unwrap();
    let mut output = original.clone();
    merge_adjusted_patch(
        &mut output, &original, &patch, region,
        (Some(&FusionAdjustment { offset_x: 5., ..Default::default() }), Some(&mask)),
        FusionRender { feather_pixels: Some(0.), ..Default::default() }, None,
    ).unwrap();
    assert_eq!(*output.get_pixel(36, 31), foreground);
    assert_eq!(*output.get_pixel(65, 42), foreground);
    assert_eq!(*output.get_pixel(50, 40), background);
    assert_eq!(*output.get_pixel(36, 22), background);
    assert_eq!(*output.get_pixel(81, 42), background);
    let mut empty = original.clone();
    merge_adjusted_patch(
        &mut empty, &original, &patch, region, (None, Some(&[])), FusionRender { feather_pixels: Some(0.), ..Default::default() }, None,
    ).unwrap();
    assert_eq!(empty, original);
}

#[test]
fn fusion_cancellation_covers_prepared_and_running_jobs() {
    let jobs = CanvasFusionJobs::default();
    let queued = jobs.prepare().unwrap();
    assert!(jobs.cancel(queued).unwrap());
    assert!(jobs.claim(queued).is_err());

    let running = jobs.prepare().unwrap();
    let job = jobs.claim(running).unwrap();
    assert!(jobs.claim(running).is_err());
    assert!(jobs.cancel(running).unwrap());
    assert!(ensure_fusion_running(Some(&job.cancelled)).is_err());

    let cancelled_output = std::env::temp_dir().join(format!("canvas-fusion-{running}.png"));
    let result = DynamicImage::new_rgba8(4, 4);
    assert_eq!(save_canvas_edit(&result, &cancelled_output, Some(&job)).unwrap_err().to_string(), "已取消融合");
    assert!(!cancelled_output.exists());

    let completed = jobs.prepare().unwrap();
    let job = jobs.claim(completed).unwrap();
    let output = std::env::temp_dir().join(format!("canvas-fusion-{completed}.png"));
    save_canvas_edit(&result, &output, Some(&job)).unwrap();
    assert!(!jobs.cancel(completed).unwrap());
    assert!(output.is_file());
    fs::remove_file(output).unwrap();
}

#[test]
fn poisson_fusion_retains_background_texture_and_transfers_local_edges() {
    let base = RgbaImage::from_fn(112, 96, |x, _| {
        let value = if x % 8 < 4 { 76 } else { 108 };
        Rgba([value, value, value, 255])
    });
    let patch = RgbaImage::from_fn(64, 56, |x, y| {
        let value = if (20..44).contains(&x) && (18..38).contains(&y) { 216 } else { 160 };
        Rgba([value, value, value, 255])
    });
    let region = Region { x: 24. / 112., y: 18. / 96., width: 64. / 112., height: 56. / 96. };
    let mut normal = base.clone();
    let mut poisson = base.clone();
    let render = FusionRender { feather_pixels: Some(0.), ..Default::default() };
    merge_adjusted_patch(&mut normal, &base, &patch, region, (None, None), render, None).unwrap();
    merge_adjusted_patch(
        &mut poisson, &base, &patch, region, (None, None),
        FusionRender { blend_mode: FusionBlend::Poisson, ..render }, None,
    ).unwrap();
    assert_eq!(normal.get_pixel(32, 32)[0], 160);
    assert_eq!(normal.get_pixel(36, 32)[0], 160);
    assert!(poisson.get_pixel(36, 32)[0] > poisson.get_pixel(32, 32)[0] + 20);
    assert!(poisson.get_pixel(48, 44)[0] > poisson.get_pixel(32, 32)[0] + 35);
    assert!(poisson.get_pixel(32, 32)[0] < 105);
    assert_eq!(poisson.dimensions(), base.dimensions());
    for (x, y, actual) in poisson.enumerate_pixels() {
        if !(24..88).contains(&x) || !(18..74).contains(&y) {
            assert_eq!(actual, base.get_pixel(x, y));
        }
    }
}

#[test]
fn poisson_fusion_keeps_mask_holes_and_supports_cancellation() {
    let base = RgbaImage::from_pixel(56, 50, Rgba([110, 105, 100, 255]));
    let patch = RgbaImage::from_fn(40, 40, |x, y| {
        Rgba([if (8..32).contains(&x) && (12..25).contains(&y) { 220 } else { 160 }, 120, 100, 255])
    });
    let region = Region { x: 8. / 56., y: 5. / 50., width: 40. / 56., height: 40. / 50. };
    let mask: Vec<MaskStroke> = serde_json::from_value(json!([
        {"erase":false,"size":0.0,"points":[],"region":{"x":0.1,"y":0.1,"width":0.8,"height":0.8}},
        {"erase":true,"size":0.0,"points":[],"region":{"x":0.45,"y":0.45,"width":0.1,"height":0.1}}
    ])).unwrap();
    let render = FusionRender { blend_mode: FusionBlend::Poisson, feather_pixels: Some(0.), ..Default::default() };
    let mut output = base.clone();
    merge_adjusted_patch(&mut output, &base, &patch, region, (None, Some(&mask)), render, None).unwrap();
    assert_eq!(output.get_pixel(28, 25), base.get_pixel(28, 25));
    assert_eq!(output.get_pixel(9, 22), base.get_pixel(9, 22));
    assert!(output.get_pixel(25, 20)[0] > 115);
    let cancelled = AtomicBool::new(true);
    let result = merge_adjusted_patch(
        &mut output, &base, &patch, region, (None, Some(&mask)),
        FusionRender { cancel: Some(&cancelled), ..render }, None,
    );
    assert_eq!(result.unwrap_err().to_string(), "已取消融合");
}

#[test]
fn protection_crops_painted_pixels_and_keeps_erased_pixels_transparent() {
    let pixel = Rgba([53, 24, 12, 220]);
    let input = DynamicImage::ImageRgba8(RgbaImage::from_pixel(101, 101, pixel));
    let paint = MaskStroke {
        erase: false,
        size: 0.2,
        points: vec![MaskPoint { x: 0.25, y: 0.5 }, MaskPoint { x: 0.75, y: 0.5 }],
        region: None,
    };
    let erase = MaskStroke {
        erase: true,
        size: 0.03,
        points: vec![MaskPoint { x: 0.5, y: 0.5 }],
        region: None,
    };
    let image = protect_image(input, &[paint, erase]).unwrap().into_rgba8();
    assert_eq!(image.dimensions(), (71, 21));
    assert_eq!(*image.get_pixel(10, 10), pixel);
    assert_eq!(image.get_pixel(35, 10)[3], 0);
    assert_eq!(image.get_pixel(0, 0)[3], 0);
}

#[test]
fn protection_rejects_empty_or_fully_erased_masks() {
    let input = DynamicImage::ImageRgba8(RgbaImage::from_pixel(21, 21, Rgba([3, 4, 5, 255])));
    assert!(protect_image(input.clone(), &[]).is_err());
    let point = MaskPoint { x: 0.5, y: 0.5 };
    let paint = MaskStroke {
        erase: false,
        size: 0.1,
        points: vec![point],
        region: None,
    };
    let erase = MaskStroke {
        erase: true,
        size: 0.2,
        points: vec![point],
        region: None,
    };
    assert!(protect_image(input, &[paint, erase]).is_err());
}

#[test]
fn protection_combines_rectangle_brush_and_eraser_in_order() {
    let pixel = Rgba([31, 24, 12, 255]);
    let input = DynamicImage::ImageRgba8(RgbaImage::from_pixel(100, 100, pixel));
    let strokes: Vec<MaskStroke> = serde_json::from_value(json!([
        {"erase":false,"size":0.04,"points":[{"x":0.06,"y":0.46}]},
        {"erase":false,"size":0.0,"points":[],"region":{"x":0.25,"y":0.25,"width":0.5,"height":0.5}},
        {"erase":true,"size":0.1,"points":[{"x":0.5,"y":0.5}]}
    ])).unwrap();
    let image = protect_image(input, &strokes).unwrap().into_rgba8();
    assert_eq!(image.dimensions(), (71, 50));
    assert_eq!(*image.get_pixel(2, 20), pixel);
    assert_eq!(*image.get_pixel(24, 0), pixel);
    assert_eq!(image.get_pixel(45, 25)[3], 0);
    assert_eq!(image.get_pixel(0, 0)[3], 0);
}

#[test]
fn grid_accepts_saved_inputs_and_rejects_too_few_cells() {
    let input: ImageEdit =
        serde_json::from_value(json!({"operation":"grid","sources":["a.png"],"columns":3}))
            .unwrap();
    let ImageEdit::Grid { layout, .. } = input else {
        panic!("expected grid operation");
    };
    assert_eq!(layout.columns, 3);
    assert_eq!(layout.rows, None);

    let input: ImageEdit = serde_json::from_value(json!({
        "operation":"grid","sources":["a.png","b.png","c.png"],
        "columns":2,"rows":1,"cellWidth":120,"cellHeight":60,"gap":8,
    }))
    .unwrap();
    let ImageEdit::Grid { sources, layout } = input else {
        panic!("expected grid operation");
    };
    assert_eq!(layout.cell_width, Some(120));
    assert_eq!(layout.cell_height, Some(60));
    assert_eq!(layout.gap, Some(8));
    let error = image_grid(sources, layout).unwrap_err();
    assert!(error.to_string().contains("至少 2 行"));
}

#[test]
fn grid_scales_the_long_edge_and_keeps_unfilled_cells_transparent() {
    let dir = std::env::temp_dir().join(format!("canvas-grid-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let red = dir.join("red.png");
    let green = dir.join("green.png");
    let red_pixel = Rgba([180, 10, 20, 255]);
    let green_pixel = Rgba([5, 175, 30, 255]);
    RgbaImage::from_pixel(160, 120, red_pixel).save(&red).unwrap();
    RgbaImage::from_pixel(80, 60, green_pixel).save(&green).unwrap();
    let sources = [red.to_string_lossy().into_owned(), green.to_string_lossy().into_owned()];
    let layout = serde_json::from_value(json!({"columns":2,"rows":2,"gap":16,"longEdge":1024})).unwrap();
    let result = image_grid(sources.to_vec(), layout).unwrap();
    assert_eq!(result.dimensions(), (1024, 780));
    assert_eq!(*result.get_pixel(20, 20), red_pixel);
    assert_eq!(*result.get_pixel(880, 20), green_pixel);
    assert_eq!(result.get_pixel(511, 20)[3], 0);
    assert_eq!(result.get_pixel(20, 650)[3], 0);

    let layout = serde_json::from_value(json!({"columns":2,"rows":2,"gap":16,"longEdge":1024,"whiteCanvas":true})).unwrap();
    let result = image_grid(sources.to_vec(), layout).unwrap();
    assert_eq!(result.dimensions(), (1024, 780));
    assert_eq!(*result.get_pixel(511, 20), Rgba([255, 255, 255, 255]));
    assert_eq!(*result.get_pixel(20, 650), Rgba([255, 255, 255, 255]));

    let layout = serde_json::from_value(json!({"columns":2,"rows":2,"cellWidth":160,"cellHeight":120})).unwrap();
    let result = image_grid(sources.to_vec(), layout).unwrap();
    assert_eq!(result.dimensions(), (320, 240));
    assert_eq!(*result.get_pixel(20, 210), Rgba([255, 255, 255, 255]));
    fs::remove_file(red).unwrap();
    fs::remove_file(green).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn batch_stitch_joins_different_screen_sizes_in_order_without_padding() {
    let dir = std::env::temp_dir().join(format!("canvas-strip-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let sections = [
        ("first.png", 160, 120, Rgba([180, 10, 20, 255])),
        ("second.png", 80, 120, Rgba([5, 175, 30, 255])),
        ("last.png", 160, 32, Rgba([20, 50, 180, 128])),
    ];
    let paths: Vec<_> = sections.iter().map(|(name, width, height, color)| {
        let path = dir.join(name);
        RgbaImage::from_pixel(*width, *height, *color).save(&path).unwrap();
        path.to_string_lossy().into_owned()
    }).collect();
    let input = serde_json::from_value(json!({"operation":"stitch_vertical","sources":paths})).unwrap();
    let ImageEdit::StitchVertical { sources } = input else {
        panic!("expected vertical stitch operation");
    };
    assert!(stitch_vertical_strip(&sources[..1]).is_err());
    let stitched = stitch_vertical_strip(&sources).unwrap();
    let png = dir.join("stitched.png");
    save_canvas_edit(&stitched.into(), &png, None).unwrap();
    let result = image::open(&png).unwrap().into_rgba8();
    assert_eq!(result.dimensions(), (160, 392));
    for (start, end, color) in [(0, 120, sections[0].3), (120, 360, sections[1].3), (360, 392, sections[2].3)] {
        assert!((start..end).all(|y| (0..160).all(|x| *result.get_pixel(x, y) == color)));
    }
    fs::remove_file(png).unwrap();
    for path in sources {
        fs::remove_file(path).unwrap();
    }
    fs::remove_dir(dir).unwrap();
}

#[test]
fn batch_stitch_fits_all_twenty_screens_with_one_scale() {
    let (width, heights) = vertical_strip_size(&[(2304, 4096); 20]).unwrap();
    assert!(width < 2304);
    assert_eq!(heights.len(), 20);
    assert!(heights.iter().all(|&h| h == heights[0] && h > 0));
    assert!(u64::from(width) * u64::from(heights.iter().sum::<u32>()) <= 64_000_000);
}

#[test]
fn split_keeps_outer_pixels_and_removes_the_gap_on_each_side_of_cut() {
    assert_eq!(split_intervals(vec![0.75, 0.25], 160, 9).unwrap(), vec![(0, 36), (45, 71), (125, 35)]);
    assert_eq!(split_intervals(Vec::new(), 80, 240).unwrap(), vec![(0, 80)]);
    assert!(split_intervals(vec![0.50, 0.51], 80, 16).is_err());
    assert!(split_intervals(vec![0.0], 80, 0).is_err());
}

#[test]
fn split_saves_a_row_ordered_png_batch_under_the_output_directory() {
    let root = std::env::temp_dir().join(format!("grid-slices-{}", uuid::Uuid::new_v4()));
    let source = RgbaImage::from_fn(12, 8, |x, y| Rgba([x as u8, y as u8, 32, 128]));
    let written = write_grid_slices(&DynamicImage::ImageRgba8(source.clone()), vec![0.5], vec![0.5], 2, &root).unwrap();
    assert_eq!(written.len(), 4);
    let batch = Path::new(&written[0]).parent().unwrap();
    assert_eq!(batch.parent(), Some(root.as_path()));
    for (index, (left, top)) in [(0, 0), (7, 0), (0, 5), (7, 5)].into_iter().enumerate() {
        let path = Path::new(&written[index]);
        assert_eq!(path, batch.join(format!("{}-{}.png", index / 2 + 1, index % 2 + 1)));
        assert_eq!(image::open(path).unwrap().into_rgba8(), image::imageops::crop_imm(&source, left, top, 5, 3).to_image());
        fs::remove_file(path).unwrap();
    }
    fs::remove_dir(batch).unwrap();
    fs::remove_dir(root).unwrap();
}

#[test]
fn protection_mask_keeps_the_source_dimensions_and_exports_black_and_white() {
    let path = std::env::temp_dir().join(format!("protection-mask-{}.png", uuid::Uuid::new_v4()));
    RgbaImage::from_pixel(160, 120, Rgba([4, 99, 132, 255])).save(&path).unwrap();
    let source = path.to_str().unwrap();
    let strokes = [MaskStroke {
        erase: false,
        size: 42.0 / 120.0,
        points: vec![MaskPoint { x: 0.5, y: 0.4 }],
        region: None,
    }];
    let mask = protection_mask(source, &strokes).unwrap().into_luma8();
    assert_eq!(mask.dimensions(), (160, 120));
    assert_eq!(mask.get_pixel(80, 48)[0], 255);
    assert_eq!(mask.get_pixel(80, 70)[0], 0);
    assert_eq!(mask.get_pixel(0, 0)[0], 0);
    assert!(protection_mask(source, &[]).is_err());
    fs::remove_file(path).unwrap();
}
