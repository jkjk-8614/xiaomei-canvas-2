use std::{io::Cursor, path::Path};

use ag_psd::psd::{
    ColorMode, Layer, LayerAdditionalInfo, PixelData, PlacedLayer, PlacedLayerType, Psd,
    WriteOptions,
};
use image::{imageops, DynamicImage, ImageFormat, RgbaImage};

use crate::error::{AppError, AppResult};

pub(crate) fn png_bytes(image: RgbaImage) -> AppResult<Vec<u8>> {
    let mut buffer = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image)
        .write_to(&mut buffer, ImageFormat::Png)
        .map_err(|error| AppError::Invalid(format!("无法编码图层图片：{error}")))?;
    Ok(buffer.into_inner())
}

pub(crate) fn compose(
    size: [u32; 2],
    paths: impl IntoIterator<Item = impl AsRef<Path>>,
) -> AppResult<RgbaImage> {
    let mut composite = RgbaImage::new(size[0], size[1]);
    for path in paths {
        imageops::overlay(&mut composite, &read(path.as_ref())?, 0, 0);
    }
    Ok(composite)
}

fn read(path: &Path) -> AppResult<RgbaImage> {
    image::open(path)
        .map(DynamicImage::into_rgba8)
        .map_err(|error| AppError::Invalid(format!("无法读取图层图片：{error}")))
}

fn bitmap(image: RgbaImage) -> PixelData {
    let (width, height) = image.dimensions();
    PixelData {
        width,
        height,
        data: image.into_raw(),
    }
}

fn embed_png_assets(mut psd: Vec<u8>, assets: &[u8]) -> AppResult<Vec<u8>> {
    // An 8-bit PSD has a 26-byte header, followed by length-prefixed color,
    // resource, and layer/mask sections. Linked assets belong to the last one.
    let mut length_offset = 26;
    for _ in 0..2 {
        let length = u32::from_be_bytes(psd[length_offset..length_offset + 4].try_into().unwrap());
        length_offset += 4 + length as usize;
    }
    let length_field = length_offset..length_offset + 4;
    let original_length = u32::from_be_bytes(psd[length_field.clone()].try_into().unwrap());
    let exported_length = u32::try_from(original_length as usize + 12 + assets.len())
        .map_err(|_| AppError::Invalid("PSD 图层超过格式容量".into()))?;
    let end = length_offset + 4 + original_length as usize;
    let asset_length = (assets.len() as u32).to_be_bytes();
    psd[length_field].copy_from_slice(&exported_length.to_be_bytes());
    psd.splice(
        end..end,
        b"8BIMlnk2"
            .iter()
            .chain(&asset_length)
            .chain(assets)
            .copied(),
    );
    Ok(psd)
}

fn append_png_asset(assets: &mut Vec<u8>, id: &str, name: &str, png: &[u8]) {
    let offset = assets.len();
    assets.extend_from_slice(&[0; 8]);
    assets.extend_from_slice(b"liFD");
    assets.extend_from_slice(&2u32.to_be_bytes());
    assets.push(id.len() as u8);
    assets.extend_from_slice(id.as_bytes());
    let name: Vec<_> = name.encode_utf16().chain(std::iter::once(0)).collect();
    assets.extend_from_slice(&(name.len() as u32).to_be_bytes());
    for character in name {
        assets.extend_from_slice(&character.to_be_bytes());
    }
    assets.extend_from_slice(b"PNG \0\0\0\0");
    assets.extend_from_slice(&(png.len() as u64).to_be_bytes());
    assets.push(0); // No linked-file descriptor.
    assets.extend_from_slice(png);
    let length = assets.len() - offset - 8;
    assets[offset..offset + 8].copy_from_slice(&(length as u64).to_be_bytes());
    assets.resize(offset + 8 + length.next_multiple_of(4), 0);
}

