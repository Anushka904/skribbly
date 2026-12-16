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

export function validateProductionSocketServerUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname.length > 0
      && !url.username
      && !url.password
      && url.pathname === "/"
      && !url.search
      && !url.hash
      && !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
      && !isPrivateIpv4(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Resolve the Socket.IO endpoint consistently with the server's development
 * bind address. The server defaults to IPv4 127.0.0.1, so using the hostname
 * "localhost" can select ::1 on some Windows setups and miss that listener.
 * For LAN access, a loopback endpoint is rewritten to the page's LAN host.
 */
export function resolveSocketServerUrl(
  configuredUrl: string | undefined,
  pageHostname: string,
  pageOrigin = "http://" + pageHostname,
): string {
  const serverUrl = new URL(configuredUrl?.trim() || "http://127.0.0.1:3001", pageOrigin);
  const hostname = pageHostname.toLowerCase();
  const serverHostname = serverUrl.hostname.toLowerCase();
  const isLanPage = isPrivateIpv4(hostname) || hostname.endsWith(".local");

  if (isLanPage && LOOPBACK_HOSTS.has(serverHostname)) {
    serverUrl.hostname = pageHostname;
  } else if (LOOPBACK_HOSTS.has(hostname) && LOOPBACK_HOSTS.has(serverHostname)) {
    // Keep browser and backend on the same explicit IPv4 loopback address.
    serverUrl.hostname = "127.0.0.1";
  }

  return serverUrl.toString().replace(/\/$/, "");
}
