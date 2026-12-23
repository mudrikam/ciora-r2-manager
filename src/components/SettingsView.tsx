import { useEffect, useRef, useState } from "react";
import { Button, Input, Label, Spinner } from "@/components/ui";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { DEFAULT_URL_TEMPLATE, formatUrl } from "@/lib/utils";
import { defaultSettings, CONVERT_OPTIONS, SCALE_OPTIONS, DATE_MODE_OPTIONS, type ConvertFormat, type Settings } from "@/lib/types";
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  Download,
  Eye,
  EyeOff,
  ImageIcon,
  Maximize2,
  CalendarDays,
  Upload,
  XCircle,
} from "lucide-react";
import { open, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import logoUrl from "@/assets/logo.png";

type Status = { ok: boolean; msg: string } | null;

function PasteInput({
  value,
  onChange,
  trailing,
  ...props
}: React.ComponentProps<typeof Input> & {
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  trailing?: React.ReactNode;
}) {
  const [pasted, setPasted] = useState(false);

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        onChange({
          target: { value: text.trim() },
        } as React.ChangeEvent<HTMLInputElement>);
        setPasted(true);
        setTimeout(() => setPasted(false), 1500);
      }
    } catch {
      toast("error", "Tidak bisa membaca clipboard. Paste manual (Ctrl+V).");
    }
  };

  return (
    <div className="flex gap-2">
      <Input className="flex-1" value={value} onChange={onChange} {...props} />
      {trailing}
      <Button
        variant="ghost"
        size="icon"
        onClick={paste}
        aria-label="Paste dari clipboard"
      >
        {pasted ? (
          <Check className="h-4 w-4 text-emerald-400" />
        ) : (
          <ClipboardPaste className="h-4 w-4" />
        )}
      </Button>
    </div>
  );
}

