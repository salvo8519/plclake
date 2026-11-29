import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateOpenApiSpec } from '../src/apiSchemas.ts';
import { createApp } from '../server.ts';

/**
 * The OpenAPI contract must describe every business route the server mounts, so that Scalar,
 * generated clients and integrators see the whole API. Routes are read from the live Express
 * router (as in route_table.test.ts) and compared with the paths of generateOpenApiSpec().
 */
interface Layer {
  name: string;
  regexp?: RegExp;
  route?: { path: string; methods: Record<string, boolean>; stack: { name: string }[] };
  handle?: { stack?: Layer[] };
}

interface MountedRoute {
  key: string;
  chain: string;
}

/** Routes intentionally outside the contract, each with its reason. */
const NOT_IN_SPEC: Record<string, string> = {
  'GET /api/v1/openapi.json': 'the contract itself',
  'GET /version': 'alias of GET /api/v1/version',
  'GET /metrics': 'alias of GET /api/v1/metrics',
};

function routerPrefix(regexp: RegExp | undefined): string | null {
  const source = String(regexp);
  if (source === '/^\\/?(?=\\/|$)/i') return '';
  const match = source.match(/^\/\^(.*)\\\/\?\(\?=\\\/\|\$\)\/i$/);
  return match ? match[1].replace(/\\\//g, '/') : null;
}

function collectRoutes(stack: Layer[], prefix: string, out: MountedRoute[]): void {
  for (const layer of stack) {
    if (layer.route) {
      const openApiPath = `${prefix}${layer.route.path}`.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      for (const method of Object.keys(layer.route.methods)) {
        out.push({
          key: `${method.toUpperCase()} ${openApiPath}`,
          chain: layer.route.stack.map((s) => s.name || 'anonymous').join(' > '),
        });
      }
    } else if (layer.handle?.stack && prefix === '') {
      const nested = routerPrefix(layer.regexp);
      if (nested !== null) collectRoutes(layer.handle.stack, nested, out);
    }
  }
}

function specOperations(lang: 'en' | 'it'): Map<string, string> {
  const spec = generateOpenApiSpec(undefined, lang) as {
    paths?: Record<string, Record<string, { summary?: string }>>;
  };
  const ops = new Map<string, string>();
  for (const [p, item] of Object.entries(spec.paths ?? {})) {
    for (const [method, op] of Object.entries(item ?? {})) {
      ops.set(`${method.toUpperCase()} ${p}`, op?.summary ?? '');
    }
  }
  return ops;
}

let mounted: MountedRoute[] = [];

beforeAll(async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-openapi-routes-'));
  const { app, drainPendingWrites } = await createApp({ rootDir: tmpDir, mountFrontend: false });
  const routes: MountedRoute[] = [];
  collectRoutes((app as unknown as { _router: { stack: Layer[] } })._router.stack, '', routes);
  // Only the API surface: the probe router at the root and everything under /api/v1.
  mounted = routes.filter(
    (r) => r.key.includes(' /api/v1/') || /^(GET) \/(healthz|readyz|version|metrics)$/.test(r.key)
  );
  await drainPendingWrites();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

afterAll(() => {
  mounted = [];
});

describe('OpenAPI contract coverage', () => {
  it('documents every mounted API route', () => {
    const ops = specOperations('en');
    const missing = mounted
      .map((r) => r.key)
      .filter((key) => !ops.has(key) && !(key in NOT_IN_SPEC));
    expect(missing, `Routes missing from src/apiSchemas.ts:\n  ${missing.join('\n  ')}`).toEqual([]);
  });

  it('documents no route that the server does not mount', () => {
    const keys = new Set(mounted.map((r) => r.key));
    const phantom = [...specOperations('en').keys()].filter((key) => !keys.has(key));
    expect(phantom, `Operations in the spec without a route:\n  ${phantom.join('\n  ')}`).toEqual([]);
  });

  it('states in each summary the scope that the route enforces', () => {
    const chains = new Map(mounted.map((r) => [r.key, r.chain]));
    const wrong: string[] = [];
    for (const lang of ['en', 'it'] as const) {
      for (const [key, summary] of specOperations(lang)) {
        const stated = summary.match(/\(scope: ([a-z]+)\)\s*$/)?.[1];
        if (!stated) continue;
        const enforced = chains.get(key)?.match(/requireScope\(([a-z]+)/)?.[1] ?? 'none';
        if (stated !== enforced) wrong.push(`${lang} ${key}: summary says ${stated}, route enforces ${enforced}`);
      }
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
  });
});
