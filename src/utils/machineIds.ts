/**
 * Machine ids of the plant connections. The id names the machine in every feature window,
 * dataset and report: two connections with the same id merge the readings of two devices into
 * the same windows (doubled sample counts, averaged values, a data quality that looks perfect).
 * Shared by the API and the console so that both apply the same rule.
 */

interface ConnectionMachine {
  id: string;
  name?: string;
  machineId: string;
}

function normalize(machineId: string): string {
  return machineId.trim().toUpperCase();
}

/**
 * The other connection that already uses this machine id, if any. Case and surrounding spaces
 * are ignored: `press-01` and `PRESS-01` are the same machine to the people reading a report.
 */
export function findMachineIdOwner<T extends ConnectionMachine>(
  machineId: string,
  connections: readonly T[],
  ownConnectionId?: string | null
): T | undefined {
  const wanted = normalize(machineId);
  if (!wanted) return undefined;
  return connections.find((c) => c.id !== ownConnectionId && normalize(c.machineId) === wanted);
}

/** First machine id of the form M-01, M-02, ... not used by any connection. */
export function nextFreeMachineId(connections: readonly ConnectionMachine[]): string {
  const used = new Set(connections.map((c) => normalize(c.machineId)));
  for (let n = 1; ; n += 1) {
    const candidate = `M-${String(n).padStart(2, '0')}`;
    if (!used.has(candidate)) return candidate;
  }
}
