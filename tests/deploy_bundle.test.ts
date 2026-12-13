import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ConnectionManager } from '../src/connectionManager.ts';
import type { OnPremDeployBundle } from '../src/types/pipeline.ts';

const BUNDLE_FILES = {
  connections: 'connections.json',
  compose: 'docker-compose.onprem.yml',
  env: 'edge-gateway.env',
  script: 'install-onprem.sh',
} as const;

const tmpDirs: string[] = [];
async function makeTmpDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tmpDirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

async function generateBundle(settings?: Record<string, unknown>): Promise<OnPremDeployBundle> {
  const stateDir = await makeTmpDir('plclake-bundle-state-');
  const manager = new ConnectionManager(stateDir);
  await manager.init();
  if (settings) await manager.updateSettings(settings);
  const bundle = manager.buildDeployBundle();
  return bundle;
}

/** Writes the four files exactly as the console offers them for download: one flat directory. */
async function writeBundle(bundle: OnPremDeployBundle): Promise<string> {
  const dir = await makeTmpDir('plclake-bundle-');
  await fs.writeFile(path.join(dir, BUNDLE_FILES.connections), bundle.edgeConnectionsJson);
  await fs.writeFile(path.join(dir, BUNDLE_FILES.compose), bundle.onPremComposeYml);
  await fs.writeFile(path.join(dir, BUNDLE_FILES.env), bundle.edgeEnvFile);
  await fs.writeFile(path.join(dir, BUNDLE_FILES.script), bundle.installScriptSh, { mode: 0o755 });
  return dir;
}

function hasDockerCompose(): boolean {
  return spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0;
}

/**
 * Fake `docker` and `curl` so the real install script can run end to end without a daemon:
 * every invocation is logged, `config --images` answers with the image the compose file names.
 */
async function writeFakeTools(binDir: string, logFile: string): Promise<void> {
  await fs.mkdir(binDir, { recursive: true });
  const docker = [
    '#!/usr/bin/env bash',
    `printf '%s\\n' "docker $*" >> ${JSON.stringify(logFile)}`,
    'case "$*" in',
    '  *"config --images"*) echo "plclake-edge-gateway:local" ;;',
    'esac',
    'exit 0',
  ].join('\n');
  const curl = ['#!/usr/bin/env bash', `printf '%s\\n' "curl $*" >> ${JSON.stringify(logFile)}`, 'exit 0'].join('\n');
  await fs.writeFile(path.join(binDir, 'docker'), docker, { mode: 0o755 });
  await fs.writeFile(path.join(binDir, 'curl'), curl, { mode: 0o755 });
}

async function exists(file: string): Promise<boolean> {
  return fs
    .stat(file)
    .then(() => true)
    .catch(() => false);
}

