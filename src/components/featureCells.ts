import type { MlFeatureRow } from '../types/pipeline';
import { formatPlantTimestamp } from '../utils/formatters';

/** Translated labels used by formatFeatureCell. */
export interface FeatureCellLabels {
  anomalousYes: string;
  anomalousNo: string;
  leadOpen: string;
  leadFail: string;
  leadNominal: string;
}

/**
 * Text of a cell of the feature table in the Workbench. Channels that no reading of the window
 * carried (null aggregates) are shown as `--`, never as a number.
 */
export function formatFeatureCell(row: MlFeatureRow, field: string, labels: FeatureCellLabels): string {
  switch (field) {
    case 'machine_id':
      return row.machine_id;
    case 'line_id':
      return row.line_id;
    case 'machine_type':
      return row.machine_type;
    case 'domain':
      return row.domain;
    case 'window_start':
      return formatPlantTimestamp(row.window_start);
    case 'sample_count':
      return String(row.sample_count);
    case 'valid_sample_ratio':
      return `${(row.valid_sample_ratio * 100).toFixed(0)}%`;
    case 'temp_mean':
      return row.temp_mean === null ? '--' : `${row.temp_mean.toFixed(1)} °C`;
    case 'temp_max':
      return row.temp_max === null ? '--' : `${row.temp_max.toFixed(1)} °C`;
    case 'primary_metric_mean':
      return `${row.primary_metric_mean.toFixed(2)} ${row.primary_metric_unit}`;
    case 'primary_metric_p95':
      return `${row.primary_metric_p95.toFixed(2)} ${row.primary_metric_unit}`;
    case 'primary_metric_max':
      return `${row.primary_metric_max.toFixed(2)} ${row.primary_metric_unit}`;
    case 'secondary_metric_mean':
      return row.secondary_metric_mean === null ? '--' : `${row.secondary_metric_mean.toFixed(2)} ${row.secondary_metric_unit}`;
    case 'vibration_p95':
      return row.vibration_p95 === null ? '--' : row.vibration_p95.toFixed(2);
    case 'cycle_ms_mean':
      return row.cycle_ms_mean === null ? '--' : row.cycle_ms_mean.toFixed(0);
    case 'fault_count':
      return String(row.fault_count);
    case 'time_in_fault_sec':
      return row.time_in_fault_sec.toFixed(1);
    case 'is_anomalous_window':
      return row.is_anomalous_window === 1 ? labels.anomalousYes : labels.anomalousNo;
    case 'will_fail_next_window':
      return row.will_fail_next_window === null
        ? labels.leadOpen
        : row.will_fail_next_window === 1
        ? labels.leadFail
        : labels.leadNominal;
    case 'custom_metrics_avg': {
      const entries = Object.entries(row.custom_metrics_avg ?? {});
      if (entries.length === 0) return '--';
      return entries.map(([k, v]) => `${k}=${v}`).join(' · ');
    }
    default:
      return String((row as unknown as Record<string, unknown>)[field] ?? '--');
  }
}
