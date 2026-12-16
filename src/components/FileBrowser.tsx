import { useEffect, useMemo, useState } from "react";
import { Button, Input } from "@/components/ui";
import { IconFor } from "@/components/icons";
import { api, type DirListing, type FileEntry } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { baseName, cn, fmtEpoch, humanSize } from "@/lib/utils";
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronRight,
  Copy,
  FolderPlus,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";

type Row =
  | { type: "folder"; key: string }
  | { type: "file"; key: string; entry: FileEntry };

type SortKey = "name" | "size" | "date";

export function FileBrowser({
  settings,
  onOpenSettings,
  onError,
  onSelect,
}: {
  settings: Settings;
  onOpenSettings: () => void;
  onError: (msg: string) => void;
  onSelect: (t: { type: "file" | "folder"; key: string } | null) => void;
}) {
  const [prefix, setPrefix] = useState("");
  const [listing, setListing] = useState<DirListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [uploading, setUploading] = useState(false);

  const refresh = async (p = prefix) => {
    setLoading(true);
    try {
      setListing(await api.listDir(settings, p));
    } catch (e) {
      onError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh(prefix);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefix]);

  useEffect(() => {
    const un = listen("upload-progress", () => refresh());
    return () => {
      un.then((f) => f());
    };
  }, [settings]);

  const rows = useMemo<Row[]>(() => {
    if (!listing) return [];
    let r: Row[] = [
      ...listing.folders.map((k) => ({ type: "folder", key: k }) as Row),
      ...listing.files.map(
        (e) => ({ type: "file", key: e.key, entry: e }) as Row
      ),
    ];
    if (search.trim()) {
      const q = search.toLowerCase();
      r = r.filter((row) => row.key.toLowerCase().includes(q));
    }
    r.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      const dir = sortAsc ? 1 : -1;
      if (sortKey === "name") return a.key.localeCompare(b.key) * dir;
      if (sortKey === "size") {
        const sa = a.type === "file" ? a.entry.size : 0;
        const sb = b.type === "file" ? b.entry.size : 0;
        return (sa - sb) * dir;
      }
      const da = a.type === "file" ? Number(a.entry.lastModified ?? 0) : 0;
      const db = b.type === "file" ? Number(b.entry.lastModified ?? 0) : 0;
      return (da - db) * dir;
    });
    return r;
  }, [listing, search, sortKey, sortAsc]);

  const crumbs = useMemo(() => {
    const parts = prefix.split("/").filter(Boolean);
    const list = [{ label: "root", prefix: "" }];
    let cur = "";
    for (const p of parts) {
      cur += p + "/";
      list.push({ label: p, prefix: cur });
    }
    return list;
  }, [prefix]);

  const pickAndUpload = async () => {
    const sel = await open({ multiple: true });
    if (!sel || sel.length === 0) return;
    setUploading(true);
    try {
      const items = await api.expandPaths(sel, prefix);
      await api.uploadFiles(settings, items);
      await refresh();
    } catch (e) {
      onError(String(e));
    } finally {
      setUploading(false);
    }
  };

  const newFolder = async () => {
    const name = window.prompt("Nama folder baru:");
    if (!name) return;
    try {
      await api.createFolder(settings, prefix + name.trim() + "/");
      await refresh();
    } catch (e) {
      onError(String(e));
    }
  };

  const del = async (row: Row) => {
    const isFolder = row.type === "folder";
    const label = baseName(row.key);
    if (!window.confirm(`Hapus ${isFolder ? "folder" : "file"} "${label}"${isFolder ? " beserta seluruh isinya" : ""}?`))
      return;
    try {
      if (isFolder) await api.deletePrefix(settings, row.key);
      else await api.deleteKeys(settings, [row.entry.key]);
      await refresh();
    } catch (e) {
      onError(String(e));
    }
  };

  const rename = async (row: Row) => {
    const isFolder = row.type === "folder";
    const oldName = baseName(row.key);
    const name = window.prompt("Nama baru:", oldName);
    if (!name || name === oldName) return;
    const parent = row.key.slice(0, row.key.length - oldName.length);
    try {
      if (isFolder) await api.renamePrefix(settings, row.key, parent + name.trim() + "/");
      else await api.renameObject(settings, row.key, parent + name.trim());
      await refresh();
    } catch (e) {
      onError(String(e));
    }
  };

  const copyUrl = (key: string) => {
    const url = settings.publicBaseUrl
      ? settings.publicBaseUrl.replace(/\/+$/, "") + "/" + key.split("/").map(encodeURIComponent).join("/")
      : key;
    navigator.clipboard.writeText(url).catch(() => {});
  };

  const openBrowser = (key: string) => {
    const url = settings.publicBaseUrl
      ? settings.publicBaseUrl.replace(/\/+$/, "") + "/" + key.split("/").map(encodeURIComponent).join("/")
      : null;
    if (url) openUrl(url).catch(() => {});
  };

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortAsc(!sortAsc);
    else {
      setSortKey(k);
      setSortAsc(true);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex h-14 shrink-0 items-center gap-2 px-4">
        <Button
          variant="ghost"
          size="icon"
          disabled={!prefix || loading}
          onClick={() => setPrefix(prefix.slice(0, prefix.slice(0, -1).lastIndexOf("/") + 1))}
          aria-label="Kembali"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto text-sm text-zinc-400">
          {crumbs.map((c, i) => (
            <span key={c.prefix} className="flex shrink-0 items-center gap-0.5">
              {i > 0 && <ChevronRight className="h-3 w-3 text-zinc-600" />}
              <button
                className="rounded-full px-2 py-0.5 hover:bg-[#202024] hover:text-zinc-200"
                onClick={() => setPrefix(c.prefix)}
              >
                {c.label}
              </button>
            </span>
          ))}
        </div>
        <div className="relative w-52">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari..."
            className="h-8 rounded-full pl-8 text-xs"
          />
        </div>
        <Button variant="ghost" size="icon" onClick={() => refresh()} disabled={loading} aria-label="Refresh">
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
        </Button>
        <Button size="sm" onClick={pickAndUpload} disabled={uploading}>
          {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          Upload
        </Button>
        <Button size="sm" variant="ghost" onClick={newFolder}>
          <FolderPlus className="h-3.5 w-3.5" />
          Folder
        </Button>
        <Button variant="ghost" size="sm" onClick={onOpenSettings} aria-label="Pengaturan">
          <Pencil className="h-3.5 w-3.5" />
          Settings
        </Button>
      </div>

      {/* Table header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-zinc-800 px-4 pb-2 text-[11px] font-medium text-zinc-500">
        <button className="flex flex-1 items-center gap-1" onClick={() => toggleSort("name")}>
          Nama <ArrowUpDown className="h-3 w-3" />
        </button>
        <button className="flex w-24 items-center gap-1" onClick={() => toggleSort("size")}>
          Ukuran <ArrowUpDown className="h-3 w-3" />
        </button>
        <button className="flex w-36 items-center gap-1" onClick={() => toggleSort("date")}>
          Diubah <ArrowUpDown className="h-3 w-3" />
        </button>
        <div className="w-[92px]" />
      </div>

      {/* Rows */}
      <div className="flex-1 overflow-y-auto px-2 py-1">
        {rows.length === 0 && !loading && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-zinc-500">
            <Upload className="h-8 w-8 text-zinc-600" />
            <p className="text-sm">
              {search ? "Tidak ada hasil." : "Folder kosong. Upload file pertama."}
            </p>
          </div>
        )}
        {rows.map((row) => {
          const isFolder = row.type === "folder";
          const key = row.key;
          const name = baseName(key);
          return (
            <div
              key={key}
              className="group flex h-9 items-center gap-2 rounded-lg px-2 text-sm text-zinc-300 hover:bg-[#202024]"
            >
              <button
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                onDoubleClick={() => isFolder && setPrefix(key)}
                onClick={() => {
                  onSelect(
                    isFolder
                      ? { type: "folder", key }
                      : { type: "file", key: row.entry.key }
                  );
                  if (isFolder) setPrefix(key);
                }}
              >
                <IconFor name={name} folder={isFolder} />
                <span className="truncate">{name}</span>
              </button>
              <span className="w-24 text-right text-xs text-zinc-500">
                {isFolder ? "-" : humanSize(row.entry.size)}
              </span>
              <span className="w-36 text-xs text-zinc-500">
                {isFolder ? "-" : fmtEpoch(row.entry.lastModified)}
              </span>
              <div className="flex w-[92px] items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                {!isFolder && (
                  <button
                    className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-[#27272a] hover:text-zinc-100"
                    onClick={() => copyUrl(key)}
                    aria-label="Copy URL"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                )}
                {!isFolder && settings.publicBaseUrl && (
                  <button
                    className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-[#27272a] hover:text-zinc-100"
                    onClick={() => openBrowser(key)}
                    aria-label="Buka di browser"
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-[#27272a] hover:text-zinc-100"
                  onClick={() => rename(row)}
                  aria-label="Rename"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-red-600 hover:text-white"
                  onClick={() => del(row)}
                  aria-label="Hapus"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
