/**
 * Syncs code-derived badges, in the PLCLake palette (Midnight #0B1622, Steel #16324F, Brass
 * #C88A1E; see docs/en/project/brand.md), into README.md (EN) and README.it.md (IT) between
 * <!-- BADGES:START --> and <!-- BADGES:END --> markers.
 *
 * Three rows, every badge a link: project status (CI, docs, release, licence), the stack the
 * code actually runs on (versions read from the Dockerfiles, Compose and the OpenAPI document),
 * and what PLCLake connects to. Badges link to the documentation page that explains them, in
 * the language of the README.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateOpenApiSpec } from '../src/apiSchemas.ts';
import { APP_META } from '../src/config/appMeta.ts';
import type { SupportedLanguage } from '../src/i18n/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const BADGES_START = '<!-- BADGES:START -->';
const BADGES_END = '<!-- BADGES:END -->';

const MIDNIGHT = '0B1622';
const STEEL = '16324F';
const BRASS = 'C88A1E';

const REPO_URL = 'https://github.com/salvo8519/plclake';
const DOCS_URL = 'https://salvo8519.github.io/plclake/';

export interface CodeMetrics {
  appVersion: string;
  openapiVersion: string;
  endpointCount: number;
  nodeMajor: string;
  pythonVersion: string;
  postgresMajor: string;
  hasCiWorkflow: boolean;
  hasDocsWorkflow: boolean;
}

function readIfExists(rel: string): string {
  const file = path.join(ROOT_DIR, rel);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '';
}

/** First capture of `pattern` in a repository file, or `fallback`. */
function versionFrom(rel: string, pattern: RegExp, fallback: string): string {
  return pattern.exec(readIfExists(rel))?.[1] ?? fallback;
}

export function collectCodeMetrics(): CodeMetrics {
  const spec = generateOpenApiSpec(undefined, 'en') as {
    openapi?: string;
    paths?: Record<string, Record<string, unknown>>;
  };

  const httpMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
  let endpointCount = 0;
  for (const pathItem of Object.values(spec.paths ?? {})) {
    for (const method of Object.keys(pathItem ?? {})) {
      if (httpMethods.has(method.toLowerCase())) endpointCount += 1;
    }
  }

  return {
    appVersion: APP_META.version,
    openapiVersion: spec.openapi ?? '3.1.0',
    endpointCount,
    nodeMajor: versionFrom('Dockerfile', /^FROM node:(\d+)/m, 'n/a'),
    pythonVersion: versionFrom(
      'project_repo/machine-logs-ml-pipeline/src/Dockerfile',
      /^FROM python:(\d+\.\d+)/m,
      'n/a'
    ),
    postgresMajor: versionFrom('deploy/onprem/docker-compose.yml', /image:\s*postgres:(\d+)/, 'n/a'),
    hasCiWorkflow: fs.existsSync(path.join(ROOT_DIR, '.github/workflows/ci.yml')),
    hasDocsWorkflow: fs.existsSync(path.join(ROOT_DIR, '.github/workflows/docs.yml')),
  };
}

function encodeShieldSegment(value: string): string {
  return encodeURIComponent(value.replace(/-/g, '--').replace(/_/g, '__'));
}

function shieldUrl(label: string, message: string, color: string): string {
  const pathPart = `${encodeShieldSegment(label)}-${encodeShieldSegment(message)}-${color}`;
  const params = new URLSearchParams({ style: 'flat-square', labelColor: MIDNIGHT });
  return `https://img.shields.io/badge/${pathPart}?${params.toString()}`;
}

function linkedBadge(href: string, alt: string, src: string): string {
  return `<a href="${href}"><img src="${src}" alt="${alt}" /></a>`;
}

function shield(href: string, alt: string, label: string, message: string, color = STEEL): string {
  return linkedBadge(href, alt, shieldUrl(label, message, color));
}

