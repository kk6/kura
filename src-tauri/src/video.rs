use std::ffi::c_void;
use std::path::Path;

use image::RgbaImage;
use objc2_av_foundation::{AVAssetImageGenerator, AVURLAsset};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGColorSpace, CGContext, CGImage, CGImageAlphaInfo,
    CGInterpolationQuality,
};
use objc2_core_media::{kCMTimePositiveInfinity, kCMTimeZero, CMTime};
use objc2_foundation::{NSString, NSURL};

const FRAME_AT_SECONDS: f64 = 1.0;
const NOT_VIDEO_BRANDS: [&[u8; 4]; 18] = [
    b"mif1", b"msf1", b"miaf", b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"avif",
    b"avis", b"avio", b"crx ", b"M4A ", b"M4B ", b"M4P ", b"F4A ", b"F4B ",
];

pub struct Frame {
    pub image: RgbaImage,
    pub width: u32,
    pub height: u32,
}

/// 先頭が ISO BMFF の `ftyp` で、ブランドに静止画（HEIC、AVIF）、RAW、音声のものがなければ動画とみなす
pub fn is_video(head: &[u8]) -> bool {
    if head.len() < 12 || &head[4..8] != b"ftyp" {
        return false;
    }
    let size = u32::from_be_bytes(head[..4].try_into().unwrap()) as usize;
    let end = size.clamp(12, head.len());
    let compatible = head.get(16..end).unwrap_or_default().as_chunks::<4>().0;
    !std::iter::once(&head[8..12])
        .chain(compatible.iter().map(|c| c.as_slice()))
        .any(|brand| NOT_VIDEO_BRANDS.iter().any(|b| b.as_slice() == brand))
}

