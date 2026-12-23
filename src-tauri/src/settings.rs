use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
const APP_NAME: &str = "CioraR2Manager";
const SECRET_USER: &str = "secret_access_key";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConvertFormat {
    Off,
    Webp,
    Jpeg,
    Png,
    Avif,
}

impl Default for ConvertFormat {
    fn default() -> Self {
        Self::Off
    }
}

impl ConvertFormat {
    pub fn from_str_loose(s: &str) -> Self {
        match s.trim().to_lowercase().as_str() {
            "webp" => Self::Webp,
            "jpeg" | "jpg" => Self::Jpeg,
            "png" => Self::Png,
            "avif" => Self::Avif,
            _ => Self::Off,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Webp => "webp",
            Self::Jpeg => "jpeg",
            Self::Png => "png",
            Self::Avif => "avif",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub account_id: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub bucket: String,
    pub endpoint: String,
    pub region: String,
    pub public_base_url: String,
    pub url_format: String,
    pub auto_convert: ConvertFormat,
    pub auto_scale: f64,
    pub auto_date_mode: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            account_id: String::new(),
            access_key_id: String::new(),
            secret_access_key: String::new(),
            bucket: String::new(),
            endpoint: String::new(),
            region: "auto".into(),
            public_base_url: String::new(),
            url_format: "{base}/{urlkey}".into(),
            auto_convert: ConvertFormat::Off,
            auto_scale: 1.0,
            auto_date_mode: "off".into(),
        }
    }
}

impl Settings {
    pub fn effective_endpoint(&self) -> String {
        let ep = self.endpoint.trim().trim_end_matches('/').to_string();
        if !ep.is_empty() {
            return ep;
        }
        let acc = self.account_id.trim();
        if !acc.is_empty() {
            return format!("https://{}.r2.cloudflarestorage.com", acc);
        }
        String::new()
    }
}

fn config_file() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or("tidak bisa menemukan direktori konfigurasi OS")?;
    let dir = base.join(APP_NAME);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

fn read_secret() -> String {
    match keyring::Entry::new(APP_NAME, SECRET_USER) {
        Ok(e) => e.get_password().unwrap_or_default(),
        Err(_) => String::new(),
    }
}

pub fn load() -> Result<Settings, String> {
    let path = config_file()?;
    let mut s = Settings::default();
    if let Ok(data) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&data) {
            let get = |k: &str| {
                parsed
                    .get(k)
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string()
            };
            // snake_case on disk, camelCase in struct
            s.account_id = get("account_id");
            s.access_key_id = get("access_key_id");
            s.bucket = get("bucket");
            s.endpoint = get("endpoint");
            s.region = {
                let r = get("region");
                if r.is_empty() {
                    "auto".into()
                } else {
                    r
                }
            };
            s.public_base_url = get("public_base_url");
            // Migrasi template lama {base}/{key} (key mentah, spasi merusak URL)
            // ke {base}/{urlkey} (ter-encode). Template custom lain tidak disentuh.
            s.url_format = {
                let f = get("url_format");
                if f.is_empty() || f == "{base}/{key}" {
                    "{base}/{urlkey}".into()
                } else {
                    f
                }
            };
            s.auto_convert = ConvertFormat::from_str_loose(&get("auto_convert"));
            let sc = get("auto_scale").parse::<f64>().unwrap_or(1.0);
            s.auto_scale = if sc > 0.0 { sc } else { 1.0 };
            s.auto_date_mode = {
                // Migrasi: bool auto_date_path lama -> mode "day"
                let legacy = parsed
                    .get("auto_date_path")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let m = parsed
                    .get("auto_date_mode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                match m {
                    "year" | "month" | "day" => m.to_string(),
                    _ if legacy => "day".into(),
                    _ => "off".into(),
                }
            };
        }
    }
    s.secret_access_key = read_secret();
    Ok(s)
}

pub fn save(s: &Settings) -> Result<(), String> {
    // Secret tidak pernah ditulis ke file, hanya ke OS credential store.
    let data = serde_json::json!({
        "account_id": s.account_id,
        "access_key_id": s.access_key_id,
        "bucket": s.bucket,
        "endpoint": s.endpoint,
        "region": s.region,
        "public_base_url": s.public_base_url,
        "url_format": s.url_format,
        "auto_convert": s.auto_convert.as_str(),
        "auto_scale": s.auto_scale,
        "auto_date_mode": s.auto_date_mode,
    });
    let path = config_file()?;
    fs::write(&path, serde_json::to_string_pretty(&data).unwrap())
        .map_err(|e| e.to_string())?;
    if !s.secret_access_key.is_empty() {
        let entry = keyring::Entry::new(APP_NAME, SECRET_USER).map_err(|e| e.to_string())?;
        entry
            .set_password(&s.secret_access_key)
            .map_err(|e| e.to_string())?;
    }
    // Secret kosong = preserve credential lama; tidak ada jalur penghapusan
    // (fitur clear dihapus: settings selalu persist).
    Ok(())
}
