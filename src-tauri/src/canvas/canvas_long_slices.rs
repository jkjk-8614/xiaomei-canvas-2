use std::{
    fs::{self, File},
    io::{BufReader, Cursor, Write},
    path::Path,
};

use image::{DynamicImage, ImageFormat, Rgba, RgbaImage, codecs::jpeg::JpegEncoder, imageops};
use serde::Deserialize;
use tauri::{State, ipc::Response};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::{
    canvas_nodes::{read_canvas_edit_image, worker},
    commands::AppState,
    error::{AppError, AppResult},
};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum SliceFormat {
    Png,
    Jpeg,
}

#[derive(Deserialize)]
struct SliceRange {
    number: usize,
    top: u32,
    bottom: u32,
}

#[derive(Deserialize)]
pub struct LongSliceInput {
    source: String,
    width: u32,
    format: SliceFormat,
    slices: Vec<SliceRange>,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Invalid(message.into())
}

fn load_source(input: &LongSliceInput) -> AppResult<DynamicImage> {
    let image = read_canvas_edit_image(BufReader::new(File::open(&input.source)?))?;
    if !matches!(input.width, 0 | 750 | 790 | 800) || input.slices.is_empty() {
        return Err(invalid("请选中需要导出的切片并核对导出宽度。"));
    }
    if input.slices.iter().any(|slice| {
        slice.number == 0 || slice.bottom <= slice.top || slice.bottom > image.height()
    }) || input
        .slices
        .windows(2)
        .any(|pair| pair[0].number >= pair[1].number || pair[0].bottom > pair[1].top)
    {
        return Err(invalid("切片坐标超出原图，或切片顺序有误。"));
    }
    Ok(image)
}

fn slice_name(input: &LongSliceInput, number: usize) -> String {
    let stem = Path::new(&input.source)
        .file_stem()
        .and_then(|part| part.to_str())
        .unwrap_or("长图");
    let extension = match input.format {
        SliceFormat::Png => "png",
        SliceFormat::Jpeg => "jpg",
    };
    format!("{stem}_{number:02}.{extension}")
}

fn encode_slice(
    original: &DynamicImage,
    input: &LongSliceInput,
    range: &SliceRange,
) -> AppResult<Vec<u8>> {
    let source_height = range.bottom - range.top;
    let width = if input.width == 0 {
        original.width()
    } else {
        input.width.min(original.width())
    };
    let scaled_height = u64::from(source_height) * u64::from(width);
    let height =
        ((scaled_height + u64::from(original.width()) / 2) / u64::from(original.width())).max(1);
    if height * u64::from(width) > 64_000_000 {
        return Err(invalid(
            "导出的单张切片过大，请增加切线或选择更小的导出宽度。",
        ));
    }
    let cut = original.crop_imm(0, range.top, original.width(), source_height);
    let cut = if width == original.width() {
        cut
    } else {
        cut.resize_exact(width, height as u32, imageops::FilterType::Triangle)
    };

    let mut bytes = Cursor::new(Vec::new());
    match input.format {
        SliceFormat::Png => cut.write_to(&mut bytes, ImageFormat::Png),
        SliceFormat::Jpeg => {
            let mut background = RgbaImage::from_pixel(cut.width(), cut.height(), Rgba([255; 4]));
            imageops::overlay(&mut background, &cut.into_rgba8(), 0, 0);
            JpegEncoder::new_with_quality(&mut bytes, 92)
                .encode_image(&DynamicImage::ImageRgba8(background).into_rgb8())
        }
    }
    .map_err(|error| invalid(format!("无法编码切片：{error}")))?;
    Ok(bytes.into_inner())
}

