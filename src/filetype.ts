// Real file-extension detection for downloaded OneNote resources.
//
// Graph frequently serves resources as `application/octet-stream`, so the
// Content-Type header cannot be trusted for images: unambiguous magic bytes
// win, then the content-type map, then the URL path extension, then `.bin`.

import path from "node:path";

const CONTENT_TYPE_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
  "image/tiff": ".tiff",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/json": ".json",
  "text/json": ".json",
};

const IMAGE_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tiff", ".ico", ".svg",
]);

export function isImageExtension(ext: string): boolean {
  return IMAGE_EXTENSIONS.has(ext.toLowerCase());
}

/** Extension of the URL path (".pdf"), or null when there is none. */
export function extFromUrl(url: string): string | null {
  try {
    const ext = path.extname(new URL(url).pathname);
    return /^\.[a-z0-9]{1,5}$/i.test(ext) ? ext.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Best-guess real extension for a downloaded resource, based on magic bytes
 * first, then the declared content type, then the URL.
 */
export function detectExtension(
  data: Buffer,
  contentType: string | null,
  url: string,
): string {
  const head = data.subarray(0, 16);
  const sig = (bytes: number[]) => bytes.every((b, i) => head[i] === b);
  const ascii = (s: string) => head.toString("latin1", 0, s.length) === s;
  const base = contentType?.split(";")[0].trim().toLowerCase() ?? null;

  if (sig([0x89, 0x50, 0x4e, 0x47])) return ".png";
  if (sig([0xff, 0xd8, 0xff])) return ".jpg";
  if (ascii("GIF87a") || ascii("GIF89a")) return ".gif";
  if (ascii("RIFF") && data.toString("latin1", 8, 12) === "WEBP") return ".webp";
  if (sig([0x42, 0x4d])) return ".bmp";
  if (sig([0x49, 0x49, 0x2a, 0x00]) || sig([0x4d, 0x4d, 0x00, 0x2a])) return ".tiff";
  if (sig([0x00, 0x00, 0x01, 0x00])) return ".ico";
  if (ascii("%PDF")) return ".pdf";
  // SVG is text — only trust it when the head clearly is markup.
  const textHead = data
    .subarray(0, 256)
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (textHead.startsWith("<") && /<svg[\s>]/i.test(textHead)) return ".svg";
  // JSON has no magic bytes — recognize parseable text starting with { or [.
  if (
    data.length < 1_000_000 &&
    (textHead.startsWith("{") || textHead.startsWith("["))
  ) {
    try {
      JSON.parse(data.toString("utf8"));
      return ".json";
    } catch {
      // not JSON
    }
  }
  // ZIP container: office documents are ZIPs, so prefer a specific
  // content-type over the generic ".zip".
  if (sig([0x50, 0x4b, 0x03, 0x04]) || sig([0x50, 0x4b, 0x05, 0x06])) {
    return (base && CONTENT_TYPE_EXT[base]) || ".zip";
  }
  if (base && CONTENT_TYPE_EXT[base]) return CONTENT_TYPE_EXT[base];
  return extFromUrl(url) ?? ".bin";
}
