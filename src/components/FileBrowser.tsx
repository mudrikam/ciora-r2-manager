import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Spinner } from "@/components/ui";
import { Dialog, DialogButton } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { IconFor } from "@/components/icons";
import { api, type DirListing, type FileEntry } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { baseName, cn, fmtEpoch, humanSize, publicUrl, setUiPref, uiPref } from "@/lib/utils";
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronRight,
  ExternalLink,
  Eye,
  FolderPlus,
  Link,
  LayoutGrid,
  MoreHorizontal,
  List,
  FolderOpen,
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
type ConfirmState =
  | { kind: "delete"; row: Row; count?: number }
  | { kind: "rename"; row: Row; name: string }
  | { kind: "newFolder" }
  | null;

const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp"];
function isImage(name: string) {
  const l = name.toLowerCase();
  return IMAGE_EXT.some((e) => l.endsWith(e));
}

export function FileBrowser({
  settings,
  onOpenSettings,
  onSelect,
}: {
  settings: Settings;
  onOpenSettings: () => void;
  onSelect: (t: { type: "file" | "folder"; key: string } | null) => void;
}) {
  const [prefix, setPrefix] = useState(() => uiPref<string>("prefix") ?? "");
  const [listing, setListing] = useState<DirListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>(() => uiPref<SortKey>("sortKey") ?? "name");
  const [sortAsc, setSortAsc] = useState(() => uiPref<boolean>("sortAsc") ?? true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [busy, setBusy] = useState<string | null>(null); // key row yang sedang diproses
  const [dragOver, setDragOver] = useState(false);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [gridMode, setGridMode] = useState(() => uiPref<boolean>("gridMode") ?? false);

  // Persist preferensi UI setiap berubah
  useEffect(() => {
    setUiPref("prefix", prefix);
  }, [prefix]);
  useEffect(() => {
    setUiPref("gridMode", gridMode);
  }, [gridMode]);
  useEffect(() => {
    setUiPref("sortKey", sortKey);
    setUiPref("sortAsc", sortAsc);
  }, [sortKey, sortAsc]);

  const refresh = useCallback(
    async (p: string) => {
      setLoading(true);
      try {
        setListing(await api.listDir(settings, p));
      } catch (e) {
        toast("error", String(e));
      } finally {
        setLoading(false);
      }
    },
    [settings]
  );

  useEffect(() => {
    refresh(prefix);
  }, [prefix, refresh]);

  useEffect(() => {
    const un = listen<{ key: string; uploaded: number; total: number }>(
      "upload-progress",
      (e) => {
        setUploadProgress((prev) => {
          const done = (prev?.done ?? 0) + 1;
          return { done, total: e.payload.total > 1 ? e.payload.total : prev?.total ?? 1 };
        });
      }
    );
    return () => {
      un.then((f) => f());
    };
  }, []);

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

  const parent = () =>
    prefix.slice(0, prefix.slice(0, -1).lastIndexOf("/") + 1);

  const doUpload = async (paths: string[]) => {
    if (paths.length === 0) return;
    if (uploadingRef.current) {
      toast("error", "Upload sedang berjalan. Tunggu selesai.");
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    setUploadProgress({ done: 0, total: paths.length });
    try {
      const items = await api.expandPaths(paths, prefixRef.current);
      setUploadProgress({ done: 0, total: items.length });
      await api.uploadFiles(settings, items);
      toast("success", `${items.length} file terupload.`);
      await refresh(prefixRef.current);
    } catch (e) {
      toast("error", String(e));
    } finally {
      uploadingRef.current = false;
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const doUploadRef = useRef(doUpload);
  useEffect(() => {
    doUploadRef.current = doUpload;
  });

  const pickAndUpload = async () => {
    const sel = await open({ multiple: true });
    if (!sel) return;
    await doUpload(sel);
  };

  // Drag & drop dari OS Explorer: Tauri v2 window drag-drop event (dapat path asli)
  const prefixRef = useRef(prefix);
  const uploadingRef = useRef(false);
  useEffect(() => {
    prefixRef.current = prefix;
  }, [prefix]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;
    const t = async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      if (disposed) return;
      const win = getCurrentWindow();
      unlisten = await win.onDragDropEvent((event) => {
        if (event.payload.type === "over") {
          setDragOver(true);
        } else if (event.payload.type === "drop") {
          setDragOver(false);
          const paths = event.payload.paths;
          if (paths && paths.length > 0) doUploadRef.current(paths);
        } else {
          setDragOver(false);
        }
      });
    };
    t();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (confirm) return;
      if (e.key === "F5") {
        e.preventDefault();
        refresh(prefix);
      } else if (e.key === "Backspace" && prefix) {
        e.preventDefault();
        setPrefix(parent());
      } else if (e.key === "Enter" && selected) {
        if (selected.type === "folder") setPrefix(selected.key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prefix, refresh, confirm, selected]);

  // Aksi rename/delete dari Properties panel
  useEffect(() => {
    const onAction = (e: Event) => {
      const detail = (e as CustomEvent).detail as {
        kind: "rename" | "delete";
        target: { type: "file" | "folder"; key: string };
      };
      const row: Row =
        detail.target.type === "folder"
          ? { type: "folder", key: detail.target.key }
          : { type: "file", key: detail.target.key, entry: { key: detail.target.key, size: 0 } };
      if (detail.kind === "rename") {
        setSelected(row);
        setConfirm({ kind: "rename", row, name: baseName(row.key) });
      } else {
        askDelete(row);
      }
    };
    // Preview dari thumbnail Properties panel
    const onOpenPreview = (e: Event) => {
      setPreviewKey((e as CustomEvent).detail as string);
    };
    window.addEventListener("r2-panel-action", onAction);
    window.addEventListener("r2-open-preview", onOpenPreview);
    return () => {
      window.removeEventListener("r2-panel-action", onAction);
      window.removeEventListener("r2-open-preview", onOpenPreview);
    };
  });

  const doDelete = async () => {
    if (!confirm || confirm.kind !== "delete") return;
    const row = confirm.row;
    setBusy(row.key);
    try {
      if (row.type === "folder") {
        const n = await api.deletePrefix(settings, row.key);
        toast("success", `Folder dihapus (${n} objek).`);
      } else {
        await api.deleteKeys(settings, [row.key]);
        toast("success", "File dihapus.");
      }
      if (selected?.key === row.key) setSelected(null);
      setConfirm(null);
      await refresh(prefix);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const askDelete = async (row: Row) => {
    setSelected(row);
    if (row.type === "folder") {
      // hitung jumlah objek dulu untuk konfirmasi informatif
      try {
        const st = await api.prefixStats(settings, row.key);
        setConfirm({ kind: "delete", row, count: st.count });
      } catch {
        setConfirm({ kind: "delete", row });
      }
    } else {
      setConfirm({ kind: "delete", row, count: 1 });
    }
  };

  const doRename = async () => {
    if (!confirm || confirm.kind !== "rename") return;
    const { row, name } = confirm;
    if (!name.trim()) return;
    const row2 = row as Row;
    const oldName = baseName(row2.key);
    const parentPrefix = row2.key.slice(0, row2.key.length - oldName.length);
    setBusy(row2.key);
    try {
      if (row2.type === "folder") {
        await api.renamePrefix(settings, row2.key, parentPrefix + name.trim() + "/");
        toast("success", "Folder direname.");
      } else {
        await api.renameObject(settings, row2.key, parentPrefix + name.trim());
        toast("success", "File direname.");
      }
      setConfirm(null);
      await refresh(prefix);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const doNewFolder = async (name: string) => {
    if (!name.trim()) return;
    setBusy("new-folder");
    try {
      await api.createFolder(settings, prefix + name.trim() + "/");
      toast("success", "Folder dibuat.");
      setConfirm(null);
      await refresh(prefix);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const copyUrl = (key: string) => {
    const url = publicUrl(settings.publicBaseUrl, key);
    const text = url || key;
    navigator.clipboard.writeText(text).then(
      () => toast("success", url ? "URL disalin." : "Key disalin (Public Base URL belum diisi)."),
      () => toast("error", "Gagal menyalin.")
    );
  };

  const openBrowser = (key: string) => {
    const url = publicUrl(settings.publicBaseUrl, key);
    if (url) openUrl(url).catch(() => toast("error", "Gagal membuka browser."));
    else toast("error", "Public Base URL belum diatur di Settings.");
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
      {/* Breadcrumb baris terpisah (full width) */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-zinc-800/60 px-4">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          disabled={!prefix || loading}
          onClick={() => setPrefix(parent())}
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
      </div>

      {/* Toolbar aksi */}
      <div className="flex h-12 shrink-0 items-center gap-2 px-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setGridMode(!gridMode)}
          aria-label={gridMode ? "Tampilan list" : "Tampilan grid"}
          title={gridMode ? "Tampilan list" : "Tampilan grid"}
        >
          {gridMode ? (
            <List className="h-4 w-4" />
          ) : (
            <LayoutGrid className="h-4 w-4" />
          )}
        </Button>
        <div className="relative w-52">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari..."
            className="h-8 rounded-full pl-8 text-xs"
          />
        </div>
        <Button variant="ghost" size="icon" onClick={() => refresh(prefix)} disabled={loading} aria-label="Refresh">
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
        </Button>
        <Button onClick={pickAndUpload} disabled={uploading}>
          {uploading ? <Spinner /> : <Upload className="h-4 w-4" />}
          Upload
        </Button>
        <Button variant="ghost" onClick={() => setConfirm({ kind: "newFolder" })}>
          <FolderPlus className="h-4 w-4" />
          Folder
        </Button>
        <Button variant="ghost" onClick={onOpenSettings} aria-label="Pengaturan">
          <Pencil className="h-4 w-4" />
          Settings
        </Button>
      </div>

      {/* Upload progress bar */}
      {uploadProgress && (
        <div className="flex items-center gap-3 px-4 pb-2 text-xs text-zinc-400">
          <Spinner className="h-3 w-3" />
          <span className="shrink-0">
            Mengupload {uploadProgress.done}/{uploadProgress.total}
          </span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#27272a]">
            <div
              className="h-full bg-white transition-all"
              style={{
                width: `${Math.round((uploadProgress.done / Math.max(uploadProgress.total, 1)) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Table header (list mode) */}
      {!gridMode && (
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
      )}

      {/* Rows */}
      <div
        className={cn(
          "flex-1 overflow-y-auto px-2 py-1",
          dragOver && "bg-[#0f0f12] outline-2 outline-dashed outline-zinc-700"
        )}
      >
        {rows.length === 0 && !loading && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-zinc-500">
            <Upload className="h-8 w-8 text-zinc-600" />
            <p className="text-sm">
              {search ? "Tidak ada hasil." : "Folder kosong. Upload file pertama."}
            </p>
          </div>
        )}

        {/* Grid mode: kartu dengan thumbnail */}
        {gridMode && rows.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2 p-2">
            {rows.map((row) => {
              const isFolder = row.type === "folder";
              const key = row.key;
              const name = baseName(key);
              return (
                <button
                  key={key}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-xl p-2 text-center hover:bg-[#202024]",
                    selected?.key === key && "bg-[#202024]"
                  )}
                  onClick={() => {
                    setSelected(row);
                    onSelect(
                      isFolder
                        ? { type: "folder", key }
                        : { type: "file", key: row.entry.key }
                    );
                    if (isFolder) setPrefix(key);
                  }}
                  onDoubleClick={() => {
                    if (isFolder) setPrefix(key);
                    else if (isImage(name)) setPreviewKey(key);
                  }}
                >
                  <div className="flex h-[100px] w-full items-center justify-center overflow-hidden rounded-lg bg-[#0f0f12]">
                    {isFolder ? (
                      <FolderOpen className="h-10 w-10 text-zinc-500" />
                    ) : isImage(name) ? (
                      <GridThumb settings={settings} objKey={key} />
                    ) : (
                      <IconFor name={name} />
                    )}
                  </div>
                  <span className="w-full truncate text-[11px] text-zinc-300">
                    {name}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* List mode */}
        {!gridMode && rows.map((row) => {
          const isFolder = row.type === "folder";
          const key = row.key;
          const name = baseName(key);
          const isBusy = busy === key;
          return (
            <div
              key={key}
              className={cn(
                "group flex h-9 items-center gap-2 rounded-lg px-2 text-sm hover:bg-[#202024]",
                selected?.key === key && "bg-[#202024]"
              )}
            >
              <button
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                onClick={() => {
                  setSelected(row);
                  onSelect(
                    isFolder
                      ? { type: "folder", key }
                      : { type: "file", key: row.entry.key }
                  );
                  if (isFolder) setPrefix(key);
                }}
                onDoubleClick={() => {
                  if (isFolder) {
                    setPrefix(key);
                  } else if (isImage(name)) {
                    setPreviewKey(key);
                  }
                }}
              >
                {isBusy ? (
                  <Spinner className="h-4 w-4 shrink-0" />
                ) : (
                  <IconFor name={name} folder={isFolder} />
                )}
                <span className="truncate text-zinc-300">{name}</span>
              </button>
              <span className="w-24 text-right text-xs text-zinc-500">
                {isFolder ? "-" : humanSize(row.entry.size)}
              </span>
              <span className="w-36 text-xs text-zinc-500">
                {isFolder ? "-" : fmtEpoch(row.entry.lastModified)}
              </span>
              <div className="flex w-[76px] items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                {!isFolder && (
                  <button
                    className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-[#27272a] hover:text-zinc-100"
                    onClick={() => copyUrl(key)}
                    aria-label="Copy Public URL"
                    title="Copy Public URL"
                  >
                    <Link className="h-3.5 w-3.5" />
                  </button>
                )}
                <RowActions
                  row={row}
                  hasImage={!isFolder && isImage(name)}
                  onPreview={() => setPreviewKey(key)}
                  onOpen={() => openBrowser(key)}
                  onRename={() => {
                    setSelected(row);
                    setConfirm({ kind: "rename", row, name });
                  }}
                  onDelete={() => askDelete(row)}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Dialog: hapus */}
      {confirm?.kind === "delete" && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={confirm.row.type === "folder" ? "Hapus Folder" : "Hapus File"}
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
          <p className="text-xs text-zinc-400">
            {confirm.row.type === "folder" ? (
              <>
                Hapus folder <b className="text-zinc-200">{baseName(confirm.row.key)}</b>
                {typeof confirm.count === "number" && (
                  <> beserta {confirm.count} objek di dalamnya</>
                )}
                ?
              </>
            ) : (
              <>
                Hapus file <b className="text-zinc-200">{baseName(confirm.row.key)}</b> (
                {humanSize((confirm.row as { entry: FileEntry }).entry.size)})?
              </>
            )}
          </p>
        </Dialog>
      )}

      {/* Dialog: rename */}
      {confirm?.kind === "rename" && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={confirm.row.type === "folder" ? "Rename Folder" : "Rename File"}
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

      {/* Dialog: folder baru */}
      {confirm?.kind === "newFolder" && (
        <NewFolderDialog
          busy={busy === "new-folder"}
          onCancel={() => setConfirm(null)}
          onCreate={doNewFolder}
        />
      )}

      {/* Preview image */}
      {previewKey && (
        <ImagePreview
          settings={settings}
          objKey={previewKey}
          onClose={() => setPreviewKey(null)}
        />
      )}
    </div>
  );
}

function NewFolderDialog({
  busy,
  onCancel,
  onCreate,
}: {
  busy: boolean;
  onCancel: () => void;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");
  return (
    <Dialog
      open
      onClose={onCancel}
      title="Folder Baru"
      footer={
        <>
          <DialogButton
            className="bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
            onClick={onCancel}
            disabled={busy}
          >
            Batal
          </DialogButton>
          <DialogButton
            className="bg-white text-black hover:bg-zinc-200"
            onClick={() => onCreate(name)}
            disabled={busy || !name.trim()}
            busy={busy}
          >
            Buat
          </DialogButton>
        </>
      }
    >
      <Input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="nama-folder"
        onKeyDown={(e) => e.key === "Enter" && name.trim() && onCreate(name)}
      />
    </Dialog>
  );
}

function RowActions({
  row,
  hasImage,
  onPreview,
  onOpen,
  onRename,
  onDelete,
}: {
  row: Row;
  hasImage: boolean;
  onPreview: () => void;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);

  const isFolder = row.type === "folder";

  return (
    <div className="relative">
      <button
        className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-[#27272a] hover:text-zinc-100"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        aria-label="Menu aksi"
        title="Menu aksi"
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 flex w-44 flex-col gap-0.5 rounded-xl border border-zinc-800 bg-[#18181b] p-1 shadow-2xl">
          {hasImage && (
            <MenuItem icon={<Eye className="h-3.5 w-3.5" />} label="Preview" onClick={onPreview} />
          )}
          {!isFolder && (
            <MenuItem icon={<ExternalLink className="h-3.5 w-3.5" />} label="Buka di Browser" onClick={onOpen} />
          )}
          <MenuItem icon={<Pencil className="h-3.5 w-3.5" />} label="Rename" onClick={onRename} />
          <MenuItem
            icon={<Trash2 className="h-3.5 w-3.5" />}
            label="Hapus"
            danger
            onClick={onDelete}
          />
        </div>
      )}
    </div>
  );
}

function MenuItem({
  icon,
  label,
  danger,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={cn(
        "flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs font-medium",
        danger
          ? "text-zinc-400 hover:bg-red-600 hover:text-white"
          : "text-zinc-300 hover:bg-[#27272a] hover:text-zinc-100"
      )}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {icon}
      {label}
    </button>
  );
}

function GridThumb({ settings, objKey }: { settings: Settings; objKey: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setSrc(null);
    setFailed(false);
    (async () => {
      try {
        const b64 = await api.getObjectData(settings, objKey);
        if (!alive) return;
        const l = objKey.toLowerCase();
        const ct = l.endsWith(".png")
          ? "image/png"
          : l.endsWith(".webp")
            ? "image/webp"
            : l.endsWith(".avif")
              ? "image/avif"
              : l.endsWith(".gif")
                ? "image/gif"
                : l.endsWith(".bmp")
                  ? "image/bmp"
                  : "image/jpeg";
        setSrc(`data:${ct};base64,${b64}`);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [settings, objKey]);

  if (failed) return <IconFor name={objKey} />;
  if (!src) return <Spinner className="h-4 w-4" />;
  return (
    <img
      src={src}
      alt=""
      className="h-full w-full object-cover"
      draggable={false}
      loading="lazy"
    />
  );
}

function ImagePreview({
  settings,
  objKey,
  onClose,
}: {
  settings: Settings;
  objKey: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const b64 = await api.getObjectData(settings, objKey);
        setData(`data:application/octet-stream;base64,${b64}`);
      } catch (e) {
        setErr(String(e));
      }
    })();
  }, [settings, objKey]);

  const ct = (() => {
    const l = objKey.toLowerCase();
    if (l.endsWith(".png")) return "image/png";
    if (l.endsWith(".webp")) return "image/webp";
    if (l.endsWith(".avif")) return "image/avif";
    if (l.endsWith(".gif")) return "image/gif";
    if (l.endsWith(".bmp")) return "image/bmp";
    return "image/jpeg";
  })();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-8">
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 flex max-h-full max-w-3xl flex-col items-center gap-3">
        {err ? (
          <p className="text-xs text-red-400">{err}</p>
        ) : data ? (
          <img
            src={`data:${ct};base64,${data.slice(data.indexOf(",") + 1)}`}
            alt={baseName(objKey)}
            className="max-h-[75vh] w-auto max-w-full rounded-xl border border-zinc-800 object-contain"
          />
        ) : (
          <Spinner className="h-6 w-6" />
        )}
        <div className="flex items-center gap-2">
          <span className="max-w-xs truncate text-xs text-zinc-400">
            {baseName(objKey)}
          </span>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Tutup
          </Button>
        </div>
      </div>
    </div>
  );
}
