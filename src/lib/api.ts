import { invoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import type { Settings } from "./types";

// Auto-reconnect: retry operasi yang gagal karena jaringan (bukan error
// kredensial/permission). Status dipancarkan ke status bar dengan refcount
// agar stabil saat banyak call paralel.
let onRetryStatus: ((msg: string | null) => void) | null = null;
let activeRetries = 0;
export function setRetryStatusListener(fn: (msg: string | null) => void) {
  onRetryStatus = fn;
}

const NO_RETRY = [
  "InvalidAccessKeyId",
  "SignatureDoesNotMatch",
  "AccessDenied",
  "NoSuchKey",
  "NoSuchBucket",
  "403",
  "404",
  "HTTPS",
];

const RETRY_DELAYS_MS = [1000, 2000, 4000];

function retryBegin() {
  activeRetries++;
  onRetryStatus?.("Menyambung ulang...");
}

function retryEnd(success: boolean) {
  if (activeRetries === 0) return;
  activeRetries--;
  if (success || activeRetries === 0) onRetryStatus?.(null);
}

async function rinvoke<T>(
  cmd: string,
  args?: InvokeArgs,
  options?: InvokeOptions
): Promise<T> {
  let began = false;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await invoke<T>(cmd, args, options);
      if (began) retryEnd(true);
      return r;
    } catch (e) {
      const msg = String(e);
      if (
        attempt >= RETRY_DELAYS_MS.length ||
        NO_RETRY.some((k) => msg.includes(k))
      ) {
        if (began) retryEnd(false);
        throw e;
      }
      if (!began) {
        began = true;
        retryBegin();
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
}

export const api = {
  loadSettings: () => rinvoke<Settings>("load_settings"),
  saveSettings: (s: Settings) => rinvoke<void>("save_settings", { s }),
  testConnection: (s: Settings) => rinvoke<void>("test_connection", { s }),
  listDir: (s: Settings, prefix: string) =>
    rinvoke<DirListing>("list_dir", { s, prefix }),
  searchObjects: (s: Settings, prefix: string, query: string, limit?: number) =>
    rinvoke<FileEntry[]>("search_objects", { s, prefix, query, limit }),
  headObject: (s: Settings, key: string) =>
    rinvoke<ObjectHead>("head_object", { s, key }),
  existingKeys: (s: Settings, keys: string[]) =>
    rinvoke<string[]>("existing_keys", { s, keys }),
  prefixStats: (s: Settings, prefix: string) =>
    rinvoke<PrefixStats>("prefix_stats", { s, prefix }),
  uploadFiles: (s: Settings, items: UploadItem[]) =>
    rinvoke<void>("upload_files", { s, items }),
  createFolder: (s: Settings, prefix: string) =>
    rinvoke<void>("create_folder", { s, prefix }),
  deleteKeys: (s: Settings, keys: string[]) =>
    rinvoke<void>("delete_keys", { s, keys }),
  deletePrefix: (s: Settings, prefix: string) =>
    rinvoke<number>("delete_prefix", { s, prefix }),
  renameObject: (s: Settings, src: string, dst: string) =>
    rinvoke<void>("rename_object", { s, src, dst }),
  renamePrefix: (s: Settings, src: string, dst: string) =>
    rinvoke<number>("rename_prefix", { s, src, dst }),
  updateMetadata: (
    s: Settings,
    key: string,
    contentType?: string,
    cacheControl?: string
  ) =>
    rinvoke<void>("update_metadata", { s, key, contentType, cacheControl }),
  getObjectData: (s: Settings, key: string) =>
    // Thumbnail background: tanpa retry, fail silent (tidak spam status)
    invoke<string>("get_object_data", { s, key }) as Promise<string>,
  downloadTo: (s: Settings, key: string, dest: string) =>
    rinvoke<void>("download_to", { s, key, dest }),
  downloadZip: (s: Settings, keys: string[], dest: string) =>
    rinvoke<number>("download_zip", { s, keys, dest }),
  openReveal: (path: string) => rinvoke<void>("open_reveal", { path }),
  uploadFromUrl: (s: Settings, source: string, name?: string, prefix = "") =>
    rinvoke<string>("upload_from_url", { s, source, name, prefix }),
  // Raw IPC: byte mentah, tanpa base64/JSON (cepat untuk file besar)
  uploadFileBytes: async (name: string, prefix: string, buf: ArrayBuffer) => {
    return rinvoke<string>("upload_file_bytes", new Uint8Array(buf), {
      headers: {
        "x-file-name": encodeURIComponent(name),
        "x-prefix": encodeURIComponent(prefix),
      },
    });
  },
  cancelUpload: () => rinvoke<void>("cancel_upload"),
  parseClipboardText: (text: string) =>
    rinvoke<{ source: string; name?: string } | null>("parse_clipboard_text", {
      text,
    }),
  expandPaths: (s: Settings, paths: string[], prefix: string) =>
    rinvoke<UploadItem[]>("expand_paths", { s, paths, prefix }),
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
