/**
 * Role matrix rules shared by the server (validation of the stored and submitted matrix) and the
 * console (which toggles it offers). Kept free of Node.js imports so the browser bundle can use it.
 */
import type { AppViewId, RolePermissionPolicy, RolePermissionsMatrix, UserRole } from '../types/pipeline.ts';

/** Boolean capabilities of the role permission matrix. */
export type RoleCapabilityKey = Exclude<keyof RolePermissionPolicy, 'allowedViews'>;

/**
 * Capabilities that only the admin role can hold. User management includes issuing API keys and
 * editing this matrix, so granting it to another role would let that role make itself admin: the
 * matrix therefore never grants it to operator or viewer.
 */
export const ADMIN_ONLY_CAPABILITIES: readonly RoleCapabilityKey[] = ['canManageUsers'];

export function isAdminOnlyCapability(key: RoleCapabilityKey): boolean {
  return ADMIN_ONLY_CAPABILITIES.includes(key);
}

/** True when the matrix may grant `key` to `role`. */
export function isCapabilityGrantable(role: UserRole, key: RoleCapabilityKey): boolean {
  return role === 'admin' || !isAdminOnlyCapability(key);
}

/** Admin-only capabilities that `policy` grants to a non-admin `role` (empty when valid). */
export function findForbiddenGrants(role: UserRole, policy: Partial<RolePermissionPolicy>): RoleCapabilityKey[] {
  if (role === 'admin') return [];
  return ADMIN_ONLY_CAPABILITIES.filter((key) => policy[key] === true);
}

/** Every console view, in menu order. */
export const ALL_APP_VIEWS: AppViewId[] = [
  'workbench',
  'fleet',
  'connections',
  'plc_catalog',
  'job_config',
  'notifications',
  'users',
  'roles',
  'tokens',
  'audit',
];

/**
 * Views that only the admin role can open: their APIs require canManageUsers, so offering them
 * to another role would show an empty page.
 */
export const ADMIN_ONLY_VIEWS: readonly AppViewId[] = ['users', 'roles', 'tokens'];

/** True when the matrix may give `role` access to `view`. */
export function isViewGrantable(role: UserRole, view: AppViewId): boolean {
  return role === 'admin' || !ADMIN_ONLY_VIEWS.includes(view);
}

/** Admin-only views that `policy` opens to a non-admin `role` (empty when valid). */
export function findForbiddenViews(role: UserRole, policy: Partial<RolePermissionPolicy>): AppViewId[] {
  if (role === 'admin' || !Array.isArray(policy.allowedViews)) return [];
  return policy.allowedViews.filter((view) => !isViewGrantable(role, view));
}

export const ADMIN_FULL_POLICY: RolePermissionPolicy = {
  allowedViews: [...ALL_APP_VIEWS],
  canControlSimulation: true,
  canWriteConfig: true,
  canManageAlerts: true,
  canManageUsers: true,
};

/**
 * Default matrix of a new installation, used by the server and shown by the console. The audit
 * log (user e-mails, client addresses) is visible to admin and operator; viewers do not see it.
 */
export const DEFAULT_ROLE_PERMISSIONS: RolePermissionsMatrix = {
  admin: { ...ADMIN_FULL_POLICY, allowedViews: [...ALL_APP_VIEWS] },
  operator: {
    allowedViews: ['workbench', 'fleet', 'connections', 'plc_catalog', 'notifications', 'audit'],
    canControlSimulation: true,
    canWriteConfig: false,
    canManageAlerts: true,
    canManageUsers: false,
  },
  viewer: {
    allowedViews: ['workbench', 'fleet', 'plc_catalog'],
    canControlSimulation: false,
    canWriteConfig: false,
    canManageAlerts: false,
    canManageUsers: false,
  },
};