/// 1秒目（1秒より短い動画は先頭）のコマを、回転の情報を当てた向きで取り出す。幅が `max_width` より
/// 大きければ縮める。`width` と `height` は縮める前の大きさ
pub fn frame(path: &Path, max_width: u32) -> Result<Frame, String> {
    let unreadable = |reason: String| format!("動画を読めません（{}、{reason}）", path.display());
    let path_str = path
        .to_str()
        .ok_or_else(|| unreadable("パスを扱えません".into()))?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(path_str));
    let image = unsafe {
        let asset = AVURLAsset::URLAssetWithURL_options(&url, None);
        let generator = AVAssetImageGenerator::assetImageGeneratorWithAsset(&asset);
        generator.setAppliesPreferredTrackTransform(true);
        let at = match asset.duration().seconds() > FRAME_AT_SECONDS {
            true => CMTime::with_seconds(FRAME_AT_SECONDS, 600),
            false => kCMTimeZero,
        };
        // AV1 などでは、キーフレームでないコマをちょうどの時刻で取り出せないことがある。そのときは近いキーフレームを使う
        let mut result = Err(unreadable(String::new()));
        for tolerance in [kCMTimeZero, kCMTimePositiveInfinity] {
            generator.setRequestedTimeToleranceBefore(tolerance);
            generator.setRequestedTimeToleranceAfter(tolerance);
            // AVFoundation の同期の版は非推奨だが、取り込みは同期で書いた別スレッドで動くので、これを使う
            #[allow(deprecated)]
            let r = generator.copyCGImageAtTime_actualTime_error(at, std::ptr::null_mut());
            result = r.map_err(|e| unreadable(e.localizedDescription().to_string()));
            if result.is_ok() {
                break;
            }
        }
        result?
    };
    let (width, height) = (
        CGImage::width(Some(&image)) as u32,
        CGImage::height(Some(&image)) as u32,
    );
    if width == 0 || height == 0 {
        return Err(unreadable("コマの大きさが 0 です".into()));
    }
    let (w, h) = match width > max_width {
        true => (
            max_width,
            ((height as f64 * max_width as f64 / width as f64).round() as u32).max(1),
        ),
        false => (width, height),
    };
    let mut pixels = vec![0u8; (w * h * 4) as usize];
    {
        let space = CGColorSpace::new_device_rgb();
        let context = unsafe {
            CGBitmapContextCreate(
                pixels.as_mut_ptr() as *mut c_void,
                w as usize,
                h as usize,
                8,
                w as usize * 4,
                space.as_deref(),
                CGImageAlphaInfo::NoneSkipLast.0,
            )
        }
        .ok_or_else(|| unreadable("コマを描く場所を作れません".into()))?;
        CGContext::set_interpolation_quality(Some(&context), CGInterpolationQuality::High);
        let rect = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(w as f64, h as f64));
        CGContext::draw_image(Some(&context), rect, Some(&image));
    }
    pixels
        .as_chunks_mut::<4>()
        .0
        .iter_mut()
        .for_each(|p| p[3] = 255);
    let image = RgbaImage::from_raw(w, h, pixels).expect("大きさに合わせて作った");
    Ok(Frame {
        image,
        width,
        height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn sample(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("src/testdata/video")
            .join(name)
    }

    fn ftyp(major: &[u8; 4], compatible: &[&[u8; 4]]) -> Vec<u8> {
        let size = 16 + 4 * compatible.len() as u32;
        let mut b = size.to_be_bytes().to_vec();
        b.extend_from_slice(b"ftyp");
        b.extend_from_slice(major);
        b.extend_from_slice(&[0, 0, 2, 0]);
        compatible.iter().for_each(|c| b.extend_from_slice(*c));
        b
    }

    #[test]
    fn mp4とmovのブランドを動画とみなす() {
        assert!(is_video(&ftyp(
            b"isom",
            &[b"isom", b"iso2", b"avc1", b"mp41"]
        )));
        assert!(is_video(&ftyp(b"mp42", &[b"mp42", b"isom"])));
        assert!(is_video(&ftyp(b"qt  ", &[b"qt  "])));
        assert!(is_video(&ftyp(b"XAVC", &[b"XAVC", b"mp42", b"iso2"])));
    }

    #[test]
    fn heicとavifと動画でないファイルは動画とみなさない() {
        assert!(!is_video(&ftyp(b"heic", &[b"mif1", b"heic"])));
        assert!(!is_video(&ftyp(
            b"avif",
            &[b"avif", b"mif1", b"miaf", b"MA1B"]
        )));
        assert!(!is_video(&ftyp(b"mif1", &[b"mif1", b"heic", b"iso8"])));
        assert!(!is_video(&[
            0xff, 0xd8, 0xff, 0xe0, 0, 0x10, b'J', b'F', b'I', b'F'
        ]));
        assert!(!is_video(b"\0\0\0\x18ftyp"));
        assert!(!is_video(b""));
    }

    #[test]
    fn 見本の動画の先頭を動画とみなす() {
        for name in ["黒で始まる.mp4", "縦.mov", "短い.mp4", "vp9.mp4", "av1.mp4"] {
            let head: Vec<u8> = std::fs::read(sample(name))
                .unwrap()
                .into_iter()
                .take(64)
                .collect();
            assert!(is_video(&head), "{name}");
        }
    }

    #[test]
    fn 一秒目のコマを幅を縮めて取り出し元の大きさを返す() {
        let f = frame(&sample("黒で始まる.mp4"), 32).unwrap();
        assert_eq!((f.width, f.height), (64, 48));
        assert_eq!(f.image.dimensions(), (32, 24));
        let [r, g, b, _] = f.image.get_pixel(16, 12).0;
        assert!(r > 200 && g < 60 && b < 60, "{r} {g} {b}");
    }

    #[test]
    fn 回転の情報を当てた向きと大きさで取り出す() {
        let f = frame(&sample("縦.mov"), 320).unwrap();
        assert_eq!((f.width, f.height), (48, 64));
        assert_eq!(f.image.dimensions(), (48, 64));
        let [r, _, b, _] = f.image.get_pixel(24, 8).0;
        assert!(b > 200 && r < 60, "上は青 {r} {b}");
        let [r, _, b, _] = f.image.get_pixel(24, 56).0;
        assert!(r > 200 && b < 60, "下は赤 {r} {b}");
    }

    #[test]
    fn 一秒より短い動画は先頭のコマを取り出す() {
        let f = frame(&sample("短い.mp4"), 320).unwrap();
        let [r, _, b, _] = f.image.get_pixel(32, 24).0;
        assert!(b > 200 && r < 60, "{r} {b}");
    }

    // AV1 を読めない Mac がある（M3 より前のチップや CI の仮想マシン。仮想マシンは VideoToolbox に
    // ハードウェアで読めると答えるが、実際には読めない）。そこでは、キーフレームの先頭のコマも読めないので確かめない
    fn first_frame_decodable(path: &Path) -> bool {
        unsafe {
            let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str().unwrap()));
            let asset = AVURLAsset::URLAssetWithURL_options(&url, None);
            let generator = AVAssetImageGenerator::assetImageGeneratorWithAsset(&asset);
            generator.setRequestedTimeToleranceBefore(kCMTimeZero);
            generator.setRequestedTimeToleranceAfter(kCMTimeZero);
            #[allow(deprecated)]
            let r = generator.copyCGImageAtTime_actualTime_error(kCMTimeZero, std::ptr::null_mut());
            r.is_ok()
        }
    }

    #[test]
    fn ちょうどの時刻で取り出せない動画は近いキーフレームで取り出す() {
        let av1 = sample("av1.mp4");
        if !first_frame_decodable(&av1) {
            return;
        }
        let f = frame(&av1, 320).unwrap();
        assert_eq!((f.width, f.height), (128, 96));
    }

    #[test]
    fn コマを取り出せない動画と動画でないファイルはエラーにする() {
        let e = frame(&sample("vp9.mp4"), 320).err().unwrap();
        assert!(e.starts_with("動画を読めません"), "{e}");
        let dir = tempfile::tempdir().unwrap();
        let text = dir.path().join("a.mp4");
        std::fs::write(&text, "動画ではない").unwrap();
        assert!(frame(&text, 320).is_err());
    }
}
