// Guards for URLs that appear inside external note files
// (.mht / .html / .one / .onepkg content) and are fetched as resources
// (images, attachments). Rules, kept deliberately terse — the public
// advisories describe the background:
//
// - isGraphResourceUrl: credentials are only ever sent to the exact
//   Microsoft Graph host.
// - assertPublicHttpUrl: plain resource fetches only target public
//   http(s) hosts (no loopback / link-local / private addresses).

const GRAPH_HOST = "graph.microsoft.com";

/** True only for https URLs whose host is exactly graph.microsoft.com. */
export function isGraphResourceUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.toLowerCase() === GRAPH_HOST;
  } catch {
    return false;
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "instance-data",
]);

function isBlockedHostname(host: string): boolean {
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  return host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local") || host.endsWith(".corp");
}

/** IPv4 literal in a private/reserved/loopback/link-local range? */
function isBlockedIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a > 255 || Number(m[3]) > 255 || Number(m[4]) > 255) return false;
  return (
    a === 0 || // 0.0.0.0/8 "this host"
    a === 10 || // private
    a === 127 || // loopback
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 168) || // private
    (a === 169 && b === 254) || // link-local (cloud metadata)
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 192 && b === 0) || // IETF protocol assignments
    (a === 198 && (b === 18 || b === 19)) || // benchmark
    a >= 224 // multicast / reserved
  );
}

/** IPv6 literal (bracketed or not) in a loopback/private/link-local range? */
function isBlockedIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "::" || h === "::1") return true; // unspecified / loopback
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique local fc00::/7
  if (h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb")) return true; // link-local fe80::/10
  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(h);
  if (mapped) return isBlockedIpv4(mapped[1]);
  return false;
}

/**
 * Throws unless `url` is an http(s) URL pointing at a public host.
 * DNS names are checked lexically only (no resolution); literal IPs are
 * checked against the private/loopback/link-local ranges above.
 */
export function assertPublicHttpUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`invalid resource URL: ${url}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`unsupported protocol in resource URL: ${url}`);
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (isBlockedHostname(host) || isBlockedIpv4(host) || isBlockedIpv6(host)) {
    throw new Error(`refusing to fetch non-public resource URL (${host})`);
  }
}
