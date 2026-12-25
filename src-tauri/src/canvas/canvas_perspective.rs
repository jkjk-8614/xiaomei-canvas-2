use image::{RgbaImage, imageops::sample_bilinear};

use crate::error::{AppError, AppResult};

pub(crate) type Quad = [[f64; 2]; 4];

fn inverse_projection(quad: Quad) -> AppResult<[f64; 8]> {
    let invalid = || AppError::Invalid("请把四个透视角点放在裁剪框内，并保持四条边不交叉".into());
    if quad.iter().flatten().any(|value| !(0.0..=1.0).contains(value)) {
        return Err(invalid());
    }
    for index in 0..4 {
        let [a, b, c] = [quad[index], quad[(index + 1) % 4], quad[(index + 2) % 4]];
        let cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if cross <= 0.000001 {
            return Err(invalid());
        }
    }
    let mut system = [[0.0; 9]; 8];
    for (index, ([x, y], [u, v])) in quad.into_iter().zip([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]).enumerate() {
        system[index * 2] = [x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y, u];
        system[index * 2 + 1] = [0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y, v];
    }

    for column in 0..8 {
        let pivot = (column..8)
            .max_by(|&a, &b| system[a][column].abs().total_cmp(&system[b][column].abs()))
            .ok_or_else(invalid)?;
        let scale = system[pivot][column];
        if scale.abs() < 1.0e-10 {
            return Err(invalid());
        }
        system.swap(column, pivot);
        for value in &mut system[column][column..] {
            *value /= scale;
        }
        let solved = system[column];
        for (row, values) in system.iter_mut().enumerate() {
            if row == column {
                continue;
            }
            let factor = values[column];
            for field in column..9 {
                values[field] -= factor * solved[field];
            }
        }
    }
    Ok(system.map(|row| row[8]))
}

pub(crate) fn warp_reference(reference: &RgbaImage, width: u32, height: u32, quad: Quad) -> AppResult<RgbaImage> {
    let [a, b, c, d, e, f, g, h] = inverse_projection(quad)?;
    let mut warped = RgbaImage::new(width, height);
    for (x, y, output) in warped.enumerate_pixels_mut() {
        let x = (f64::from(x) + 0.5) / f64::from(width);
        let y = (f64::from(y) + 0.5) / f64::from(height);
        let divisor = g * x + h * y + 1.0;
        if divisor.abs() < 1.0e-10 {
            continue;
        }
        let u = ((a * x + b * y + c) / divisor) as f32;
        let v = ((d * x + e * y + f) / divisor) as f32;
        if let Some(pixel) = sample_bilinear(reference, u, v) {
            *output = pixel;
        }
    }
    Ok(warped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    const RECTANGLE: Quad = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];

    #[test]
    fn an_unmodified_quad_keeps_the_reference_pixels() {
        let image = RgbaImage::from_fn(8, 6, |x, y| Rgba([x as u8 * 20, y as u8 * 30, 48, 255]));
        assert_eq!(warp_reference(&image, 8, 6, RECTANGLE).unwrap(), image);
    }

    #[test]
    fn skewed_reference_keeps_pixels_inside_the_quad_and_transparency_outside() {
        let image = RgbaImage::from_fn(16, 12, |x, _| if x < 8 { Rgba([230, 30, 20, 255]) } else { Rgba([20, 40, 220, 255]) });
        let quad = [[0.2, 0.1], [0.96, 0.02], [0.84, 0.95], [0.03, 0.86]];
        let warped = warp_reference(&image, 160, 120, quad).unwrap();
        assert_eq!(warped.get_pixel(3, 3)[3], 0);
        assert_eq!(warped.get_pixel(158, 119)[3], 0);
        assert_eq!(*warped.get_pixel(42, 45), Rgba([230, 30, 20, 255]));
        assert_eq!(*warped.get_pixel(118, 45), Rgba([20, 40, 220, 255]));
        assert_eq!(warped.dimensions(), (160, 120));
    }

    #[test]
    fn crossed_or_coincident_repair_corners_are_rejected() {
        assert!(inverse_projection([RECTANGLE[0], RECTANGLE[2], RECTANGLE[1], RECTANGLE[3]]).is_err());
        assert!(inverse_projection([[0.0, 0.0]; 4]).is_err());
        assert!(inverse_projection([[-0.1, 0.0], RECTANGLE[1], RECTANGLE[2], RECTANGLE[3]]).is_err());
    }
}
