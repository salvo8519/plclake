import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConnectionManager } from '../src/connectionManager.ts';
import enOperations from '../src/i18n/locales/en/operations.json';
import itOperations from '../src/i18n/locales/it/operations.json';

const tmpDirs: string[] = [];
const savedEnv = { ...process.env };

afterEach(async () => {
  process.env = { ...savedEnv };
  for (const dir of tmpDirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

async function freshManager(env: Record<string, string | undefined> = {}): Promise<ConnectionManager> {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-edge-config-'));
  tmpDirs.push(dir);
  const manager = new ConnectionManager(dir);
  await manager.init();
  return manager;
}

const OPCUA_CONNECTION = {
  name: 'Press 01',
  machineId: 'M-01',
  protocol: 'opcua' as const,
  host: '10.0.0.11',
  port: 4840,
  endpointOrTopic: 'opc.tcp://10.0.0.11:4840/',
  pollIntervalSec: 2 as const,
  authMode: 'x509-cert' as const,
};

/** Non-comment lines of the env file as KEY -> value. */
function envEntries(envFile: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const line of envFile.split('\n')) {
    const match = /^([A-Z0-9_]+)='([^']*)'$/.exec(line);
    if (match) entries.set(match[1], match[2]);
  }
  return entries;
}

describe('F17: demo connections are opt-in and never seeded in production', () => {
  it('starts a fresh store with no connections by default', async () => {
    const manager = await freshManager({ SEED_DEMO_CONNECTIONS: undefined, NODE_ENV: 'test' });
    expect(manager.getPublicState().connections).toEqual([]);
  });

  it('seeds the demo connections on a fresh store when SEED_DEMO_CONNECTIONS=true', async () => {
    const manager = await freshManager({ SEED_DEMO_CONNECTIONS: 'true', NODE_ENV: 'test' });
    const ids = manager.getPublicState().connections.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    // The MQTT demo publishes JSON on a plain topic, not on the Sparkplug B namespace.
    const mqtt = manager.getPublicState().connections.find((c) => c.protocol === 'mqtt-sparkplug');
    expect(mqtt?.endpointOrTopic).not.toMatch(/^spBv1\.0\//);
  });

  it('never seeds them in production, even with the flag', async () => {
    const manager = await freshManager({ SEED_DEMO_CONNECTIONS: 'true', NODE_ENV: 'production' });
    expect(manager.getPublicState().connections).toEqual([]);
  });

  it('never adds them to an existing store', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-edge-config-existing-'));
    tmpDirs.push(dir);
    await fs.mkdir(path.join(dir, '.state'), { recursive: true });
    await fs.writeFile(
      path.join(dir, '.state', 'connections.json'),
      JSON.stringify({ connections: [], updatedAt: '2026-01-01T00:00:00.000Z' })
    );
    process.env.SEED_DEMO_CONNECTIONS = 'true';
    const manager = new ConnectionManager(dir);
    await manager.init();
    expect(manager.getPublicState().connections).toEqual([]);
  });
});

