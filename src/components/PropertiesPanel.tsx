import { useEffect, useState } from "react";
import { Button, Input } from "@/components/ui";
import { api, type ObjectHead, type PrefixStats } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { fmtEpoch, humanSize } from "@/lib/utils";
import { ExternalLink, Loader2 } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

type Target =
  | { type: "file"; key: string }
  | { type: "folder"; key: string };

export function PropertiesPanel({
  settings,
  target,
  onError,
}: {
  settings: Settings;
  target: Target | null;
  onError: (msg: string) => void;
}) {
  const [head, setHead] = useState<ObjectHead | null>(null);
  const [stats, setStats] = useState<PrefixStats | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setHead(null);
    setStats(null);
    if (!target) return;
    setLoading(true);
    (async () => {
      try {
        if (target.type === "file") setHead(await api.headObject(settings, target.key));
        else setStats(await api.prefixStats(settings, target.key));
      } catch (e) {
        onError(String(e));
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.key, target?.type]);

  if (!target) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-xs text-zinc-500">
        Pilih file atau folder untuk melihat properti.
      </div>
    );
  }

  const url = settings.publicBaseUrl
    ? settings.publicBaseUrl.replace(/\/+$/, "") +
      "/" +
      target.key.split("/").map(encodeURIComponent).join("/")
    : null;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-4 text-sm">
      {loading && (
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Memuat...
        </div>
      )}

      {target.type === "file" && head && (
        <>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">File</h3>
          <Field label="Nama" value={target.key.split("/").pop() ?? ""} />
          <Field label="Key" value={target.key} mono />
          <Field label="Ukuran" value={humanSize(head.size)} />
          <Field label="Terakhir diubah" value={fmtEpoch(head.lastModified)} />
          <Field label="Content-Type" value={head.contentType ?? "-"} mono />
          <Field label="Cache-Control" value={head.cacheControl ?? "-"} mono />
          <Field label="ETag" value={head.etag ?? "-"} mono />
          {url && (
            <Button variant="ghost" size="sm" onClick={() => openUrl(url).catch(() => {})}>
              <ExternalLink className="h-3.5 w-3.5" />
              Buka Public URL
            </Button>
          )}
          <MetadataEditor settings={settings} target={target} head={head} onError={onError} />
        </>
      )}

      {target.type === "folder" && stats && (
        <>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Folder</h3>
          <Field label="Prefix" value={target.key} mono />
          <Field label="Jumlah objek" value={String(stats.count)} />
          <Field label="Total ukuran" value={humanSize(stats.totalSize)} />
        </>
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
  onError,
}: {
  settings: Settings;
  target: { type: "file"; key: string };
  head: ObjectHead;
  onError: (msg: string) => void;
}) {
  const [ct, setCt] = useState(head.contentType ?? "");
  const [cc, setCc] = useState(head.cacheControl ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setCt(head.contentType ?? "");
    setCc(head.cacheControl ?? "");
  }, [head]);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    try {
      await api.updateMetadata(settings, target.key, ct, cc);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      onError(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-xl bg-[#18181b] p-3">
      <span className="text-xs font-medium text-zinc-400">Edit Metadata</span>
      <Input value={ct} onChange={(e) => setCt(e.target.value)} placeholder="Content-Type" className="h-7 text-xs" />
      <Input value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Cache-Control" className="h-7 text-xs" />
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={save} disabled={saving} className="flex-1">
          {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          {saved ? "Tersimpan" : "Simpan"}
        </Button>
      </div>
    </div>
  );
}
