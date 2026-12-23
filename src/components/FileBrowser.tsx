import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Spinner } from "@/components/ui";
import { Dialog, DialogButton } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { IconFor } from "@/components/icons";
import { api, type DirListing, type FileEntry } from "@/lib/api";
import { setRetryStatusListener } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { baseName, cn, DEFAULT_URL_TEMPLATE, fmtEpoch, formatUrl, formatUrlMd, humanSize, parentPrefix as parentPrefixOf, setUiPref, uiPref } from "@/lib/utils";
import { getCachedDir, setCachedDir, invalidateAll, invalidateThumb, invalidateThumbPrefix, thumbCache } from "@/lib/cache";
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
  FileText,
  ClipboardPaste,
  Download,
  Files,
  HardDrive,
  Check,
  FolderInput,
  Trash2,
  X,
  Pencil,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";

type Row =
  | { type: "folder"; key: string }
  | { type: "file"; key: string; entry: FileEntry };
type SortKey = "name" | "size" | "date";
type ConfirmState =
  | { kind: "delete"; row: Row; count?: number }
  | { kind: "deleteBatch"; keys: string[] }
  | { kind: "moveBatch"; keys: string[] }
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
  onSelect,
}: {
  settings: Settings;
  onSelect: (t: { type: "file" | "folder"; key: string } | null) => void;
}) {
  const [prefix, setPrefix] = useState(() => uiPref<string>("prefix") ?? "");
  const [listing, setListing] = useState<DirListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<FileEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>(() => uiPref<SortKey>("sortKey") ?? "name");
  const [sortAsc, setSortAsc] = useState(() => uiPref<boolean>("sortAsc") ?? true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    done: number;
    total: number;
    phase: string;
    key: string;
  } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [busy, setBusy] = useState<string | null>(null); // key row yang sedang diproses
  const [dragOver, setDragOver] = useState(false);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const anchorRef = useRef<number>(-1); // index terakhir klik untuk shift-range
  const [gridMode, setGridMode] = useState(() => uiPref<boolean>("gridMode") ?? false);
  const [urlDialog, setUrlDialog] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [moveTarget, setMoveTarget] = useState("");
  const [moveBrowse, setMoveBrowse] = useState("");
  const [moveFolders, setMoveFolders] = useState<string[] | null>(null);
  const [urlUploading, setUrlUploading] = useState(false);
  const [conflictResolve, setConflictResolve] = useState<{
    names: string[];
    count: number;
    resolve: (c: "overwrite" | "increment" | "cancel") => void;
  } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; row: Row } | null>(null);
  // Dialog "unduhan selesai": path output + jumlah file (ZIP)
  const [downloadDone, setDownloadDoneState] = useState<{
    dest: string;
    count?: number;
  } | null>(null);
  const setDownloadDone = (dest: string, count?: number) =>
    setDownloadDoneState({ dest, count });

  const doUploadFromUrl = async (source: string) => {
    if (!source.trim()) return;
    setUrlUploading(true);
    try {
      const key = await api.uploadFromUrl(settings, source.trim(), undefined, prefixRef.current);
      toast("success", `Terupload: ${key}`);
      invalidateThumb([key]);
      setUrlDialog(false);
      setUrlInput("");
      await refreshAfterMutation(prefixRef.current);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setUrlUploading(false);
    }
  };

  const uploadFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const parsed = await api.parseClipboardText(text);
      if (!parsed) {
        toast("error", "Clipboard tidak berisi URL/data gambar yang valid.");
        return;
      }
      await doUploadFromUrl(parsed.source);
    } catch {
      toast("error", "Tidak bisa membaca clipboard.");
    }
  };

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
      // Cache 60s: navigasi ulang ke folder yang sama tidak hit R2 lagi.
      const cached = getCachedDir(p);
      if (cached) {
        setListing(cached);
        return;
      }
      setLoading(true);
      try {
        const data = await api.listDir(settings, p);
        setCachedDir(p, data);
        setListing(data);
      } catch (e) {
        toast("error", String(e));
      } finally {
        setLoading(false);
      }
    },
    [settings]
  );

  // Setelah mutasi bucket: buang cache lalu ambil data segar.
  const refreshAfterMutation = useCallback(
    async (p: string) => {
      invalidateAll();
      await refresh(p);
    },
    [refresh]
  );

  // Force refresh dengan feedback minimal 500ms supaya user yakin
  // aksinya jalan walau fetch selesai instan.
  const [refreshSpin, setRefreshSpin] = useState(false);
  const [retryMsg, setRetryMsg] = useState<string | null>(null);

  // Status auto-reconnect dari lapisan IPC
  useEffect(() => {
    setRetryStatusListener((msg) => setRetryMsg(msg));
    return () => setRetryStatusListener(() => {});
  }, []);

  // Koneksi balik setelah retry terakhir gagal: coba listing lagi otomatis
  // (throttle 10s agar tidak hammering saat jaringan masih mati)
  const lastAutoRetryRef = useRef(0);
  useEffect(() => {
    if (retryMsg !== null || loading) return;
    const now = Date.now();
    if (now - lastAutoRetryRef.current < 10000) return;
    lastAutoRetryRef.current = now;
    const t = setTimeout(() => void refresh(prefix), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryMsg]);

  const forceRefresh = useCallback(
    async (p: string) => {
      const start = Date.now();
      setRefreshSpin(true);
      await refreshAfterMutation(p);
      const remain = 500 - (Date.now() - start);
      if (remain > 0) await new Promise((r) => setTimeout(r, remain));
      setRefreshSpin(false);
    },
    [refreshAfterMutation]
  );

  useEffect(() => {
    refresh(prefix);
    cancelPanelSelect();
    setSelectedKeys(new Set());
    setSelected(null);
    // Properties tidak boleh masih menunjuk item dari folder sebelumnya
    onSelect(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefix]);

  useEffect(() => {
    const un = listen<{
      key: string;
      uploaded: number;
      total: number;
      phase: string;
    }>("upload-progress", (e) => {
      const p = e.payload;
      // Event final bisa tiba SETELAH finally di handler upload membersihkan
      // state (delivery async). Auto-clear saat batch selesai penuh.
      if (p.phase === "uploaded" && p.total > 0 && p.uploaded >= p.total) {
        setUploadProgress({
          done: p.uploaded,
          total: p.total,
          phase: p.phase,
          key: p.key,
        });
        window.setTimeout(() => setUploadProgress(null), 800);
        return;
      }
      setUploadProgress((prev) => ({
        done: p.phase === "uploaded" ? p.uploaded : (prev?.done ?? 0),
        total: p.total,
        phase: p.phase,
        key: p.key,
      }));
    });
    const und = listen<{
      key: string;
      uploaded: number;
      total: number;
      phase: string;
    }>("download-progress", (e) => {
      const p = e.payload;
      // Download: uploaded = byte terkirim (file) / file ke-i (zip)
      setUploadProgress({
        done: p.uploaded,
        total: p.total || 1,
        phase: p.phase,
        key: p.key,
      });
    });
    return () => {
      un.then((f) => f());
      und.then((f) => f());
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
    if (searchResults) {
      // Mode pencarian rekursif: tampilkan hasil flat dari server
      return searchResults
        .map((e) => ({ type: "file", key: e.key, entry: e }) as Row)
        .sort((a, b) => a.key.localeCompare(b.key));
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
  }, [listing, searchResults, sortKey, sortAsc]);

  // Pencarian rekursif (debounce 300ms, min 2 char): scan seluruh subfolder
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      api
        .searchObjects(settings, prefix, q)
        .then(setSearchResults)
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [search, prefix, settings]);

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

  // Multi-select ala Explorer: click=solo, ctrl=toggle, shift=range
  // Panel select untuk FOLDER di-debounce 250ms: jika kedua klik datang
  // (double-click = open), onSelect(folder) dibatalkan sehingga panel
  // tidak pernah flash history -> properties -> history.
  const panelSelectTimer = useRef<number | null>(null);
  const cancelPanelSelect = () => {
    if (panelSelectTimer.current !== null) {
      window.clearTimeout(panelSelectTimer.current);
      panelSelectTimer.current = null;
    }
  };
  const handleSelect = (row: Row, index: number, e: React.MouseEvent) => {
    // Setelah selesai drag internal: klik pertama diabaikan
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (e.shiftKey && anchorRef.current >= 0) {
      const [from, to] = [
        Math.min(anchorRef.current, index),
        Math.max(anchorRef.current, index),
      ];
      const next = new Set<string>();
      for (let i = from; i <= to; i++) {
        if (rows[i]) next.add(rows[i].key);
      }
      setSelectedKeys(next);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedKeys);
      if (next.has(row.key)) next.delete(row.key);
      else next.add(row.key);
      setSelectedKeys(next);
      anchorRef.current = index;
    } else {
      setSelectedKeys(new Set([row.key]));
      anchorRef.current = index;
    }
    setSelected(row);
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      // Click = select saja (pola Explorer). onSelect di-debounce 250ms
      // untuk SEMUA item: double-click (open folder / preview image)
      // membatalkan swap panel sehingga tidak pernah flash.
      cancelPanelSelect();
      panelSelectTimer.current = window.setTimeout(() => {
        panelSelectTimer.current = null;
        onSelect(
          row.type === "folder"
            ? { type: "folder", key: row.key }
            : { type: "file", key: row.key }
        );
      }, 250);
    }
  };

  // Context menu klik kanan: tutup saat klik di luar / Escape
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtxMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", esc);
    };
  }, [ctxMenu]);

  const openCtxMenu = (row: Row, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ x: e.clientX, y: e.clientY, row });
  };

  const clearSelection = () => {
    setSelectedKeys(new Set());
    setSelected(null);
    anchorRef.current = -1;
    // Panel properties hanya tampil saat ada seleksi aktif
    onSelect(null);
  };

  const doUpload = async (paths: string[]) => {
    if (paths.length === 0) return;
    if (uploadingRef.current) {
      toast("error", "Upload sedang berjalan. Tunggu selesai.");
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    setUploadProgress({ done: 0, total: paths.length, phase: "checking", key: "" });
    try {
      const items = await api.expandPaths(settings, paths, prefixRef.current);
      setUploadProgress({ done: 0, total: items.length, phase: "checking", key: "" });

      // Conflict check dari cache listing per folder (paralel, 0 request
      // bila folder sudah pernah dibuka). Stale maksimal 60s masih ok:
      // pilihan Overwrite tetap valid, kasus Increment tabrakan jarang.
      const perDir = new Map<string, string[]>();
      for (const it of items) {
        const dir = it.key.includes("/")
          ? it.key.slice(0, it.key.lastIndexOf("/") + 1)
          : "";
        perDir.set(dir, [...(perDir.get(dir) ?? []), it.key]);
      }
      const conflicts: string[] = [];
      await Promise.all(
        Array.from(perDir.entries()).map(async ([dir, keys]) => {
          try {
            const listing = await api.listDir(settings, dir);
            const set = new Set(listing.files.map((f) => f.key));
            for (const k of keys) if (set.has(k)) conflicts.push(k);
          } catch {
            // folder gagal di-list: anggap bebas (upload overwrite jika ada)
          }
        })
      );

      // Resolve conflicts via dialog (jika ada)
      if (conflicts.length > 0) {
        const choice = await resolveConflicts(
          conflicts.map((k) => baseName(k)),
          conflicts.length
        );
        if (choice === "cancel") {
          setUploadProgress(null);
          setUploading(false);
          uploadingRef.current = false;
          return;
        }
        if (choice === "increment") {
          for (const it of items) {
            if (conflicts.includes(it.key)) {
              it.key = incrementKey(it.key);
            }
          }
        }
        // "overwrite": biarkan key apa adanya
      }

      setUploadProgress({ done: 0, total: items.length, phase: "preparing", key: "" });
      await api.uploadFiles(settings, items);
      invalidateThumb(items.map((it) => it.key));
      toast("success", `${items.length} file terupload.`);
      await refreshAfterMutation(prefixRef.current);
    } catch (e) {
      toast("error", String(e));
    } finally {
      uploadingRef.current = false;
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const resolveConflicts = (names: string[], count: number): Promise<"overwrite" | "increment" | "cancel"> =>
    new Promise((resolve) => {
      setConflictResolve({ names, count, resolve });
    });

  function incrementKey(key: string): string {
    const dot = key.lastIndexOf(".");
    const base = dot === -1 ? key : key.slice(0, dot);
    const ext = dot === -1 ? "" : key.slice(dot);
    // cari pattern "name (N).ext" yang belum ada? cukup (1) - user bisa pilih lagi kalau masih konflik
    return `${base} (1)${ext}`;
  }

  const pickAndUpload = async () => {
    const sel = await open({ multiple: true });
    if (!sel) return;
    await doUpload(sel);
  };

  // Drag & drop dari OS Explorer: HTML5 drop (dragDropEnabled false agar
  // HTML5 DnD internal jalan di WebView2), file dibaca sebagai data URL.
  const prefixRef = useRef(prefix);
  const uploadingRef = useRef(false);
  const doUploadRef = useRef(doUpload);
  useEffect(() => {
    prefixRef.current = prefix;
    doUploadRef.current = doUpload;
  });

  // Drop file/folder dari OS Explorer: native Tauri (dragDropEnabled
  // default true) memberikan PATH asli termasuk isi folder, langsung
  // ke expand_paths + upload_files tanpa membaca byte di JS.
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
        forceRefresh(prefix);
      } else if (e.key === "Backspace" && prefix) {
        e.preventDefault();
        setPrefix(parent());
      } else if (e.key === "Enter" && selected) {
        if (selected.type === "folder") setPrefix(selected.key);
      } else if (e.key === "Escape" && selectedKeys.size > 0) {
        clearSelection();
      } else if (
        (e.key === "Delete" || (e.key === "a" && e.ctrlKey)) &&
        selectedKeys.size > 0
      ) {
        e.preventDefault();
        if (e.key === "Delete") {
          // WAJIB konfirmasi via Dialog app (window.confirm tidak jalan di Tauri)
          setConfirm({ kind: "deleteBatch", keys: Array.from(selectedKeys) });
        } else {
          setSelectedKeys(new Set(rows.map((r) => r.key)));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prefix, refresh, confirm, selected, selectedKeys, rows, settings]);

  // Refresh dari aksi panel properties (rename/hapus self-contained) +
  // ikuti lokasi jika folder yang dibuka ikut berubah nama.
  useEffect(() => {
    const onPanelRefresh = (e: Event) => {
      const { oldKey, newKey } = (e as CustomEvent).detail as {
        oldKey: string;
        newKey: string | null;
      };
      invalidateAll();
      if (newKey && prefixRef.current.startsWith(oldKey)) {
        setPrefix(newKey + prefixRef.current.slice(oldKey.length));
      } else {
        void refreshAfterMutation(prefixRef.current);
      }
    };
    // Preview dari thumbnail Properties panel + buka lokasi dari History
    const onOpenPreview = (e: Event) => {
      setPreviewKey((e as CustomEvent).detail as string);
    };
    const onOpenLocation = (e: Event) => {
      setPrefix((e as CustomEvent).detail as string);
    };
    window.addEventListener("r2-panel-refresh", onPanelRefresh);
    window.addEventListener("r2-open-location", onOpenLocation);
    window.addEventListener("r2-open-preview", onOpenPreview);
    return () => {
      window.removeEventListener("r2-panel-refresh", onPanelRefresh);
      window.removeEventListener("r2-open-location", onOpenLocation);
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
        invalidateThumbPrefix(row.key);
      } else {
        await api.deleteKeys(settings, [row.key]);
        invalidateThumb([row.key]);
        toast("success", "File dihapus.");
      }
      if (selected?.key === row.key) clearSelection();
      setConfirm(null);
      await refreshAfterMutation(prefix);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const doDeleteBatch = async () => {
    if (!confirm || confirm.kind !== "deleteBatch") return;
    const keys = confirm.keys;
    setBusy("__batch__");
    try {
      for (const k of keys) {
        if (k.endsWith("/")) {
          await api.deletePrefix(settings, k);
          invalidateThumbPrefix(k);
        } else {
          await api.deleteKeys(settings, [k]);
          invalidateThumb([k]);
        }
      }
      toast("success", `${keys.length} item dihapus.`);
      setConfirm(null);
      clearSelection();
      await refreshAfterMutation(prefix);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  // Fetch folder list saat move dialog browse berubah
  useEffect(() => {
    if (confirm?.kind !== "moveBatch") return;
    let live = true;
    setMoveFolders(null);
    api
      .listDir(settings, moveBrowse)
      .then((l) => {
        if (live) setMoveFolders(l.folders);
      })
      .catch(() => {
        if (live) setMoveFolders([]);
      });
    return () => {
      live = false;
    };
  }, [confirm, moveBrowse, settings]);

  const doMoveBatch = async () => {
    if (!confirm || confirm.kind !== "moveBatch") return;
    setBusy("__batch__");
    try {
      const n = await moveKeys(confirm.keys, moveTarget.trim());
      if (n > 0) toast("success", `${n} item dipindahkan.`);
      else toast("error", "Tidak ada item yang bisa dipindahkan (tujuan sama/di dalam folder itu sendiri).");
      setConfirm(null);
      clearSelection();
      await refreshAfterMutation(prefix);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  // Pindahkan keys ke folder tujuan ("" = root bucket). Return jumlah yang pindah.
  const moveKeys = async (keys: string[], dstRaw: string): Promise<number> => {
    const dst = dstRaw.replace(/^\/+|\/+$/g, "");
    const dstPrefix = dst ? `${dst}/` : "";
    const movable = keys.filter(
      (k) =>
        dstPrefix !== k &&
        // bukan lokasi yang sama
        k !== dstPrefix + baseName(k) &&
        // folder tidak didrop ke dalam dirinya / anaknya
        !dstPrefix.startsWith(k)
    );
    for (const k of movable) {
      const name = baseName(k);
      const dst = k.endsWith("/")
        ? `${dstPrefix}${name}/`
        : `${dstPrefix}${name}`;
      if (k.endsWith("/")) {
        await api.renamePrefix(settings, k, dst);
        invalidateThumbPrefix(k);
      } else {
        await api.renameObject(settings, k, dst);
        invalidateThumb([k, dst]);
      }
    }
    return movable.length;
  };

  // --- Drag internal (pointer-based, bukan HTML5 DnD): pindah item ke
  // folder / parent. HTML5 DnD diblok oleh native Tauri dragDrop. ---
  const dragKeysRef = useRef<string[]>([]);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number; n: number; key: string } | null>(null);
  const dragState = useRef<{
    startX: number;
    startY: number;
    keys: string[];
    active: boolean;
    dst: string | null;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const beginPotentialDrag = (row: Row, e: React.PointerEvent) => {
    if (e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey) return;
    dragState.current = {
      startX: e.clientX,
      startY: e.clientY,
      keys:
        selectedKeys.has(row.key) && selectedKeys.size > 1
          ? Array.from(selectedKeys)
          : [row.key],
      active: false,
      dst: null,
    };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const st = dragState.current;
      if (!st) return;
      if (!st.active) {
        if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) < 6) return;
        st.active = true;
        suppressClickRef.current = true;
        dragKeysRef.current = st.keys;
        document.body.style.userSelect = "none";
      }
      setDragGhost({ x: e.clientX, y: e.clientY, n: st.keys.length, key: st.keys[0] });
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const t = el?.closest("[data-dropkey],[data-dropprefix]") as HTMLElement | null;
      let dst: string | null = null;
      let key: string | null = null;
      if (t?.dataset.dropkey) {
        dst = t.dataset.dropkey;
        key = t.dataset.dropkey;
      } else if (t?.dataset.dropprefix && t.dataset.dropprefix !== prefixRef.current) {
        dst = t.dataset.dropprefix;
        key = `crumb:${t.dataset.dropprefix}`;
      }
      st.dst = dst;
      setDropTargetKey(key);
    };
    const onUp = () => {
      const st = dragState.current;
      dragState.current = null;
      document.body.style.userSelect = "";
      setDragGhost(null);
      setDropTargetKey(null);
      if (!st || !st.active) return;
      if (!st.dst) return;
      const dst = st.dst;
      window.setTimeout(() => {
        void (async () => {
          setBusy("__batch__");
          try {
            const n = await moveKeys(st.keys, dst || "");
            if (n > 0) toast("success", `${n} item dipindahkan.`);
            else toast("error", "Tidak ada item yang pindah (tujuan sama/di dalam folder itu sendiri).");
            if (dst !== prefixRef.current) clearSelection();
            await refreshAfterMutation(prefixRef.current);
          } catch (err) {
            toast("error", String(err));
          } finally {
            setBusy(null);
          }
        })();
      }, 0);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveKeys, refreshAfterMutation, clearSelection]);

  // --- Drag & drop internal: pointer-based (lihat blok pointer di atas) ---
  // dragKeysRef / dropTargetKey / beginPotentialDrag / moveKeys dipakai
  // lintas handler pointer dan dialog pindahkan.

  const askDownload = async (keys: string[]) => {
    const hasFolder = keys.some((k) => k.endsWith("/"));
    if (keys.length === 1 && !hasFolder) {
      const dest = await save({ defaultPath: baseName(keys[0]) });
      if (!dest) return;
      setBusy("__dl__");
      try {
        await api.downloadTo(settings, keys[0], dest);
        setDownloadDone(dest);
      } catch (e) {
        toast("error", String(e));
      } finally {
        setBusy(null);
        setUploadProgress(null);
      }
      return;
    }
    const dest = await save({
      defaultPath: hasFolder && keys.length === 1
        ? `${baseName(keys[0]).replace(/\/+$/, "")}.zip`
        : `r2-download-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (!dest) return;
    setBusy("__dl__");
    try {
      const n = await api.downloadZip(settings, keys, dest);
      setDownloadDone(`${dest}`, n);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
      setUploadProgress(null);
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
    // parentPrefix: gunakan helper (key folder berakhir "/", baseName
    // membuang slash, slice manual menghasilkan prefix salah di root)
    const parentPrefix = parentPrefixOf(row2.key);
    const newKey =
      parentPrefix + name.trim() + (row2.type === "folder" ? "/" : "");
    setBusy(row2.key);
    try {
      if (row2.type === "folder") {
        await api.renamePrefix(settings, row2.key, newKey);
        invalidateThumbPrefix(row2.key);
        toast("success", "Folder direname.");
      } else {
        await api.renameObject(settings, row2.key, newKey);
        invalidateThumb([row2.key, newKey]);
        toast("success", "File direname.");
      }
      setConfirm(null);
      invalidateAll();
      // Kalau yang direname folder yang sedang dibuka (atau di dalamnya),
      // ikuti ke path baru. Kalau item terpilih, kosongkan properties.
      if (prefixRef.current.startsWith(row2.key)) {
        if (selected?.key === row2.key) clearSelection();
        setPrefix(newKey + prefixRef.current.slice(row2.key.length));
      } else {
        if (selected?.key === row2.key) clearSelection();
        await refreshAfterMutation(prefixRef.current);
      }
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
      await refreshAfterMutation(prefix);
    } catch (e) {
      toast("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const copyUrl = (key: string) => {
    const url = formatUrl(settings.urlFormat || DEFAULT_URL_TEMPLATE, settings.publicBaseUrl, key);
    const text = url || key;
    navigator.clipboard.writeText(text).then(
      () => toast("success", url ? "URL disalin." : "Key disalin (Public Base URL belum diisi)."),
      () => toast("error", "Gagal menyalin.")
    );
  };

  const copyMd = (key: string) => {
    const url = formatUrl(settings.urlFormat || DEFAULT_URL_TEMPLATE, settings.publicBaseUrl, key);
    if (!url) {
      toast("error", "Public Base URL belum diatur di Settings.");
      return;
    }
    navigator.clipboard.writeText(formatUrlMd(settings.urlFormat || DEFAULT_URL_TEMPLATE, settings.publicBaseUrl, key)).then(
      () => toast("success", "Markdown disalin."),
      () => toast("error", "Gagal menyalin.")
    );
  };

  const openBrowser = (key: string) => {
    const url = formatUrl(settings.urlFormat || DEFAULT_URL_TEMPLATE, settings.publicBaseUrl, key);
    if (url) openUrl(url).catch(() => toast("error", "Gagal membuka browser."));
    else toast("error", "Public Base URL belum diatur di Settings.");
  };

  // Copy URL/markdown untuk selection (1 atau banyak, baris dipisah newline)
  const copyUrlSelection = () => {
    const keys = rows.filter((r) => selectedKeys.has(r.key)).map((r) => r.key);
    if (keys.length === 0) return;
    const tpl = settings.urlFormat || DEFAULT_URL_TEMPLATE;
    const text = keys
      .map((k) => formatUrl(tpl, settings.publicBaseUrl, k) || k)
      .join("\n");
    navigator.clipboard.writeText(text).then(
      () =>
        toast(
          "success",
          keys.length > 1 ? `${keys.length} URL disalin.` : "URL disalin."
        ),
      () => toast("error", "Gagal menyalin.")
    );
  };

  const copyMdSelection = () => {
    const keys = rows.filter((r) => selectedKeys.has(r.key)).map((r) => r.key);
    if (keys.length === 0) return;
    const tpl = settings.urlFormat || DEFAULT_URL_TEMPLATE;
    const text = keys
      .map((k) => {
        const u = formatUrl(tpl, settings.publicBaseUrl, k);
        return u ? `[${baseName(k)}](${u})` : baseName(k);
      })
      .join("\n");
    navigator.clipboard.writeText(text).then(
      () =>
        toast(
          "success",
          keys.length > 1
            ? `${keys.length} Markdown disalin.`
            : "Markdown disalin."
        ),
      () => toast("error", "Gagal menyalin.")
    );
  };

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortAsc(!sortAsc);
    else {
      setSortKey(k);
      setSortAsc(true);
    }
  };

  return (
    <div className="relative flex h-full flex-col">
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
                className={cn(
                  "rounded-full px-2 py-0.5 hover:bg-[#202024] hover:text-zinc-200",
                  dropTargetKey === `crumb:${c.prefix}` && "bg-blue-950/60 text-zinc-100"
                )}
                data-dropprefix={c.prefix}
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
            placeholder="Cari ke dalam folder..."
            className="h-8 rounded-full pl-8 pr-7 text-xs"
          />
          {searching ? (
            <Spinner className="absolute right-2.5 top-1/2 h-3 w-3 -translate-y-1/2" />
          ) : search ? (
            <button
              className="absolute right-2 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full text-zinc-500 hover:bg-[#27272a] hover:text-zinc-200"
              onClick={() => setSearch("")}
              aria-label="Bersihkan pencarian"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => forceRefresh(prefix)}
          disabled={loading}
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={cn("h-4 w-4", (loading || refreshSpin) && "animate-spin")} />
        </Button>
        <Button onClick={pickAndUpload} disabled={uploading}>
          {uploading ? <Spinner /> : <Upload className="h-4 w-4" />}
          Upload
        </Button>
        <Button variant="ghost" onClick={() => setUrlDialog(true)}>
          <Download className="h-4 w-4" />
          Dari URL
        </Button>
        <Button variant="ghost" onClick={uploadFromClipboard}>
          <ClipboardPaste className="h-4 w-4" />
          Dari Clipboard
        </Button>
        <Button variant="ghost" onClick={() => setConfirm({ kind: "newFolder" })}>
          <FolderPlus className="h-4 w-4" />
          Folder
        </Button>
      </div>

      {/* Upload progress bar dengan phase */}
      {uploadProgress && (
        <div className="flex shrink-0 items-center gap-3 border-b border-zinc-800/60 px-4 py-2 text-xs text-zinc-400">
          <Spinner className="h-3 w-3" />
          <span className="shrink-0 font-medium text-zinc-300">
            {phaseLabel(uploadProgress.phase)}
          </span>
          <span className="shrink-0">
            {uploadProgress.done}/{uploadProgress.total}
          </span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#27272a]">
            <div
              className={cn(
                "h-full transition-all",
                uploadProgress.phase === "failed" || uploadProgress.phase === "cancelled"
                  ? "bg-red-500"
                  : "bg-white"
              )}
              style={{
                width: `${
                  uploadProgress.phase === "downloading" ||
                  uploadProgress.phase === "zipping"
                    ? Math.min(
                        100,
                        Math.round(
                          (uploadProgress.done /
                            Math.max(uploadProgress.total, 1)) *
                            100
                        )
                      )
                    : Math.round(
                        ((uploadProgress.phase === "converting" ||
                          uploadProgress.phase === "uploading" ||
                          uploadProgress.phase === "uploaded"
                          ? uploadProgress.done + 0.5
                          : uploadProgress.done) /
                          Math.max(uploadProgress.total, 1)) *
                          100
                      )
                }%`,
              }}
            />
          </div>
          {uploading && (
            <button
              className="shrink-0 rounded-full bg-red-950 px-3 py-1 text-[11px] font-medium text-red-300 hover:bg-red-900"
              onClick={() => api.cancelUpload()}
            >
              Batalkan
            </button>
          )}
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
        className="flex-1 overflow-y-auto px-2 py-1"
        onClick={(e) => {
          // Klik area kosong = clear selection
          if (e.target === e.currentTarget) clearSelection();
        }}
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
            {rows.map((row, i) => {
              const isFolder = row.type === "folder";
              const key = row.key;
              const name = baseName(key);
              return (
                <button
                  key={key}
                  data-dropkey={isFolder ? key : undefined}
                  onPointerDown={(e) => beginPotentialDrag(row, e)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-xl p-2 text-center hover:bg-[#202024]",
                    dropTargetKey === key && isFolder
                      ? "bg-blue-950/60"
                      : selectedKeys.has(key) && "bg-blue-950"
                  )}
                  onClick={(e) => handleSelect(row, i, e)}
                  onContextMenu={(e) => openCtxMenu(row, e)}
                  onDoubleClick={() => {
                    cancelPanelSelect();
                    if (isFolder) {
                      setPrefix(key);
                    } else if (isImage(name)) setPreviewKey(key);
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
                    {searchResults ? key.slice(prefix.length) : name}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* List mode */}
        {!gridMode && rows.map((row, i) => {
          const isFolder = row.type === "folder";
          const key = row.key;
          const name = baseName(key);
          const isBusy = busy === key;
          return (
            <div
              key={key}
              data-dropkey={isFolder ? key : undefined}
              onPointerDown={(e) => beginPotentialDrag(row, e)}
              className={cn(
                "group flex h-9 items-center gap-2 rounded-lg px-2 text-sm hover:bg-[#202024]",
                dropTargetKey === key && isFolder
                  ? "bg-blue-950/60"
                  : selectedKeys.has(key)
                    ? "bg-blue-950"
                    : selected?.key === key && "bg-[#202024]"
              )}
            >
              <button
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                onClick={(e) => handleSelect(row, i, e)}
                onContextMenu={(e) => openCtxMenu(row, e)}
                onDoubleClick={() => {
                  cancelPanelSelect();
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
                <span className="truncate text-zinc-300">
                  {searchResults ? key.slice(prefix.length) : name}
                </span>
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
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white hover:bg-blue-500"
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
                  onCopyMd={() => copyMd(key)}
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

      {/* Selection action bar */}
      {selectedKeys.size > 0 && !uploadProgress && (
        <div className="pointer-events-auto absolute bottom-12 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#18181b] px-3 py-2 shadow-2xl">
          {selectedKeys.size === 1 ? (
            <>
              <Button variant="ghost" onClick={copyUrlSelection}>
                <Link className="h-4 w-4" />
                Salin URL
              </Button>
              <Button variant="ghost" onClick={copyMdSelection}>
                <FileText className="h-4 w-4" />
                Salin Markdown
              </Button>
              <Button
                variant="ghost"
                onClick={() => void askDownload(Array.from(selectedKeys))}
                disabled={busy === "__dl__"}
                title="Download"
              >
                <Download className="h-4 w-4" />
              </Button>
              <span className="h-4 w-px bg-zinc-700" />
            </>
          ) : (
            <>
              <span className="px-1.5 text-xs font-medium text-blue-400">
                {selectedKeys.size}
              </span>
              <span className="h-4 w-px bg-zinc-700" />
              <Button variant="ghost" onClick={copyUrlSelection}>
                <Link className="h-4 w-4" />
                Salin URL
              </Button>
              <Button variant="ghost" onClick={copyMdSelection}>
                <FileText className="h-4 w-4" />
                Salin Markdown
              </Button>
              <Button
                variant="ghost"
                onClick={() => void askDownload(Array.from(selectedKeys))}
                disabled={busy === "__dl__"}
                title="Download ZIP"
              >
                <Download className="h-4 w-4" />
                ZIP
              </Button>
              <span className="h-4 w-px bg-zinc-700" />
            </>
          )}
          <Button
            variant="ghost"
            onClick={() => setConfirm({ kind: "moveBatch", keys: Array.from(selectedKeys) })}
          >
            <FolderInput className="h-4 w-4" />
            Pindahkan
          </Button>
          <Button
            variant="ghost"
            className="text-red-400 hover:bg-red-950 hover:text-red-300"
            onClick={() => setConfirm({ kind: "deleteBatch", keys: Array.from(selectedKeys) })}
          >
            <Trash2 className="h-4 w-4" />
            Hapus
          </Button>
          <span className="h-4 w-px bg-zinc-700" />
          <Button variant="ghost" onClick={clearSelection}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Status bar */}
      <div className="flex h-8 shrink-0 items-center gap-4 border-t border-zinc-800 px-4 text-[11px] text-zinc-500">
        <span className="flex items-center gap-1.5">
          <FolderOpen className="h-3 w-3" />
          /{prefix || "-"}
        </span>
        <span className="flex items-center gap-1.5">
          <Files className="h-3 w-3" />
          {searchResults
            ? `${searchResults.length} hasil`
            : `${listing?.files.length ?? 0} file`}
        </span>
        <span className="flex items-center gap-1.5">
          <FolderOpen className="h-3 w-3" />
          {listing?.folders.length ?? 0} folder
        </span>
        {selectedKeys.size > 0 && (
          <span className="flex items-center gap-1.5 font-medium text-blue-400">
            <Check className="h-3 w-3" />
            {selectedKeys.size} dipilih
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <HardDrive className="h-3 w-3" />
          {humanSize((listing?.files ?? []).reduce((a, f) => a + f.size, 0))}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              loading || retryMsg
                ? "bg-amber-400"
                : "bg-emerald-400"
            )}
          />
          {retryMsg ? (
            <span className="text-amber-400">{retryMsg}</span>
          ) : loading ? (
            "Memuat..."
          ) : (
            "Connected"
          )}
        </div>
      </div>

      {/* Dialog: upload dari URL */}
      {urlDialog && (
        <Dialog
          open
          onClose={() => !urlUploading && setUrlDialog(false)}
          title="Upload dari URL"
          footer={
            <>
              <DialogButton
                className="bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
                onClick={() => setUrlDialog(false)}
                disabled={urlUploading}
              >
                Batal
              </DialogButton>
              <DialogButton
                className="bg-white text-black hover:bg-zinc-200"
                onClick={() => doUploadFromUrl(urlInput)}
                disabled={urlUploading || !urlInput.trim()}
                busy={urlUploading}
              >
                Upload
              </DialogButton>
            </>
          }
        >
          <Input
            autoFocus
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://contoh.com/gambar.jpg atau data:image/png;base64,..."
            onKeyDown={(e) => {
              if (e.key === "Enter" && urlInput.trim()) doUploadFromUrl(urlInput);
            }}
          />
          <p className="text-[10px] text-zinc-500">
            File diambil dari URL, lalu masuk folder aktif{" "}
            (auto convert/scale berlaku bila aktif).
          </p>
        </Dialog>
      )}

      {/* DnD full-window overlay */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-[70] bg-blue-950/40 backdrop-blur-[3px]">
          <div className="absolute inset-4 rounded-3xl border-[3px] border-dashed border-blue-500 bg-[#0d0d12]/80 shadow-2xl" />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-6">
            <div className="flex h-28 w-28 items-center justify-center rounded-full bg-blue-600 shadow-2xl shadow-blue-600/40">
              <Upload className="h-14 w-14 text-white" />
            </div>
            <div className="text-center">
              <p className="text-2xl font-bold text-white">
                Lepaskan file untuk upload
              </p>
              <p className="mt-2 text-sm text-zinc-400">
                Masuk ke folder aktif: <span className="font-mono text-blue-400">/{prefix || ""}</span>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Context menu klik kanan */}
      {ctxMenu && (
        <div
          className="fixed z-[90] flex w-44 flex-col gap-0.5 rounded-xl bg-[#18181b] p-1 shadow-2xl"
          style={{
            top: Math.min(ctxMenu.y, window.innerHeight - 220),
            left: Math.min(ctxMenu.x, window.innerWidth - 190),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {(() => {
            const row = ctxMenu.row;
            const isFolder = row.type === "folder";
            const name = baseName(row.key);
            // Klik kanan pada item yang TIDAK bagian dari multi-select:
            // jadikan seleksi solo agar aksi mengenai item itu.
            const multi = selectedKeys.has(row.key) && selectedKeys.size > 1;
            if (!multi && !selectedKeys.has(row.key)) {
              setSelectedKeys(new Set([row.key]));
              setSelected(row);
            }
            const items: {
              label: string;
              icon: React.ReactNode;
              action: () => void;
              danger?: boolean;
            }[] = [];
            if (multi) {
              const n = selectedKeys.size;
              items.push({
                label: `Salin URL (${n})`,
                icon: <Link className="h-3.5 w-3.5" />,
                action: copyUrlSelection,
              });
              items.push({
                label: `Salin Markdown (${n})`,
                icon: <FileText className="h-3.5 w-3.5" />,
                action: copyMdSelection,
              });
              items.push({
                label: `Download ZIP (${n})`,
                icon: <Download className="h-3.5 w-3.5" />,
                action: () => void askDownload(Array.from(selectedKeys)),
              });
              items.push({
                label: `Pindahkan (${n})`,
                icon: <FolderInput className="h-3.5 w-3.5" />,
                action: () =>
                  setConfirm({ kind: "moveBatch", keys: Array.from(selectedKeys) }),
              });
              items.push({
                label: `Hapus (${n})`,
                icon: <Trash2 className="h-3.5 w-3.5" />,
                action: () =>
                  setConfirm({ kind: "deleteBatch", keys: Array.from(selectedKeys) }),
                danger: true,
              });
            } else {
              if (!isFolder && isImage(name))
                items.push({ label: "Preview", icon: <Eye className="h-3.5 w-3.5" />, action: () => setPreviewKey(row.key) });
              if (!isFolder) {
                items.push({ label: "Salin URL", icon: <Link className="h-3.5 w-3.5" />, action: () => copyUrl(row.key) });
                items.push({ label: "Salin Markdown", icon: <FileText className="h-3.5 w-3.5" />, action: () => copyMd(row.key) });
                items.push({ label: "Buka di Browser", icon: <ExternalLink className="h-3.5 w-3.5" />, action: () => openBrowser(row.key) });
              } else {
                items.push({ label: "Buka Folder", icon: <FolderOpen className="h-3.5 w-3.5" />, action: () => setPrefix(row.key) });
              }
              items.push({
                label: "Download",
                icon: <Download className="h-3.5 w-3.5" />,
                action: () => void askDownload([row.key]),
              });
              items.push({
                label: "Pindahkan",
                icon: <FolderInput className="h-3.5 w-3.5" />,
                action: () =>
                  setConfirm({ kind: "moveBatch", keys: [row.key] }),
              });
              items.push({
                label: "Rename",
                icon: <Pencil className="h-3.5 w-3.5" />,
                action: () => {
                  setSelected(row);
                  setConfirm({ kind: "rename", row, name });
                },
              });
              items.push({ label: "Hapus", icon: <Trash2 className="h-3.5 w-3.5" />, action: () => askDelete(row), danger: true });
            }
            return items.map((it) => (
              <button
                key={it.label}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-[#27272a] hover:text-zinc-100",
                  it.danger && "text-red-400 hover:bg-red-950 hover:text-red-300"
                )}
                onClick={() => {
                  setCtxMenu(null);
                  it.action();
                }}
              >
                {it.icon}
                {it.label}
              </button>
            ));
          })()}
        </div>
      )}

      {/* Ghost drag internal: thumbnail + badge jumlah */}
      {dragGhost && (
        <div
          className="pointer-events-none fixed z-[95]"
          style={{ left: dragGhost.x + 12, top: dragGhost.y + 12 }}
        >
          <DragGhostCard settings={settings} objKey={dragGhost.key} n={dragGhost.n} />
        </div>
      )}

      {/* Dialog: unduhan selesai */}
      {downloadDone && (
        <Dialog
          open
          onClose={() => setDownloadDoneState(null)}
          title="Unduhan Selesai"
          footer={
            <>
              <DialogButton
                className="bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
                onClick={() => setDownloadDoneState(null)}
              >
                Tutup
              </DialogButton>
              <DialogButton
                className="bg-white text-black hover:bg-zinc-200"
                onClick={() => {
                  void api
                    .openReveal(downloadDone.dest)
                    .catch(() => toast("error", "Gagal membuka folder."));
                  setDownloadDoneState(null);
                }}
              >
                Buka Lokasi
              </DialogButton>
            </>
          }
        >
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-950">
              <Download className="h-4 w-4 text-emerald-400" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-zinc-200">
                {downloadDone.count
                  ? `ZIP dibuat (${downloadDone.count} file).`
                  : "File berhasil diunduh."}
              </p>
              <p className="mt-1 break-all text-[10px] text-zinc-500">
                {downloadDone.dest}
              </p>
            </div>
          </div>
        </Dialog>
      )}

      {/* Dialog: conflict resolve */}
      {conflictResolve && (
        <Dialog
          open
          onClose={() => {
            conflictResolve.resolve("cancel");
            setConflictResolve(null);
          }}
          title="File Sudah Ada"
        >
          <p className="text-xs text-zinc-400">
            {conflictResolve.count} file sudah ada di bucket:
          </p>
          <div className="max-h-32 overflow-y-auto rounded-lg bg-[#0f0f12] p-2">
            {conflictResolve.names.map((n) => (
              <p key={n} className="break-all text-[10px] text-zinc-500">
                {n}
              </p>
            ))}
          </div>
          <p className="text-xs text-zinc-400">Apa yang ingin dilakukan?</p>
          <div className="flex flex-col gap-1.5">
            <DialogButton
              className="w-full bg-white text-black hover:bg-zinc-200"
              onClick={() => {
                conflictResolve.resolve("overwrite");
                setConflictResolve(null);
              }}
            >
              Timpa file lama
            </DialogButton>
            <DialogButton
              className="w-full bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
              onClick={() => {
                conflictResolve.resolve("increment");
                setConflictResolve(null);
              }}
            >
              Simpan sebagai copy (1)
            </DialogButton>
            <DialogButton
              className="w-full bg-transparent text-zinc-500 hover:bg-[#27272a] hover:text-zinc-300"
              onClick={() => {
                conflictResolve.resolve("cancel");
                setConflictResolve(null);
              }}
            >
              Batal
            </DialogButton>
          </div>
        </Dialog>
      )}

      {/* Dialog: hapus multi */}
      {confirm?.kind === "deleteBatch" && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={
            confirm.keys.length === 1
              ? confirm.keys[0].endsWith("/")
                ? "Hapus Folder"
                : "Hapus File"
              : `Hapus ${confirm.keys.length} Item`
          }
        >
          {confirm.keys.length === 1 ? (
            confirm.keys[0].endsWith("/") ? (
              <p className="text-xs text-zinc-400">
                Hapus folder <span className="break-all font-semibold text-zinc-200">{confirm.keys[0]}</span>{" "}
                beserta seluruh isinya? Tindakan ini tidak bisa dibatalkan.
              </p>
            ) : (
              <p className="text-xs text-zinc-400">
                Hapus file <span className="break-all font-semibold text-zinc-200">{confirm.keys[0]}</span>?
                Tindakan ini tidak bisa dibatalkan.
              </p>
            )
          ) : (
            <>
              <p className="text-xs text-zinc-400">
                Hapus <span className="font-semibold text-zinc-200">{confirm.keys.length}</span> item berikut?
                {confirm.keys.some((k) => k.endsWith("/")) &&
                  " Folder beserta seluruh isinya ikut terhapus."}{" "}
                Tindakan ini tidak bisa dibatalkan.
              </p>
              <div className="max-h-40 overflow-y-auto rounded-lg bg-[#0f0f12] p-2">
                {confirm.keys.map((k) => (
                  <p key={k} className="break-all text-[10px] text-zinc-500">
                    {k}
                  </p>
                ))}
              </div>
            </>
          )}
          <div className="flex justify-end gap-1.5">
            <DialogButton
              className="bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
              onClick={() => setConfirm(null)}
              disabled={busy === "__batch__"}
            >
              Batal
            </DialogButton>
            <DialogButton
              className="bg-red-600 text-white hover:bg-red-500"
              onClick={doDeleteBatch}
              disabled={busy === "__batch__"}
              busy={busy === "__batch__"}
            >
              {confirm.keys.length === 1 ? "Ya, Hapus" : "Ya, Hapus Semua"}
            </DialogButton>
          </div>
        </Dialog>
      )}

      {/* Dialog: pindahkan multi (folder browser interaktif) */}
      {confirm?.kind === "moveBatch" && (
        <Dialog open onClose={() => setConfirm(null)} title="Pindahkan Item Terpilih">
          <p className="text-xs text-zinc-400">
            Pindahkan <span className="font-semibold text-zinc-200">{confirm.keys.length}</span> item ke folder:
          </p>
          {/* Breadcrumb target */}
          <div className="flex flex-wrap items-center gap-0.5 text-[11px] text-zinc-500">
            <button
              className="rounded px-1 py-0.5 hover:bg-[#27272a] hover:text-zinc-200"
              onClick={() => {
                setMoveBrowse("");
                setMoveTarget("");
              }}
            >
              bucket
            </button>
            {moveBrowse
              .split("/")
              .filter(Boolean)
              .map((seg, idx, arr) => {
                const p = arr.slice(0, idx + 1).join("/") + "/";
                return (
                  <span key={p} className="flex items-center gap-0.5">
                    <span className="text-zinc-700">/</span>
                    <button
                      className="rounded px-1 py-0.5 hover:bg-[#27272a] hover:text-zinc-200"
                      onClick={() => {
                        setMoveBrowse(p);
                        setMoveTarget(p);
                      }}
                    >
                      {seg}
                    </button>
                  </span>
                );
              })}
          </div>
          {/* Daftar folder di lokasi browse */}
          <div className="max-h-44 min-h-24 overflow-y-auto rounded-lg bg-[#0f0f12] p-1">
            {moveFolders === null ? (
              <div className="flex h-24 items-center justify-center">
                <Spinner className="h-4 w-4" />
              </div>
            ) : moveFolders.length === 0 ? (
              <p className="px-2 py-6 text-center text-[11px] text-zinc-600">
                Tidak ada subfolder di sini.
              </p>
            ) : (
              moveFolders.map((f) => (
                <button
                  key={f}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-[#27272a]"
                  onClick={() => {
                    setMoveBrowse(f);
                    setMoveTarget(f);
                  }}
                >
                  <IconFor name="folder" />
                  <span className="truncate">{baseName(f)}</span>
                </button>
              ))
            )}
          </div>
          {/* Input path manual (opsional, untuk folder baru) */}
          <Input
            value={moveTarget}
            onChange={(e) => setMoveTarget(e.target.value)}
            placeholder="atau ketik path baru, misal: images/2024"
          />
          <p className="text-[10px] text-zinc-600">
            Klik folder untuk masuk, atau ketik path baru untuk membuat folder. Nama item tetap sama.
          </p>
          <div className="flex justify-end gap-1.5">
            <DialogButton
              className="bg-[#27272a] text-zinc-300 hover:bg-[#3f3f46]"
              onClick={() => setConfirm(null)}
              disabled={busy === "__batch__"}
            >
              Batal
            </DialogButton>
            <DialogButton
              className="bg-white text-black hover:bg-zinc-200"
              onClick={doMoveBatch}
              disabled={busy === "__batch__" || !moveTarget.trim()}
              busy={busy === "__batch__"}
            >
              Pindahkan ke Sini
            </DialogButton>
          </div>
        </Dialog>
      )}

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

function phaseLabel(phase: string): string {
  switch (phase) {
    case "checking":
      return "Memeriksa konflik...";
    case "reading":
      return "Membaca file...";
    case "downloading":
      return "Mengunduh...";
    case "zipping":
      return "Membuat ZIP...";
    case "preparing":
      return "Menyiapkan...";
    case "converting":
      return "Mengkonversi...";
    case "uploading":
      return "Mengupload...";
    case "uploaded":
      return "Terupload";
    case "cancelled":
      return "Dibatalkan";
    case "failed":
      return "Gagal";
    default:
      return phase;
  }
}

// Ghost kartu saat drag internal: thumbnail item utama + badge jumlah.
function DragGhostCard({
  settings,
  objKey,
  n,
}: {
  settings: Settings;
  objKey: string;
  n: number;
}) {
  const [src, setSrc] = useState<string | null>(() => thumbCache.get(objKey) ?? null);
  const name = baseName(objKey);

  useEffect(() => {
    if (src || !isImage(name)) return;
    let alive = true;
    (async () => {
      try {
        const b64 = await api.getObjectData(settings, objKey);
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
        const data = `data:${ct};base64,${b64}`;
        thumbCache.set(objKey, data);
        if (alive) setSrc(data);
      } catch {
        // thumbnail gagal: tampilkan icon saja
      }
    })();
    return () => {
      alive = false;
    };
  }, [settings, objKey, src, name]);

  return (
    <div className="relative">
      <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl bg-[#0f0f12] shadow-2xl ring-2 ring-blue-500/60">
        {src ? (
          <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : (
          <IconFor name={name} folder={objKey.endsWith("/")} />
        )}
      </div>
      {n > 1 && (
        <span className="absolute -bottom-1.5 -right-1.5 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-lg">
          {n}
        </span>
      )}
    </div>
  );
}

function RowActions({
  row,
  hasImage,
  onPreview,
  onOpen,
  onCopyMd,
  onRename,
  onDelete,
}: {
  row: Row;
  hasImage: boolean;
  onPreview: () => void;
  onOpen: () => void;
  onCopyMd: () => void;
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
        <div className="absolute right-0 top-8 z-50 flex w-44 flex-col gap-0.5 rounded-xl bg-[#18181b] p-1 shadow-2xl">
          {hasImage && (
            <MenuItem icon={<Eye className="h-3.5 w-3.5" />} label="Preview" onClick={onPreview} />
          )}
          {!isFolder && (
            <MenuItem icon={<ExternalLink className="h-3.5 w-3.5" />} label="Buka di Browser" onClick={onOpen} />
          )}
          {!isFolder && (
            <MenuItem icon={<FileText className="h-3.5 w-3.5" />} label="Copy Markdown" onClick={onCopyMd} />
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
        const hit = thumbCache.get(objKey);
        if (hit) {
          if (alive) setSrc(hit);
          return;
        }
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
        const data = `data:${ct};base64,${b64}`;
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
            className="max-h-[75vh] w-auto max-w-full rounded-xl object-contain"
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
