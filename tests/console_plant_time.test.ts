import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../src/i18n';
import {
  formatPlantTime,
  formatPlantTimestamp,
  getDisplayTimeZone,
  setDisplayTimeZone,
} from '../src/utils/formatters';

// The console showed every time in UTC (09:10 for a stop at 10:10 in Italy), and a few screens in
// the time zone of the browser. It now shows plant time, in the format of the interface language.

afterEach(async () => {
  setDisplayTimeZone('UTC');
  await i18n.changeLanguage('en');
});

describe('Console times in plant time', () => {
  it('shows plant time with its zone, in the date format of the interface language', async () => {
    setDisplayTimeZone('Europe/Rome');
    await i18n.changeLanguage('en');
    expect(formatPlantTimestamp('2026-12-17T09:10:00.000Z')).toBe('2026-12-17 10:10:00 CET');
    expect(formatPlantTimestamp('2026-07-01T08:10:00.000Z')).toBe('2026-07-01 10:10:00 CEST');
    await i18n.changeLanguage('it');
    expect(formatPlantTimestamp('2026-12-17T09:10:00.000Z')).toBe('17/12/2026 10:10:00 CET');
    expect(formatPlantTime('2026-12-17T09:10:00.000Z')).toBe('10:10:00 CET');
  });

  it('keeps UTC until the server gives a zone, and for a zone the browser does not know', () => {
    expect(formatPlantTimestamp('2026-12-17T09:10:00.000Z')).toBe('2026-12-17 09:10:00 UTC');
    setDisplayTimeZone('Mars/Olympus_Mons');
    expect(getDisplayTimeZone()).toBe('UTC');
    expect(formatPlantTimestamp(null)).toBe('—');
    expect(formatPlantTimestamp('not a date', '--')).toBe('--');
  });
});
