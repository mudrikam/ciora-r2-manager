use crate::settings::Settings;
use aws_sdk_s3::primitives::ByteStream;
use serde::{Deserialize, Serialize};

fn detect_name_from_url(url: &str) -> String {
    let path = url.split('?').next().unwrap_or(url);
    let name = path.rsplit('/').next().unwrap_or(path);
    let decoded = urlencoding::decode(name).unwrap_or_else(|_| name.into());
    let cleaned = decoded.to_string();
    if cleaned.is_empty() {
        "file.bin".into()
    } else {
        cleaned
    }
}

fn detect_name_from_data_url(data_url: &str) -> (String, Vec<u8>) {
    // data:[<mediatype>][;base64],<data>
    let rest = data_url.strip_prefix("data:").unwrap_or(data_url);
    let (meta, data) = match rest.split_once(',') {
        Some(v) => v,
        None => ("", rest),
    };
    let (mediatype, is_b64) = match meta.rsplit_once(';') {
        Some((mt, enc)) if enc == "base64" => (mt.to_string(), true),
        _ => (meta.to_string(), false),
    };
    let bytes = if is_b64 {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD
            .decode(data)
            .unwrap_or_default()
    } else {
        urlencoding::decode_binary(data.as_bytes()).to_vec()
    };
    let ext = match mediatype.as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/avif" => "avif",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        "image/svg+xml" => "svg",
        _ => "bin",
    };
    (format!("clipboard.{ext}"), bytes)
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlUpload {
    pub source: String,
    pub name: Option<String>,
}

pub async fn upload_from_source(
    s: &Settings,
    source: &str,
    name: Option<String>,
    prefix: &str,
    app: &tauri::AppHandle,
) -> Result<String, String> {
    let (filename, bytes): (String, Vec<u8>) = if source.starts_with("data:") {
        let (n, b) = detect_name_from_data_url(source);
        (n, b)
    } else if source.starts_with("http://") || source.starts_with("https://") {
        let resp = tokio::task::spawn_blocking({
            let url = source.to_string();
            move || -> Result<(Vec<u8>, Option<String>), String> {
                let mut r = ureq::get(&url)
                    .header("User-Agent", "CioraR2Manager/0.1")
                    .call()
                    .map_err(|e| format!("Fetch URL gagal: {e}"))?;
                let ct = r
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .map(|v| v.to_string());
                let mut buf: Vec<u8> = Vec::new();
                use std::io::Read;
                r.body_mut()
                    .as_reader()
                    .read_to_end(&mut buf)
                    .map_err(|e| format!("Baca respons gagal: {e}"))?;
                Ok((buf, ct))
            }
        })
        .await
        .map_err(|e| e.to_string())??;
        let url_name = name.clone().unwrap_or_else(|| detect_name_from_url(source));
        (url_name, resp.0)
    } else {
        return Err("Source harus URL http(s) atau data URL.".into());
    };

    if bytes.is_empty() {
        return Err("Data kosong, tidak ada yang diupload.".into());
    }
    upload_bytes_inner(s, &filename, bytes, prefix, app).await
}

// Inti upload dari byte mentah: convert/scale opsional, lalu put_object.
pub async fn upload_bytes_inner(
    s: &Settings,
    filename: &str,
    bytes: Vec<u8>,
    prefix: &str,
    app: &tauri::AppHandle,
) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Data kosong, tidak ada yang diupload.".into());
    }
    let prefix = crate::r2::dated_prefix(s, prefix);

    // Apply convert/scale untuk image
    let do_convert = s.auto_convert != crate::settings::ConvertFormat::Off;
    let needs_scale = (s.auto_scale - 1.0).abs() > f64::EPSILON;
    let (final_name, final_bytes, ct): (String, Vec<u8>, String) =
        if (do_convert || needs_scale) && crate::convert::is_image_path(&filename) {
            let res = tokio::task::spawn_blocking({
                let fmt = s.auto_convert;
                let scale = s.auto_scale;
                let fname = filename.to_string();
                let raw = bytes.clone();
                move || crate::convert::convert_and_scale(&raw, &fname, fmt, scale)
            })
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e)?;
            let mut n = filename.to_string();
            n = crate::convert::replace_ext(&n, &res.ext);
            (n, res.data, res.content_type)
        } else {
            let ct = mime_guess::from_path(filename)
                .first_raw()
                .unwrap_or("application/octet-stream")
                .to_string();
            (filename.to_string(), bytes, ct)
        };

    let key = format!("{}{}", prefix, final_name);
    let c = crate::r2::client_for(s)?;
    c.put_object()
        .bucket(s.bucket.trim())
        .key(&key)
        .content_type(ct)
        .body(ByteStream::from(final_bytes))
        .send()
        .await
        .map_err(|e| crate::r2::friendly_pub(&e))?;

    use tauri::Emitter;
    let _ = app.emit(
        "upload-progress",
        crate::r2::ProgressEventPub {
            key: key.clone(),
            uploaded: 1,
            total: 1,
            phase: "uploaded".into(),
        },
    );
    Ok(key)
}

pub fn parse_clipboard_text(text: &str) -> Option<UrlUpload> {
    let t = text.trim();
    if t.starts_with("http://") || t.starts_with("https://") || t.starts_with("data:image") {
        Some(UrlUpload {
            source: t.to_string(),
            name: None,
        })
    } else {
        None
    }
}
