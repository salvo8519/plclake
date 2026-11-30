/**
 * Functions a plant can switch off when it does not need them (least functionality,
 * IEC 62443-4-2 CR 7.7). Read from PLCLAKE_DISABLED_FEATURES, a comma-separated list; an unknown
 * name stops the server at start, so a typo never leaves a function on by mistake.
 */
export const OPTIONAL_FEATURES = {
  /** The live simulation of the workbench (POST /pipeline/runs and its controls). */
  simulation: 'simulation',
  /** Reading and clearing the Mailpit test mailbox (/alerts/mailpit/*). SMTP checks stay. */
  mailInbox: 'mail-inbox',
  /** The interactive API reference (/api/v1/docs), which loads its viewer from a CDN. */
  apiDocs: 'api-docs',
  /** One-hour sandbox keys for trying the API from the reference (POST /tokens/sandbox). */
  sandboxKeys: 'sandbox-keys',
} as const;

export type OptionalFeature = (typeof OPTIONAL_FEATURES)[keyof typeof OPTIONAL_FEATURES];

const KNOWN: readonly string[] = Object.values(OPTIONAL_FEATURES);

export function resolveDisabledFeatures(raw: string | undefined): { disabled: OptionalFeature[]; errors: string[] } {
  const names = (raw ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const unknown = names.filter((name) => !KNOWN.includes(name));
  return {
    disabled: [...new Set(names.filter((name): name is OptionalFeature => KNOWN.includes(name)))],
    errors:
      unknown.length > 0
        ? [`PLCLAKE_DISABLED_FEATURES has unknown names: ${unknown.join(', ')} (allowed: ${KNOWN.join(', ')}).`]
        : [],
  };
}
