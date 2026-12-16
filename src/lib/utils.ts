import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function humanSize(n: number): string {
  let v = Number(n) || 0;
  for (const unit of ["B", "KB", "MB", "GB", "TB"]) {
    if (v < 1024 || unit === "TB") {
      return unit === "B" ? `${Math.round(v)} B` : `${v.toFixed(1)} ${unit}`;
    }
    v /= 1024;
  }
  return `${v.toFixed(1)} TB`;
}

export function fmtEpoch(sec?: string | null): string {
  if (!sec) return "-";
  const d = new Date(Number(sec) * 1000);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function baseName(key: string): string {
  const p = key.replace(/\/+$/, "");
  return p.split("/").pop() || p;
}

export function parentPrefix(key: string): string {
  const p = key.replace(/\/+$/, "");
  const i = p.lastIndexOf("/");
  return i === -1 ? "" : p.slice(0, i + 1);
}

export function publicUrl(base: string, key: string): string {
  if (!base) return "";
  const enc = key.split("/").map(encodeURIComponent).join("/");
  return base.replace(/\/+$/, "") + "/" + enc;
}