export function buildBadgesBlock(lang: SupportedLanguage, metrics: CodeMetrics = collectCodeMetrics()): string {
  const isIt = lang === 'it';
  // Pages that exist in both languages; English-only project pages stay on the English site.
  const docs = (page: string) => `${DOCS_URL}${isIt ? 'it/' : ''}${page}`;

  const status: string[] = [];
  if (metrics.hasCiWorkflow) {
    status.push(
      linkedBadge(`${REPO_URL}/actions/workflows/ci.yml`, 'CI', `${REPO_URL}/actions/workflows/ci.yml/badge.svg`)
    );
  }
  if (metrics.hasDocsWorkflow) {
    status.push(linkedBadge(docs(''), 'Docs', `${REPO_URL}/actions/workflows/docs.yml/badge.svg`));
  }
  status.push(
    shield(`${DOCS_URL}project/release-notes/`, 'Release', isIt ? 'versione' : 'release', `v${metrics.appVersion}`, BRASS),
    shield('LICENSE', 'License', isIt ? 'licenza' : 'license', 'Apache-2.0', BRASS)
  );

  const stack = [
    shield(docs('getting-started/installation/'), 'Node.js', 'Node.js', metrics.nodeMajor),
    shield(docs('guides/edge-gateway/'), 'Python', 'edge gateway', `Python ${metrics.pythonVersion}`),
    shield(docs('concepts/hot-cold-storage/'), 'PostgreSQL', 'PostgreSQL', metrics.postgresMajor),
    shield(
      docs('reference/api/'),
      'OpenAPI',
      'OpenAPI',
      `${metrics.openapiVersion} · ${metrics.endpointCount} ${isIt ? 'operazioni' : 'operations'}`
    ),
    shield(docs('guides/deploy-on-premise/'), 'Deploy', 'deploy', 'Docker Compose · Helm'),
  ];

  const scope = [
    shield(docs('reference/plc-types/'), 'Protocols', isIt ? 'protocolli' : 'protocols', 'OPC UA · Modbus TCP · MQTT · HTTP'),
    shield(docs('data/bi-grafana-power-bi/'), 'BI', 'BI', 'Grafana · Power BI'),
    shield(docs(''), 'Docs EN IT', 'docs', 'English · Italiano'),
  ];

  const row = (badges: string[]) => badges.map((b) => `  ${b}`);
  return [
    BADGES_START,
    '<p align="center">',
    ...row(status),
    '  <br />',
    ...row(stack),
    '  <br />',
    ...row(scope),
    '</p>',
    BADGES_END,
  ].join('\n');
}

export function replaceBadgesSection(content: string, newBlock: string): string {
  const startIdx = content.indexOf(BADGES_START);
  const endIdx = content.indexOf(BADGES_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing ${BADGES_START} ... ${BADGES_END} markers.`);
  }
  return `${content.slice(0, startIdx)}${newBlock}${content.slice(endIdx + BADGES_END.length)}`;
}

export function extractBadgesSection(content: string): string | null {
  const startIdx = content.indexOf(BADGES_START);
  const endIdx = content.indexOf(BADGES_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return null;
  return content.slice(startIdx, endIdx + BADGES_END.length);
}

function syncPackageJsonMeta() {
  const pkgPath = path.join(ROOT_DIR, 'package.json');
  const pkgRaw = fs.readFileSync(pkgPath, 'utf-8');
  const pkg = JSON.parse(pkgRaw) as { name?: string; version?: string };
  if (pkg.version !== APP_META.version || pkg.name !== APP_META.slug) {
    pkg.name = APP_META.slug;
    pkg.version = APP_META.version;
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf-8');
    console.log(`[sync:badges] Synced package.json -> ${APP_META.slug}@${APP_META.version}`);
  }
}

function syncHelmChartVersion() {
  const chartPath = path.join(ROOT_DIR, 'deploy/helm/plclake/Chart.yaml');
  if (!fs.existsSync(chartPath)) return;
  const original = fs.readFileSync(chartPath, 'utf-8');
  const updated = original
    .replace(/^version:\s*.+$/m, `version: ${APP_META.version}`)
    .replace(/^appVersion:\s*.+$/m, `appVersion: "${APP_META.version}"`);
  if (updated !== original) {
    fs.writeFileSync(chartPath, updated, 'utf-8');
    console.log(`[sync:badges] Synced deploy/helm/plclake/Chart.yaml -> ${APP_META.version}`);
  }
}

function main() {
  syncPackageJsonMeta();
  syncHelmChartVersion();
  const metrics = collectCodeMetrics();
  const targets: Array<{ file: string; lang: SupportedLanguage }> = [
    { file: path.join(ROOT_DIR, 'README.md'), lang: 'en' },
    { file: path.join(ROOT_DIR, 'README.it.md'), lang: 'it' },
  ];

  for (const target of targets) {
    if (!fs.existsSync(target.file)) {
      throw new Error(`Target README not found: ${target.file}`);
    }
    const original = fs.readFileSync(target.file, 'utf-8');
    const updated = replaceBadgesSection(original, buildBadgesBlock(target.lang, metrics));
    fs.writeFileSync(target.file, updated, 'utf-8');
    console.log(`[sync:badges] Updated ${path.basename(target.file)} (${target.lang.toUpperCase()})`);
  }

  console.log(
    `[sync:badges] Metrics -> ${APP_META.name} v${metrics.appVersion}, ${metrics.endpointCount} OpenAPI operations, Node.js ${metrics.nodeMajor}, Python ${metrics.pythonVersion}, PostgreSQL ${metrics.postgresMajor}.`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
