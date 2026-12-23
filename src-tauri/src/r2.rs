use crate::settings::Settings;
use aws_sdk_s3::config::Credentials;
use aws_sdk_s3::operation::head_object::HeadObjectOutput;
use aws_sdk_s3::types::ObjectIdentifier;
use aws_sdk_s3::Client;
use serde::{Deserialize, Serialize};
use std::path::Path;

fn friendly<E: std::fmt::Display>(e: &aws_sdk_s3::error::SdkError<E>) -> String {
    let raw = match e {
        aws_sdk_s3::error::SdkError::ServiceError(se) => se.err().to_string(),
        _ => format!("Koneksi/permintaan gagal: {e}"),
    };
    if raw.contains("InvalidAccessKeyId") || raw.contains("SignatureDoesNotMatch") {
        "Kredensial tidak valid. Periksa Access Key ID dan Secret Access Key.".into()
    } else if raw.contains("NoSuchBucket") || raw.contains("404") {
        "Bucket tidak ditemukan. Periksa nama bucket.".into()
    } else if raw.contains("AccessDenied") || raw.contains("403") {
        "Akses ditolak. Token API tidak punya izin untuk operasi ini.".into()
    } else if raw.contains("NoSuchKey") {
        "Objek tidak ditemukan.".into()
    } else if raw.contains("Koneksi/permintaan gagal") {
        raw
    } else {
        format!("Error dari R2: {raw}")
    }
}

