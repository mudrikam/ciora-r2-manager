mod convert;
mod r2;
mod settings;
mod upload_source;

use settings::Settings;

#[tauri::command]
async fn load_settings() -> Result<Settings, String> {
    settings::load().map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_settings(s: Settings) -> Result<(), String> {
    settings::save(&s).map_err(|e| e.to_string())
}

#[tauri::command]
async fn test_connection(s: Settings) -> Result<(), String> {
    r2::test(&s).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_dir(s: Settings, prefix: String) -> Result<r2::DirListing, String> {
    r2::list_dir(&s, &prefix).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn head_object(s: Settings, key: String) -> Result<r2::ObjectHead, String> {
    r2::head_object(&s, &key).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn prefix_stats(s: Settings, prefix: String) -> Result<r2::PrefixStats, String> {
    r2::prefix_stats(&s, &prefix).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn upload_files(
    s: Settings,
    items: Vec<r2::UploadItem>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    r2::upload_files(&s, &items, &app).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn create_folder(s: Settings, prefix: String) -> Result<(), String> {
    r2::create_folder(&s, &prefix).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_keys(s: Settings, keys: Vec<String>) -> Result<(), String> {
    r2::delete_keys(&s, &keys).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_prefix(s: Settings, prefix: String) -> Result<u64, String> {
    r2::delete_prefix(&s, &prefix).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn rename_object(s: Settings, src: String, dst: String) -> Result<(), String> {
    r2::rename_object(&s, &src, &dst).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn rename_prefix(
    s: Settings,
    src: String,
    dst: String,
    app: tauri::AppHandle,
) -> Result<u64, String> {
    r2::rename_prefix(&s, &src, &dst, &app).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn update_metadata(
    s: Settings,
    key: String,
    content_type: Option<String>,
    cache_control: Option<String>,
) -> Result<(), String> {
    r2::update_metadata(&s, &key, content_type, cache_control)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_object_data(s: Settings, key: String) -> Result<String, String> {
    r2::get_object_data(&s, &key).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn upload_from_url(
    s: Settings,
    source: String,
    name: Option<String>,
    prefix: String,
    app: tauri::AppHandle,
) -> Result<String, String> {
    upload_source::upload_from_source(&s, &source, name, &prefix, &app)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn parse_clipboard_text(text: String) -> Option<upload_source::UrlUpload> {
    upload_source::parse_clipboard_text(&text)
}

#[tauri::command]
fn cancel_upload() {
    r2::request_cancel();
}

// Upload dari OS drop: body = byte mentah file (raw IPC), nama/prefix via
// header. Settings dimuat dari disk (sudah tersimpan saat upload).
#[tauri::command]
async fn upload_file_bytes(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    use tauri::ipc::InvokeBody;
    let bytes: Vec<u8> = match request.body() {
        InvokeBody::Raw(b) => b.to_vec(),
        InvokeBody::Json(_) => return Err("Kirim byte mentah (Uint8Array).".into()),
    };
    let header = |k: &str| -> Option<String> {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| urlencoding::decode(v).ok().map(|c| c.to_string()))
    };
    let name = header("x-file-name").unwrap_or_else(|| "file.bin".into());
    let prefix = header("x-prefix").unwrap_or_default();
    let s = crate::settings::load()?;
    crate::upload_source::upload_bytes_inner(&s, &name, bytes, &prefix, &app).await
}

#[tauri::command]
async fn search_objects(
    s: Settings,
    prefix: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<r2::FileEntry>, String> {
    r2::search_objects(&s, &prefix, &query, limit.unwrap_or(200))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_reveal(path: String) -> Result<(), String> {
    // Explorer + /select: buka folder dan highlight itemnya
    std::process::Command::new("explorer")
        .arg(format!("/select,{path}"))
        .spawn()
        .map_err(|e| format!("Gagal membuka Explorer: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn existing_keys(s: Settings, keys: Vec<String>) -> Result<Vec<String>, String> {
    r2::existing_keys(&s, &keys).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_to(
    s: Settings,
    key: String,
    dest: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    r2::download_to(&s, &key, &dest, &app)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_zip(
    s: Settings,
    keys: Vec<String>,
    dest: String,
    app: tauri::AppHandle,
) -> Result<u64, String> {
    r2::download_zip(&s, &keys, &dest, &app)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn expand_paths(s: Settings, paths: Vec<String>, prefix: String) -> Vec<r2::UploadItem> {
    // Walk folder bisa besar: jalankan di thread pool, jangan block UI.
    // Prefix dihitung di sini agar auto date folder berlaku.
    let eff = r2::dated_prefix(&s, &prefix);
    tokio::task::spawn_blocking(move || r2::expand_paths(&paths, &eff))
        .await
        .unwrap_or_default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // Window dibuat programatik agar bisa memasang on_navigation:
            // drop folder/file dari OS tidak boleh membuat webview
            // navigasi ke file:// (gejala: blank window / "crash").
            let win = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Ciora R2 Manager")
            .inner_size(1200.0, 780.0)
            .min_inner_size(900.0, 600.0)
            .center()
            .resizable(true)
            .on_navigation(|url| {
                let scheme = url.scheme();
                scheme == "http" || scheme == "https" || scheme == "tauri" || scheme == "asset"
            })
            .build()?;
            let _ = win;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            test_connection,
            list_dir,
            search_objects,
            head_object,
            existing_keys,
            download_to,
            download_zip,
            open_reveal,
            prefix_stats,
            upload_files,
            create_folder,
            delete_keys,
            delete_prefix,
            rename_object,
            rename_prefix,
            update_metadata,
            expand_paths,
            get_object_data,
            cancel_upload,
            upload_file_bytes,
            upload_from_url,
            parse_clipboard_text
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
