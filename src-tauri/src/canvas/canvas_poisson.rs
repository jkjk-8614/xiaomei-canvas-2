use image::{GrayImage, Pixel, Rgba, RgbaImage, imageops};

use crate::error::AppResult;

type Correction = [f32; 3];

pub(crate) fn blend(
    output: &mut RgbaImage,
    origin: (u32, u32),
    source: &RgbaImage,
    opacity: &GrayImage,
    check_running: impl Fn() -> AppResult<()>,
) -> AppResult<()> {
    if opacity.as_raw().iter().all(|&alpha| alpha == 0) {
        return Ok(());
    }
    check_running()?;
    let (width, height) = opacity.dimensions();
    let target = imageops::crop_imm(output, origin.0, origin.1, width, height).to_image();
    let field = solve(source, &target, opacity, &check_running)?;
    for y in 0..height {
        check_running()?;
        for x in 0..width {
            let alpha = opacity.get_pixel(x, y)[0];
            if alpha == 0 {
                continue;
            }
            let target = *target.get_pixel(x, y);
            let mut color = *source.get_pixel(x, y);
            if target[3] != 0 {
                let adjustment = field[(y * width + x) as usize];
                for c in 0..3 {
                    color[c] = (f32::from(target[c]) + adjustment[c])
                        .round()
                        .clamp(0., 255.) as u8;
                }
            }
            color[3] = alpha;
            output
                .get_pixel_mut(origin.0 + x, origin.1 + y)
                .blend(&color);
        }
    }
    Ok(())
}

fn solve(
    source: &RgbaImage,
    target: &RgbaImage,
    opacity: &GrayImage,
    check_running: &impl Fn() -> AppResult<()>,
) -> AppResult<Vec<Correction>> {
    let (width, height) = opacity.dimensions();
    let (w, h) = (width as usize, height as usize);
    let mut field = vec![[0.; 3]; w * h];
    let refine = width.max(height) > 40;
    if refine {
        let (cw, ch) = (width.div_ceil(2), height.div_ceil(2));
        let filter = imageops::FilterType::Triangle;
        let coarse_source = imageops::resize(source, cw, ch, filter);
        let coarse_target = imageops::resize(target, cw, ch, filter);
        let coarse_opacity = imageops::resize(opacity, cw, ch, filter);
        let coarse = solve(
            &coarse_source,
            &coarse_target,
            &coarse_opacity,
            check_running,
        )?;
        for y in 0..h {
            check_running()?;
            for x in 0..w {
                let i = y * w + x;
                if opacity.as_raw()[i] != 0 {
                    field[i] = sample_correction(&coarse, cw as usize, ch as usize, x, y, w, h);
                }
            }
        }
    }

    // Solve for a correction to the destination. Zero outside the mask gives
    // the fixed destination boundary of Pérez, Gangnet and Blake (2003).
    let mut forcing = vec![[0_i16; 3]; w * h];
    for y in 0..h {
        check_running()?;
        for x in 0..w {
            let i = y * w + x;
            if opacity.as_raw()[i] == 0 {
                continue;
            }
            let source_pixel = *source.get_pixel(x as u32, y as u32);
            let target_pixel = *target.get_pixel(x as u32, y as u32);
            for n in neighbors(x, y, w, h).into_iter().flatten() {
                let nx = (n % w) as u32;
                let ny = (n / w) as u32;
                let source_neighbor = *source.get_pixel(nx, ny);
                if source_pixel[3] == 0 || source_neighbor[3] == 0 {
                    continue;
                }
                let source_edge = color_difference(source_pixel, source_neighbor);
                let target_edge = color_difference(target_pixel, *target.get_pixel(nx, ny));
                if energy(source_edge) > energy(target_edge) {
                    for c in 0..3 {
                        forcing[i][c] += source_edge[c] - target_edge[c];
                    }
                }
            }
        }
    }

    for _ in 0..if refine { 14 } else { 240 } {
        let mut largest_update = 0.0_f32;
        for parity in 0..2 {
            for y in 0..h {
                check_running()?;
                for x in ((parity + y) % 2..w).step_by(2) {
                    let i = y * w + x;
                    if opacity.as_raw()[i] == 0 {
                        continue;
                    }
                    let mut sum = forcing[i].map(f32::from);
                    for n in neighbors(x, y, w, h).into_iter().flatten() {
                        for (value, previous) in sum.iter_mut().zip(field[n]) {
                            *value += previous;
                        }
                    }
                    for (value, sum) in field[i].iter_mut().zip(sum) {
                        let update = 1.45 * (sum * 0.25 - *value);
                        *value += update;
                        largest_update = largest_update.max(update.abs());
                    }
                }
            }
        }
        if largest_update < 0.02 {
            break;
        }
    }
    Ok(field)
}

fn neighbors(x: usize, y: usize, width: usize, height: usize) -> [Option<usize>; 4] {
    let i = y * width + x;
    [
        (x > 0).then(|| i - 1),
        (x + 1 < width).then(|| i + 1),
        (y > 0).then(|| i - width),
        (y + 1 < height).then(|| i + width),
    ]
}

fn color_difference(left: Rgba<u8>, right: Rgba<u8>) -> [i16; 3] {
    std::array::from_fn(|c| i16::from(left[c]) - i16::from(right[c]))
}

fn energy(gradient: [i16; 3]) -> i32 {
    gradient
        .map(i32::from)
        .into_iter()
        .map(|channel| channel * channel)
        .sum()
}

fn sample_correction(
    coarse: &[Correction],
    cw: usize,
    ch: usize,
    x: usize,
    y: usize,
    width: usize,
    height: usize,
) -> Correction {
    let sx = ((x as f32 + 0.5) * cw as f32 / width as f32 - 0.5).clamp(0., (cw - 1) as f32);
    let sy = ((y as f32 + 0.5) * ch as f32 / height as f32 - 0.5).clamp(0., (ch - 1) as f32);
    let (x, y) = (sx as usize, sy as usize);
    let (dx, dy) = (sx.fract(), sy.fract());
    let (right, bottom) = ((x + 1).min(cw - 1), (y + 1).min(ch - 1));
    std::array::from_fn(|c| {
        let upper = coarse[y * cw + x][c] * (1. - dx) + coarse[y * cw + right][c] * dx;
        let lower = coarse[bottom * cw + x][c] * (1. - dx) + coarse[bottom * cw + right][c] * dx;
        upper * (1. - dy) + lower * dy
    })
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use image::{Luma, Rgba};

    use super::*;
    use crate::error::AppError;

    #[test]
    fn cancelling_the_solver_leaves_the_destination_intact() {
        let source = RgbaImage::from_fn(82, 64, |x, _| {
            Rgba([if x < 35 { 55 } else { 223 }, 100, 130, 255])
        });
        let opacity = GrayImage::from_pixel(82, 64, Luma([255]));
        let original = RgbaImage::from_pixel(102, 84, Rgba([70, 110, 130, 255]));
        let mut output = original.clone();
        let checks = Cell::new(0);
        let result = blend(&mut output, (10, 10), &source, &opacity, || {
            checks.set(checks.get() + 1);
            if checks.get() == 250 {
                return Err(AppError::Invalid("已取消融合".into()));
            }
            Ok(())
        });
        assert_eq!(checks.get(), 250);
        assert!(result.is_err());
        assert_eq!(output, original);
    }
}
