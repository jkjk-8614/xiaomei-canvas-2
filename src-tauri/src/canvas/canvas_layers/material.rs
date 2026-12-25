use super::*;

pub(super) fn generate_material(
    settings: &LayerJobSettings,
    dir: &Path,
    size: [u32; 2],
    url: &str,
    key: &str,
) -> AppResult<LayerOutput> {
    let prompt = material_prompt(&settings.material_notes);
    let mut response = image_client::edit_canvas_image_bytes(
        url,
        key,
        CanvasImageRequest {
            model: &settings.image.model,
            prompt: &prompt,
            size: None,
            gemini_image_size: None,
            quality: None,
            count: 1,
            source: fs::read(dir.join("source.png"))?,
            mask: None,
        },
    ).map_err(invalid)?;
    let bytes = response.pop().ok_or_else(|| invalid("模型没有返回材质 ID 图片"))?;
    let map = normalize_material(read_canvas_edit_image(Cursor::new(bytes))?, size)?;
    let path = dir.join("material-id.png");
    fs::write(&path, png_bytes(map)?)?;
    Ok(LayerOutput {
        uid: None,
        hidden: true,
        name: "材质 ID".into(),
        description: "材质分区选色图".into(),
        background: false,
        path: Some(path.to_string_lossy().into_owned()),
        warning: None,
        attempts: 1,
    })
}

const MATERIAL_COLORS: [[u8; 3]; 9] = [
    [0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0],
    [255, 0, 255], [0, 255, 255], [255, 128, 0], [128, 0, 255],
];

pub(super) fn material_prompt(notes: &str) -> String {
    let palette = MATERIAL_COLORS[1..].iter()
        .map(|[r, g, b]| format!("#{r:02X}{g:02X}{b:02X}"))
        .collect::<Vec<_>>().join("、");
    format!("将输入图转换为一张用于 Photoshop 选区的材质 ID 通道图（Material ID / Clown Pass）。
严格保持原画幅、构图、位置、透视、轮廓、细小零件、孔洞和缝隙，不要添加、移动或重绘物体。
按可见材质和表面处理分区，同材质同处理使用同色，忽略光照导致的色差。不同材质和指定独立部件分色，邻接区域颜色明显不同。
分区补充要求：{}
背景统一纯黑 #000000。主体仅用以下不透明纯色：{palette}。玻璃也填满纯色。
消除纹理、光影、高光、反射、折射、渐变、噪点和环境遮蔽。边缘精确硬切，不描边、不羽化。
仅输出一张平面色块图，不要文字、标注、图例、色卡、水印或边框。", notes.trim())
}

pub(super) fn normalize_material(image: DynamicImage, [w, h]: [u32; 2]) -> AppResult<RgbaImage> {
    let mut map = image.into_rgba8();
    let mut foreground = false;
    for pixel in map.pixels_mut() {
        let [r, g, b, a] = pixel.0;
        let [red, green, blue] = if a < 128 {
            MATERIAL_COLORS[0]
        } else {
            *MATERIAL_COLORS.iter().min_by_key(|color| {
                let square = |x: u8, y: u8| i32::from(x.abs_diff(y)).pow(2);
                square(r, color[0]) + square(g, color[1]) + square(b, color[2])
            }).unwrap()
        };
        foreground |= [red, green, blue] != MATERIAL_COLORS[0];
        pixel.0 = [red, green, blue, 255];
    }
    if !foreground {
        return Err(invalid("材质 ID 只有背景，请检查原图或更换图片编辑模型"));
    }
    if map.dimensions() != (w, h) {
        map = imageops::resize(&map, w, h, imageops::FilterType::Nearest);
    }
    Ok(map)
}
