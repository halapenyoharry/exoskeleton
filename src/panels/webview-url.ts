const EXPLICIT_SCHEME_WITH_AUTHORITY = /^([a-zA-Z][a-zA-Z\d+.-]*):\/\//;
const SCHEME_WITHOUT_AUTHORITY = /^([a-zA-Z][a-zA-Z\d+.-]*):(.*)/;
const PORT_PREFIX = /^\d+(?:[/?#]|$)/;

function isPrivateOrLocalIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 127 || a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  // Carrier-grade NAT range (RFC 6598), used by Tailscale addresses.
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function extractBareHost(value: string): string {
  const authority = value.split(/[/?#]/, 1)[0];
  if (authority.startsWith("[")) {
    const endBracket = authority.indexOf("]");
    return endBracket === -1 ? authority : authority.slice(0, endBracket + 1);
  }
  const colon = authority.indexOf(":");
  return colon === -1 ? authority : authority.slice(0, colon);
}

function isLikelyLocalHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".localhost")) return true;
  if (lower.endsWith(".local")) return true;
  if (lower === "[::1]") return true;
  return isPrivateOrLocalIpv4(lower);
}

/**
 * Normalize user input from the webview URL bar into an http(s) URL string.
 *
 * - Preserves explicit http:// and https:// URLs (including LAN addresses).
 * - Rejects empty input, whitespace, protocol-relative URLs, and non-http(s) schemes.
 * - When the scheme is missing, defaults to http:// for localhost, .local, and
 *   private/Tailscale IP addresses, and https:// for everything else.
 */
export function normalizeWebviewUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed) || trimmed.startsWith("//")) {
    return null;
  }

  let candidate: string;
  const authorityMatch = EXPLICIT_SCHEME_WITH_AUTHORITY.exec(trimmed);
  if (authorityMatch) {
    const scheme = authorityMatch[1].toLowerCase();
    if (scheme !== "http" && scheme !== "https") {
      return null;
    }
    candidate = trimmed;
  } else {
    const colonMatch = SCHEME_WITHOUT_AUTHORITY.exec(trimmed);
    if (colonMatch && !PORT_PREFIX.test(colonMatch[2])) {
      return null;
    }
    const host = extractBareHost(trimmed);
    const scheme = isLikelyLocalHost(host) ? "http://" : "https://";
    candidate = `${scheme}${trimmed}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.hostname.length === 0) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}
