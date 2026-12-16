import * as React from "react";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui";
import { X } from "lucide-react";

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative z-10 w-full max-w-sm rounded-2xl border border-zinc-800 bg-[#18181b] shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 pt-4">
          <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-500 hover:bg-[#27272a] hover:text-zinc-200"
            aria-label="Tutup"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex flex-col gap-3 px-5 pt-3 pb-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-5 pb-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function DialogButton({
  children,
  busy,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return (
    <button
      className={cn(
        "inline-flex h-8 min-w-[96px] items-center justify-center gap-2 rounded-full px-4 text-sm font-medium transition-colors disabled:opacity-50",
        className
      )}
      {...props}
    >
      {busy ? <Spinner className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  );
}
