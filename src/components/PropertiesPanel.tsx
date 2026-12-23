import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Spinner } from "@/components/ui";
import { Dialog, DialogButton } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { api, type FileEntry, type ObjectHead, type PrefixStats } from "@/lib/api";
import { IconFor } from "@/components/icons";
import type { Settings } from "@/lib/types";
import { baseName, cn, DEFAULT_URL_TEMPLATE, fmtEpoch, formatUrl, formatUrlMd, humanSize, parentPrefix } from "@/lib/utils";
import { thumbCache, getHistoryCache, setHistoryCache } from "@/lib/cache";
import { Copy, ExternalLink, Eye, FileText, FolderOpen, KeyRound, Link, Pencil, Search, Trash2, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

type Target =
  | { type: "file"; key: string }
  | { type: "folder"; key: string };

const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp"];
function isImage(key: string) {
  const l = key.toLowerCase();
  return IMAGE_EXT.some((e) => l.endsWith(e));
}

function contentTypeFor(key: string): string {
  const l = key.toLowerCase();
  if (l.endsWith(".png")) return "image/png";
  if (l.endsWith(".webp")) return "image/webp";
  if (l.endsWith(".avif")) return "image/avif";
  if (l.endsWith(".gif")) return "image/gif";
  if (l.endsWith(".bmp")) return "image/bmp";
  return "image/jpeg";
}

export function PropertiesPanel({
  settings,
  target,
  onSelect,
}: {
  settings: Settings;
  target: Target | null;
  onSelect: (t: Target | null) => void;
}) {
  const [head, setHead] = useState<ObjectHead | null>(null);
  const [stats, setStats] = useState<PrefixStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState<string | null>(null);
  // Rename/hapus self-contained: tidak lewat event bus ke FileBrowser
  const [confirm, setConfirm] = useState<{
    kind: "rename" | "delete";
    target: Target;
    name: string;
    count?: number;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const askRename = (t: Target) =>
    setConfirm({ kind: "rename", target: t, name: baseName(t.key) });

  const askDelete = async (t: Target) => {
    if (t.type === "folder") {
      try {
        const st = await api.prefixStats(settings, t.key);
        setConfirm({ kind: "delete", target: t, name: "", count: st.count });
      } catch {
        setConfirm({ kind: "delete", target: t, name: "" });
      }
    } else {
      setConfirm({ kind: "delete", target: t, name: "" });
    }
  };

  const doRename = async () => {
    if (!confirm || confirm.kind !== "rename" || !confirm.name.trim()) return;
    const t = confirm.target;
    // Helper parentPrefix: aman untuk key folder (trailing slash)
    const parent = parentPrefix(t.key);
    const slash = t.key.endsWith("/") ? "/" : "";
    const newKey = `${parent}${confirm.name.trim()}${slash}`;
    setBusy(t.key);
    try {
      if (t.type === "folder") {
        await api.renamePrefix(settings, t.key, newKey);
        toast("success", "Folder direname.");
      } else {
        await api.renameObject(settings, t.key, newKey);
        toast("success", "File direname.");
      }
      setConfirm(null);
      window.dispatchEvent(
        new CustomEvent("r2-panel-refresh", { detail: { oldKey: t.key, newKey } })
      );
      // Properties ikut menunjuk nama baru
      onSelect(t.type === "folder" ? { type: "folder", key: newKey } : { type: "file", key: newKey });
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const doDelete = async () => {
    if (!confirm || confirm.kind !== "delete") return;
    const t = confirm.target;
    setBusy(t.key);
    try {
      if (t.type === "folder") {
        const n = await api.deletePrefix(settings, t.key);
        toast("success", `Folder dihapus (${n} objek).`);
      } else {
        await api.deleteKeys(settings, [t.key]);
        toast("success", "File dihapus.");
      }
      setConfirm(null);
      window.dispatchEvent(
        new CustomEvent("r2-panel-refresh", { detail: { oldKey: t.key, newKey: null } })
      );
      onSelect(null);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const lastFetchedRef = useRef<string | null>(null);
  useEffect(() => {
    // Key sama = tidak re-fetch (klik ulang / re-select item yang sama
    // tidak memicu reload panel)
    const identity = target ? `${target.type}:${target.key}` : null;
    if (identity !== null && identity === lastFetchedRef.current) return;
    lastFetchedRef.current = identity;
    setNotFound(null);
    setHead(null);
    setStats(null);
    if (!target) return;
    setLoading(true);
    (async () => {
      try {
        if (target.type === "file") setHead(await api.headObject(settings, target.key));
        else setStats(await api.prefixStats(settings, target.key));
      } catch (e) {
        // File tidak ditemukan: tampilkan inline, tidak spam toast
        setHead(null);
        setStats(null);
        setNotFound(String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, [settings, target]);

  // Anti-blink: HistoryView TETAP MOUNTED selamanya, hanya di-hide saat
  // ada target. Klik select/open tidak pernah unmount ulang panel.
  const url = formatUrl(
    settings.urlFormat || DEFAULT_URL_TEMPLATE,
    settings.publicBaseUrl,
    target?.key ?? ""
  );

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast("success", `${label} disalin.`),
      () => toast("error", "Gagal menyalin.")
    );
  };

  return (
    <div className="relative flex h-full flex-col text-sm">
      <div className={cn("min-h-0 flex-1", target ? "hidden" : "")}>
        <HistoryView settings={settings} />
      </div>
      {target && (
        <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-4">
          {loading && (
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <Spinner className="h-3.5 w-3.5" /> Memuat...
            </div>
          )}

          {notFound && (
            <div className="flex flex-col gap-1 rounded-xl bg-[#18181b] p-3">
              <span className="text-xs text-zinc-400">Objek tidak dapat dimuat:</span>
              <span className="break-all text-[10px] text-zinc-500">{notFound}</span>
            </div>
          )}

      {target.type === "file" && head && (
        <>
          <h3 className="shrink-0 truncate text-xs font-semibold uppercase tracking-wide text-zinc-500">
            {baseName(target.key)}
          </h3>
          {isImage(target.key) && (
            <Thumb settings={settings} objKey={target.key} onOpenPreview={() => {
              window.dispatchEvent(
                new CustomEvent("r2-open-preview", { detail: target.key })
              );
            }} />
          )}

          <div className="flex shrink-0 items-center gap-1">
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white hover:bg-blue-500"
              onClick={() => copy(url || target.key, url ? "URL" : "Key")}
              aria-label="Copy Public URL"
              title="Copy Public URL"
            >
              <Link className="h-3.5 w-3.5" />
            </button>
            {url && (
              <button
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-100"
                onClick={() =>
                  navigator.clipboard
                    .writeText(
                      formatUrlMd(
                        settings.urlFormat || DEFAULT_URL_TEMPLATE,
                        settings.publicBaseUrl,
                        target.key
                      )
                    )
                    .then(() => toast("success", "Markdown disalin."))
                    .catch(() => toast("error", "Gagal menyalin."))
                }
                aria-label="Copy Markdown"
                title="Copy Markdown"
              >
                <FileText className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-100"
              onClick={() => copy(target.key, "Key")}
              aria-label="Copy Key"
              title="Copy Key"
            >
              <KeyRound className="h-3.5 w-3.5" />
            </button>
            {url && (
              <button
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-100"
                onClick={() => openUrl(url).catch(() => toast("error", "Gagal membuka browser."))}
                aria-label="Buka di Browser"
                title="Buka di Browser"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-100"
              onClick={() => askRename(target)}
              aria-label="Rename"
              title="Rename"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-red-600 hover:text-white"
              onClick={() => askDelete(target)}
              aria-label="Hapus"
              title="Hapus"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-col gap-2.5">
            {url && (
              <div className="flex flex-col gap-1">
                <span className="text-[10px] uppercase tracking-wide text-zinc-500">
                  Public URL
                </span>
                <a
                  href={url}
                  onClick={(e) => {
                    e.preventDefault();
                    openUrl(url).catch(() => toast("error", "Gagal membuka browser."));
                  }}
                  className="break-all rounded-lg bg-[#0f0f12] px-2.5 py-1.5 font-mono text-[10px] text-blue-400 hover:text-blue-300"
                  title={url}
                >
                  {url}
                </a>
              </div>
            )}
            <Field label="Key" value={target.key} mono />
            <Field label="Ukuran" value={humanSize(head.size)} />
            <Field label="Terakhir diubah" value={fmtEpoch(head.lastModified)} />
            <Field label="Content-Type" value={head.contentType ?? "-"} mono />
            <Field label="Cache-Control" value={head.cacheControl ?? "-"} mono />
            <Field label="ETag" value={head.etag ?? "-"} mono />
          </div>

          <MetadataEditor
            settings={settings}
            target={target as { type: "file"; key: string }}
            head={head}
          />
        </>
      )}

      {target.type === "folder" && stats && (
        <>
          <div className="flex shrink-0 items-center gap-1">
            <h3 className="mr-auto min-w-0 truncate text-xs font-semibold uppercase tracking-wide text-zinc-500">
              {baseName(target.key)}
            </h3>
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-100"
              onClick={() => copy(target.key, "Prefix")}
              aria-label="Copy Prefix"
              title="Copy Prefix"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-100"
              onClick={() => askRename(target)}
              aria-label="Rename"
              title="Rename"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-red-600 hover:text-white"
              onClick={() => askDelete(target)}
              aria-label="Hapus"
              title="Hapus"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <Field label="Prefix" value={target.key} mono />
          <Field label="Jumlah objek" value={String(stats.count)} />
          <Field label="Total ukuran" value={humanSize(stats.totalSize)} />
        </>
      )}
        </div>
      )}

      {/* Dialog rename */}
      {confirm?.kind === "rename" && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={confirm.target.type === "folder" ? "Rename Folder" : "Rename File"}
          footer={
            <>
              <DialogButton
                className="bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
                onClick={() => setConfirm(null)}
                disabled={!!busy}
              >
                Batal
              </DialogButton>
              <DialogButton
                className="bg-white text-black hover:bg-zinc-200"
                onClick={doRename}
                disabled={!!busy || !confirm.name.trim()}
                busy={!!busy}
              >
                Rename
              </DialogButton>
            </>
          }
        >
          <Input
            autoFocus
            value={confirm.name}
            onChange={(e) => setConfirm({ ...confirm, name: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && doRename()}
          />
        </Dialog>
      )}

      {/* Dialog hapus */}
      {confirm?.kind === "delete" && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={confirm.target.type === "folder" ? "Hapus Folder" : "Hapus File"}
          footer={
            <>
              <DialogButton
                className="bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
                onClick={() => setConfirm(null)}
                disabled={!!busy}
              >
                Batal
              </DialogButton>
              <DialogButton
                className="bg-red-600 text-white hover:bg-red-500"
                onClick={doDelete}
                disabled={!!busy}
                busy={!!busy}
              >
                Ya, Hapus
              </DialogButton>
            </>
          }
        >
          {confirm.target.type === "folder" ? (
            <p className="text-xs text-zinc-400">
              Hapus folder{" "}
              <span className="break-all font-semibold text-zinc-200">{confirm.target.key}</span> beserta
              seluruh isinya{confirm.count != null ? ` (${confirm.count} objek)` : ""}? Tindakan ini tidak
              bisa dibatalkan.
            </p>
          ) : (
            <p className="text-xs text-zinc-400">
              Hapus file{" "}
              <span className="break-all font-semibold text-zinc-200">{confirm.target.key}</span>? Tindakan
              ini tidak bisa dibatalkan.
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}

function Thumb({
  settings,
  objKey,
  onOpenPreview,
}: {
  settings: Settings;
  objKey: string;
  onOpenPreview?: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setSrc(null);
    setFailed(false);
    (async () => {
      try {
        const hit = thumbCache.get(objKey);
        if (hit) {
          if (alive) setSrc(hit);
          return;
        }
        const b64 = await api.getObjectData(settings, objKey);
        if (!alive) return;
        const data = `data:${contentTypeFor(objKey)};base64,${b64}`;
        thumbCache.set(objKey, data);
        setSrc(data);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [settings, objKey]);

  if (failed) return null;

  // Tinggi via inline style (bukan class Tailwind): deterministic,
  // tidak tergantung JIT class generation.
  const THUMB_H = 200;
  return (
    <button
      type="button"
      style={{ height: THUMB_H }}
      className="flex w-full shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#0f0f12] transition-opacity hover:opacity-90"
      onClick={onOpenPreview}
      aria-label="Buka preview"
      title="Klik untuk preview"
    >
      {src ? (
        <img
          src={src}
          alt={baseName(objKey)}
          style={{ maxHeight: THUMB_H - 2, maxWidth: "100%" }}
          className="object-contain"
          draggable={false}
        />
      ) : (
        <Spinner className="h-5 w-5" />
      )}
    </button>
  );
}

// Panel "History": seluruh file di bucket, terbaru dulu, dikelompokkan
// per tanggal (Today/Kemarin/ tanggal). Cache 60s via dirCache? Tidak:
// pakai thumbCache untuk gambar, listing via searchObjects (query kosong
// = semua objek, cap 200).
function HistoryView({ settings }: { settings: Settings }) {
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [serverResults, setServerResults] = useState<FileEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [ctx, setCtx] = useState<{ x: number; y: number; entry: FileEntry } | null>(null);

  useEffect(() => {
    let alive = true;
    // Cache 60s: navigasi antar folder tidak men-trigger scan ulang bucket
    const cached = getHistoryCache();
    if (cached) {
      setEntries(cached);
      return;
    }
    (async () => {
      try {
        const res = await api.searchObjects(settings, "", "", 300);
        if (alive) {
          // Terbaru dulu, cap 300 file terakhir agar ringan
          res.sort(
            (a, b) => Number(b.lastModified ?? 0) - Number(a.lastModified ?? 0)
          );
          const capped = res.slice(0, 300);
          setHistoryCache(capped);
          setEntries(capped);
        }
      } catch (e) {
        if (alive) setError(String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [settings]);

  // Filter kosong = 300 terakhir (cache lokal). Ketik >=2 karakter =
  // cari SEMUA file di bucket via server, bukan hanya 300 yang dimuat.
  useEffect(() => {
    const q = filter.trim();
    if (q.length < 2) {
      setServerResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      api
        .searchObjects(settings, "", q, 300)
        .then(setServerResults)
        .catch(() => setServerResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [filter, settings]);

  const groups = useMemo(() => {
    const source = serverResults ?? entries;
    if (!source) return [];
    const byDate = new Map<string, FileEntry[]>();
    for (const e of source) {
      const d = e.lastModified
        ? new Date(Number(e.lastModified) * 1000)
        : null;
      const label = d ? dateGroupLabel(d) : "Tanpa tanggal";
      const arr = byDate.get(label) ?? [];
      arr.push(e);
      byDate.set(label, arr);
    }
    return Array.from(byDate.entries());
  }, [entries, serverResults]);

  const previewEntry = (serverResults ?? entries)?.find(
    (e) => e.key === previewKey
  );

  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          History
        </span>
        <span className="shrink-0 text-[9px] text-zinc-600">300 terakhir</span>
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter..."
            className="h-7 rounded-full pl-7 pr-6 text-[11px]"
          />
          {searching ? (
            <Spinner className="absolute right-2.5 top-1/2 h-3 w-3 -translate-y-1/2" />
          ) : filter ? (
            <button
              className="absolute right-2 top-1/2 flex h-3.5 w-3.5 -translate-y-1/2 items-center justify-center rounded-full text-zinc-500 hover:bg-[#27272a] hover:text-zinc-200"
              onClick={() => setFilter("")}
              aria-label="Bersihkan filter"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <p className="px-1 py-4 text-center text-[11px] text-red-400">{error}</p>
        ) : entries === null ? (
          <div className="flex justify-center py-6">
            <Spinner className="h-4 w-4" />
          </div>
        ) : groups.length === 0 ? (
          <p className="px-1 py-4 text-center text-[11px] text-zinc-600">
            {filter ? "Tidak ada hasil." : "Bucket kosong."}
          </p>
        ) : (
          groups.map(([label, list]) => (
            <div key={label} className="mb-2">
              <p className="px-1 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-600">
                {label}
              </p>
              {list.map((e) => (
                <HistoryRow
                  key={e.key}
                  settings={settings}
                  entry={e}
                  onPreview={() => setPreviewKey(e.key)}
                  onContext={(x, y) => setCtx({ x, y, entry: e })}
                />
              ))}
            </div>
          ))
        )}
      </div>

      {/* Preview lightbox */}
      {previewEntry && isImage(previewEntry.key) && (
        <HistoryPreview
          settings={settings}
          objKey={previewEntry.key}
          onClose={() => setPreviewKey(null)}
        />
      )}

      {/* Context menu klik kanan */}
      {ctx && (
        <HistoryContextMenu
          settings={settings}
          entry={ctx.entry}
          x={ctx.x}
          y={ctx.y}
          onClose={() => setCtx(null)}
          onPreview={() => {
            setPreviewKey(ctx.entry.key);
            setCtx(null);
          }}
        />
      )}
    </div>
  );
}

function HistoryContextMenu({
  settings,
  entry,
  x,
  y,
  onClose,
  onPreview,
}: {
  settings: Settings;
  entry: FileEntry;
  x: number;
  y: number;
  onClose: () => void;
  onPreview: () => void;
}) {
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener("click", close);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", esc);
    };
  }, [onClose]);

  const url = formatUrl(
    settings.urlFormat || DEFAULT_URL_TEMPLATE,
    settings.publicBaseUrl,
    entry.key
  );
  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast("success", `${label} disalin.`),
      () => toast("error", "Gagal menyalin.")
    );
    onClose();
  };

  const top = Math.min(y, window.innerHeight - 160);
  const left = Math.min(x, window.innerWidth - 190);
  return (
    <div
      className="fixed z-[90] flex w-44 flex-col gap-0.5 rounded-xl bg-[#18181b] p-1 shadow-2xl"
      style={{ top, left }}
      onClick={(e) => e.stopPropagation()}
    >
      {isImage(entry.key) && (
        <HistoryMenuItem label="Preview" icon={<Eye className="h-3.5 w-3.5" />} onClick={onPreview} />
      )}
      {url && (
        <HistoryMenuItem
          label="Salin URL"
          icon={<Link className="h-3.5 w-3.5" />}
          onClick={() => copy(url, "URL")}
        />
      )}
      {url && (
        <HistoryMenuItem
          label="Salin Markdown"
          icon={<FileText className="h-3.5 w-3.5" />}
          onClick={() =>
            copy(
              formatUrlMd(
                settings.urlFormat || DEFAULT_URL_TEMPLATE,
                settings.publicBaseUrl,
                entry.key
              ),
              "Markdown"
            )
          }
        />
      )}
      <HistoryMenuItem
        label="Salin Key"
        icon={<KeyRound className="h-3.5 w-3.5" />}
        onClick={() => copy(entry.key, "Key")}
      />
    </div>
  );
}

function HistoryMenuItem({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-[#27272a] hover:text-zinc-100"
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  );
}

function dateGroupLabel(d: Date): string {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((startToday.getTime() - day.getTime()) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function HistoryRow({
  settings,
  entry,
  onPreview,
  onContext,
}: {
  settings: Settings;
  entry: FileEntry;
  onPreview: () => void;
  onContext: (x: number, y: number) => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const img = isImage(entry.key);

  useEffect(() => {
    if (!img) return;
    let alive = true;
    (async () => {
      const hit = thumbCache.get(entry.key);
      if (hit) {
        if (alive) setSrc(hit);
        return;
      }
      try {
        const b64 = await api.getObjectData(settings, entry.key);
        if (!alive) return;
        const data = `data:${contentTypeFor(entry.key)};base64,${b64}`;
        thumbCache.set(entry.key, data);
        setSrc(data);
      } catch {
        // thumbnail gagal: biarkan icon saja
      }
    })();
    return () => {
      alive = false;
    };
  }, [settings, entry.key, img]);

  const d = entry.lastModified ? new Date(Number(entry.lastModified) * 1000) : null;
  // Outer div (bukan button): berisi nested button quick actions
  return (
    <div
      role="button"
      tabIndex={0}
      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-[#202024]"
      onClick={onPreview}
      onContextMenu={(e) => {
        e.preventDefault();
        onContext(e.clientX, e.clientY);
      }}
      title={entry.key}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#0f0f12]">
        {src ? (
          <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : (
          <IconFor name={entry.key} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11px] text-zinc-200">{baseName(entry.key)}</span>
        <span className="block truncate text-[9px] text-zinc-600">{entry.key}</span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5">
        <button
          className="flex h-5 w-5 items-center justify-center rounded-full text-zinc-500 hover:bg-[#27272a] hover:text-blue-400"
          onClick={(e) => {
            e.stopPropagation();
            const url = formatUrl(
              settings.urlFormat || DEFAULT_URL_TEMPLATE,
              settings.publicBaseUrl,
              entry.key
            );
            navigator.clipboard.writeText(url || entry.key).then(
              () => toast("success", url ? "URL disalin." : "Key disalin (Public Base URL belum diisi)."),
              () => toast("error", "Gagal menyalin.")
            );
          }}
          aria-label="Salin URL"
          title="Salin URL"
        >
          <Link className="h-3 w-3" />
        </button>
        <button
          className="flex h-5 w-5 items-center justify-center rounded-full text-zinc-500 hover:bg-[#27272a] hover:text-zinc-100"
          onClick={(e) => {
            e.stopPropagation();
            window.dispatchEvent(
              new CustomEvent("r2-open-location", { detail: parentPrefix(entry.key) })
            );
          }}
          aria-label="Buka lokasi"
          title="Buka lokasi di browser file"
        >
          <FolderOpen className="h-3 w-3" />
        </button>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[9px] text-zinc-500">
          {d ? d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "-"}
        </span>
        <span className="block text-[9px] text-zinc-600">{humanSize(entry.size)}</span>
      </span>
    </div>
  );
}

function HistoryPreview({
  settings,
  objKey,
  onClose,
}: {
  settings: Settings;
  objKey: string;
  onClose: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      const hit = thumbCache.get(objKey);
      if (hit) {
        setSrc(hit);
        return;
      }
      try {
        const b64 = await api.getObjectData(settings, objKey);
        const data = `data:${contentTypeFor(objKey)};base64,${b64}`;
        thumbCache.set(objKey, data);
        setSrc(data);
      } catch {
        setSrc(null);
      }
    })();
  }, [settings, objKey]);
  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-6"
      onClick={onClose}
    >
      {src ? (
        <img
          src={src}
          alt={baseName(objKey)}
          className="max-h-full max-w-full rounded-xl object-contain"
        />
      ) : (
        <Spinner className="h-6 w-6" />
      )}
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid gap-0.5">
      <span className="text-[10px] font-medium text-zinc-500">{label}</span>
      <span className={`break-all text-xs text-zinc-200 ${mono ? "font-mono" : ""}`}>
        {value}
      </span>
    </div>
  );
}

function MetadataEditor({
  settings,
  target,
  head,
}: {
  settings: Settings;
  target: { type: "file"; key: string };
  head: ObjectHead;
}) {
  const [ct, setCt] = useState(head.contentType ?? "");
  const [cc, setCc] = useState(head.cacheControl ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCt(head.contentType ?? "");
    setCc(head.cacheControl ?? "");
  }, [head]);

  const save = async () => {
    setSaving(true);
    try {
      await api.updateMetadata(settings, target.key, ct, cc);
      toast("success", "Metadata tersimpan.");
    } catch (e) {
      toast("error", String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-xl bg-[#18181b] p-3">
      <span className="text-xs font-medium text-zinc-400">Edit Metadata</span>
      <Input value={ct} onChange={(e) => setCt(e.target.value)} placeholder="Content-Type" className="h-7 text-xs" />
      <Input value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Cache-Control" className="h-7 text-xs" />
      <Button size="md" onClick={save} disabled={saving} className="w-full">
        {saving ? <Spinner className="h-3.5 w-3.5" /> : null}
        {saving ? "Menyimpan..." : "Simpan"}
      </Button>
    </div>
  );
}
