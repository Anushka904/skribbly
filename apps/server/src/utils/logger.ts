export type LogLevel = "info" | "warn" | "error";

/**
 * JSON-line logger. Callers must pass an explicit allowlist of safe fields;
 * never pass raw payloads, session tokens, private words, or request headers.
 */
export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, string | number | boolean | null> = {},
): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: "skribbly-server",
    event,
    ...fields,
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}
