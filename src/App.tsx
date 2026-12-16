import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { SettingsView } from "@/components/SettingsView";
import { FileBrowser } from "@/components/FileBrowser";
import { PropertiesPanel } from "@/components/PropertiesPanel";
import { ToastHost, toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { setUiPref, uiPref } from "@/lib/utils";
import type { Settings } from "@/lib/types";
import { AppWindow, Settings as SettingsIcon } from "lucide-react";
import logoUrl from "@/assets/logo.png";
import { Button } from "@/components/ui";

type View = "loading" | "settings" | "browser";
type Target =
  | { type: "file"; key: string }
  | { type: "folder"; key: string };

export default function App() {
  const [view, setView] = useState<View>("loading");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  // Panel dinamis: min 320px, default 380px, max 45% lebar window (persist)
  const [panelWidth, setPanelWidth] = useState(() => {
    const saved = uiPref<number>("panelWidth");
    return saved && saved >= 320 ? saved : 380;
  });
  const [appVersion, setAppVersion] = useState("");

  useEffect(() => {
    setUiPref("panelWidth", panelWidth);
  }, [panelWidth]);

  useEffect(() => {
    const onResize = () => {
      setPanelWidth((w) => Math.min(w, Math.max(320, window.innerWidth * 0.45)));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion("0.1.0"));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const s = await api.loadSettings();
        setSettings(s);
        if (s.accessKeyId && s.bucket) {
          if (s.secretAccessKey) {
            try {
              await api.testConnection(s);
            } catch (e) {
              toast("error", `Koneksi otomatis gagal: ${String(e)}`);
            }
          } else {
            toast("error", "Secret kosong di credential store. Isi ulang di Settings.");
          }
          setView("browser");
        } else {
          setView("settings");
        }
      } catch (e) {
        toast("error", String(e));
        setView("settings");
      }
    })();
  }, []);

  if (view === "loading") {
    return (
      <div className="flex h-screen items-center justify-center">
        <AppWindow className="h-6 w-6 animate-pulse text-zinc-600" />
      </div>
    );
  }

  if (view === "settings" || !settings) {
    return (
      <div className="h-screen overflow-y-auto">
        <SettingsView
          initial={settings}
          onSaved={(s) => {
            setSettings(s);
            setTarget(null);
            setView("browser");
          }}
          onBack={
            settings && view === "settings"
              ? () => {
                  setTarget(null);
                  setView("browser");
                }
              : undefined
          }
        />
        <ToastHost />
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      {/* Header brand */}
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-zinc-800 px-4">
        <img src={logoUrl} alt="Logo" className="h-8 w-8 object-contain" />
        <div className="flex min-w-0 flex-col">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-zinc-100">
              Ciora R2 Manager
            </span>
            {appVersion && (
              <span className="rounded-full bg-[#27272a] px-2 py-0.5 text-[10px] font-medium text-zinc-500">
                v{appVersion}
              </span>
            )}
          </div>
          <span className="truncate text-[10px] text-zinc-500">
            Cloudflare R2 file manager - browse, upload, organize
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Connected
          </div>
          <Button variant="ghost" size="sm" onClick={() => setView("settings")}>
            <SettingsIcon className="h-3.5 w-3.5" />
            Settings
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <FileBrowser
            settings={settings}
            onSelect={setTarget}
          />
        </div>
        <div
          className="flex w-1 shrink-0 cursor-col-resize items-center justify-center hover:bg-zinc-800"
          onMouseDown={(e) => {
            e.preventDefault();
            const startX = e.clientX;
            const startW = panelWidth;
            const onMove = (ev: MouseEvent) => {
              setPanelWidth(
                Math.min(
                  Math.max(320, startW - (ev.clientX - startX)),
                  Math.max(320, window.innerWidth * 0.45)
                )
              );
            };
            const onUp = () => {
              window.removeEventListener("mousemove", onMove);
              window.removeEventListener("mouseup", onUp);
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
          }}
        >
          <div className="h-8 w-[2px] rounded-full bg-zinc-700" />
        </div>
        <div
          className="shrink-0 overflow-hidden border-l border-zinc-800"
          style={{ width: panelWidth }}
        >
          <PropertiesPanel
            settings={settings}
            target={target}
            onRename={(t) => {
              window.dispatchEvent(
                new CustomEvent("r2-panel-action", {
                  detail: { kind: "rename", target: t },
                })
              );
            }}
            onDelete={(t) => {
              window.dispatchEvent(
                new CustomEvent("r2-panel-action", {
                  detail: { kind: "delete", target: t },
                })
              );
            }}
          />
        </div>
      </div>
      <ToastHost />
    </div>
  );
}
