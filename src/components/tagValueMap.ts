/**
 * Text form of a tag binding value map, as edited in the connection drawer:
 * `0=IDLE, 1=RUNNING, 2..9=FAULT` (pairs separated by commas or new lines).
 */

/** Binding targets that are envelope fields filled through a value map, not metrics. */
export const VALUE_MAP_TARGETS = ['state', 'error_code'] as const;

export function takesValueMap(targetMetric: string): boolean {
  return (VALUE_MAP_TARGETS as readonly string[]).includes(targetMetric.trim());
}

export function formatValueMap(map: Record<string, string> | undefined): string {
  return map
    ? Object.entries(map)
        .map(([key, value]) => `${key}=${value}`)
        .join(', ')
    : '';
}

/**
 * Parses the text form; pairs without `=` or with an empty key are skipped, the last pair
 * for a key wins. Returns undefined for an empty map (the server then applies its default).
 */
export function parseValueMap(text: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const pair of text.split(/[,\n]/)) {
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    const key = pair.slice(0, at).trim();
    if (!key) continue;
    out[key] = pair.slice(at + 1).trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