fn archive_slices(input: &LongSliceInput, image: &DynamicImage) -> AppResult<Vec<u8>> {
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (index, slice) in input.slices.iter().enumerate() {
        archive
            .start_file(slice_name(input, index + 1), options)
            .map_err(|error| invalid(format!("无法将切片加入 ZIP：{error}")))?;
        archive.write_all(&encode_slice(image, input, slice)?)?;
    }
    archive
        .finish()
        .map(Cursor::into_inner)
        .map_err(|error| invalid(format!("无法完成 ZIP：{error}")))
}

#[tauri::command]
pub async fn download_canvas_long_slices(
    input: LongSliceInput,
    archive: bool,
) -> AppResult<Response> {
    worker(move || {
        let image = load_source(&input)?;
        let bytes = match (archive, input.slices.as_slice()) {
            (true, _) => archive_slices(&input, &image)?,
            (false, [slice]) => encode_slice(&image, &input, slice)?,
            _ => return Err(invalid("单张下载一次只能选择一个切片。")),
        };
        Ok(Response::new(bytes))
    })
    .await
}

#[tauri::command]
pub async fn split_canvas_long_image(
    state: State<'_, AppState>,
    input: LongSliceInput,
) -> AppResult<Vec<String>> {
    let root = state.current_output_dir();
    worker(move || {
        let image = load_source(&input)?;
        fs::create_dir_all(&root)?;
        let folder = root.join(format!("long-slices-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&folder)?;
        let mut paths = Vec::with_capacity(input.slices.len());
        for (index, slice) in input.slices.iter().enumerate() {
            let path = folder.join(slice_name(&input, index + 1));
            let outcome =
                encode_slice(&image, &input, slice).and_then(|bytes| Ok(fs::write(&path, bytes)?));
            if let Err(error) = outcome {
                let _ = fs::remove_file(path);
                for written in paths {
                    let _ = fs::remove_file(written);
                }
                let _ = fs::remove_dir(folder);
                return Err(error);
            }
            paths.push(path);
        }
        Ok(paths
            .into_iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use zip::ZipArchive;

    #[test]
    fn zip_numbers_selected_slices_in_order_and_preserves_exact_rows() {
        let original = DynamicImage::ImageRgba8(RgbaImage::from_fn(8, 6, |x, y| {
            Rgba([x as u8, y as u8, 0, 150])
        }));
        let input = LongSliceInput {
            source: "详情.png".into(),
            width: 0,
            format: SliceFormat::Png,
            slices: vec![
                SliceRange {
                    number: 1,
                    top: 0,
                    bottom: 2,
                },
                SliceRange {
                    number: 3,
                    top: 4,
                    bottom: 6,
                },
            ],
        };
        let bytes = archive_slices(&input, &original).unwrap();
        let mut zip = ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert_eq!(zip.len(), 2);
        for (index, (name, top)) in [("详情_01.png", 0), ("详情_02.png", 4)]
            .into_iter()
            .enumerate()
        {
            let mut entry = zip.by_index(index).unwrap();
            assert_eq!(entry.name().unwrap(), name);
            let mut encoded = Vec::new();
            entry.read_to_end(&mut encoded).unwrap();
            let read = image::load_from_memory(&encoded).unwrap().into_rgba8();
            assert_eq!(read, original.crop_imm(0, top, 8, 2).into_rgba8());
        }
    }

    #[test]
    fn export_width_resizes_each_selected_slice_proportionally() {
        let image = DynamicImage::ImageRgb8(image::RgbImage::new(960, 500));
        let input = LongSliceInput {
            source: "详情.png".into(),
            width: 790,
            format: SliceFormat::Jpeg,
            slices: vec![],
        };
        let range = SliceRange {
            number: 2,
            top: 100,
            bottom: 400,
        };
        let decoded =
            image::load_from_memory(&encode_slice(&image, &input, &range).unwrap()).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (790, 247));
        assert_eq!(slice_name(&input, range.number), "详情_02.jpg");
        let smaller = image.crop_imm(0, 0, 480, 500);
        let decoded =
            image::load_from_memory(&encode_slice(&smaller, &input, &range).unwrap()).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (480, 300));
    }
}
