import { describe, expect, it } from 'vitest';
import type { MlFeatureRow } from '../src/types/pipeline.ts';

/** Console feature table: optional channels without readings show `--`, never a number. */
describe('feature table cells', () => {
  const labels = { anomalousYes: 'yes', anomalousNo: 'no', leadOpen: 'open', leadFail: 'fail', leadNominal: 'ok' };
  const row = {
    secondary_metric_mean: null,
    secondary_metric_unit: 'Hz',
    vibration_p95: null,
    cycle_ms_mean: null,
    temp_mean: null,
  } as unknown as MlFeatureRow;

  it('shows -- for optional channels without readings', async () => {
    const { formatFeatureCell } = await import('../src/components/featureCells.ts');
    for (const field of ['secondary_metric_mean', 'vibration_p95', 'cycle_ms_mean', 'temp_mean']) {
      expect(formatFeatureCell(row, field, labels)).toBe('--');
    }
  });

  it('formats values when present', async () => {
    const { formatFeatureCell } = await import('../src/components/featureCells.ts');
    const full = { ...row, secondary_metric_mean: 50, vibration_p95: 1.234, cycle_ms_mean: 912.4 } as MlFeatureRow;
    expect(formatFeatureCell(full, 'secondary_metric_mean', labels)).toBe('50.00 Hz');
    expect(formatFeatureCell(full, 'vibration_p95', labels)).toBe('1.23');
    expect(formatFeatureCell(full, 'cycle_ms_mean', labels)).toBe('912');
  });
});
