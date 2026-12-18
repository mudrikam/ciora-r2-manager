// Cache in-memory untuk kurangi beban request ke Cloudflare R2.
// Listing folder: TTL 60 detik, di-clear paksa saat ada mutasi
// (upload/hapus/rename/pindah/buat folder) supaya hanya fetch baru
// kalau memang ada perubahan nyata.
// Thumbnail: cache permanen per sesi, di-clear saat mutasi.
import type { DirListing } from "./api";

const DIR_TTL_MS = 60_000;

const dirCache = new Map<string, { data: DirListing; ts: number }>();
export const thumbCache = new Map<string, string>();

// History panel (scan bucket penuh = mahal): cache 60s, di-clear saat mutasi
let historyCache: { data: import("./api").FileEntry[]; ts: number } | null = null;
export function getHistoryCache() {
  if (historyCache && Date.now() - historyCache.ts < DIR_TTL_MS) return historyCache.data;
  if (historyCache) historyCache = null;
  return null;
}
export function setHistoryCache(data: import("./api").FileEntry[]) {
  historyCache = { data, ts: Date.now() };
}

export function getCachedDir(prefix: string): DirListing | null {
  const hit = dirCache.get(prefix);
  if (hit && Date.now() - hit.ts < DIR_TTL_MS) return hit.data;
  if (hit) dirCache.delete(prefix);
  return null;
}

export function setCachedDir(prefix: string, data: DirListing) {
  dirCache.set(prefix, { data, ts: Date.now() });
}

// Panggil setelah setiap operasi yang mengubah isi bucket.
export function invalidateAll() {
  dirCache.clear();
  thumbCache.clear();
  historyCache = null;
}