fn client(s: &Settings) -> Result<Client, String> {
    let endpoint = s.effective_endpoint();
    if !endpoint.to_lowercase().starts_with("https://") {
        return Err("S3 Endpoint harus menggunakan HTTPS.".into());
    }
    let creds = Credentials::new(
        s.access_key_id.trim(),
        s.secret_access_key.trim(),
        None,
        None,
        "CioraR2Manager",
    );
    let region_owned = if s.region.trim().is_empty() {
        "auto".to_string()
    } else {
        s.region.trim().to_string()
    };
    let cfg = aws_sdk_s3::Config::builder()
        .credentials_provider(creds)
        .endpoint_url(endpoint)
        .region(aws_sdk_s3::config::Region::new(region_owned))
        .force_path_style(true)
        .behavior_version(aws_sdk_s3::config::BehaviorVersion::latest())
        .build();
    Ok(Client::from_conf(cfg))
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub key: String,
    pub size: i64,
    pub last_modified: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirListing {
    pub folders: Vec<String>,
    pub files: Vec<FileEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectHead {
    pub key: String,
    pub size: i64,
    pub content_type: Option<String>,
    pub cache_control: Option<String>,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrefixStats {
    pub count: u64,
    pub total_size: i64,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UploadItem {
    pub path: String,
    pub key: String,
    pub size: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    pub key: String,
    pub uploaded: u64,
    pub total: u64,
    pub phase: String,
}

// Akses pub untuk modul upload_source
pub use ProgressEvent as ProgressEventPub;

pub fn client_for(s: &Settings) -> Result<Client, String> {
    client(s)
}

pub fn friendly_pub<E: std::fmt::Display>(e: &aws_sdk_s3::error::SdkError<E>) -> String {
    friendly(e)
}

fn fmt_time(t: &aws_smithy_types::DateTime) -> Option<String> {
    Some(t.secs().to_string())
}

use time::OffsetDateTime;

// Auto date folder per mode: year=YYYY/, month=YYYY/MM/, day=YYYY/MM/DD/
pub fn dated_prefix(s: &Settings, prefix: &str) -> String {
    let now = OffsetDateTime::now_local()
        .unwrap_or_else(|_| OffsetDateTime::now_utc());
    match s.auto_date_mode.as_str() {
        "year" => format!("{}{:04}/", prefix, now.year()),
        "month" => format!(
            "{}{:04}/{:02}/",
            prefix,
            now.year(),
            u8::from(now.month())
        ),
        "day" => format!(
            "{}{:04}/{:02}/{:02}/",
            prefix,
            now.year(),
            u8::from(now.month()),
            now.day()
        ),
        _ => prefix.to_string(),
    }
}

pub async fn test(s: &Settings) -> Result<(), String> {
    let c = client(s)?;
    c.head_bucket()
        .bucket(s.bucket.trim())
        .send()
        .await
        .map_err(|e| {
            let msg = friendly(&e);
            // HeadBucket bisa ditolak meskipun ListObjects diizinkan
            if msg.contains("Akses ditolak") {
                String::new()
            } else {
                msg
            }
        })?;
    Ok(())
}

pub async fn list_dir(s: &Settings, prefix: &str) -> Result<DirListing, String> {
    let c = client(s)?;
    let mut folders = Vec::new();
    let mut files = Vec::new();
    let mut tok = None;
    loop {
        let mut req = c
            .list_objects_v2()
            .bucket(s.bucket.trim())
            .prefix(prefix)
            .delimiter("/");
            if let Some(t) = tok.clone() {
                req = req.continuation_token(t);
            }
            let res = req.send().await.map_err(|e| friendly(&e))?;
            for cp in res.common_prefixes() {
                if let Some(p) = cp.prefix() {
                    folders.push(p.to_string());
                }
            }
            for o in res.contents() {
                if o.key() != Some(prefix) {
                    files.push(FileEntry {
                        key: o.key().unwrap_or_default().to_string(),
                        size: o.size().unwrap_or_default(),
                        last_modified: o.last_modified().and_then(fmt_time),
                    });
                }
            }

            if let Some(t) = res.next_continuation_token() {
                tok = Some(t.to_string());
            } else {
                break;
            }
        }
    Ok(DirListing { folders, files })
}

// Pencarian rekursif: scan semua objek di bawah prefix, match substring
// case-insensitive pada key. Limit hasil agar UI tetap ringan.
pub async fn search_objects(
    s: &Settings,
    prefix: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<FileEntry>, String> {
    let c = client(s)?;
    let q = query.to_lowercase();
    let mut out = Vec::new();
    let mut tok: Option<String> = None;
    loop {
        let mut req = c.list_objects_v2().bucket(s.bucket.trim()).prefix(prefix);
        if let Some(t) = tok.clone() {
            req = req.continuation_token(t);
        }
        let res = req.send().await.map_err(|e| friendly(&e))?;
        for o in res.contents() {
            let key = o.key().unwrap_or_default();
            if !key.is_empty() && key.to_lowercase().contains(&q) {
                out.push(FileEntry {
                    key: key.to_string(),
                    size: o.size().unwrap_or_default(),
                    last_modified: o.last_modified().and_then(fmt_time),
                });
            }
        }
        // Jaga memori: sisihkan yang terbaru saja (urut key dari R2 bukan
        // urutan waktu, jadi harus scan penuh).
        if out.len() >= limit * 2 {
            out.sort_by(|a, b| {
                let da: i64 = a.last_modified.as_deref().unwrap_or("0").parse().unwrap_or(0);
                let db: i64 = b.last_modified.as_deref().unwrap_or("0").parse().unwrap_or(0);
                db.cmp(&da)
            });
            out.truncate(limit);
        }
        tok = res.next_continuation_token().map(|t| t.to_string());
        if tok.is_none() {
            break;
        }
    }
    out.sort_by(|a, b| {
        let da: i64 = a.last_modified.as_deref().unwrap_or("0").parse().unwrap_or(0);
        let db: i64 = b.last_modified.as_deref().unwrap_or("0").parse().unwrap_or(0);
        db.cmp(&da)
    });
    out.truncate(limit);
    Ok(out)
}

async fn iter_keys(c: &Client, bucket: &str, prefix: &str) -> Result<Vec<String>, String> {
    let mut keys = Vec::new();
    let mut tok = None;
    loop {
        let mut req = c.list_objects_v2().bucket(bucket).prefix(prefix);
        if let Some(t) = tok.clone() {
            req = req.continuation_token(t);
        }
        let res = req.send().await.map_err(|e| friendly(&e))?;
        for o in res.contents() {
            keys.push(o.key().unwrap_or_default().to_string());
        }
        if let Some(t) = res.next_continuation_token() {
            tok = Some(t.to_string());
        } else {
            break;
        }
    }
    Ok(keys)
}

pub async fn head_object(s: &Settings, key: &str) -> Result<ObjectHead, String> {
    let c = client(s)?;
    let h: HeadObjectOutput = c
        .head_object()
        .bucket(s.bucket.trim())
        .key(key)
        .send()
        .await
        .map_err(|e| friendly(&e))?;
    Ok(ObjectHead {
        key: key.to_string(),
        size: h.content_length.unwrap_or_default(),
        content_type: h.content_type().map(|v| v.to_string()),
        cache_control: h.cache_control().map(|v| v.to_string()),
        etag: h.e_tag().map(|v| v.to_string()),
        last_modified: h.last_modified().and_then(fmt_time),
    })
}

pub async fn prefix_stats(s: &Settings, prefix: &str) -> Result<PrefixStats, String> {
    let c = client(s)?;
    let keys = iter_keys(&c, s.bucket.trim(), prefix).await?;
    let mut count = 0u64;
    let mut total = 0i64;
    for k in &keys {
        if k.ends_with('/') {
            continue;
        }
        count += 1;
        let size = c
            .head_object()
            .bucket(s.bucket.trim())
            .key(k)
            .send()
            .await
            .map_err(|e| friendly(&e))?
            .content_length
            .unwrap_or_default();
        total += size;
    }
    Ok(PrefixStats {
        count,
        total_size: total,
    })
}

use std::sync::atomic::{AtomicBool, Ordering};

static CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

pub fn request_cancel() {
    CANCEL_FLAG.store(true, Ordering::SeqCst);
}

fn reset_cancel() {
    CANCEL_FLAG.store(false, Ordering::SeqCst);
}

fn is_cancelled() -> bool {
    CANCEL_FLAG.load(Ordering::SeqCst)
}

pub async fn upload_files(
    s: &Settings,
    items: &[UploadItem],
    app: &tauri::AppHandle,
) -> Result<(), String> {
    use aws_sdk_s3::primitives::ByteStream;
    let c = client(s)?;
    let do_convert = s.auto_convert != crate::settings::ConvertFormat::Off;
    let needs_scale = (s.auto_scale - 1.0).abs() > f64::EPSILON;
    reset_cancel();
    for (i, item) in items.iter().enumerate() {
        if is_cancelled() {
            use tauri::Emitter;
            let _ = app.emit(
                "upload-progress",
                ProgressEvent {
                    key: String::new(),
                    uploaded: i as u64,
                    total: items.len() as u64,
                    phase: "cancelled".into(),
                },
            );
            return Err("Upload dibatalkan.".into());
        }
        let mut key = item.key.clone();
        let mut ct = mime_guess::from_path(&item.path)
            .first_raw()
            .unwrap_or("application/octet-stream")
            .to_string();
        let body: ByteStream = if (do_convert || needs_scale)
            && crate::convert::is_image_path(&item.path)
        {
            use tauri::Emitter;
            let _ = app.emit(
                "upload-progress",
                ProgressEvent {
                    key: key.clone(),
                    uploaded: i as u64,
                    total: items.len() as u64,
                    phase: "converting".into(),
                },
            );
            let raw = tokio::fs::read(&item.path)
                .await
                .map_err(|e| format!("Baca file gagal: {e}"))?;
            let res = tokio::task::spawn_blocking({
                let fmt = s.auto_convert;
                let scale = s.auto_scale;
                let path = item.path.clone();
                move || crate::convert::convert_and_scale(&raw, &path, fmt, scale)
            })
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e)?;
            key = crate::convert::replace_ext(&key, &res.ext);
            ct = res.content_type;
            ByteStream::from(res.data)
        } else {
            ByteStream::from_path(&item.path).await.map_err(|e| e.to_string())?
        };
        use tauri::Emitter;
        let _ = app.emit(
            "upload-progress",
            ProgressEvent {
                key: key.clone(),
                uploaded: i as u64,
                total: items.len() as u64,
                phase: "uploading".into(),
            },
        );
        c.put_object()
            .bucket(s.bucket.trim())
            .key(&key)
            .content_type(ct)
            .body(body)
            .send()
            .await
            .map_err(|e| friendly(&e))?;
        let _ = app.emit(
            "upload-progress",
            ProgressEvent {
                key: key.clone(),
                uploaded: (i + 1) as u64,
                total: items.len() as u64,
                phase: "uploaded".into(),
            },
        );
    }
    Ok(())
}

pub async fn create_folder(s: &Settings, prefix: &str) -> Result<(), String> {
    let c = client(s)?;
    c.put_object()
        .bucket(s.bucket.trim())
        .key(prefix)
        .send()
        .await
        .map_err(|e| friendly(&e))?;
    Ok(())
}

async fn delete_batch(c: &Client, bucket: &str, keys: &[String]) -> Result<(), String> {
    for chunk in keys.chunks(1000) {
        let objs: Vec<ObjectIdentifier> = chunk
            .iter()
            .map(|k| ObjectIdentifier::builder().key(k).build().unwrap())
            .collect();
        let res = c
            .delete_objects()
            .bucket(bucket)
            .delete(
                aws_sdk_s3::types::Delete::builder()
                    .set_objects(Some(objs))
                    .quiet(true)
                    .build()
                    .unwrap(),
            )
            .send()
            .await
            .map_err(|e| friendly(&e))?;
        let errs = res.errors();
        if !errs.is_empty() {
            return Err(format!("Gagal menghapus {} objek.", errs.len()));
        }
    }
    Ok(())
}

pub async fn delete_keys(s: &Settings, keys: &[String]) -> Result<(), String> {
    let c = client(s)?;
    delete_batch(&c, s.bucket.trim(), keys).await
}

pub async fn delete_prefix(s: &Settings, prefix: &str) -> Result<u64, String> {
    let c = client(s)?;
    let keys = iter_keys(&c, s.bucket.trim(), prefix).await?;
    let n = keys.len() as u64;
    delete_batch(&c, s.bucket.trim(), &keys).await?;
    Ok(n)
}

async fn copy_object(c: &Client, bucket: &str, src: &str, dst: &str) -> Result<(), String> {
    c.copy_object()
        .bucket(bucket)
        .key(dst)
        .copy_source(format!("{}/{}", bucket, urlencoding::encode(src)))
        .send()
        .await
        .map_err(|e| friendly(&e))?;
    Ok(())
}

pub async fn rename_object(s: &Settings, src: &str, dst: &str) -> Result<(), String> {
    let c = client(s)?;
    copy_object(&c, s.bucket.trim(), src, dst).await?;
    c.delete_object()
        .bucket(s.bucket.trim())
        .key(src)
        .send()
        .await
        .map_err(|e| friendly(&e))?;
    Ok(())
}

pub async fn rename_prefix(
    s: &Settings,
    src: &str,
    dst: &str,
    app: &tauri::AppHandle,
) -> Result<u64, String> {
    let c = client(s)?;
    let keys = iter_keys(&c, s.bucket.trim(), src).await?;
    let n = keys.len() as u64;
    for (i, k) in keys.iter().enumerate() {
        let new_key = format!("{}{}", dst, &k[src.len()..]);
        copy_object(&c, s.bucket.trim(), k, &new_key).await?;
        use tauri::Emitter;
        let _ = app.emit(
            "rename-progress",
            ProgressEvent {
                key: k.clone(),
                uploaded: (i + 1) as u64,
                total: n,
                phase: "renaming".into(),
            },
        );
    }
    delete_batch(&c, s.bucket.trim(), &keys).await?;
    Ok(n)
}

// Cek keberadaan banyak key sekaligus: group per folder, 1 list per folder.
// Return hanya key yang ADA di bucket.
pub async fn existing_keys(s: &Settings, keys: &[String]) -> Result<Vec<String>, String> {
    let c = client(s)?;
    let mut per_dir: std::collections::BTreeMap<String, Vec<String>> = std::collections::BTreeMap::new();
    for k in keys {
        let dir = match k.rfind('/') {
            Some(i) => k[..=i].to_string(),
            None => String::new(),
        };
        per_dir.entry(dir).or_default().push(k.clone());
    }
    let mut present: Vec<String> = Vec::new();
    for (dir, want) in per_dir {
        let mut listed = std::collections::HashSet::new();
        let mut tok: Option<String> = None;
        loop {
            let mut req = c.list_objects_v2().bucket(s.bucket.trim()).prefix(&dir);
            if let Some(t) = tok.clone() {
                req = req.continuation_token(t);
            }
            let res = req.send().await.map_err(|e| friendly(&e))?;
            for o in res.contents() {
                if let Some(k) = o.key() {
                    listed.insert(k.to_string());
                }
            }
            tok = res.next_continuation_token().map(|t| t.to_string());
            if tok.is_none() {
                break;
            }
        }
        for k in want {
            if listed.contains(&k) {
                present.push(k);
            }
        }
    }
    Ok(present)
}

pub async fn download_to(
    s: &Settings,
    key: &str,
    dest: &str,
    app: &tauri::AppHandle,
) -> Result<(), String> {
    let c = client(s)?;
    let obj = c
        .get_object()
        .bucket(s.bucket.trim())
        .key(key)
        .send()
        .await
        .map_err(|e| friendly(&e))?;
    let total = obj.content_length.unwrap_or(0).max(0) as u64;
    let mut reader = obj.body.into_async_read();
    let mut f = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("Gagal membuat file tujuan: {e}"))?;
    use tokio::io::AsyncWriteExt;
    use tokio::io::AsyncReadExt;
    let mut copied: u64 = 0;
    let mut chunk = [0u8; 262144];
    loop {
        let n = reader
            .read(&mut chunk)
            .await
            .map_err(|e| format!("Gagal membaca: {e}"))?;
        if n == 0 {
            break;
        }
        f.write_all(&chunk[..n])
            .await
            .map_err(|e| format!("Gagal menulis: {e}"))?;
        copied += n as u64;
        use tauri::Emitter;
        let _ = app.emit(
            "download-progress",
            ProgressEvent {
                key: key.to_string(),
                uploaded: copied,
                total,
                phase: "downloading".into(),
            },
        );
    }
    f.flush()
        .await
        .map_err(|e| format!("Gagal flush: {e}"))?;
    Ok(())
}

// Unduh banyak key (folder direkursi) sebagai satu file ZIP di disk.
pub async fn download_zip(
    s: &Settings,
    keys: &[String],
    dest: &str,
    app: &tauri::AppHandle,
) -> Result<u64, String> {
    let c = client(s)?;
    let mut all: Vec<String> = Vec::new();
    for k in keys {
        if k.ends_with('/') {
            all.extend(iter_keys(&c, s.bucket.trim(), k).await?);
        } else {
            all.push(k.clone());
        }
    }
    if all.is_empty() {
        return Err("Tidak ada file untuk diunduh.".into());
    }
    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    for (i, k) in all.iter().enumerate() {
        {
            use tauri::Emitter;
            let _ = app.emit(
                "download-progress",
                ProgressEvent {
                    key: k.clone(),
                    uploaded: i as u64,
                    total: all.len() as u64,
                    phase: "downloading".into(),
                },
            );
        }
        let obj = c
            .get_object()
            .bucket(s.bucket.trim())
            .key(k)
            .send()
            .await
            .map_err(|e| friendly(&e))?;
        let data = obj
            .body
            .collect()
            .await
            .map_err(|e| e.to_string())?
            .into_bytes()
            .to_vec();
        entries.push((k.clone(), data));
    }
    let n = entries.len() as u64;
    {
        use tauri::Emitter;
        let _ = app.emit(
            "download-progress",
            ProgressEvent {
                key: String::new(),
                uploaded: 0,
                total: 1,
                phase: "zipping".into(),
            },
        );
    }
    let dest_owned = dest.to_string();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let cur = std::io::Cursor::new(Vec::new());
        let mut z = zip::ZipWriter::new(cur);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (k, data) in &entries {
            z.start_file(k.as_str(), opts).map_err(|e| e.to_string())?;
            use std::io::Write;
            z.write_all(data).map_err(|e| e.to_string())?;
        }
        let zbuf = z.finish().map_err(|e| e.to_string())?;
        std::fs::write(&dest_owned, zbuf.get_ref())
            .map_err(|e| format!("Gagal menulis ZIP: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(n)
}

pub async fn update_metadata(
    s: &Settings,
    key: &str,
    content_type: Option<String>,
    cache_control: Option<String>,
) -> Result<(), String> {
    let c = client(s)?;
    let h = c
        .head_object()
        .bucket(s.bucket.trim())
        .key(key)
        .send()
        .await
        .map_err(|e| friendly(&e))?;
    let mut req = c
        .copy_object()
        .bucket(s.bucket.trim())
        .key(key)
        .copy_source(format!("{}/{}", s.bucket.trim(), urlencoding::encode(key)))
        .metadata_directive(aws_sdk_s3::types::MetadataDirective::Replace);
    if let Some(ct) = content_type {
        req = req.content_type(ct);
    } else if let Some(ct) = h.content_type() {
        req = req.content_type(ct.to_string());
    }
    if let Some(cc) = cache_control {
        if !cc.is_empty() {
            req = req.cache_control(cc);
        }
    }
    req.send().await.map_err(|e| friendly(&e))?;
    Ok(())
}

pub async fn get_object_data(s: &Settings, key: &str) -> Result<String, String> {
    let c = client(s)?;
    let res = c
        .get_object()
        .bucket(s.bucket.trim())
        .key(key)
        .send()
        .await
        .map_err(|e| friendly(&e))?;
    let data = res
        .body
        .collect()
        .await
        .map_err(|e| e.to_string())?
        .into_bytes();
    if data.len() > 15_000_000 {
        return Err("File terlalu besar untuk preview (maks 15 MB).".into());
    }
    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(data))
}

pub fn expand_paths(paths: &[String], prefix: &str) -> Vec<UploadItem> {
    let mut items = Vec::new();
    let push_file = |p: &Path, items: &mut Vec<UploadItem>, key: String| {
        if let Ok(meta) = std::fs::metadata(p) {
            items.push(UploadItem {
                path: p.to_string_lossy().to_string(),
                key,
                size: meta.len(),
            });
        }
    };
    for p in paths {
        let path = Path::new(p);
        if path.is_file() {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            push_file(path, &mut items, format!("{prefix}{name}"));
        } else if path.is_dir() {
            let root = path.parent().unwrap_or(Path::new("."));
            if let Ok(rd) = std::fs::read_dir(path) {
                let mut stack: Vec<std::path::PathBuf> = rd
                    .filter_map(|e| e.ok().map(|e| e.path()))
                    .collect();
                while let Some(cur) = stack.pop() {
                    if cur.is_dir() {
                        if let Ok(rd2) = std::fs::read_dir(&cur) {
                            for e2 in rd2.filter_map(|e| e.ok()) {
                                stack.push(e2.path());
                            }
                        }
                    } else {
                        let rel = cur
                            .strip_prefix(root)
                            .unwrap_or(&cur)
                            .to_string_lossy()
                            .replace('\\', "/");
                        push_file(&cur, &mut items, format!("{prefix}{rel}"));
                    }
                }
            }
        }
    }
    items
}
