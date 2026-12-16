import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileText,
  FileVideo,
  Folder,
  Image,
} from "lucide-react";
import { cn } from "@/lib/utils";

const KINDS: { icon: typeof File; exts: string[] }[] = [
  {
    icon: Image,
    exts: [".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".svg", ".ico"],
  },
  { icon: FileVideo, exts: [".mp4", ".mov", ".mkv", ".avi", ".webm"] },
  { icon: FileAudio, exts: [".mp3", ".wav", ".flac", ".ogg", ".m4a"] },
  { icon: FileArchive, exts: [".zip", ".rar", ".7z", ".tar", ".gz"] },
  {
    icon: FileText,
    exts: [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".md", ".csv"],
  },
  { icon: FileCode, exts: [".py", ".js", ".ts", ".json", ".html", ".css", ".xml", ".yml", ".yaml"] },
];

export function IconFor({ name, folder }: { name: string; folder?: boolean }) {
  if (folder) return <Folder className="h-4 w-4 shrink-0 text-zinc-400" />;
  const lower = name.toLowerCase();
  const kind = KINDS.find((k) => k.exts.some((e) => lower.endsWith(e)));
  const Icon = kind?.icon ?? File;
  return <Icon className="h-4 w-4 shrink-0 text-zinc-400" />;
}

export function KindIcon({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  const lower = name.toLowerCase();
  const kind = KINDS.find((k) => k.exts.some((e) => lower.endsWith(e)));
  const Icon = kind?.icon ?? File;
  return <Icon className={cn("h-4 w-4 shrink-0", className ?? "text-zinc-400")} />;
}
