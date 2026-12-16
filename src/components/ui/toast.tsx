import * as React from "react";
import { cn } from "@/lib/utils";
import { CheckCircle2, XCircle, X } from "lucide-react";

type ToastKind = "success" | "error";
type Toast = { id: number; kind: ToastKind; msg: string };

let pushToast: ((kind: ToastKind, msg: string) => void) | null = null;

export function toast(kind: ToastKind, msg: string) {
  pushToast?.(kind, msg);
}

export function ToastHost() {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const idRef = React.useRef(0);

  React.useEffect(() => {
    pushToast = (kind, msg) => {
      const id = ++idRef.current;
      setToasts((t) => [...t.slice(-3), { id, kind, msg }]);
      setTimeout(() => {
        setToasts((t) => t.filter((x) => x.id !== id));
      }, 4000);
    };
    return () => {
      pushToast = null;
    };
  }, []);

  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            "pointer-events-auto flex max-w-sm items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs shadow-2xl",
            t.kind === "success"
              ? "border-zinc-800 bg-[#18181b] text-zinc-200"
              : "border-red-900 bg-[#1c1215] text-red-300"
          )}
        >
          {t.kind === "success" ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
          )}
          <span className="flex-1 break-words">{t.msg}</span>
          <button
            onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}
            className="shrink-0 text-zinc-500 hover:text-zinc-300"
            aria-label="Tutup notifikasi"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>
  );
}
