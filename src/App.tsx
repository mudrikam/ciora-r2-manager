import { useEffect, useState } from "react";
import { SettingsView } from "@/components/SettingsView";
import { FileBrowser } from "@/components/FileBrowser";
import { PropertiesPanel } from "@/components/PropertiesPanel";
import { api } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { AppWindow, X } from "lucide-react";

type View = "loading" | "settings" | "browser";
type Target =
  | { type: "file"; key: string }
  | { type: "folder"; key: string };

export default function App() {
  const [view, setView] = useState<View>("loading");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const pushError = (msg: string) => {
    setErrors((e) => [...e.slice(-2), msg]);
    setTimeout(() => setErrors((e) => e.filter((x) => x !== msg)), 6000);
  };

  useEffect(() => {
    (async () => {
      try {
        const s = await api.loadSettings();
        setSettings(s);
        if (s.accessKeyId && s.secretAccessKey && s.bucket) {
          try {
            await api.testConnection(s);
            setView("browser");
          } catch {
            setView("browser"); // banner via onError saat listDir
          }
        } else {
          setView("settings");
        }
      } catch (e) {
        pushError(String(e));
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
          onSaved={(s) => {
            setSettings(s);
            setView("browser");
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      {errors.length > 0 && (
        <div className="absolute left-4 right-4 top-2 z-50 flex flex-col gap-1">
          {errors.map((e, i) => (
            <div
              key={i}
              className="flex items-center gap-2 rounded-xl border border-red-900 bg-red-950 px-3 py-2 text-xs text-red-300"
            >
              <span className="flex-1 break-all">{e}</span>
              <button onClick={() => setErrors((x) => x.filter((_, j) => j !== i))}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <FileBrowser
            settings={settings}
            onOpenSettings={() => setView("settings")}
            onError={pushError}
            onSelect={setTarget}
          />
        </div>
        <div className="w-72 shrink-0 border-l border-zinc-800">
          <PropertiesPanel settings={settings} target={target} onError={pushError} />
        </div>
      </div>
    </div>
  );
}
