/**
 * Shared frontend formatting & error helpers to avoid duplication across ERP views.
 */

import i18n from '../i18n';

/**
 * Plant time zone (PLANT_TIMEZONE of the server, read from /api/v1/version at start). Times are
 * shown in it and not in the zone of the browser: someone looking from another country sees the
 * same times as the shift logs of the plant.
 */
let displayTimeZone = 'UTC';

export function setDisplayTimeZone(timeZone: string | null | undefined): void {
  try {
    if (timeZone && Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone) {
      displayTimeZone = timeZone;
    }
  } catch {
    // Unknown to this browser: keep UTC rather than a wrong zone.
    displayTimeZone = 'UTC';
  }
}

export function getDisplayTimeZone(): string {
  return displayTimeZone;
}

function plantParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: displayTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/**
 * Date and time in the plant time zone, with the zone: "17/12/2026 10:10:00 CET" in Italian,
 * "2026-12-17 10:10:00 CET" in English. Stored values stay UTC.
 */
export function formatPlantTimestamp(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  const p = plantParts(date);
  const day = i18n.language?.startsWith('it') ? `${p.day}/${p.month}/${p.year}` : `${p.year}-${p.month}-${p.day}`;
  return `${day} ${p.hour}:${p.minute}:${p.second} ${p.timeZoneName}`;
}

/** Time of day in the plant time zone, with the zone: "10:10:00 CET". */
export function formatPlantTime(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  const p = plantParts(date);
  return `${p.hour}:${p.minute}:${p.second} ${p.timeZoneName}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}
