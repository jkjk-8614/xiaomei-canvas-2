use super::{failed, AppResult};
use image::RgbaImage;
use std::{mem::size_of, thread, time::Duration};
use windows_sys::Win32::{
    Foundation::GlobalFree,
    Graphics::Gdi::{BITMAPV5HEADER, BI_BITFIELDS, LCS_GM_IMAGES},
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
        Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
    },
};

const CF_DIBV5: u32 = 17;

fn header(image: &RgbaImage) -> BITMAPV5HEADER {
    BITMAPV5HEADER {
        bV5Size: size_of::<BITMAPV5HEADER>() as u32,
        bV5Width: image.width() as i32,
        bV5Height: image.height() as i32,
        bV5Planes: 1,
        bV5BitCount: 32,
        bV5Compression: BI_BITFIELDS,
        bV5SizeImage: image.len() as u32,
        bV5RedMask: 0x00ff0000,
        bV5GreenMask: 0x0000ff00,
        bV5BlueMask: 0x000000ff,
        bV5AlphaMask: 0xff000000,
        bV5CSType: 0x73524742, // LCS_sRGB
        bV5Intent: LCS_GM_IMAGES as u32,
        ..Default::default()
    }
}

fn bottom_up_bgra(image: &RgbaImage, output: &mut [u8]) {
    let stride = image.width() as usize * 4;
    for (src, dst) in image
        .as_raw()
        .chunks_exact(stride)
        .rev()
        .zip(output.chunks_exact_mut(stride))
    {
        for (pixel, out) in src.chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
            out.copy_from_slice(&[pixel[2], pixel[1], pixel[0], pixel[3]]);
        }
    }
}

pub(super) fn write(owner: usize, image: RgbaImage) -> AppResult<()> {
    let info = header(&image);
    let offset = size_of::<BITMAPV5HEADER>();
    // The decoder bounds the pixel count. Fill the movable block before taking
    // the clipboard lock. Windows owns it only after SetClipboardData succeeds.
    unsafe {
        let block = GlobalAlloc(GMEM_MOVEABLE, offset + image.len());
        if block.is_null() {
            return Err(failed("内存不足，无法复制图片"));
        }
        let ptr = GlobalLock(block).cast::<u8>();
        if ptr.is_null() {
            GlobalFree(block);
            return Err(failed("无法写入图片内存"));
        }
        ptr.cast::<BITMAPV5HEADER>().write(info);
        bottom_up_bgra(
            &image,
            std::slice::from_raw_parts_mut(ptr.add(offset), image.len()),
        );
        GlobalUnlock(block);
        for attempt in 0..6 {
            if attempt > 0 {
                thread::sleep(Duration::from_millis(15));
            }
            if OpenClipboard(owner as _) != 0 {
                let ok = EmptyClipboard() != 0 && !SetClipboardData(CF_DIBV5, block).is_null();
                CloseClipboard();
                if ok {
                    return Ok(());
                }
                break;
            }
        }
        GlobalFree(block);
    }
    Err(failed("无法写入剪贴板，请重试"))
}

#[test]
fn clipboard_bitmap_preserves_rows_channels_and_alpha() {
    let image = RgbaImage::from_raw(1, 2, vec![1, 2, 3, 0, 4, 5, 6, 128]).unwrap();
    let info = header(&image);
    assert_eq!(
        (
            info.bV5Size,
            info.bV5Width,
            info.bV5Height,
            info.bV5SizeImage
        ),
        (124, 1, 2, 8)
    );
    let mut pixels = [0; 8];
    bottom_up_bgra(&image, &mut pixels);
    assert_eq!(pixels, [6, 5, 4, 128, 3, 2, 1, 0]);
}