describe('F16: the console does not impose a configuration sync interval', () => {
  it('omits sync_interval_sec from the edge config document', async () => {
    const manager = await freshManager();
    expect(manager.getEdgeSyncConfig()).not.toHaveProperty('sync_interval_sec');
  });

  it('does not pin EDGE_CONFIG_SYNC_SEC or EDGE_SPOOL_MAX_MB in the generated env file', async () => {
    const manager = await freshManager();
    const bundle = manager.buildDeployBundle();
    expect(envEntries(bundle.edgeEnvFile).has('EDGE_CONFIG_SYNC_SEC')).toBe(false);
    expect(bundle.edgeEnvFile).toMatch(/^# EDGE_CONFIG_SYNC_SEC='30'$/m);
    // The spool cap follows the console unless the operator uncomments it.
    expect(envEntries(bundle.edgeEnvFile).has('EDGE_SPOOL_MAX_MB')).toBe(false);
    expect(bundle.edgeEnvFile).toMatch(/^# EDGE_SPOOL_MAX_MB='\d+'$/m);
  });
});

describe('F13: the bundle never ships an empty gateway token', () => {
  it('writes a placeholder when the console requires a gateway token', async () => {
    const manager = await freshManager({ NODE_ENV: 'test', API_ENFORCE_AUTH: undefined });
    await manager.updateSettings({ requireGatewayToken: true });
    const env = envEntries(manager.buildDeployBundle().edgeEnvFile);
    expect(env.get('EDGE_GATEWAY_TOKEN')).toBe('<PASTE_ROTATED_TOKEN>');
  });

  it('writes a placeholder in production even when the console toggle is off', async () => {
    const manager = await freshManager({ NODE_ENV: 'production' });
    await manager.updateSettings({ requireGatewayToken: false });
    const env = envEntries(manager.buildDeployBundle().edgeEnvFile);
    expect(env.get('EDGE_GATEWAY_TOKEN')).toBe('<PASTE_ROTATED_TOKEN>');
  });

  it('writes a placeholder when API_ENFORCE_AUTH=true', async () => {
    const manager = await freshManager({ NODE_ENV: 'test', API_ENFORCE_AUTH: 'true' });
    const env = envEntries(manager.buildDeployBundle().edgeEnvFile);
    expect(env.get('EDGE_GATEWAY_TOKEN')).toBe('<PASTE_ROTATED_TOKEN>');
  });

  it('omits the variable, with an explanation, when the server does not require it', async () => {
    const manager = await freshManager({ NODE_ENV: 'test', API_ENFORCE_AUTH: undefined });
    const bundle = manager.buildDeployBundle();
    expect(envEntries(bundle.edgeEnvFile).has('EDGE_GATEWAY_TOKEN')).toBe(false);
    expect(bundle.edgeEnvFile).toMatch(/^# EDGE_GATEWAY_TOKEN='' .*not required/m);
    expect(bundle.edgeEnvFile).not.toMatch(/^EDGE_GATEWAY_TOKEN=''$/m);
  });
});

describe('F15: bundle environment and mounts match what the gateway reads', () => {
  it('drops variables nobody reads and documents the device settings', async () => {
    const manager = await freshManager();
    const bundle = manager.buildDeployBundle();
    for (const unused of ['EDGE_BATCH_SIZE', 'EDGE_CONNECTIONS_FILE', 'DEPLOYMENT_TOPOLOGY', 'PLANT_VLAN_CIDR']) {
      expect(bundle.edgeEnvFile).not.toContain(unused);
    }
    const env = envEntries(bundle.edgeEnvFile);
    expect(env.get('EDGE_MAX_FLUSH_SEC')).toBe('2');
    for (const name of [
      'EDGE_OPCUA_USERNAME',
      'EDGE_OPCUA_PASSWORD',
      'EDGE_OPCUA_CERT_PATH',
      'EDGE_OPCUA_KEY_PATH',
      'EDGE_OPCUA_SERVER_CERT_PATH',
      'EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT',
      'EDGE_MQTT_USERNAME',
      'EDGE_MQTT_PASSWORD',
      'EDGE_MQTT_TLS',
      'EDGE_MQTT_CA_CERT',
      'EDGE_HTTP_METER_TOKEN',
      'EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN',
    ]) {
      expect(bundle.edgeEnvFile, name).toMatch(new RegExp(`^# ${name}=`, 'm'));
    }
    expect(bundle.edgeEnvFile).toContain('/etc/edge-gateway/certs/');
    expect(bundle.onPremComposeYml).toContain('./certs:/etc/edge-gateway/certs:ro');
    expect(bundle.installScriptSh).toContain('mkdir -p certs');
  });

  it('lists, per connection, the credentials its auth mode needs', async () => {
    const manager = await freshManager();
    await manager.upsertConnection({ ...OPCUA_CONNECTION, id: 'conn-press-01' });
    const envFile = manager.buildDeployBundle().edgeEnvFile;
    expect(envFile).toContain('conn-press-01');
    expect(envFile).toContain('EDGE_OPCUA_SERVER_CERT_PATH__CONN_PRESS_01');
  });

  it('renders with docker compose config and the certs mount resolves next to the bundle', async (ctx) => {
    if (spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status !== 0) ctx.skip();
    const manager = await freshManager();
    const bundle = manager.buildDeployBundle();
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-edge-bundle-'));
    tmpDirs.push(dir);
    await fs.writeFile(path.join(dir, 'docker-compose.onprem.yml'), bundle.onPremComposeYml);
    await fs.writeFile(path.join(dir, 'edge-gateway.env'), bundle.edgeEnvFile);
    await fs.writeFile(path.join(dir, 'connections.json'), bundle.edgeConnectionsJson);
    await fs.writeFile(path.join(dir, '.env'), 'POSTGRES_PASSWORD=dummy\n');
    const rendered = execFileSync('docker', ['compose', '-f', 'docker-compose.onprem.yml', 'config'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(rendered).toContain(`source: ${path.join(dir, 'certs')}`);
    expect(rendered).toContain('target: /etc/edge-gateway/certs');
    expect(rendered).toContain('EDGE_MAX_FLUSH_SEC: "2"');
    expect(rendered).not.toContain('EDGE_GATEWAY_TOKEN');
  }, 30_000); // docker compose config can take more than the default 5 s on a busy CI runner
});

describe('F1/F22: state and error code bindings with a value map', () => {
  it('keeps the value map of state and error_code bindings and exports it to the gateway', async () => {
    const manager = await freshManager();
    const saved = await manager.upsertConnection({
      ...OPCUA_CONNECTION,
      tagBindings: [
        { sourceTag: 'ns=2;s=Temp', targetMetric: 'temp_c', scaleFactor: 0.1, unit: 'C' },
        {
          sourceTag: 'ns=2;s=State',
          targetMetric: 'state',
          scaleFactor: 1,
          unit: '',
          valueMap: { '0': 'idle', '1': 'RUNNING', '2..9': 'FAULT', '7': 'EXPLODED' },
        },
        { sourceTag: 'ns=2;s=Alarm', targetMetric: 'error_code', scaleFactor: 1, unit: '', valueMap: { '17': 'E_DOOR' } },
        // A value map makes no sense on a numeric metric: dropped.
        { sourceTag: 'ns=2;s=Speed', targetMetric: 'speed', scaleFactor: 1, unit: 'rpm', valueMap: { '1': 'x' } },
      ],
    });
    const [temp, state, alarm, speed] = saved.connection.tagBindings;
    expect(temp).toEqual({ sourceTag: 'ns=2;s=Temp', targetMetric: 'temp_c', scaleFactor: 0.1, unit: 'C' });
    // Values are upper-cased; a value that is not a machine state is dropped.
    expect(state.valueMap).toEqual({ '0': 'IDLE', '1': 'RUNNING', '2..9': 'FAULT' });
    expect(alarm.valueMap).toEqual({ '17': 'E_DOOR' });
    expect(speed).not.toHaveProperty('valueMap');

    const exported = manager.getEdgeSyncConfig().connections.find((c) => c.id === saved.connection.id);
    const bindings = exported?.tag_bindings ?? [];
    expect(bindings[1]).toEqual({
      source_tag: 'ns=2;s=State',
      target_metric: 'state',
      scale_factor: 1,
      unit: '',
      value_map: { '0': 'IDLE', '1': 'RUNNING', '2..9': 'FAULT' },
    });
    expect(bindings[0]).not.toHaveProperty('value_map');
  });

  it('allows editing scale, target and unit of an existing binding', async () => {
    const manager = await freshManager();
    const created = await manager.upsertConnection(OPCUA_CONNECTION);
    const edited = await manager.upsertConnection({
      id: created.connection.id,
      tagBindings: [{ sourceTag: 'ns=2;s=T', targetMetric: 'oil_temp_c', scaleFactor: 0.01, unit: 'degC' }],
    });
    expect(edited.connection.tagBindings).toEqual([
      { sourceTag: 'ns=2;s=T', targetMetric: 'oil_temp_c', scaleFactor: 0.01, unit: 'degC' },
    ]);
  });
});

describe('F20/F22: console labels', () => {
  const flatten = (obj: unknown, prefix = ''): string[] =>
    obj && typeof obj === 'object'
      ? Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => flatten(v, prefix ? `${prefix}.${k}` : k))
      : [prefix];

  it('does not present the MQTT connector as Sparkplug B', () => {
    for (const ops of [enOperations, itOperations]) {
      const label = ops.connections.protocols['mqtt-sparkplug'];
      expect(label).toMatch(/MQTT/);
      expect(label).toMatch(/JSON/);
      expect(label).not.toMatch(/sparkplug/i);
    }
  });

  it('keeps EN and IT operations keys in parity', () => {
    expect(flatten(itOperations).sort()).toEqual(flatten(enOperations).sort());
  });

  it('has labels for every editable tag binding field', () => {
    for (const ops of [enOperations, itOperations]) {
      const drawer = ops.connections.drawer as Record<string, string>;
      for (const key of ['tagSource', 'tagTarget', 'tagScale', 'tagUnit', 'tagValueMap', 'tagValueMapHint']) {
        expect(drawer[key], key).toBeTruthy();
      }
    }
  });
});

describe('F22: value map text form used by the console', () => {
  it('round-trips and ignores malformed pairs', async () => {
    const { formatValueMap, parseValueMap, takesValueMap } = await import('../src/components/tagValueMap.ts');
    const map = parseValueMap(' 0 = IDLE, 1=RUNNING\n2..9=FAULT, broken, =x, 3=');
    expect(map).toEqual({ '0': 'IDLE', '1': 'RUNNING', '2..9': 'FAULT', '3': '' });
    expect(parseValueMap(formatValueMap(map))).toEqual(map);
    expect(parseValueMap('  ')).toBeUndefined();
    expect(takesValueMap('state')).toBe(true);
    expect(takesValueMap('error_code')).toBe(true);
    expect(takesValueMap('temp_c')).toBe(false);
  });
});
