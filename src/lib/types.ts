import { DEFAULT_URL_TEMPLATE } from "./utils";

export type ConvertFormat = "off" | "webp" | "jpeg" | "png" | "avif";

export type Settings = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  endpoint: string;
  region: string;
  publicBaseUrl: string;
  autoConvert: ConvertFormat;
  autoScale: number;
  urlFormat: string;
};

export const defaultSettings: Settings = {
  accountId: "",
  accessKeyId: "",
  secretAccessKey: "",
  bucket: "",
  endpoint: "",
  region: "auto",
  publicBaseUrl: "",
  autoConvert: "off",
  autoScale: 1,
  urlFormat: DEFAULT_URL_TEMPLATE,
};

export const URL_FORMAT_VARIABLES: { token: string; desc: string }[] = [
  { token: "{base}", desc: "Public Base URL tanpa trailing slash" },
  { token: "{key}", desc: "Key objek apa adanya" },
  { token: "{urlkey}", desc: "Key ter-URL-encode (slash tetap)" },
  { token: "{name}", desc: "Nama file saja" },
  { token: "{ext}", desc: "Ekstensi tanpa titik" },
];

export const SCALE_OPTIONS = [
  { value: 0.25, label: "0.25x" },
  { value: 0.5, label: "0.5x" },
  { value: 0.75, label: "0.75x" },
  { value: 1, label: "1x (off)" },
  { value: 1.5, label: "1.5x" },
  { value: 2, label: "2x" },
  { value: 3, label: "3x" },
  { value: 4, label: "4x" },
];

export const CONVERT_OPTIONS: { value: ConvertFormat; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "webp", label: "WebP" },
  { value: "jpeg", label: "JPEG" },
  { value: "png", label: "PNG" },
  { value: "avif", label: "AVIF" },
];