describe('Generated edge deploy bundle: self-contained layout', () => {
  it('references only files that ship in the bundle directory', async () => {
    const bundle = await generateBundle();
    const compose = bundle.onPremComposeYml;

    // Defect 1: no repository-relative paths (init.sql, build context) on a clean edge IPC.
    expect(compose).not.toMatch(/init\.sql|\.\.\/|build:/);
    // Defect 3: compose and installer agree on ./connections.json next to the compose file.
    expect(compose).toContain('./connections.json:/etc/edge-gateway/connections.json:ro');
    expect(bundle.installScriptSh).not.toMatch(/\/etc\/edge-gateway|deploy\/on-premise/);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax under test.
    expect(bundle.installScriptSh).toContain('cd "$(dirname "${BASH_SOURCE[0]}")"'); // eslint-disable-line no-template-curly-in-string
    expect(bundle.installScriptSh).toContain('docker compose -f docker-compose.onprem.yml');
    // Defect 2: no empty --config-url argument overriding EDGE_CONFIG_URL from the env file.
    expect(compose).not.toContain('--config-url');
    expect(bundle.edgeEnvFile).toMatch(/^EDGE_CONFIG_URL='http[^']*\/api\/v1\/edge\/config'$/m);
    // Defect 4: no unbootstrapped object store on the edge box; no unresolvable SMTP host.
    expect(compose).not.toMatch(/^ {2}(garage-cold|mailpit):|dxflrs\/garage|axllent\/mailpit/m);
    expect(bundle.edgeEnvFile).not.toMatch(/SMTP_|MAILPIT/);
    expect(bundle.edgeEnvFile).not.toMatch(/DATABASE_URL|POSTGRES/);
  });

  it('renders with docker compose config (default and local-db profile)', async (ctx) => {
    if (!hasDockerCompose()) ctx.skip();
    const dir = await writeBundle(await generateBundle());
    await fs.writeFile(path.join(dir, '.env'), 'POSTGRES_PASSWORD=dummy-test-password\n');
    const rendered = execFileSync('docker', ['compose', '-f', BUNDLE_FILES.compose, 'config'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(rendered).toContain(`source: ${path.join(dir, 'connections.json')}`);
    expect(rendered).toContain('EDGE_CONFIG_URL: http');
    expect(rendered).not.toContain('postgres:18');
    const withDb = execFileSync(
      'docker',
      ['compose', '-f', BUNDLE_FILES.compose, '--profile', 'local-db', 'config'],
      { cwd: dir, encoding: 'utf8' }
    );
    expect(withDb).toContain('host_ip: 127.0.0.1');
    expect(withDb).toContain('postgres:18-alpine');
    expect(withDb).toContain('target: /var/lib/postgresql');
  });
});

describe('Generated edge deploy bundle: injection through console settings', () => {
  const marker = path.join(os.tmpdir(), `plclake-bundle-pwned-${process.pid}`);
  const payloadSettings = {
    siteName: `Plant A\ntouch ${marker}-site`,
    plantVlanCidr: '10.0.0.0/24\nHTTPS_PROXY=http://attacker:3128',
    ingestApiUrl: `http://ingest.local/$(touch \${IFS}${marker}-url)'\`id\`/api/v1/ingest/batch`,
  };

  afterEach(async () => {
    await fs.rm(`${marker}-site`, { force: true });
    await fs.rm(`${marker}-url`, { force: true });
  });

  it('keeps every env-file setting on one literal line', async () => {
    const bundle = await generateBundle(payloadSettings);
    const lines = bundle.edgeEnvFile.split('\n').filter((l) => l && !l.startsWith('#'));
    for (const line of lines) expect(line).toMatch(/^[A-Z_]+='[^'\r\n]*'$/);
    expect(bundle.edgeEnvFile).not.toMatch(/^HTTPS_PROXY=/m);
    expect(bundle.installScriptSh.split('\n')).not.toContain(`touch ${marker}-site`);
  });

  it('runs the real install script with inert payloads (fake docker/curl, no daemon)', async () => {
    const bundle = await generateBundle(payloadSettings);
    const dir = await writeBundle(bundle);
    const binDir = path.join(dir, 'fakebin');
    const logFile = path.join(dir, 'calls.log');
    await writeFakeTools(binDir, logFile);

    execFileSync('bash', ['-n', path.join(dir, BUNDLE_FILES.script)]);
    // Run from another directory: the script must cd next to itself.
    execFileSync('bash', [path.join(dir, BUNDLE_FILES.script)], {
      cwd: os.tmpdir(),
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
      stdio: 'pipe',
    });

    expect(await exists(`${marker}-site`)).toBe(false);
    expect(await exists(`${marker}-url`)).toBe(false);
    const calls = await fs.readFile(logFile, 'utf8');
    expect(calls).toContain('docker compose -f docker-compose.onprem.yml up -d');
    // The health URL reaches curl as one literal argument, $(...) unexpanded.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax under test.
    expect(calls).toContain('$(touch ${IFS}'); // eslint-disable-line no-template-curly-in-string

    const generatedEnv = await fs.readFile(path.join(dir, '.env'), 'utf8');
    expect(generatedEnv).toMatch(/^POSTGRES_PASSWORD=[0-9a-f]{48}$/m);
    expect((await fs.stat(path.join(dir, '.env'))).mode & 0o077).toBe(0);
  });

  it('refuses to install while the edge token placeholder is still present', async () => {
    const bundle = await generateBundle({ requireGatewayToken: true });
    expect(bundle.edgeEnvFile).toContain("EDGE_GATEWAY_TOKEN='<PASTE_ROTATED_TOKEN>'");
    const dir = await writeBundle(bundle);
    const binDir = path.join(dir, 'fakebin');
    await writeFakeTools(binDir, path.join(dir, 'calls.log'));
    const result = spawnSync('bash', [path.join(dir, BUNDLE_FILES.script)], {
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
      encoding: 'utf8',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('EDGE_GATEWAY_TOKEN');
    expect(await exists(path.join(dir, 'calls.log'))).toBe(false);
  });
});

describe('On-prem stack is self-contained (air-gapped copy of deploy/onprem)', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));

  it('ships byte-identical copies of the Grafana dashboards', async () => {
    const source = path.join(repoRoot, 'monitoring/grafana/dashboards');
    const copy = path.join(repoRoot, 'deploy/onprem/monitoring/grafana/dashboards');
    const names = (await fs.readdir(source)).filter((n) => n.endsWith('.json')).sort();
    expect((await fs.readdir(copy)).filter((n) => n.endsWith('.json')).sort()).toEqual(names);
    const digest = async (file: string) =>
      createHash('sha256').update(await fs.readFile(file)).digest('hex');
    for (const name of names) {
      expect(await digest(path.join(copy, name)), name).toBe(await digest(path.join(source, name)));
    }
  });

  it('mounts nothing from outside deploy/onprem', async () => {
    for (const file of ['docker-compose.yml', 'docker-compose.observability.yml']) {
      const text = await fs.readFile(path.join(repoRoot, 'deploy/onprem', file), 'utf8');
      expect(text, file).not.toMatch(/^\s+- \.\.\//m);
    }
  });
});
