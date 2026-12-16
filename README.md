# Ciora R2 Manager

Desktop GUI untuk mengelola file & folder di **Cloudflare R2** - dibangun dengan **Tauri v2 (Rust)**, **React + TypeScript**, **Tailwind CSS** (shadcn-style), dan **lucide-react**.

Open-source untuk pembelajaran. Lisensi MIT.

## Fitur

- **Settings koneksi**: Test Connection, Save, Show/Hide secret, Clear Credentials. Secret disimpan di **OS credential store** (Windows Credential Manager / keyring), tidak pernah di file `settings.json` maupun repo.
- **File browser hierarkis** (prefix R2): breadcrumb, Back, sorting (nama/ukuran/tanggal), pencarian, empty state.
- **Upload** file & folder (multi-select, rekursif otomatis untuk folder).
- **Operasi objek**: New Folder, Rename (file = copy+delete, folder = copy semua + batch delete), Delete (dengan konfirmasi).
- **Properties panel**: metadata file (Content-Type, Cache-Control, ETag, ukuran, tanggal), statistik folder (jumlah objek & total ukuran rekursif), edit metadata Content-Type & Cache-Control.
- **Copy Public URL** & buka di browser (via Public Base URL).

## Tech Stack

| Layer | Teknologi |
|---|---|
| Shell | Tauri v2 (Rust) |
| S3 Client | aws-sdk-s3 (Rust) ke R2 endpoint |
| Frontend | React 19 + TypeScript + Vite |
| Styling | Tailwind CSS v3 (shadcn-style tokens) |
| Icons | lucide-react |
| Secret storage | keyring crate (OS credential store) |

## Development

```bash
npm install
npm run tauri dev
```

Build distribusi:

```bash
npm run tauri build
```

## Penggunaan

1. Buka app -> halaman Settings.
2. Isi Access Key ID, Secret Access Key, Bucket, dan Account ID (endpoint auto dari Account ID) atau S3 Endpoint manual.
3. **Test Connection** -> *Connected* -> **Save Settings** -> masuk File Browser.
4. Konfigurasi dipersist dan koneksi diuji otomatis saat app dibuka lagi.

## Keamanan

- Gunakan R2 API Token yang dibatasi ke bucket yang diperlukan (Object Read & Write).
- Endpoint wajib HTTPS.
- Secret hanya disimpan di OS credential store, tidak pernah ke file, log, atau source code.
- Repo ini **tidak berisi kredensial apa pun**; semua nilai contoh adalah placeholder.
