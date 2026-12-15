const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;

  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return false;

  const [first, second] = octets;
  return first === 10
    || (first === 172 && second !== undefined && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

/**
 * Resolve a loopback development server URL to the host serving the page when
 * the page is opened from another device on a private LAN.
 *
 * A phone opening http://192.168.x.x:5173 must not try connecting to its own
 * localhost:3001. Explicit non-loopback server URLs remain untouched.
 */
export function resolveSocketServerUrl(
  configuredUrl: string | undefined,
  pageHostname: string,
  pageOrigin = "http://" + pageHostname,
): string {
  const serverUrl = new URL(configuredUrl?.trim() || "http://localhost:3001", pageOrigin);
  const hostname = pageHostname.toLowerCase();
  const isLanPage = isPrivateIpv4(hostname) || hostname.endsWith(".local");

  if (isLanPage && LOOPBACK_HOSTS.has(serverUrl.hostname.toLowerCase())) {
    serverUrl.hostname = pageHostname;
  }

  return serverUrl.toString().replace(/\/$/, "");
}
