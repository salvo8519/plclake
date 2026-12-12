/**
 * Syncs code-derived badges, in the PLCLake palette (Midnight #0B1622, Steel #16324F, Brass
 * #C88A1E; see docs/en/project/brand.md), into README.md (EN) and README.it.md (IT) between
 * <!-- BADGES:START --> and <!-- BADGES:END --> markers.
 *
 * Static badges are rendered as self-hosted flat-square SVGs under docs/_shared/assets/badges/
 * instead of relying on external img.shields.io calls that intermittently fail through GitHub's
 * Camo image proxy. Live workflow status badges (CI and Docs) stay served directly by GitHub.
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
export const BADGES_ASSET_REL_DIR = 'docs/_shared/assets/badges';

const MIDNIGHT = '#0B1622';
const STEEL = '#16324F';
const BRASS = '#C88A1E';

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

export interface LocalBadgeSpec {
  filename: string;
  href: string;
  alt: string;
  label: string;
  message: string;
  color: string;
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

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Approximate Verdana 11px width in pixels, slightly generous so glyphs never clip across OS font renderers. */
function measureBadgeTextPx(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (ch === ' ') width += 4.2;
    else if ('ilI.,·!|:;'.includes(ch)) width += 3.6;
    else if ('fjrt()-/'.includes(ch)) width += 4.6;
    else if ('mwMW@'.includes(ch)) width += 9.8;
    else if ('ABCDEFGHKNOPQRSTUVXYZ'.includes(ch)) width += 7.8;
    else if ('0123456789'.includes(ch)) width += 7.0;
    else width += 6.7;
  }
  return Math.ceil(width);
}

/** Generates a crisp 20px-tall flat-square SVG badge matching GitHub workflow badge proportions. */
export function renderFlatSquareBadgeSvg(label: string, message: string, color: string): string {
  const padX = 14;
  const labelW = measureBadgeTextPx(label) + padX;
  const msgW = measureBadgeTextPx(message) + padX;
  const totalW = labelW + msgW;
  const labelX = (labelW / 2) * 10;
  const msgX = (labelW + msgW / 2) * 10;
  const title = escapeXml(`${label}: ${message}`);
  const safeLabel = escapeXml(label);
  const safeMsg = escapeXml(message);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="20" role="img" aria-label="${title}">`,
    `  <title>${title}</title>`,
    `  <g shape-rendering="crispEdges">`,
    `    <rect width="${labelW}" height="20" fill="${MIDNIGHT}" />`,
    `    <rect x="${labelW}" width="${msgW}" height="20" fill="${color}" />`,
    `  </g>`,
    `  <g fill="#FFFFFF" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">`,
    `    <text x="${labelX}" y="140" transform="scale(.1)" fill="#FFFFFF">${safeLabel}</text>`,
    `    <text x="${msgX}" y="140" transform="scale(.1)" fill="#FFFFFF">${safeMsg}</text>`,
    `  </g>`,
    `</svg>`,
    '',
  ].join('\n');
}

function linkedBadge(href: string, alt: string, src: string): string {
  return `<a href="${href}"><img src="${src}" alt="${alt}" /></a>`;
}

