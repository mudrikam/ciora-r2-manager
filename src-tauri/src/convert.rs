use crate::settings::ConvertFormat;
use image::ImageFormat;
use ravif::Encoder;

const IMAGE_EXTS: [&str; 6] = ["jpg", "jpeg", "png", "webp", "avif", "bmp"];

pub fn is_image_path(path: &str) -> bool {
    let l = path.to_lowercase();
    IMAGE_EXTS.iter().any(|e| l.ends_with(e))
}

pub struct ConvertResult {
    pub data: Vec<u8>,
    pub ext: String,
    pub content_type: String,
}

fn detect_ext(path: &str) -> String {
    let l = path.to_lowercase();
    for e in IMAGE_EXTS {
        if l.ends_with(&format!(".{e}")) {
            return e.to_string();
        }
    }
    "jpg".into()
}

pub fn convert_and_scale(
    input: &[u8],
    src_path: &str,
    fmt: ConvertFormat,
    scale: f64,
) -> Result<ConvertResult, String> {
    let img = image::load_from_memory(input).map_err(|e| format!("Decode gagal: {e}"))?;

    let needs_scale = (scale - 1.0).abs() > f64::EPSILON;
    let img = if needs_scale {
        let (w, h) = (img.width(), img.height());
        let nw = ((w as f64) * scale).round().max(1.0) as u32;
        let nh = ((h as f64) * scale).round().max(1.0) as u32;
        image::DynamicImage::ImageRgba8(img.resize_exact(nw, nh, image::imageops::FilterType::Lanczos3).to_rgba8())
    } else {
        img
    };

    let mut out: Vec<u8> = Vec::new();
    let (ext, content_type) = match fmt {
        ConvertFormat::Off => {
            // Tanpa convert: re-encode ke format asli (untuk scale saja).
            let src_ext = detect_ext(src_path);
            let f = match src_ext.as_str() {
                "png" => ImageFormat::Png,
                "webp" => ImageFormat::WebP,
                "avif" | "bmp" => ImageFormat::Jpeg,
                _ => ImageFormat::Jpeg,
            };
            if f == ImageFormat::Jpeg {
                let rgb = image::DynamicImage::ImageRgb8(img.to_rgb8());
                rgb.write_to(&mut std::io::Cursor::new(&mut out), f)
                    .map_err(|e| format!("Encode gagal: {e}"))?;
            } else {
                img.write_to(&mut std::io::Cursor::new(&mut out), f)
                    .map_err(|e| format!("Encode gagal: {e}"))?;
            }
            let ct = match f {
                ImageFormat::Png => "image/png",
                ImageFormat::WebP => "image/webp",
                _ => "image/jpeg",
            };
            let ext = if src_ext == "avif" || src_ext == "bmp" {
                "jpg".to_string()
            } else {
                src_ext
            };
            (ext, ct.to_string())
        }
        ConvertFormat::Webp => {
            img.write_to(&mut std::io::Cursor::new(&mut out), ImageFormat::WebP)
                .map_err(|e| format!("Encode WebP gagal: {e}"))?;
            ("webp".into(), "image/webp".into())
        }
        ConvertFormat::Jpeg => {
            let rgb = image::DynamicImage::ImageRgb8(img.to_rgb8());
            rgb.write_to(&mut std::io::Cursor::new(&mut out), ImageFormat::Jpeg)
                .map_err(|e| format!("Encode JPEG gagal: {e}"))?;
            ("jpg".into(), "image/jpeg".into())
        }
        ConvertFormat::Png => {
            img.write_to(&mut std::io::Cursor::new(&mut out), ImageFormat::Png)
                .map_err(|e| format!("Encode PNG gagal: {e}"))?;
            ("png".into(), "image/png".into())
        }
        ConvertFormat::Avif => {
            let rgba = img.to_rgba8();
            let (w, h) = (rgba.width(), rgba.height());
            let pixels: Vec<rgb::RGBA<u8>> = rgba
                .pixels()
                .map(|p| rgb::RGBA::new(p[0], p[1], p[2], p[3]))
                .collect();
            let enc = Encoder::new()
                .encode_rgba(imgref::Img::new(&pixels, w as usize, h as usize))
                .map_err(|e| format!("Encode AVIF gagal: {e}"))?;
            out = enc.avif_file.to_vec();
            ("avif".into(), "image/avif".into())
        }
    };

    Ok(ConvertResult {
        data: out,
        ext,
        content_type,
    })
}

pub fn replace_ext(key: &str, new_ext: &str) -> String {
    match key.rfind('.') {
        Some(i) => format!("{}.{}", &key[..i], new_ext),
        None => format!("{}.{}", key, new_ext),
    }
}
