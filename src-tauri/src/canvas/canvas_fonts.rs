//! The provider renders the background. Only the desktop draws the copy.
use crate::tasks::{Task, TaskKind};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Family {
    pub family: String,
    pub label: String,
    pub supports_zh: bool,
    pub category: &'static str,
    pub face_count: u32,
}

#[cfg_attr(not(windows), allow(dead_code))]
fn contains_any(text: &str, patterns: &[&str]) -> bool {
    patterns.iter().any(|pattern| text.contains(pattern))
}

#[cfg_attr(not(windows), allow(dead_code))]
fn has_han(text: &str) -> bool {
    text.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn infer_supports_zh(family: &str, label: &str, has_zh_locale: bool) -> bool {
    if has_zh_locale || has_han(label) || has_han(family) {
        return true;
    }
    let lower = format!("{label} {family}").to_ascii_lowercase();
    contains_any(
        &lower,
        &[
            "yahei",
            "simsun",
            "nsimsun",
            "simhei",
            "kaiti",
            "fangsong",
            "dengxian",
            "youyuan",
            "lishu",
            "pingfang",
            "hiragino",
            "source han",
            "noto sans sc",
            "noto serif sc",
            "noto sans cjk",
            "noto serif cjk",
            "puhuiti",
            "alibaba",
            "alimama",
            "harmonyos",
            "misans",
            "stsong",
            "stkaiti",
            "stheit",
            "stfangso",
            "stxingka",
            "stliti",
            "stzhongsong",
            "zcool",
            "wenquanyi",
            "smiley sans",
            "lxgw",
            "sarasa",
            "oppo sans",
            "vivo sans",
            "honor sans",
            "fangzheng",
            "hanyi",
            "founder",
            "cjk",
        ],
    )
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn classify_font(
    family: &str,
    label: &str,
    supports_zh: bool,
    monospaced: bool,
    panose: [u8; 10],
) -> &'static str {
    let raw = format!("{label} {family}");
    let lower = raw.to_ascii_lowercase();

    if contains_any(&raw, &["像素", "点阵", "等宽"])
        || contains_any(
            &lower,
            &[
                "pixel",
                "mono",
                "consolas",
                "courier",
                "fixedsys",
                "terminal",
                "cascadia",
                "jetbrains",
                "fira code",
                "source code",
                "menlo",
                "inconsolata",
            ],
        )
    {
        return "mono";
    }

    if contains_any(
        &raw,
        &[
            "楷", "隶", "草书", "行书", "行楷", "瘦金", "魏碑", "手写", "手书", "毛笔", "书法",
            "钢笔", "硬笔", "颜体", "柳体", "欧体", "篆", "手绘", "笔刷",
        ],
    ) || contains_any(
        &lower,
        &[
            "brush",
            "script",
            "hand",
            "callig",
            "cursive",
            "comic",
            "marker",
            "kaiti",
            "lishu",
            "xingkai",
            "stxingka",
            "stkaiti",
            "stliti",
            "fangzhengshuti",
        ],
    ) {
        return "handwriting";
    }

    if contains_any(
        &raw,
        &[
            "幼圆", "圆体", "圆润", "方圆", "准圆", "粗圆", "细圆", "圆黑", "圆",
        ],
    ) || contains_any(&lower, &["rounded", "round", "maru", "youyuan", "yuan"])
    {
        return "round";
    }

    if contains_any(
        &raw,
        &["仿宋", "宋体", "标宋", "书宋", "报宋", "明体", "明朝", "宋"],
    ) || contains_any(
        &lower,
        &[
            "mincho",
            "songti",
            "simsun",
            "nsimsun",
            "fangsong",
            "stsong",
            "stzhongsong",
            "georgia",
            "times",
            "garamond",
            "cambria",
            "palatino",
            "baskerville",
            "didot",
            "bodoni",
            "slab",
            "source han serif",
            "noto serif",
        ],
    ) || (lower.contains("serif") && !lower.contains("sans"))
    {
        return "serif";
    }

    if contains_any(
        &raw,
        &[
            "综艺", "琥珀", "彩云", "海报", "标题", "创意", "艺术", "装饰", "立体", "复古", "卡通",
            "萌", "涂鸦", "POP", "pop",
        ],
    ) || contains_any(
        &lower,
        &[
            "3d",
            "isometric",
            "display",
            "poster",
            "stencil",
            "shadow",
            "outline",
            "retro",
            "decor",
            "cartoon",
            "impact",
            "cooper",
            "broadway",
            "chiller",
            "jokerman",
        ],
    ) {
        return "display";
    }

    if contains_any(
        &raw,
        &[
            "雅黑",
            "黑体",
            "思源黑",
            "普惠",
            "鸿蒙",
            "苹方",
            "等线",
            "兰亭",
            "旗黑",
            "健康体",
            "冬青",
            "正黑",
            "黑",
        ],
    ) || contains_any(
        &lower,
        &[
            "sans",
            "gothic",
            "heiti",
            "simhei",
            "dengxian",
            "yahei",
            "pingfang",
            "misans",
            "harmonyos",
            "puhuiti",
            "arial",
            "helvetica",
            "segoe",
            "inter",
            "roboto",
            "calibri",
            "verdana",
            "tahoma",
            "trebuchet",
            "futura",
            "avenir",
            "lato",
            "montserrat",
            "century",
            "candara",
            "corbel",
            "franklin",
            "gill",
            "bahnschrift",
        ],
    ) {
        return "sans";
    }

    match panose[0] {
        3 => "handwriting",
        4 => "display",
        2 => match panose[1] {
            2..=10 => "serif",
            11..=15 => "sans",
            _ if monospaced && !supports_zh => "mono",
            _ => "other",
        },
        _ if monospaced && !supports_zh => "mono",
        _ => "other",
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Alignment {
    Left,
    Center,
    Right,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lettering {
    title_color: Option<[u8; 3]>,
    body_color: Option<[u8; 3]>,
    bar_color: Option<[u8; 3]>,
    title_scale: Option<f32>,
    body_ratio: Option<f32>,
    family: String,
    title: String,
    body: String,
    area: [f32; 4],
    align: Alignment,
}

impl Lettering {
    fn text(&self) -> String {
        [self.title.trim(), self.body.trim()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn check(&self) -> Result<(), String> {
        let [x, y, w, h] = self.area;
        let text = self.text();
        if !self.area.iter().all(|n| (0.0..=1.0).contains(n))
            || w < 0.1
            || h < 0.05
            || x + w > 1.0
            || y + h > 1.0
            || self.family.trim().is_empty()
            || self.family.contains('\0')
            || self.family.len() > 512
            || text.is_empty()
            || text.chars().count() > 800
            || text.chars().any(|c| c.is_control() && c != '\n')
        {
            return Err("请检查本地字体、排版区域与文案（每屏最多 800 字）".into());
        }
        native::check(&self.family, &text)
    }
}

#[tauri::command]
pub async fn list_canvas_fonts() -> Result<Vec<Family>, String> {
    tauri::async_runtime::spawn_blocking(native::list)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn check_canvas_fonts(items: Vec<Lettering>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        for item in items {
            item.check()?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Keep font choice and copy in local task history for retries, never in provider params.
pub fn generate(
    task: &Task,
    output: &Path,
    run: impl FnOnce(&Task, &Path) -> Result<Vec<String>, String>,
) -> Result<Vec<String>, String> {
    let Some(value) = task.params.get("localTypography") else {
        return run(task, output);
    };
    if task.kind == TaskKind::Video || task.params.get("outputFormat").is_some() {
        return Err("本地排版仅用于普通图片".into());
    }
    let style: Lettering = serde_json::from_value(value.clone()).map_err(|_| "本地排版参数无效")?;
    style.check()?;
    let mut background = task.clone();
    background
        .params
        .as_object_mut()
        .unwrap()
        .remove("localTypography");
    let stage = output.join(format!(".typeset-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(output)
        .and_then(|_| fs::create_dir(&stage))
        .map_err(|e| e.to_string())?;
    let paths = match run(&background, &stage) {
        Ok(paths) => paths,
        Err(e) => {
            let _ = fs::remove_dir_all(&stage);
            return Err(e);
        }
    };
    let mut results = Vec::new();
    for (index, path) in paths.iter().enumerate() {
        let index = task.result_paths.len() + index;
        let dest = output.join(format!("{}-{index}.png", task.id));
        native::draw(Path::new(path), &dest, &style)
            .map_err(|e| format!("本地排版失败：{e}。底图保存在 {path}"))?;
        results.push(dest.to_string_lossy().into_owned());
    }
    let _ = fs::remove_dir_all(stage);
    Ok(results)
}

#[cfg(not(windows))]
mod native {
    use super::*;
    const MESSAGE: &str = "本地字体排版仅支持 Windows 桌面版";
    pub fn list() -> Result<Vec<Family>, String> {
        Err(MESSAGE.into())
    }
    pub fn check(_: &str, _: &str) -> Result<(), String> {
        Err(MESSAGE.into())
    }
    pub fn draw(_: &Path, _: &Path, _: &Lettering) -> Result<(), String> {
        Err(MESSAGE.into())
    }
}

#[cfg(windows)]
mod native;

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::tasks::TaskStatus;
    use serde_json::json;

    fn task(family: &str, title: &str) -> Task {
        Task {
            id: "batch".into(),
            kind: TaskKind::Image2Image,
            status: TaskStatus::Running,
            provider_id: "test".into(),
            model: "test".into(),
            prompt: "blank".into(),
            params: json!({"n":1, "localTypography":{"family":family,"title":title,"body":"2027",
                "area":[0.05,0.05,0.9,0.35],"align":"center"}}),
            reference_paths: vec!["product.png".into()],
            result_paths: vec![],
            svg_paths: vec![],
            error: None,
            remote_id: None,
            attempts: 1,
            created_at: 0,
            updated_at: 0,
            started_at: None,
            canvas_log_hidden: false,
            transfer_details: None,
        }
    }

    #[test]
    fn missing_font_or_glyph_stops_before_provider() {
        for job in [
            task("Nonexistent xiaomei family 19428", "hello"),
            task("Arial", "\u{10ffff}"),
        ] {
            let error =
                generate(&job, Path::new("."), |_, _| panic!("provider called")).unwrap_err();
            assert!(error.contains("没有") || error.contains("缺少"), "{error}");
        }
    }

    #[test]
    fn no_font_preserves_the_original_request_and_output() {
        let mut job = task("Arial", "test");
        job.params = json!({"n":1});
        let paths = generate(&job, Path::new("normal"), |input, dir| {
            assert_eq!(input, &job);
            assert_eq!(dir, Path::new("normal"));
            Ok(vec!["original.jpg".into()])
        })
        .unwrap();
        assert_eq!(paths, ["original.jpg"]);
    }

    #[test]
    fn side_aligned_copy_uses_dark_ink_on_light_background() {
        let mut job = task("Arial", "Spring\nCollection");
        let root = std::env::temp_dir().join(format!("xm-font-{}", uuid::Uuid::new_v4()));
        for align in ["left", "right"] {
            job.params["localTypography"]["align"] = json!(align);
            job.params["localTypography"]["area"] = json!([0.54, 0.22, 0.41, 0.56]);
            let paths = generate(&job, &root, |_, stage| {
                let path = stage.join("test.png");
                image::RgbImage::from_pixel(640, 640, image::Rgb([255; 3]))
                    .save(&path)
                    .unwrap();
                Ok(vec![path.to_string_lossy().into_owned()])
            })
            .unwrap();
            let img = image::open(&paths[0]).unwrap().into_rgb8();
            assert!(img.pixels().any(|p| p.0[0] < 50));
            assert!(img
                .enumerate_pixels()
                .filter(|(_, _, p)| p.0[0] < 255)
                .all(|(x, y, _)| (345..608).contains(&x) && (140..499).contains(&y)));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn paired_chinese_copy_keeps_caption_on_one_line() {
        let fonts = native::list().unwrap();
        let Some(font) = fonts
            .iter()
            .find(|f| f.label == "汇文明朝体")
            .or_else(|| fonts.iter().find(|f| f.family == "Microsoft YaHei"))
        else {
            return;
        };
        for (index, (title, caption, align)) in [
            ("全家福相框", "把一家人的笑容留在眼前", "center"),
            ("扶住框边\n摆正全家福", "摆在桌面也能稳稳站立", "left"),
            ("一家人\n同框的时光", "桌上留一张家的笑脸", "center"),
        ]
        .iter()
        .enumerate()
        {
            let mut job = task(&font.family, title);
            let copy = &mut job.params["localTypography"];
            copy["titleColor"] = json!([105, 63, 31]);
            copy["bodyColor"] = json!([139, 87, 49]);
            copy["align"] = json!(align);
            copy["area"] = json!([0.1, 0.05, 0.8, 0.9]);
            copy["titleScale"] = json!(0.082);
            copy["bodyRatio"] = json!(0.44);
            copy["body"] = json!(caption);
            let body_color = if index == 0 {
                copy["barColor"] = json!([102, 64, 35]);
                copy["bodyColor"] = json!([255, 248, 230]);
                [255, 248, 230]
            } else {
                [139, 87, 49]
            };
            let root = std::env::temp_dir().join(format!("xm-font-{}", uuid::Uuid::new_v4()));
            let paths = generate(&job, &root, |_, stage| {
                let path = stage.join("test.png");
                image::RgbImage::from_pixel(800, 350, image::Rgb([249, 241, 230]))
                    .save(&path)
                    .unwrap();
                Ok(vec![path.to_string_lossy().into_owned()])
            })
            .unwrap();
            let img = image::open(&paths[0]).unwrap().into_rgb8();
            if let Some(dir) = std::env::var_os("XM_TEST_FONT_PREVIEW") {
                img.save(Path::new(&dir).join(format!("pair-{index}.png")))
                    .unwrap();
            }
            let bounds = |rgb| {
                img.enumerate_pixels()
                    .filter(|(_, _, p)| p.0 == rgb)
                    .fold((800, 350, 0, 0), |(l, t, r, b), (x, y, _)| {
                        (l.min(x), t.min(y), r.max(x), b.max(y))
                    })
            };
            let (l, t, r, b) = bounds(body_color);
            let (tl, _, tr, tb) = bounds([105, 63, 31]);
            assert!(t > tb && b > t && b - t < 33);
            assert!(r - l <= tr - tl + 15);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn reference_colors_reach_title_and_subtitle_strip() {
        let mut job = task("Arial", "Family");
        let copy = &mut job.params["localTypography"];
        copy["titleColor"] = json!([104, 65, 30]);
        copy["barColor"] = json!([99, 50, 18]);
        copy["bodyColor"] = json!([255, 250, 230]);
        copy["body"] = json!("Our favorite memories");
        copy["titleScale"] = json!(0.09);
        let root = std::env::temp_dir().join(format!("xm-font-{}", uuid::Uuid::new_v4()));
        let paths = generate(&job, &root, |_, stage| {
            let path = stage.join("test.png");
            image::RgbImage::from_pixel(900, 900, image::Rgb([245, 235, 220]))
                .save(&path)
                .unwrap();
            Ok(vec![path.to_string_lossy().into_owned()])
        })
        .unwrap();
        let img = image::open(&paths[0]).unwrap().into_rgb8();
        let first_row = |rgb| {
            img.enumerate_pixels()
                .find(|(_, _, p)| p.0 == rgb)
                .unwrap()
                .1
        };
        assert!(first_row([104, 65, 30]) < first_row([99, 50, 18]));
        assert!(first_row([99, 50, 18]) < first_row([255, 250, 230]));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn installed_font_renders_inside_reserved_area_and_stays_local() {
        let fonts = native::list().unwrap();
        assert!(!fonts.is_empty());
        assert!(fonts.iter().all(|f| f.face_count >= 1));
        assert!(fonts.iter().any(|f| f.supports_zh));
        let (family, text) = if fonts.iter().any(|f| f.family == "Microsoft YaHei") {
            let yahei = fonts
                .iter()
                .find(|f| f.family == "Microsoft YaHei")
                .unwrap();
            assert!(yahei.supports_zh);
            assert_eq!(yahei.category, "sans");
            ("Microsoft YaHei", "新春好礼")
        } else {
            ("Arial", "NEW YEAR")
        };
        let job = task(family, text);
        let root = std::env::temp_dir().join(format!("xm-font-{}", uuid::Uuid::new_v4()));
        let paths = generate(&job, &root, |provider, stage| {
            assert_eq!(provider.params, json!({"n":1}));
            let path = stage.join("test.png");
            image::RgbImage::new(720, 1280).save(&path).unwrap();
            Ok(vec![path.to_string_lossy().into_owned()])
        })
        .unwrap();
        let img = image::open(&paths[0]).unwrap().into_rgb8();
        assert_eq!(img.dimensions(), (720, 1280));
        let written = img
            .enumerate_pixels()
            .filter(|(_, _, p)| p.0[0] > 0)
            .collect::<Vec<_>>();
        assert!(written.len() > 500);
        assert!(written
            .iter()
            .all(|&(x, y, _)| (36..684).contains(&x) && (64..512).contains(&y)));
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn classify_font_identifies_common_chinese_and_latin_styles() {
        assert_eq!(
            classify_font(
                "Alibaba PuHuiTi 3.0",
                "阿里巴巴普惠体 3.0",
                true,
                false,
                [0; 10]
            ),
            "sans"
        );
        assert_eq!(
            classify_font("SimSun", "宋体", true, true, [2, 2, 0, 9, 0, 0, 0, 0, 0, 0]),
            "serif"
        );
        assert_eq!(
            classify_font("KaiTi", "楷体", true, false, [0; 10]),
            "handwriting"
        );
        assert_eq!(
            classify_font("YouYuan", "幼圆", true, false, [0; 10]),
            "round"
        );
        assert_eq!(
            classify_font("10 Pixel", "10 Pixel", false, false, [0; 10]),
            "mono"
        );
        assert_eq!(
            classify_font("3D Isometric", "3D Isometric", false, false, [0; 10]),
            "display"
        );
        assert_eq!(
            classify_font("CustomFace", "CustomFace", false, true, [0; 10]),
            "mono"
        );
    }
}
