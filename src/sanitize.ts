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
 * Strips everything unsafe in a single path component: separators, control
 * chars, and leading/trailing dots. Unlike sanitizeFilename it keeps the name
 * verbatim otherwise and returns "" for empty input — for names derived from
 * external files, where the result is joined into an output path.
 */
export function sanitizePathComponent(name: string): string {
  return name.replace(ILLEGAL, "").replace(/^\.+|\.+$/g, "").trim();
}

/**
 * Short form of a name for collision suffixes: sanitized and truncated to
 * `max` characters (e.g. "Meeting notes-2" with max 12 → "Meeting not").
 */
export function abbreviateName(name: string, max = 20): string {
  const cleaned = sanitizeFilename(name);
  const cut = cleaned.length > max ? cleaned.slice(0, max).trim() : cleaned;
  return cut || "note";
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
