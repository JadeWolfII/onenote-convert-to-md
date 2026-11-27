// Filesystem-safe names for notebooks, sections and pages.

const ILLEGAL = /[\\/:*?"<>|\x00-\x1f]/g;

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(ILLEGAL, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim();
  return cleaned || "Untitled";
}

/**
 * Returns `base` if unused, otherwise `base-2`, `base-3`, ... and records
 * the returned name in `used`.
 */
export function uniqueName(used: Set<string>, base: string): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}