pub(crate) fn write_layered_psd(
    size: [u32; 2],
    original: Option<&Path>,
    ordered: &[(&str, &Path, bool)],
) -> AppResult<Vec<u8>> {
    let [width, height] = size;
    let mut layers = Vec::with_capacity(ordered.len() + 1);
    let mut assets = Vec::new();
    if let Some(original) = original {
        layers.push(Layer {
            additional_info: LayerAdditionalInfo {
                name: Some("原图对照".into()),
                ..Default::default()
            },
            image_data: Some(bitmap(read(original)?)),
            hidden: Some(true),
            ..Default::default()
        });
    }

    for (name, path, hidden) in ordered {
        let id = uuid::Uuid::new_v4().to_string();
        append_png_asset(
            &mut assets,
            &id,
            &format!("{name}.png"),
            &std::fs::read(path)?,
        );
        let w = f64::from(width);
        let h = f64::from(height);
        layers.push(Layer {
            additional_info: LayerAdditionalInfo {
                name: Some((*name).into()),
                placed_layer: Some(PlacedLayer {
                    id,
                    placed: Some(uuid::Uuid::new_v4().to_string()),
                    layer_type: Some(PlacedLayerType::Raster),
                    page_number: Some(1.0),
                    total_pages: Some(1.0),
                    transform: vec![0.0, 0.0, w, 0.0, w, h, 0.0, h],
                    width: Some(w),
                    height: Some(h),
                    ..Default::default()
                }),
                ..Default::default()
            },
            hidden: Some(*hidden),
            image_data: Some(bitmap(read(path)?)),
            ..Default::default()
        });
    }

    let composite = compose(
        size,
        ordered
            .iter()
            .filter_map(|(_, path, hidden)| (!hidden).then_some(path)),
    )?;
    let psd = Psd {
        width: f64::from(width),
        height: f64::from(height),
        channels: Some(4.0),
        bits_per_channel: Some(8.0),
        color_mode: Some(ColorMode::Rgb),
        image_data: Some(bitmap(composite)),
        children: Some(layers),
        ..Default::default()
    };
    let psd = ag_psd::write_psd(
        &psd,
        &WriteOptions {
            compress: Some(true),
            no_background: Some(true),
            ..Default::default()
        },
    );
    // ag-psd writes the placed-layer descriptors but does not attach lnk2 data.
    embed_png_assets(psd, &assets)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    fn exports_editable_smart_objects_and_hidden_original_in_overlay_order() {
        let dir = std::env::temp_dir().join(format!("xiaomei-layer-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let original = dir.join("original.png");
        let bottom = dir.join("bottom.png");
        let top = dir.join("top.png");
        RgbaImage::from_pixel(4, 3, Rgba([0, 200, 0, 255]))
            .save(&original)
            .unwrap();
        RgbaImage::from_pixel(4, 3, Rgba([0, 0, 90, 255]))
            .save(&bottom)
            .unwrap();
        RgbaImage::from_fn(4, 3, |x, _| {
            if x == 0 {
                Rgba([255, 0, 0, 255])
            } else {
                Rgba([0; 4])
            }
        })
        .save(&top)
        .unwrap();
        let bytes = write_layered_psd(
            [4, 3],
            Some(&original),
            &[("背景", &bottom, false), ("前景", &top, false)],
        )
        .unwrap();
        let psd = ag_psd::read_psd(
            &bytes,
            &ag_psd::psd::ReadOptions {
                use_image_data: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let layers = psd.children.as_ref().unwrap();
        assert_eq!(layers.len(), 3);
        let material = write_layered_psd(
            [4, 3],
            None,
            &[("原始图片", &original, false), ("材质 ID", &top, false)],
        )
        .unwrap();
        let material = ag_psd::read_psd(&material, &Default::default()).unwrap();
        let material_layers = material.children.unwrap();
        assert_eq!(material_layers.len(), 2);
        assert_eq!(material_layers[0].additional_info.name.as_deref(), Some("原始图片"));
        assert_eq!(material_layers[1].additional_info.name.as_deref(), Some("材质 ID"));

        let reference = layers
            .iter()
            .find(|item| item.additional_info.name.as_deref() == Some("原图对照"))
            .unwrap();
        assert_eq!(reference.hidden, Some(true));
        let front = layers
            .iter()
            .find(|item| item.additional_info.name.as_deref() == Some("前景"))
            .unwrap();
        let linked = front.additional_info.placed_layer.as_ref().unwrap();
        let tag = bytes
            .windows(8)
            .position(|word| word == b"8BIMlnk2")
            .unwrap();
        let first = tag + 12;
        let size = u64::from_be_bytes(bytes[first..first + 8].try_into().unwrap()) as usize;
        let foreground = first + 8 + size.next_multiple_of(4);
        let record = &bytes[foreground + 8..];
        assert_eq!(&record[..4], b"liFD");
        let id_length = record[8] as usize;
        assert_eq!(&record[9..9 + id_length], linked.id.as_bytes());
        let name_offset = 9 + id_length;
        let name_length =
            u32::from_be_bytes(record[name_offset..name_offset + 4].try_into().unwrap()) as usize;
        let format = name_offset + 4 + name_length * 2;
        assert_eq!(&record[format..format + 4], b"PNG ");
        let png = std::fs::read(&top).unwrap();
        assert_eq!(
            &record[format + 17..format + 17 + png.len()],
            png.as_slice()
        );
        let composite = psd.image_data.unwrap();
        assert_eq!(&composite.data[..8], &[255, 0, 0, 255, 0, 0, 90, 255]);
        let hidden = write_layered_psd(
            [4, 3],
            Some(&original),
            &[("底图", &bottom, false), ("隐藏", &top, true)],
        )
        .unwrap();
        let saved = ag_psd::read_psd(
            &hidden,
            &ag_psd::psd::ReadOptions {
                use_image_data: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            saved
                .children
                .unwrap()
                .iter()
                .find(|l| l.additional_info.name.as_deref() == Some("隐藏"))
                .unwrap()
                .hidden,
            Some(true)
        );
        assert_eq!(&saved.image_data.unwrap().data[..4], &[0, 0, 90, 255]);
        for path in [original, bottom, top] {
            std::fs::remove_file(path).unwrap();
        }
        std::fs::remove_dir(dir).unwrap();
    }
}