export function SettingsView({
  initial,
  onSaved,
  onBack,
}: {
  initial: Settings | null;
  onSaved: (s: Settings) => void;
  onBack?: () => void;
}) {
  const [s, setS] = useState<Settings>(initial ?? defaultSettings);
  const [showSecret, setShowSecret] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [secretStored, setSecretStored] = useState(() => false);
  const storedSecretRef = useRef("");

  // Sinkron: kalau parent settings baru (mis. setelah load) dan form masih
  // bernilai default (belum diedit user), ikuti parent agar tidak menimpa
  // data tersimpan dengan blank.
  useEffect(() => {
    if (initial) {
      setS((prev) => ({ ...prev, ...initial }));
      setSecretStored((initial.secretAccessKey ?? "").trim().length > 0);
      storedSecretRef.current = initial.secretAccessKey ?? "";
    }
  }, [initial]);

  const importJson = async () => {
    const file = await open({
      multiple: false,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!file || typeof file !== "string") return;
    setImporting(true);
    try {
      const { readTextFile } = await import("@tauri-apps/plugin-fs");
      const text = await readTextFile(file);
      const data = JSON.parse(text);
      const convRaw = String(data.autoConvert ?? data.auto_convert ?? "off");
      const conv = CONVERT_OPTIONS.some((o) => o.value === convRaw)
        ? (convRaw as ConvertFormat)
        : "off";
      const scaleRaw = Number(data.autoScale ?? data.auto_scale ?? 1);
      const dateRaw = String(
        data.autoDateMode ?? data.auto_date_mode ?? ""
      ).toLowerCase();
      // Migrasi legacy: bool auto_date_path -> mode "day"
      const dateMode = DATE_MODE_OPTIONS.some((o) => o.value === dateRaw)
        ? (dateRaw as Settings["autoDateMode"])
        : data.autoDatePath === true || data.auto_date_path === true
          ? "day"
          : "off";
      const next: Settings = {
        accountId: String(data.accountId ?? data.account_id ?? ""),
        accessKeyId: String(data.accessKeyId ?? data.access_key_id ?? ""),
        secretAccessKey: String(
          data.secretAccessKey ?? data.secret_access_key ?? ""
        ),
        bucket: String(data.bucket ?? ""),
        endpoint: String(data.endpoint ?? ""),
        region: String(data.region ?? "auto") || "auto",
        publicBaseUrl: String(data.publicBaseUrl ?? data.public_base_url ?? ""),
        urlFormat: String(data.urlFormat ?? data.url_format ?? DEFAULT_URL_TEMPLATE) || DEFAULT_URL_TEMPLATE,
        autoConvert: conv,
        autoScale: Number.isFinite(scaleRaw) && scaleRaw > 0 ? scaleRaw : 1,
        autoDateMode: dateMode,
      };
      // Auto-save + langsung terhubung: tujuan import = setup cepat,
      // tidak perlu klik Save manual.
      await api.saveSettings(next);
      setS(next);
      setSecretStored(next.secretAccessKey.trim().length > 0);
      storedSecretRef.current = next.secretAccessKey;
      toast("success", "Konfigurasi diimpor dan tersimpan. Menghubungkan...");
      onSaved(next);
    } catch (e) {
      toast("error", `Import gagal: ${String(e)}`);
    } finally {
      setImporting(false);
    }
  };

  const exportJson = async () => {
    const file = await saveFileDialog({
      filters: [{ name: "JSON", extensions: ["json"] }],
      defaultPath: "ciora-r2-settings.json",
    });
    if (!file) return;
    setExporting(true);
    try {
      // Export lengkap TERMASUK secret: tujuan export/import adalah
      // setup cepat di mesin lain tanpa membuat token baru.
      const eff = effective();
      const { writeFile } = await import("@tauri-apps/plugin-fs");
      await writeFile(
        file,
        new TextEncoder().encode(JSON.stringify(eff, null, 2))
      );
      toast(
        "success",
        eff.secretAccessKey
          ? "Konfigurasi diekspor lengkap (termasuk Secret Access Key). Jaga file ini."
          : "Konfigurasi diekspor (secret kosong di mesin ini)."
      );
    } catch (e) {
      toast("error", `Export gagal: ${String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const set = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setS({ ...s, [k]: e.target.value });

  // Resolve secret efektif: field diisi > secret tersimpan (field kosong, biarkan kosong)
  const effective = (): Settings => ({
    ...s,
    secretAccessKey:
      s.secretAccessKey.trim().length > 0
        ? s.secretAccessKey
        : storedSecretRef.current,
  });

  const test = async () => {
    setTesting(true);
    setStatus(null);
    try {
      await api.testConnection(effective());
      setStatus({ ok: true, msg: "Connected" });
      toast("success", "Koneksi R2 berhasil.");
    } catch (e) {
      setStatus({ ok: false, msg: String(e) });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const eff = effective();
      await api.saveSettings(eff);
      setStatus({ ok: true, msg: "Tersimpan." });
      toast("success", "Pengaturan tersimpan.");
      onSaved(eff);
    } catch (e) {
      setStatus({ ok: false, msg: String(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center px-6">
      <div className="mx-auto flex w-full max-w-md flex-col gap-4 py-10">
      <div className="flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#18181b]">
          <img src={logoUrl} alt="Ciora R2 Manager" className="h-7 w-7 object-contain" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold text-zinc-100">Ciora R2 Manager</h1>
          <p className="text-xs text-zinc-500">Kelola file di Cloudflare R2</p>
        </div>
        {onBack && (
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Kembali
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-xl bg-[#18181b] p-5">
        <div className="grid gap-1.5">
          <Label>Account ID (opsional, auto-endpoint)</Label>
          <PasteInput value={s.accountId} onChange={set("accountId")} placeholder="cdce..." />
        </div>
        <div className="grid gap-1.5">
          <Label>Access Key ID</Label>
          <PasteInput value={s.accessKeyId} onChange={set("accessKeyId")} placeholder="Access Key ID" />
        </div>
        <div className="grid gap-1.5">
          <div className="flex items-center gap-1.5">
            <Label>Secret Access Key</Label>
            {secretStored && s.secretAccessKey.trim().length === 0 && (
              <span className="text-[10px] font-medium text-emerald-400">
                (tersimpan di OS, biarkan kosong untuk pakai yang lama)
              </span>
            )}
          </div>
          <PasteInput
            type={showSecret ? "text" : "password"}
            value={s.secretAccessKey}
            onChange={set("secretAccessKey")}
            placeholder="Secret Access Key"
            trailing={
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setShowSecret(!showSecret)}
                aria-label="Tampilkan/sembunyikan secret"
              >
                {showSecret ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </Button>
            }
          />
        </div>
        <div className="grid gap-1.5">
          <Label>Bucket</Label>
          <PasteInput value={s.bucket} onChange={set("bucket")} placeholder="nama-bucket" />
        </div>
        <div className="grid gap-1.5">
          <Label>S3 Endpoint (kosong = dari Account ID)</Label>
          <PasteInput value={s.endpoint} onChange={set("endpoint")} placeholder="https://<account>.r2.cloudflarestorage.com" />
        </div>
        <div className="grid gap-1.5">
          <Label>Public Base URL (opsional)</Label>
          <PasteInput value={s.publicBaseUrl} onChange={set("publicBaseUrl")} placeholder="https://bucket.example.com" />
        </div>
        <div className="grid gap-1.5">
          <Label>URL Format (custom template)</Label>
          <PasteInput
            value={s.urlFormat}
            onChange={set("urlFormat")}
            placeholder={DEFAULT_URL_TEMPLATE}
          />
          <p className="text-[10px] leading-relaxed text-zinc-500">
            Variabel: {"{base}"} Public Base URL, {"{key}"} key asli, {"{urlkey}"} key ter-encode, {"{name}"} nama file, {"{ext}"} ekstensi.
            Default {DEFAULT_URL_TEMPLATE}.
          </p>
          {s.publicBaseUrl && (
            <p className="break-all font-mono text-[10px] text-emerald-400/80">
              Contoh: {formatUrl(s.urlFormat || DEFAULT_URL_TEMPLATE, s.publicBaseUrl, "folder/gambar saya.png")}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-3 rounded-xl bg-[#18181b] p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
            <ImageIcon className="h-3.5 w-3.5" />
            Auto Convert (saat upload)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CONVERT_OPTIONS.map((o) => (
              <button
                key={o.value}
                onClick={() => setS({ ...s, autoConvert: o.value as ConvertFormat })}
                className={
                  "h-7 rounded-full px-3 text-xs font-medium transition-colors " +
                  (s.autoConvert === o.value
                    ? "bg-white text-black"
                    : "bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-200")
                }
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
            <Maximize2 className="h-3.5 w-3.5" />
            Auto Scale
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SCALE_OPTIONS.map((o) => (
              <button
                key={o.value}
                onClick={() => setS({ ...s, autoScale: o.value })}
                className={
                  "h-7 rounded-full px-3 text-xs font-medium transition-colors " +
                  (s.autoScale === o.value
                    ? "bg-white text-black"
                    : "bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-200")
                }
              >
                {o.label}
              </button>
            ))}
          </div>
          {s.autoConvert !== "off" || s.autoScale !== 1 ? (
            <p className="text-[10px] text-zinc-500">
              Upload image otomatis {s.autoConvert !== "off" ? `diconvert ke ${s.autoConvert.toUpperCase()} ` : ""}
              {s.autoScale !== 1 ? `dan di-scale ${s.autoScale}x` : ""}. Ekstensi file di R2 menyesuaikan hasil.
            </p>
          ) : null}
        </div>

        {/* Auto Date Folder */}
        <div className="flex flex-col gap-3 rounded-xl bg-[#18181b] p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
            <CalendarDays className="h-3.5 w-3.5" />
            Auto Date Folder (saat upload)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DATE_MODE_OPTIONS.map((o) => (
              <button
                key={o.value}
                onClick={() => setS({ ...s, autoDateMode: o.value })}
                className={
                  "h-7 rounded-full px-3 text-xs font-medium transition-colors " +
                  (s.autoDateMode === o.value
                    ? "bg-white text-black"
                    : "bg-[#27272a] text-zinc-400 hover:bg-[#3f3f46] hover:text-zinc-200")
                }
              >
                {o.label}
              </button>
            ))}
          </div>
          <p className="text-[10px] text-zinc-500">
            {s.autoDateMode === "off"
              ? "Upload masuk langsung ke folder aktif."
              : `Upload baru otomatis masuk ke subfolder tanggal: ${DATE_MODE_OPTIONS.find((o) => o.value === s.autoDateMode)?.hint} (di bawah folder aktif). Tanggal dari jam lokal PC.`}
          </p>
        </div>

        {status && (
          <div className="flex items-center gap-2 text-xs">
            {status.ok ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-red-400" />
            )}
            <span className={status.ok ? "text-emerald-400" : "text-red-400"}>
              {status.msg}
            </span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={importJson} disabled={importing}>
            {importing ? <Spinner /> : <Upload className="h-4 w-4" />}
            Import
          </Button>
          <Button variant="ghost" onClick={exportJson} disabled={exporting}>
            {exporting ? <Spinner /> : <Download className="h-4 w-4" />}
            Export
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={test} disabled={testing} className="flex-1">
            {testing ? <Spinner /> : null}
            Test Connection
          </Button>
          <Button onClick={save} disabled={saving} className="flex-1">
            {saving ? <Spinner /> : null}
            Save Settings
          </Button>
        </div>
        <p className="text-[10px] text-zinc-500">
          Secret disimpan di OS credential store, tidak pernah di file atau repo.
        </p>
      </div>
      </div>
    </div>
  );
}
