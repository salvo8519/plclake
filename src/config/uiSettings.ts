import {
  Activity,
  Bell,
  Cpu,
  FileText,
  KeyRound,
  Layers,
  Network,
  Settings2,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { AppViewId, JobConfig, RolePermissionPolicy } from '../types/pipeline';

/**
 * Centralized Frontend UI Settings & Navigation Registry.
 *
 * Keeps pagination defaults, SWR cache freshness windows, navigation groups,
 * view prefetch endpoint mappings, and default workspace state in one place.
 */

export const UI_PAGINATION = {
  defaultPageSize: 10,
  highVolumePageSize: 50,
  pageSizeOptions: [10, 25, 50, 100] as const,
} as const;

export const UI_CACHE_SETTINGS = {
  /** Freshness window for operational lists before background revalidation triggers. */
  defaultStaleMs: 15_000,
  /** Freshness window for slower-changing reference payloads (roles, policy, catalog). */
  referenceStaleMs: 60_000,
  /** Delay before warming up allowed lazy chunks during browser idle time. */
  idleWarmupDelayMs: 900,
} as const;

export const UI_STORAGE_KEYS = {
  sidebarPinned: 'telemetry_erp_sidebar_pinned',
} as const;

export interface NavItemDefinition {
  id: AppViewId;
  icon: typeof Activity;
}

export interface NavGroupDefinition {
  key: 'operations' | 'configuration' | 'administration';
  items: NavItemDefinition[];
}

export const NAV_GROUPS: NavGroupDefinition[] = [
  {
    key: 'operations',
    items: [
      { id: 'workbench', icon: Activity },
      { id: 'fleet', icon: Cpu },
      { id: 'connections', icon: Network },
    ],
  },
  {
    key: 'configuration',
    items: [
      { id: 'plc_catalog', icon: Layers },
      { id: 'job_config', icon: Settings2 },
      { id: 'notifications', icon: Bell },
    ],
  },
  {
    key: 'administration',
    items: [
      { id: 'users', icon: Users },
      { id: 'roles', icon: ShieldCheck },
      { id: 'tokens', icon: KeyRound },
      { id: 'audit', icon: FileText },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => ({ ...item, groupKey: group.key }))
);

export const FULL_PERMISSIONS: RolePermissionPolicy = {
  allowedViews: ALL_NAV_ITEMS.map((item) => item.id),
  canControlSimulation: true,
  canWriteConfig: true,
  canManageAlerts: true,
  canManageUsers: true,
};

/**
 * Primary read endpoints warmed into the SWR cache when hovering/focusing a sidebar item.
 * Secondary/heavy endpoints (such as the Connections Install Kit deploy-bundle) are intentionally
 * omitted here so switching tabs never blocks on non-active sub-tabs.
 */
export const VIEW_PREFETCH_ENDPOINTS: Partial<Record<AppViewId, readonly string[]>> = {
  connections: ['/api/v1/connections'],
  notifications: ['/api/v1/alerts'],
  users: ['/api/v1/users', '/api/v1/auth/policy'],
  roles: ['/api/v1/roles/permissions', '/api/v1/users'],
  tokens: ['/api/v1/tokens', '/api/v1/users'],
  audit: ['/api/v1/audit/logs?limit=100'],
};

export const INITIAL_JOB_CONFIG: JobConfig = {
  environment: 'production',
  executionMode: 'continuous-watch',
  watchIntervalSec: 30,
  windowMinutes: 5,
  watermarkLookbackMin: 15,
  horizonWindows: 1,
  rotateMaxLines: 1000,
  dedupStrategy: 'event_id_strict',
  malformedPolicy: 'quarantine_sha256',
  timestampMode: 'utc_iso8601_strict',
  machineProfileMode: 'mixed',
  machinesPerLine: 2,
  tempAnomalyThresholdC: 82,
  vibrationP95Threshold: 3.5,
  minValidSampleRatio: 0.75,
  datasetVersion: 'v1.0.0',
  storageTarget: 'garage-s3',
  parquetCompression: 'zstd',
  partitionLayout: 'domain/dt',
  featureMartSink: 'postgres-upsert',
  hotRetentionDays: 90,
  coldRetentionDays: 1095,
  coldStorageEndpoint: 'garage-s3-cold',
  lakehouseFormat: 'duckdb-parquet-compacted',
  compactionSchedule: 'daily-01utc',
  ingestTransport: 'local-segments',
  customMachineTopology: '',
  ignoredErrorCodes: 'E_SENSOR_CAL, E_MAINT_TEST',
};
