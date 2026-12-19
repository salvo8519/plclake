import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/alertEngine.ts';
import { ConnectionManager, connectionStaleAfterSec, isConnectionStale } from '../src/connectionManager.ts';

// A machine that stops sending (gateway stopped, expired token, cut network) used to stay
// "connected" in the console forever, and no alert could fire: alert rules ran on windows, and a
// silent machine produces none.

const tmpDirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-no-data-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

const powerMeter = {
  name: 'Line 1 meter',
  machineId: 'METER-01',
  lineId: 'line-1',
  machineType: 'power-meter',
  protocol: 'modbus-tcp' as const,
  host: '10.0.0.20',
  port: 502,
  endpointOrTopic: 'unit=1',
  pollIntervalSec: 2 as const,
  tagBindings: [{ sourceTag: 'HR:40001:float32', targetMetric: 'power_kw', scaleFactor: 1, unit: 'kW' }],
};

describe('A connection that stops delivering data', () => {
  it('is stale after five poll intervals, never before two minutes', () => {
    expect(connectionStaleAfterSec(2)).toBe(120);
    expect(connectionStaleAfterSec(30)).toBe(150);
    const conn = { enabled: true, status: 'connected' as const, pollIntervalSec: 2 as const };
    const last = Date.parse('2026-12-17T10:00:00Z');
    expect(isConnectionStale({ ...conn, lastDataAt: '2026-12-17T10:00:00Z' }, last + 119_000)).toBe(false);
    expect(isConnectionStale({ ...conn, lastDataAt: '2026-12-17T10:00:00Z' }, last + 121_000)).toBe(true);
    // Never delivered, or disabled: not stale (nothing is expected from it yet).
    expect(isConnectionStale({ ...conn, lastDataAt: null }, last + 3_600_000)).toBe(false);
    expect(isConnectionStale({ ...conn, enabled: false, lastDataAt: '2026-12-17T10:00:00Z' }, last + 3_600_000)).toBe(false);
  });

  it('shows as stale in the connection list and is reported with its minutes without data', async () => {
    const manager = new ConnectionManager(await tmp());
    await manager.init();
    const { connection } = await manager.upsertConnection(powerMeter);
    await manager.recordIngestedMachineCounts(new Map([['METER-01', 5]]));
    const listed = () => manager.getPublicState().connections.find((c) => c.id === connection.id)!;
    expect(listed().status).toBe('connected');
    expect(listed().lastDataAt).toBeTruthy();

    const lastMs = Date.parse(listed().lastDataAt!);
    const silence = manager.dataSilence(lastMs + 15 * 60_000).find((s) => s.machineId === 'METER-01');
    expect(silence).toMatchObject({ machineType: 'power-meter', lineId: 'line-1' });
    expect(silence!.minutesWithoutData).toBeCloseTo(15, 5);
  });
});

describe('A restart of the server', () => {
  it('keeps the last reading, the status and the counter of each connection', async () => {
    const dir = await tmp();
    const before = new ConnectionManager(dir);
    await before.init();
    const { connection } = await before.upsertConnection(powerMeter);
    await before.recordIngestedMachineCounts(new Map([['METER-01', 5]]));
    const lastDataAt = before.getPublicState().connections.find((c) => c.id === connection.id)!.lastDataAt!;

    // The gateway dies while the server restarts: after the restart the connection must still
    // know its last reading, or it never turns stale and the no-data alert never fires.
    const after = new ConnectionManager(dir);
    await after.init();
    const restored = after.getPublicState().connections.find((c) => c.id === connection.id)!;
    expect(restored).toMatchObject({ status: 'connected', lastDataAt, samplesIngested: 5 });
    const silence = after.dataSilence(Date.parse(lastDataAt) + 20 * 60_000);
    expect(silence.map((s) => s.machineId)).toContain('METER-01');
  });
});

describe('An installation upgraded from 1.3.0', () => {
  it('takes the last reading of a connected connection from its last contact', async () => {
    const dir = await tmp();
    const before = new ConnectionManager(dir);
    await before.init();
    const { connection } = await before.upsertConnection(powerMeter);
    await before.recordIngestedMachineCounts(new Map([['METER-01', 5]]));
    // The store of 1.3.0 has no lastDataAt.
    const file = path.join(dir, '.state', 'connections.json');
    const stored = JSON.parse(await fs.readFile(file, 'utf-8'));
    const lastContact = stored.connections.find((c: { id: string }) => c.id === connection.id).lastProbeAt as string;
    for (const c of stored.connections) delete c.lastDataAt;
    await fs.writeFile(file, JSON.stringify(stored));

    const upgraded = new ConnectionManager(dir);
    await upgraded.init();
    const restored = upgraded.getPublicState().connections.find((c) => c.id === connection.id)!;
    expect(restored.lastDataAt).toBe(lastContact);
    // The gateway does not come back after the upgrade: the connection turns stale.
    expect(upgraded.dataSilence(Date.parse(lastContact) + 15 * 60_000).map((s) => s.machineId)).toContain('METER-01');
  });
});

describe('The no-data alert rule', () => {
  const source = (minutes: number) => ({
    machineId: 'METER-01',
    lineId: 'line-1',
    machineType: 'power-meter',
    domain: 'power-generation' as const,
    lastDataAt: '2026-12-17T10:00:00.000Z',
    minutesWithoutData: minutes,
  });

  it('ships enabled, fires above its threshold once per cooldown, and ignores windows', async () => {
    const engine = new AlertEngine(await tmp());
    await engine.init();
    const rule = engine.getPublicState().rules.find((r) => r.metric === 'minutes_without_data');
    expect(rule).toMatchObject({ enabled: true, operator: 'gt', threshold: 10 });

    const now = Date.parse('2026-12-17T10:20:00Z');
    expect(await engine.evaluateDataSilence([source(9)], now)).toHaveLength(0);
    expect(await engine.evaluateDataSilence([source(10)], now)).toHaveLength(0);
    const fired = await engine.evaluateDataSilence([source(12.6)], now);
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ machineId: 'METER-01', metric: 'minutes_without_data', observedValue: 12.6 });
    expect(fired[0].message).toContain('METER-01');
    // Still silent a minute later: the one-hour cooldown holds the next notification back.
    expect(await engine.evaluateDataSilence([source(13.6)], now + 60_000)).toHaveLength(0);
    expect(await engine.evaluateDataSilence([source(75)], now + 3_601_000)).toHaveLength(1);
  });

  it('is added once to an installation upgraded from 1.3, and stays deleted when the operator deletes it', async () => {
    const dir = await tmp();
    const fresh = new AlertEngine(dir);
    await fresh.init();
    // The state file of a 1.3 installation: the three rules of that version, no seeding record.
    const file = path.join(dir, '.state', 'alerts.json');
    await fresh.deleteRule('rule-no-data');
    const stored = JSON.parse(await fs.readFile(file, 'utf-8'));
    delete stored.seededRuleIds;
    await fs.writeFile(file, JSON.stringify(stored));

    const upgraded = new AlertEngine(dir);
    await upgraded.init();
    expect(upgraded.getPublicState().rules.map((r) => r.id)).toContain('rule-no-data');

    await upgraded.deleteRule('rule-no-data');
    const restarted = new AlertEngine(dir);
    await restarted.init();
    expect(restarted.getPublicState().rules.map((r) => r.id)).not.toContain('rule-no-data');
    expect(restarted.getPublicState().rules).toHaveLength(3);
  });
});
