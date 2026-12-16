import { useEffect, useState } from "react";
import { Button, Input, Spinner } from "@/components/ui";
import { toast } from "@/components/ui/toast";
import { api, type ObjectHead, type PrefixStats } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { baseName, DEFAULT_URL_TEMPLATE, fmtEpoch, formatUrl, formatUrlMd, humanSize } from "@/lib/utils";
import { thumbCache } from "@/lib/cache";
import { Copy, ExternalLink, FileText, KeyRound, Link, Pencil, Trash2 } from "lucide-react";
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
  onRename,
  onDelete,
}: {
  settings: Settings;
  target: Target | null;
  onRename: (t: Target) => void;
  onDelete: (t: Target) => void;
}) {
  const [head, setHead] = useState<ObjectHead | null>(null);
  const [stats, setStats] = useState<PrefixStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState<string | null>(null);

  useEffect(() => {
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

  if (!target) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-xs text-zinc-500">
        Pilih file atau folder untuk melihat properti.
      </div>
    );
  }

  const url = formatUrl(
    settings.urlFormat || DEFAULT_URL_TEMPLATE,
    settings.publicBaseUrl,
    target.key
  );

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast("success", `${label} disalin.`),
      () => toast("error", "Gagal menyalin.")
    );
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-4 text-sm">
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
              onClick={() => onRename(target)}
              aria-label="Rename"
              title="Rename"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-red-600 hover:text-white"
              onClick={() => onDelete(target)}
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
              onClick={() => onRename(target)}
              aria-label="Rename"
              title="Rename"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#27272a] text-zinc-400 hover:bg-red-600 hover:text-white"
              onClick={() => onDelete(target)}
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
