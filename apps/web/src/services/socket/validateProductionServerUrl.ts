const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);
const LOCAL_HOST_SUFFIXES = [".localhost", ".local", ".test", ".internal", ".lan", ".home", ".intranet", ".corp", ".example", ".invalid", ".example.com", ".example.net", ".example.org", ".onion", ".arpa"];

function isNonPublicIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return false;
  const [first, second, third] = octets;
  return first === 0 || first === 10 || first === 127
    || (first === 100 && second !== undefined && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second !== undefined && second >= 16 && second <= 31)
    || (first === 192 && (
      (second === 0 && (third === 0 || third === 2))
      || second === 168
      || (second === 88 && third === 99)
    ))
    || (first === 198 && (
      second === 18 || second === 19 || (second === 51 && third === 100)
    ))
    || (first === 203 && second === 0 && third === 113)
    || (first !== undefined && first >= 224);
}

function isNonPublicIpv6(hostname: string): boolean {
  const ipv6 = hostname.replace(/^\[|\]$/g, "");
  return ipv6 === "::"
    || ipv6 === "::1"
    || ipv6.startsWith("::ffff:")
    || ipv6.startsWith("fc")
    || ipv6.startsWith("fd")
    || ipv6.startsWith("ff")
    || ipv6.startsWith("2001:db8:")
    || ipv6.startsWith("fec")
    || /^fe[89ab]/.test(ipv6);
}

export function validateProductionServerUrl(value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error("Production frontend build requires VITE_SERVER_URL to be set to the public HTTPS backend origin.");
  }
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error("VITE_SERVER_URL must be a valid absolute HTTPS URL for production builds."); }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const isReservedExampleDomain = hostname === "example.com"
    || hostname === "example.net"
    || hostname === "example.org";
  const isLocalHostname = hostname === "localhost"
    || isReservedExampleDomain
    || LOCAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
  const isInternalHostname = !hostname.includes(".") && !hostname.includes(":");
  if (
    url.protocol !== "https:" || url.username.length > 0 || url.password.length > 0
    || url.pathname !== "/" || url.search.length > 0 || url.hash.length > 0
    || LOOPBACK_HOSTS.has(hostname) || isLocalHostname || isInternalHostname
    || isNonPublicIpv4(hostname) || isNonPublicIpv6(hostname)
  ) {
    throw new Error("VITE_SERVER_URL must be a public HTTPS origin only (no localhost, private/internal address, credentials, path, query or fragment).");
  }
  return url.origin;
}
