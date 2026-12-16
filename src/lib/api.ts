import { invoke } from "@tauri-apps/api/core";
import type { Settings } from "./types";

export const api = {
  loadSettings: () => invoke<Settings>("load_settings"),
  saveSettings: (s: Settings) => invoke<void>("save_settings", { s }),
  testConnection: (s: Settings) => invoke<void>("test_connection", { s }),
  listDir: (s: Settings, prefix: string) =>
    invoke<DirListing>("list_dir", { s, prefix }),
  searchObjects: (s: Settings, prefix: string, query: string, limit?: number) =>
    invoke<FileEntry[]>("search_objects", { s, prefix, query, limit }),
  headObject: (s: Settings, key: string) =>
    invoke<ObjectHead>("head_object", { s, key }),
  prefixStats: (s: Settings, prefix: string) =>
    invoke<PrefixStats>("prefix_stats", { s, prefix }),
  uploadFiles: (s: Settings, items: UploadItem[]) =>
    invoke<void>("upload_files", { s, items }),
  createFolder: (s: Settings, prefix: string) =>
    invoke<void>("create_folder", { s, prefix }),
  deleteKeys: (s: Settings, keys: string[]) =>
    invoke<void>("delete_keys", { s, keys }),
  deletePrefix: (s: Settings, prefix: string) =>
    invoke<number>("delete_prefix", { s, prefix }),
  renameObject: (s: Settings, src: string, dst: string) =>
    invoke<void>("rename_object", { s, src, dst }),
  renamePrefix: (s: Settings, src: string, dst: string) =>
    invoke<number>("rename_prefix", { s, src, dst }),
  updateMetadata: (
    s: Settings,
    key: string,
    contentType?: string,
    cacheControl?: string
  ) =>
    invoke<void>("update_metadata", { s, key, contentType, cacheControl }),
  getObjectData: (s: Settings, key: string) =>
    invoke<string>("get_object_data", { s, key }),
  uploadFromUrl: (s: Settings, source: string, name?: string, prefix = "") =>
    invoke<string>("upload_from_url", { s, source, name, prefix }),
  // Raw IPC: byte mentah, tanpa base64/JSON (cepat untuk file besar)
  uploadFileBytes: async (name: string, prefix: string, buf: ArrayBuffer) => {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("upload_file_bytes", new Uint8Array(buf), {
      headers: {
        "x-file-name": encodeURIComponent(name),
        "x-prefix": encodeURIComponent(prefix),
      },
    }) as Promise<string>;
  },
  cancelUpload: () => invoke<void>("cancel_upload"),
  parseClipboardText: (text: string) =>
    invoke<{ source: string; name?: string } | null>("parse_clipboard_text", {
      text,
    }),
  expandPaths: (paths: string[], prefix: string) =>
    invoke<UploadItem[]>("expand_paths", { paths, prefix }),
};

export type DirListing = { folders: string[]; files: FileEntry[] };
export type FileEntry = {
  key: string;
  size: number;
  lastModified?: string | null;
};
export type ObjectHead = {
  key: string;
  size: number;
  contentType?: string | null;
  cacheControl?: string | null;
  etag?: string | null;
  lastModified?: string | null;
};
export type PrefixStats = { count: number; totalSize: number };
export type UploadItem = { path: string; key: string; size: number };
