import { useState } from "react";
import { Button, Input, Label } from "@/components/ui";
import { api } from "@/lib/api";
import { defaultSettings, type Settings } from "@/lib/types";
import { Check, Eye, EyeOff, Loader2, Trash2, XCircle } from "lucide-react";

type Status = { ok: boolean; msg: string } | null;

export function SettingsView({
  onSaved,
}: {
  onSaved: (s: Settings) => void;
}) {
  const [s, setS] = useState<Settings>(defaultSettings);
  const [showSecret, setShowSecret] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  const set = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setS({ ...s, [k]: e.target.value });

  const test = async () => {
    setTesting(true);
    setStatus(null);
    try {
      await api.testConnection(s);
      setStatus({ ok: true, msg: "Connected" });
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
      await api.saveSettings(s);
      setStatus({ ok: true, msg: "Tersimpan." });
      onSaved(s);
    } catch (e) {
      setStatus({ ok: false, msg: String(e) });
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    await api.clearSettings();
    setS(defaultSettings);
    setStatus(null);
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 px-6 py-10">
      <div className="flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white">
          <svg viewBox="0 0 24 24" className="h-5 w-5 text-black" fill="currentColor">
            <path d="M4 7h6l2 2h8v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7z" opacity=".5" />
            <path d="M12 2 2 7l10 5 10-5-10-5zM4 9v4l8 4 8-4V9l-8 4-8-4z" />
          </svg>
        </div>
        <div>
          <h1 className="text-lg font-semibold text-zinc-100">Ciora R2 Manager</h1>
          <p className="text-xs text-zinc-500">Kelola file di Cloudflare R2</p>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-[#18181b] p-5">
        <div className="grid gap-1.5">
          <Label>Account ID (opsional, auto-endpoint)</Label>
          <Input value={s.accountId} onChange={set("accountId")} placeholder="cdce..." />
        </div>
        <div className="grid gap-1.5">
          <Label>Access Key ID</Label>
          <Input value={s.accessKeyId} onChange={set("accessKeyId")} placeholder="Access Key ID" />
        </div>
        <div className="grid gap-1.5">
          <Label>Secret Access Key</Label>
          <div className="flex gap-2">
            <Input
              type={showSecret ? "text" : "password"}
              value={s.secretAccessKey}
              onChange={set("secretAccessKey")}
              placeholder="Secret Access Key"
            />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setShowSecret(!showSecret)}
              aria-label="Tampilkan/sembunyikan secret"
            >
              {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label>Bucket</Label>
          <Input value={s.bucket} onChange={set("bucket")} placeholder="nama-bucket" />
        </div>
        <div className="grid gap-1.5">
          <Label>S3 Endpoint (kosong = dari Account ID)</Label>
          <Input value={s.endpoint} onChange={set("endpoint")} placeholder="https://<account>.r2.cloudflarestorage.com" />
        </div>
        <div className="grid gap-1.5">
          <Label>Public Base URL (opsional)</Label>
          <Input value={s.publicBaseUrl} onChange={set("publicBaseUrl")} placeholder="https://bucket.example.com" />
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
          <Button onClick={test} disabled={testing} className="flex-1">
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Test Connection
          </Button>
          <Button onClick={save} disabled={saving} className="flex-1">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Save Settings
          </Button>
          <Button variant="ghost" size="icon" onClick={clear} aria-label="Hapus kredensial">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
        <p className="text-[10px] text-zinc-500">
          Secret disimpan di OS credential store, tidak pernah di file atau repo.
        </p>
      </div>
    </div>
  );
}
