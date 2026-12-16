import { useEffect, useState } from "react";
import { SettingsView } from "@/components/SettingsView";
import { FileBrowser } from "@/components/FileBrowser";
import { PropertiesPanel } from "@/components/PropertiesPanel";
import { ToastHost, toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { setUiPref, uiPref } from "@/lib/utils";
import type { Settings } from "@/lib/types";
import { AppWindow } from "lucide-react";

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
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <FileBrowser
            settings={settings}
            onOpenSettings={() => setView("settings")}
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
