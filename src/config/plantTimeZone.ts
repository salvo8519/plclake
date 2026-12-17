/**
 * Time zone of the plant (PLANT_TIMEZONE, an IANA name such as Europe/Rome; UTC by default).
 *
 * Readings and windows are always stored as UTC instants. The plant time zone decides only how
 * they are shown and grouped for people: the console shows plant time, the daily BI views cut the
 * day at plant midnight, and alert e-mails give plant time. Plant time and not the time of the
 * browser: someone looking from another country must see the same times as the shift logs.
 * Changing it needs a restart: the daily views follow it from then on.
 */

export const DEFAULT_PLANT_TIME_ZONE = 'UTC';

/** True when the runtime knows the IANA time zone name. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    return Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
}

/**
 * PLANT_TIMEZONE, checked: empty means UTC; an unknown name stops the server instead of
 * silently showing and grouping times in another zone.
 */
export function resolvePlantTimeZone(raw: string | undefined = process.env.PLANT_TIMEZONE): string {
  const value = raw?.trim();
  if (!value) return DEFAULT_PLANT_TIME_ZONE;
  // Only the characters of IANA names: the value is also written into a SQL function.
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(value) || !isValidTimeZone(value)) {
    throw new Error(
      `PLANT_TIMEZONE "${value}" is not an IANA time zone name. Use a name such as Europe/Rome, Europe/Berlin or UTC.`
    );
  }
  return value;
}

/** Calendar day (YYYY-MM-DD) of an instant in the given time zone. */
export function plantDay(iso: string, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

/**
 * An instant in plant time with its zone, and the UTC time when the zone is not UTC, for texts
 * read outside the console (alert e-mails): "2026-12-17 10:10:00 CET (09:10:00 UTC)".
 */
export function formatPlantDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const local = `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} ${get('timeZoneName')}`;
  if (timeZone === 'UTC') return local;
  return `${local} (${date.toISOString().slice(11, 19)} UTC)`;
}

/** SQL function read by the daily BI views; recreated at every start with the current zone. */
export function plantTimeZoneFunctionSql(timeZone: string): string {
  return `CREATE OR REPLACE FUNCTION plclake_plant_time_zone() RETURNS TEXT
LANGUAGE SQL STABLE AS $$ SELECT '${timeZone.replace(/'/g, "''")}'::TEXT $$;`;
}