export function getLocalBadgeSpecs(
  lang: SupportedLanguage,
  metrics: CodeMetrics = collectCodeMetrics()
): { status: LocalBadgeSpec[]; stack: LocalBadgeSpec[]; scope: LocalBadgeSpec[] } {
  const isIt = lang === 'it';
  // Pages that exist in both languages; English-only project pages stay on the English site.
  const docs = (page: string) => `${DOCS_URL}${isIt ? 'it/' : ''}${page}`;

  const status: LocalBadgeSpec[] = [
    {
      filename: isIt ? 'release-it.svg' : 'release-en.svg',
      href: `${DOCS_URL}project/release-notes/`,
      alt: isIt ? `Versione v${metrics.appVersion}` : `Release v${metrics.appVersion}`,
      label: isIt ? 'versione' : 'release',
      message: `v${metrics.appVersion}`,
      color: BRASS,
    },
    {
      filename: isIt ? 'license-it.svg' : 'license-en.svg',
      href: 'LICENSE',
      alt: isIt ? 'Licenza Apache-2.0' : 'License Apache-2.0',
      label: isIt ? 'licenza' : 'license',
      message: 'Apache-2.0',
      color: BRASS,
    },
  ];

  const stack: LocalBadgeSpec[] = [
    {
      filename: 'node.svg',
      href: docs('getting-started/installation/'),
      alt: `Node.js ${metrics.nodeMajor}`,
      label: 'Node.js',
      message: metrics.nodeMajor,
      color: STEEL,
    },
    {
      filename: 'python.svg',
      href: docs('guides/edge-gateway/'),
      alt: `Edge Gateway Python ${metrics.pythonVersion}`,
      label: 'edge gateway',
      message: `Python ${metrics.pythonVersion}`,
      color: STEEL,
    },
    {
      filename: 'postgres.svg',
      href: docs('concepts/hot-cold-storage/'),
      alt: `PostgreSQL ${metrics.postgresMajor}`,
      label: 'PostgreSQL',
      message: metrics.postgresMajor,
      color: STEEL,
    },
    {
      filename: isIt ? 'openapi-it.svg' : 'openapi-en.svg',
      href: docs('reference/api/'),
      alt: `OpenAPI ${metrics.openapiVersion}`,
      label: 'OpenAPI',
      message: `${metrics.openapiVersion} · ${metrics.endpointCount} ${isIt ? 'operazioni' : 'operations'}`,
      color: STEEL,
    },
    {
      filename: 'deploy.svg',
      href: docs('guides/deploy-on-premise/'),
      alt: 'Docker Compose & Helm',
      label: 'deploy',
      message: 'Docker Compose · Helm',
      color: STEEL,
    },
  ];

  const scope: LocalBadgeSpec[] = [
    {
      filename: isIt ? 'protocols-it.svg' : 'protocols-en.svg',
      href: docs('reference/plc-types/'),
      alt: isIt ? 'Protocolli industriali' : 'Industrial protocols',
      label: isIt ? 'protocolli' : 'protocols',
      message: 'OPC UA · Modbus TCP · MQTT · HTTP',
      color: STEEL,
    },
    {
      filename: 'bi.svg',
      href: docs('data/bi-grafana-power-bi/'),
      alt: 'Grafana & Power BI',
      label: 'BI',
      message: 'Grafana · Power BI',
      color: STEEL,
    },
    {
      filename: 'docs.svg',
      href: docs(''),
      alt: 'Docs English / Italiano',
      label: 'docs',
      message: 'English · Italiano',
      color: STEEL,
    },
  ];

  return { status, stack, scope };
}

/** All unique local SVG badges across English and Italian READMEs. */
export function collectExpectedBadgeSvgs(metrics: CodeMetrics = collectCodeMetrics()): Map<string, string> {
  const svgs = new Map<string, string>();
  for (const lang of ['en', 'it'] as const) {
    const groups = getLocalBadgeSpecs(lang, metrics);
    for (const spec of [...groups.status, ...groups.stack, ...groups.scope]) {
      if (!svgs.has(spec.filename)) {
        svgs.set(spec.filename, renderFlatSquareBadgeSvg(spec.label, spec.message, spec.color));
      }
    }
  }
  return svgs;
}

export function buildBadgesBlock(lang: SupportedLanguage, metrics: CodeMetrics = collectCodeMetrics()): string {
  const groups = getLocalBadgeSpecs(lang, metrics);
  const toLocalLink = (spec: LocalBadgeSpec) =>
    linkedBadge(spec.href, spec.alt, `${BADGES_ASSET_REL_DIR}/${spec.filename}`);

  const status: string[] = [];
  if (metrics.hasCiWorkflow) {
    status.push(
      linkedBadge(`${REPO_URL}/actions/workflows/ci.yml`, 'CI', `${REPO_URL}/actions/workflows/ci.yml/badge.svg`)
    );
  }
  if (metrics.hasDocsWorkflow) {
    status.push(
      linkedBadge(`${REPO_URL}/actions/workflows/docs.yml`, 'Docs', `${REPO_URL}/actions/workflows/docs.yml/badge.svg`)
    );
  }
  status.push(...groups.status.map(toLocalLink));

  const stack = groups.stack.map(toLocalLink);
  const scope = groups.scope.map(toLocalLink);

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

function syncBadgeSvgAssets(metrics: CodeMetrics): number {
  const outDir = path.join(ROOT_DIR, BADGES_ASSET_REL_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  const expected = collectExpectedBadgeSvgs(metrics);

  for (const existing of fs.readdirSync(outDir)) {
    if (existing.endsWith('.svg') && !expected.has(existing)) {
      fs.unlinkSync(path.join(outDir, existing));
    }
  }
  for (const [filename, svg] of expected) {
    fs.writeFileSync(path.join(outDir, filename), svg, 'utf-8');
  }
  return expected.size;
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
  const svgCount = syncBadgeSvgAssets(metrics);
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
    `[sync:badges] Generated ${svgCount} local SVG badges -> ${APP_META.name} v${metrics.appVersion}, ${metrics.endpointCount} OpenAPI operations, Node.js ${metrics.nodeMajor}, Python ${metrics.pythonVersion}, PostgreSQL ${metrics.postgresMajor}.`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
