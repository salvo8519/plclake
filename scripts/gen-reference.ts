/**
 * Generates the reference sections of the documentation from the code, in English and Italian.
 *
 *   npm run docs:gen              # rewrite every generated section in docs/en and docs/it
 *   npm run docs:gen -- --check   # fail if a committed section differs (run by check:docs)
 *
 * A generated section sits between HTML comment markers, invisible on the site:
 *
 *   <!-- BEGIN GENERATED: api-endpoints -->
 *   ...
 *   <!-- END GENERATED -->
 *
 * Markers on one line produce inline text (used for the version). Each generator has a home
 * page where its section must exist; the same section may also appear on other pages. The
 * data is language-neutral; table headers and fixed words come from i18n/it.yaml (labels).
 * Descriptions written in the code (DDL comments, schema descriptions, metric help, .env.example
 * comments) are English; their Italian text comes from i18n/it.yaml (descriptions), keyed by a
 * stable id (see describedItems), with the English text as fallback. An Italian description
 * whose id no longer exists fails the run; items without one are only counted. Each Italian
 * description is locked to the hash of the English text it translates
 * (i18n/it.descriptions.lock.json): when the English text changes the run fails until the
 * Italian text is reviewed and `npm run docs:rehash -- --descriptions <id>` updates the lock.
 * Every .env.example variable needs its own description (checkEnvDescriptions).
 * Generated sections are excluded from the source_hash of the Italian pages, because both
 * languages are written here.
 *
 * Sources:
 * - api-endpoints, scope-operations: generateOpenApiSpec() (summaries, in each language) and
 *   tests/__snapshots__/route-table.txt (scopes, capabilities, rate limits; kept equal to the
 *   live router by tests/route_table.test.ts).
 * - role-policy: DEFAULT_ROLE_PERMISSIONS, ADMIN_FULL_POLICY and roleToApiScope (src/authAudit.ts).
 * - env-server, env-edge: .env.example and project_repo/machine-logs-ml-pipeline/.env.example,
 *   with a coverage check against the variables the code reads.
 * - plc-types, plc-enums: BUILTIN_MACHINE_CATALOG, AVAILABLE_OUTPUT_FIELDS (src/machineCatalog.ts)
 *   and the enums of src/apiSchemas.ts.
 * - telemetry-envelope: the TelemetryEnvelopeStrict schema of the OpenAPI document.
 * - feature-table, bi-views: BOOTSTRAP_DDL (src/db.ts); column comments and the comment block
 *   above each view are the descriptions.
 * - metrics: the Prometheus exposition of PlatformMetricsRegistry (src/observability.ts).
 * - version, api-operation-count: config/app.json and the OpenAPI document.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUTH_MODES,
  BA_FORMULAS,
  DOMAINS,
  generateOpenApiSpec,
  PROTOCOLS,
  TOPOLOGIES,
} from '../src/apiSchemas.ts';
import { ADMIN_FULL_POLICY, DEFAULT_ROLE_PERMISSIONS, roleToApiScope } from '../src/authAudit.ts';
import { APP_META } from '../src/config/appMeta.ts';
import { BOOTSTRAP_DDL } from '../src/db.ts';
import { AVAILABLE_OUTPUT_FIELDS, BUILTIN_MACHINE_CATALOG } from '../src/machineCatalog.ts';
import { PlatformMetricsRegistry } from '../src/observability.ts';
import type { UserRole } from '../src/types/pipeline.ts';
import YAML from 'yaml';
import { DOCS_DIR, listPages, loadItalianConfig, ROOT_DIR } from './lib/docs-i18n.ts';

type Lang = 'en' | 'it';

const BLOCK = /<!-- BEGIN GENERATED: ([a-z0-9-]+) -->([\s\S]*?)<!-- END GENERATED -->/g;
const SERVER_ENV_EXAMPLE = '.env.example';
const EDGE_ENV_EXAMPLE = 'project_repo/machine-logs-ml-pipeline/.env.example';
const EDGE_SRC = 'project_repo/machine-logs-ml-pipeline/src';

/** Variables read by the server that are not configuration, with the reason. */
const SERVER_ENV_ALLOWLIST: Record<string, string> = {
  VITEST: 'set by the test runner',
  LOG_IN_TEST: 'test-only switch for log output',
  APP_BUILD_SHA: 'set by the container image build (Dockerfile ARG)',
  APP_BUILD_TIME: 'set by the container image build (Dockerfile ARG)',
};

// ---------------------------------------------------------------------------------------------
// Labels

let itLabels: Record<string, string> | null = null;
const missingLabels = new Set<string>();

function t(lang: Lang, text: string): string {
  if (lang === 'en') return text;
  itLabels ??= (loadItalianConfig() as unknown as { labels?: Record<string, string> }).labels ?? {};
  const translated = itLabels[text];
  if (translated === undefined) {
    missingLabels.add(text);
    return text;
  }
  return translated;
}

// ---------------------------------------------------------------------------------------------
// Descriptions

let itDescriptions: Record<string, string> | null = null;

function italianDescriptions(): Record<string, string> {
  itDescriptions ??=
    (loadItalianConfig() as unknown as { descriptions?: Record<string, string> }).descriptions ?? {};
  return itDescriptions;
}

/**
 * Description of a generated item in the given language. `id` is the stable key of the item in
 * i18n/it.yaml (descriptions): the Italian text is used when present, the English one otherwise.
 */
function describe(lang: Lang, id: string, english: string): string {
  if (lang === 'en') return english;
  return italianDescriptions()[id] ?? english;
}

function cell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function table(headers: string[], rows: string[][]): string {
  return [
    `| ${headers.map(cell).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

const code = (s: string) => (s ? `\`${s}\`` : '');
const yesNo = (lang: Lang, v: boolean) => t(lang, v ? 'yes' : 'no');

// ---------------------------------------------------------------------------------------------
// Data sources

interface RouteInfo {
  scope: string | null;
  capabilities: string[];
  conditionalCapabilities: string[];
  rateLimit: string | null;
}

/** Scope, capability and rate limit of every mounted route, from the route-table snapshot. */
function loadRouteTable(): Map<string, RouteInfo> {
  const file = path.join(ROOT_DIR, 'tests/__snapshots__/route-table.txt');
  const routes = new Map<string, RouteInfo>();
  let prefix: string | null = null;
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    const router = line.match(/^ROUTER (\S+)$/);
    if (router) {
      prefix = router[1] === '/' ? '' : router[1].replace(/\/$/, '');
      continue;
    }
    if (!line.startsWith(' ')) {
      if (!line.startsWith('ROUTER')) prefix = null;
      continue;
    }
    const route = line.match(/^ {2}([A-Z,]+) (\S+) {2}\[(.*)\]$/);
    if (!route || prefix === null) continue;
    const [, methods, routePath, chain] = route;
    const info: RouteInfo = { scope: null, capabilities: [], conditionalCapabilities: [], rateLimit: null };
    for (const step of chain.split(' > ')) {
      // Role requirements: a capability name, or `view:<id>` (console view of the role matrix).
      const scope = step.match(/^requireScope\(([a-z]+)(?:, ([A-Za-z]+|view:[a-z_]+))?\)( if scope=admin)?$/);
      if (scope) {
        if (scope[3]) {
          if (scope[2]) info.conditionalCapabilities.push(scope[2]);
        } else {
          info.scope ??= scope[1];
          if (scope[2]) info.capabilities.push(scope[2]);
        }
      }
      const limit = step.match(/^rateLimit\(([a-z-]+)\)$/);
      if (limit) info.rateLimit = limit[1];
    }
    const openApiPath = `${prefix}${routePath}`.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    for (const method of methods.split(',')) routes.set(`${method} ${openApiPath}`, info);
  }
  return routes;
}

interface Operation {
  key: string;
  method: string;
  path: string;
  summary: string;
}

function operations(lang: Lang): Operation[] {
  const spec = generateOpenApiSpec(undefined, lang) as {
    paths?: Record<string, Record<string, { summary?: string }>>;
  };
  const out: Operation[] = [];
  for (const [p, item] of Object.entries(spec.paths ?? {})) {
    for (const [method, op] of Object.entries(item ?? {})) {
      const m = method.toUpperCase();
      out.push({ key: `${m} ${p}`, method: m, path: p, summary: op?.summary ?? '' });
    }
  }
  return out;
}

interface EnvEntry {
  name: string;
  value: string;
  optional: boolean;
  description: string;
}

interface EnvSection {
  title: string;
  /** Comment block right under the `## Title` line, closed by a blank line ('' when absent). */
  intro: string;
  entries: EnvEntry[];
}

/** Stable slug of a section title, used in the description id of its introduction. */
export function envSectionSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Parses the documented .env.example format (see the header of the file): `## Title` opens a
 * section; a comment block before its first variable, closed by a blank line, is the section
 * introduction; the comment lines directly above a variable are its description.
 */
export function parseEnvExample(file: string): EnvSection[] {
  const lines = fs.readFileSync(path.join(ROOT_DIR, file), 'utf-8').split('\n');
  const sections: EnvSection[] = [];
  let current: EnvSection | null = null;
  let comments: string[] = [];
  const assignment = /^([A-Z][A-Z0-9_]*)=(.*)$/;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === '') {
      if (current && current.entries.length === 0 && current.intro === '' && comments.length > 0) {
        current.intro = comments.join(' ');
      }
      comments = [];
      continue;
    }
    if (line.startsWith('## ')) {
      current = { title: line.slice(3).trim(), intro: '', entries: [] };
      sections.push(current);
      comments = [];
      continue;
    }
    if (line.startsWith('#')) {
      const body = line.replace(/^#\s?/, '');
      const commented = body.match(assignment);
      if (commented) {
        // A commented assignment followed by the same variable is an example value.
        const next = lines.slice(i + 1).find((l) => !l.trim().startsWith('#') || l.trim() === '');
        if (next?.trim().match(assignment)?.[1] === commented[1]) {
          comments.push(`Example: \`${commented[2]}\``);
          continue;
        }
        if (current) {
          current.entries.push({
            name: commented[1],
            value: commented[2],
            optional: true,
            description: comments.join(' '),
          });
        }
        comments = [];
        continue;
      }
      comments.push(body);
      continue;
    }
    const set = line.match(assignment);
    if (set && current) {
      current.entries.push({ name: set[1], value: set[2], optional: false, description: comments.join(' ') });
    }
    comments = [];
  }
  return sections;
}

function walk(dir: string, ext: RegExp): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', '__pycache__'].includes(entry.name)) out.push(...walk(full, ext));
    } else if (ext.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Environment variables read by the server code (src/**, server.ts). */
export function serverEnvReads(): Map<string, string> {
  const files = [...walk(path.join(ROOT_DIR, 'src'), /\.ts$/), path.join(ROOT_DIR, 'server.ts')];
  const patterns = [
    /\bprocess\.env\.([A-Z][A-Z0-9_]*)/g,
    /\bprocess\.env\[['"]([A-Z][A-Z0-9_]*)['"]\]/g,
    /(?<![.\w])env\.([A-Z][A-Z0-9_]*)/g,
    /\b[a-zA-Z]*Env:\s*['"]([A-Z][A-Z0-9_]*)['"]/g,
  ];
  const found = new Map<string, string>();
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf-8');
    for (const re of patterns) {
      for (const m of text.matchAll(re)) {
        if (!found.has(m[1])) found.set(m[1], path.relative(ROOT_DIR, file));
      }
    }
  }
  return found;
}

/** Environment variables read by the Python edge gateway, simulator and dataset builder. */
export function edgeEnvReads(): Map<string, string> {
  const found = new Map<string, string>();
  const re = /os\.(?:getenv\(|environ\.get\(|environ\[)\s*['"]([A-Z][A-Z0-9_]*)['"]/g;
  for (const file of walk(path.join(ROOT_DIR, EDGE_SRC), /\.py$/)) {
    for (const m of fs.readFileSync(file, 'utf-8').matchAll(re)) {
      if (!found.has(m[1])) found.set(m[1], path.relative(ROOT_DIR, file));
    }
  }
  return found;
}

/** Every variable the code reads is listed in its .env.example (or allowlisted with a reason). */
export function checkEnvCoverage(): string[] {
  const errors: string[] = [];
  const listed = (file: string) =>
    new Set(parseEnvExample(file).flatMap((s) => s.entries.map((e) => e.name)));
  const server = listed(SERVER_ENV_EXAMPLE);
  for (const [name, file] of serverEnvReads()) {
    if (!server.has(name) && !(name in SERVER_ENV_ALLOWLIST)) {
      errors.push(`${name} is read in ${file} but not listed in ${SERVER_ENV_EXAMPLE}. Add it with a comment.`);
    }
  }
  const edge = listed(EDGE_ENV_EXAMPLE);
  for (const [name, file] of edgeEnvReads()) {
    if (!edge.has(name)) {
      errors.push(`${name} is read in ${file} but not listed in ${EDGE_ENV_EXAMPLE}. Add it with a comment.`);
    }
  }
  return errors;
}

interface DdlColumn {
  name: string;
  type: string;
  nullable: boolean;
  defaultValue: string;
  primaryKey: boolean;
  description: string;
}

function ddlTable(name: string): DdlColumn[] {
  const start = BOOTSTRAP_DDL.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`);
  if (start < 0) throw new Error(`Table ${name} not found in BOOTSTRAP_DDL (src/db.ts).`);
  const body = BOOTSTRAP_DDL.slice(BOOTSTRAP_DDL.indexOf('(', start) + 1, BOOTSTRAP_DDL.indexOf('\n);', start));
  const columns: DdlColumn[] = [];
  let primary: string[] = [];
  for (const raw of body.split('\n')) {
    const [sql, comment = ''] = raw.split('--');
    const line = sql.trim().replace(/,$/, '');
    if (!line) continue;
    const pk = line.match(/^PRIMARY KEY \((.+)\)$/);
    if (pk) {
      primary = pk[1].split(',').map((c) => c.trim());
      continue;
    }
    const col = line.match(/^([a-z_][a-z0-9_]*) (.+?)(?: (NOT NULL))?(?: DEFAULT (.+))?$/);
    if (!col) continue;
    let type = col[2];
    let notNull = Boolean(col[3]);
    if (/ NOT NULL$/.test(type)) {
      type = type.replace(/ NOT NULL$/, '');
      notNull = true;
    }
    columns.push({
      name: col[1],
      type,
      nullable: !notNull,
      defaultValue: col[4] ?? '',
      primaryKey: false,
      description: comment.trim(),
    });
  }
  for (const c of columns) c.primaryKey = primary.includes(c.name);
  return columns;
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts.map((p) => p.trim());
}

interface DdlView {
  name: string;
  source: string;
  columns: string[];
  description: string;
}

/**
 * The `--` comment block right above a statement of BOOTSTRAP_DDL, joined into one paragraph.
 * A leading `<name>:` is dropped, since the table already names the object.
 */
function ddlCommentBefore(index: number, name: string): string {
  const lines = BOOTSTRAP_DDL.slice(0, index).split('\n');
  lines.pop(); // text of the statement line before the match (empty)
  const block: string[] = [];
  while (lines.length > 0 && lines[lines.length - 1].trim().startsWith('--')) {
    block.unshift((lines.pop() as string).trim().replace(/^--\s?/, ''));
  }
  const joined = block.join(' ').trim();
  const text = joined.startsWith(`${name}:`) ? joined.slice(name.length + 1).trim() : joined;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function ddlViews(): DdlView[] {
  const views: DdlView[] = [];
  for (const m of BOOTSTRAP_DDL.matchAll(/CREATE OR REPLACE VIEW ([a-z_]+) AS\s+SELECT([\s\S]*?)\nFROM ([a-z_]+)/g)) {
    const columns = splitTopLevel(m[2]).map((item) => {
      const alias = item.match(/\bAS ([a-z_][a-z0-9_]*)$/);
      return alias ? alias[1] : item.trim();
    });
    views.push({ name: m[1], source: m[3], columns, description: ddlCommentBefore(m.index ?? 0, m[1]) });
  }
  return views;
}

interface MetricFamily {
  name: string;
  type: string;
  help: string;
  labels: string[];
}

function metricFamilies(): MetricFamily[] {
  const registry = new PlatformMetricsRegistry();
  registry.recordHttpRequest('GET', '/api/v1/health', 200, 1);
  registry.recordAlertDelivery('email', 'sent');
  registry.recordIngestionBatch(1, 1);
  registry.recordPersistenceFailure('audit_log');
  registry.setAuditLogEntries(1);
  const text = registry.renderPrometheusText({
    dbConnected: true,
    activeConnectionsCount: 1,
    featureRowsStored: 1,
    plantOeeAvailabilityPct: 100,
    plantFaultWindows: 0,
  });
  const families = new Map<string, MetricFamily>();
  for (const line of text.split('\n')) {
    const help = line.match(/^# HELP (\S+) (.*)$/);
    if (help) {
      families.set(help[1], { name: help[1], type: '', help: help[2], labels: [] });
      continue;
    }
    const type = line.match(/^# TYPE (\S+) (\S+)$/);
    if (type) {
      const fam = families.get(type[1]);
      if (fam) fam.type = type[2];
      continue;
    }
    const sample = line.match(/^([a-z_:][a-z0-9_:]*)(?:\{(.*)\})? /);
    if (!sample) continue;
    const fam =
      families.get(sample[1]) ?? families.get(sample[1].replace(/_(bucket|sum|count)$/, ''));
    if (!fam || !sample[2]) continue;
    for (const label of sample[2].matchAll(/([a-z_]+)="/g)) {
      if (!fam.labels.includes(label[1])) fam.labels.push(label[1]);
    }
  }
  return [...families.values()];
}

// ---------------------------------------------------------------------------------------------
// Renderers

function renderApiEndpoints(lang: Lang): string {
  const routes = loadRouteTable();
  const rows = operations(lang).map((op) => {
    const info = routes.get(op.key);
    if (!info) throw new Error(`${op.key} is in the OpenAPI spec but not in the route table snapshot.`);
    const caps = [
      ...info.capabilities.map(code),
      ...info.conditionalCapabilities.map((c) => `${code(c)} ${t(lang, '(admin keys only)')}`),
    ].join(', ');
    return [
      op.method,
      code(op.path),
      info.scope ? code(info.scope) : t(lang, 'none'),
      caps,
      info.rateLimit ? code(info.rateLimit) : '',
      op.summary,
    ];
  });
  return table(
    ['Method', 'Path', 'Scope', 'Role capability', 'Rate limit', 'Summary'].map((h) => t(lang, h)),
    rows
  );
}

function renderScopeOperations(lang: Lang): string {
  const routes = loadRouteTable();
  const groups = new Map<string, string[]>();
  for (const op of operations('en')) {
    const info = routes.get(op.key);
    if (!info) continue;
    const key = `${info.scope ?? ''}|${info.capabilities.join(',')}`;
    groups.set(key, [...(groups.get(key) ?? []), `${op.method} ${op.path}`]);
  }
  const order = ['', 'edge', 'read', 'admin'];
  const rows = [...groups.entries()]
    .sort(([a], [b]) => {
      const [sa, ca] = a.split('|');
      const [sb, cb] = b.split('|');
      return order.indexOf(sa) - order.indexOf(sb) || ca.localeCompare(cb);
    })
    .map(([key, ops]) => {
      const [scope, caps] = key.split('|');
      return [
        scope ? code(scope) : t(lang, 'none'),
        caps ? caps.split(',').map(code).join(', ') : '',
        ops.map(code).join('<br>'),
      ];
    });
  return table(['Scope', 'Role capability', 'Operations'].map((h) => t(lang, h)), rows);
}

function renderRolePolicy(lang: Lang): string {
  const roles: UserRole[] = ['admin', 'operator', 'viewer'];
  const capabilities = Object.keys(ADMIN_FULL_POLICY).filter((k) => k !== 'allowedViews') as Array<
    Exclude<keyof typeof ADMIN_FULL_POLICY, 'allowedViews'>
  >;
  const rows: string[][] = [
    [t(lang, 'API scope'), ...roles.map((r) => code(roleToApiScope(r)))],
    ...capabilities.map((cap) => [code(cap), ...roles.map((r) => yesNo(lang, DEFAULT_ROLE_PERMISSIONS[r][cap]))]),
    [t(lang, 'Console views'), ...roles.map((r) => DEFAULT_ROLE_PERMISSIONS[r].allowedViews.map(code).join(', '))],
    [t(lang, 'Editable by administrators'), ...roles.map((r) => yesNo(lang, r !== 'admin'))],
  ];
  return table([t(lang, 'Permission'), ...roles.map(code)], rows);
}

/** Prefix of the description ids of an .env.example file (both files list some variables). */
function envIdPrefix(file: string): string {
  return file === SERVER_ENV_EXAMPLE ? 'env.server' : 'env.edge';
}

/** Description id of the introduction of a section of an .env.example file. */
function envSectionId(file: string, title: string): string {
  return `${envIdPrefix(file)}.section.${envSectionSlug(title)}`;
}

function renderEnv(lang: Lang, file: string): string {
  return parseEnvExample(file)
    .map((section) =>
      [
        `**${t(lang, section.title)}**`,
        '',
        ...(section.intro ? [describe(lang, envSectionId(file, section.title), section.intro), ''] : []),
        table(
          ['Variable', 'Value in the example', 'Description'].map((h) => t(lang, h)),
          section.entries.map((e) => [
            code(e.name),
            e.optional ? `${code(e.value)} ${t(lang, '(commented out)')}`.trim() : code(e.value),
            describe(lang, `${envIdPrefix(file)}.${e.name}`, e.description),
          ])
        ),
      ].join('\n')
    )
    .join('\n\n');
}

function renderPlcTypes(lang: Lang): string {
  const rows = Object.values(BUILTIN_MACHINE_CATALOG).map((p) => [
    code(p.typeId),
    p.label,
    p.vendorFamily,
    code(p.domain),
    code(p.defaultProtocol),
    String(p.defaultPort),
    `${code(p.primaryKey)} (${p.primaryUnit})`,
    `${code(p.secondaryKey)} (${p.secondaryUnit})`,
    p.extraChannels.map((c) => code(c.key)).join(', '),
    code(p.baFormula),
  ]);
  return table(
    [
      'Type',
      'Label',
      'Vendor family',
      'Domain',
      'Default protocol',
      'Default port',
      'Primary channel',
      'Secondary channel',
      'Extra channels',
      'Business formula',
    ].map((h) => t(lang, h)),
    rows
  );
}

function renderPlcEnums(lang: Lang): string {
  const rows: Array<[string, readonly string[]]> = [
    ['Protocol', PROTOCOLS],
    ['Network topology', TOPOLOGIES],
    ['Authentication mode', AUTH_MODES],
    ['Domain', DOMAINS],
    ['Business formula', BA_FORMULAS],
    ['Output field', AVAILABLE_OUTPUT_FIELDS],
  ];
  return table(
    ['Field', 'Allowed values'].map((h) => t(lang, h)),
    rows.map(([name, values]) => [t(lang, name), values.map(code).join(', ')])
  );
}

interface JsonSchema {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  description?: string;
  nullable?: boolean;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: JsonSchema | boolean;
  anyOf?: JsonSchema[];
}

function schemaType(s: JsonSchema): string {
  if (s.anyOf) return s.anyOf.map(schemaType).join(' | ');
  const base = Array.isArray(s.type) ? s.type.join(' | ') : (s.type ?? '');
  return s.format ? `${base} (${s.format})` : base;
}

function schemaConstraints(s: JsonSchema): string[] {
  const out: string[] = [];
  const inner = s.anyOf?.find((x) => x.type !== 'null') ?? s;
  if (inner.enum) out.push(`enum: ${inner.enum.join(', ')}`);
  if (inner.minLength !== undefined) out.push(`minLength: ${inner.minLength}`);
  if (inner.maxLength !== undefined) out.push(`maxLength: ${inner.maxLength}`);
  if (inner.minimum !== undefined) out.push(`minimum: ${inner.minimum}`);
  if (inner.maximum !== undefined) out.push(`maximum: ${inner.maximum}`);
  if (inner.pattern) out.push(`pattern: ${inner.pattern}`);
  for (const [name, prop] of Object.entries(inner.properties ?? {})) {
    out.push(`${name}: ${[schemaType(prop), ...schemaConstraints(prop)].join(', ')}`);
  }
  if (typeof inner.additionalProperties === 'object') {
    out.push(`additionalProperties: ${schemaType(inner.additionalProperties)}`);
  }
  return out;
}

function envelopeSchema(): JsonSchema & { properties: Record<string, JsonSchema> } {
  const spec = generateOpenApiSpec(undefined, 'en') as {
    components?: { schemas?: Record<string, JsonSchema> };
  };
  const schema = spec.components?.schemas?.TelemetryEnvelopeStrict;
  if (!schema?.properties) throw new Error('TelemetryEnvelopeStrict schema not found in the OpenAPI document.');
  return schema as JsonSchema & { properties: Record<string, JsonSchema> };
}

function renderEnvelope(lang: Lang): string {
  const schema = envelopeSchema();
  const required = new Set(schema.required ?? []);
  return table(
    ['Field', 'Type', 'Required', 'Constraints', 'Description'].map((h) => t(lang, h)),
    Object.entries(schema.properties).map(([name, prop]) => [
      code(name),
      schemaType(prop),
      yesNo(lang, required.has(name)),
      schemaConstraints(prop).map(code).join('<br>'),
      describe(lang, `envelope.${name}`, prop.description ?? ''),
    ])
  );
}

function renderFeatureTable(lang: Lang): string {
  return table(
    ['Column', 'Type', 'Primary key', 'Nullable', 'Default', 'Description'].map((h) => t(lang, h)),
    ddlTable('ml_machine_features').map((c) => [
      code(c.name),
      c.type,
      c.primaryKey ? t(lang, 'yes') : '',
      yesNo(lang, c.nullable),
      code(c.defaultValue),
      describe(lang, `column.ml_machine_features.${c.name}`, c.description),
    ])
  );
}

function renderBiViews(lang: Lang): string {
  return table(
    ['View', 'Built from', 'Description', 'Columns'].map((h) => t(lang, h)),
    ddlViews().map((v) => [
      code(v.name),
      code(v.source),
      describe(lang, `view.${v.name}`, v.description),
      v.columns.map(code).join(', '),
    ])
  );
}

function renderMetrics(lang: Lang): string {
  return table(
    ['Metric', 'Type', 'Labels', 'Description'].map((h) => t(lang, h)),
    metricFamilies().map((m) => [
      code(m.name),
      m.type,
      m.labels.map(code).join(', '),
      describe(lang, `metric.${m.name}`, m.help),
    ])
  );
}

function renderOperationCount(): string {
  return String(operations('en').length);
}

// ---------------------------------------------------------------------------------------------
// Italian descriptions

/**
 * Every generated item that carries a description, by the id used in i18n/it.yaml
 * (descriptions), with its English text (empty when the code has none):
 * - `column.ml_machine_features.<column>`, `view.<view>`: BOOTSTRAP_DDL comments;
 * - `envelope.<field>`: the TelemetryEnvelopeStrict schema;
 * - `metric.<family>`: Prometheus HELP text;
 * - `env.server.<VAR>`, `env.edge.<VAR>`: comments of the two .env.example files;
 * - `env.server.section.<slug>`, `env.edge.section.<slug>`: section introductions of those files.
 */
export function describedItems(): Map<string, string> {
  const items = new Map<string, string>();
  for (const c of ddlTable('ml_machine_features')) items.set(`column.ml_machine_features.${c.name}`, c.description);
  for (const v of ddlViews()) items.set(`view.${v.name}`, v.description);
  for (const [name, prop] of Object.entries(envelopeSchema().properties)) {
    items.set(`envelope.${name}`, prop.description ?? '');
  }
  for (const m of metricFamilies()) items.set(`metric.${m.name}`, m.help);
  for (const r of loadIecAssessment().requirements) {
    items.set(`iec62443.${iecSlug(r.id)}.title`, r.title);
    items.set(`iec62443.${iecSlug(r.id)}.note`, r.note);
  }
  for (const file of [SERVER_ENV_EXAMPLE, EDGE_ENV_EXAMPLE]) {
    for (const section of parseEnvExample(file)) {
      if (section.intro) items.set(envSectionId(file, section.title), section.intro);
      for (const e of section.entries) items.set(`${envIdPrefix(file)}.${e.name}`, e.description);
    }
  }
  return items;
}

/** Wording that only makes sense next to the file layout, not in the reference table. */
const POSITIONAL_WORDING = /\b(next|previous|following|preceding) (line|flag|variable|entry|setting)s?\b|\b(below|above)\b/i;

/**
 * Every variable of both .env.example files has its own description (the comment lines right
 * above it), readable on its own in the reference table.
 */
export function checkEnvDescriptions(): string[] {
  const errors: string[] = [];
  for (const file of [SERVER_ENV_EXAMPLE, EDGE_ENV_EXAMPLE]) {
    for (const section of parseEnvExample(file)) {
      for (const e of section.entries) {
        if (e.description.trim() === '') {
          errors.push(
            `${file}: ${e.name} has no description. Add a "#" comment line directly above it: what it does, its default and its constraints.`
          );
        } else if (POSITIONAL_WORDING.test(e.description)) {
          errors.push(
            `${file}: the description of ${e.name} refers to its position in the file ("${e.description.match(POSITIONAL_WORDING)?.[0]}"). Name the variable instead.`
          );
        }
      }
    }
  }
  return errors;
}

/** Fails for a documented table column without a description ("-- ..." comment in src/db.ts). */
export function checkColumnDescriptions(): string[] {
  return ddlTable('ml_machine_features')
    .filter((c) => c.description.trim() === '')
    .map(
      (c) =>
        `src/db.ts: column ml_machine_features.${c.name} has no description. Add a "-- " comment at the end of its line in BOOTSTRAP_DDL.`
    );
}

// ---------------------------------------------------------------------------------------------
// Italian description lock

/** Hash of the English text each Italian description was translated from, by description id. */
export const DESCRIPTIONS_LOCK_FILE = 'i18n/it.descriptions.lock.json';

/** 12-hex SHA-256 of an English description (same length as the source_hash of the pages). */
export function descriptionHash(english: string): string {
  return crypto.createHash('sha256').update(english, 'utf-8').digest('hex').slice(0, 12);
}

export function readDescriptionsLock(): Record<string, string> {
  const file = path.join(ROOT_DIR, DESCRIPTIONS_LOCK_FILE);
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, string>;
}

function writeDescriptionsLock(lock: Record<string, string>): void {
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(path.join(ROOT_DIR, DESCRIPTIONS_LOCK_FILE), `${JSON.stringify(sorted, null, 2)}\n`, 'utf-8');
}

/**
 * Each Italian description has a lock entry equal to the hash of the current English text: a
 * changed English description, or an Italian one never reviewed, fails until a maintainer
 * reviews the Italian text and runs `npm run docs:rehash -- --descriptions <id>`.
 */
export function checkDescriptionFreshness(): string[] {
  const items = describedItems();
  const italian = italianDescriptions();
  const lock = readDescriptionsLock();
  const errors: string[] = [];
  for (const id of Object.keys(italian)) {
    const english = items.get(id);
    if (english === undefined) continue; // reported by checkItalianDescriptions
    const locked = lock[id];
    if (locked === undefined) {
      errors.push(
        `Italian description of ${id} has no entry in ${DESCRIPTIONS_LOCK_FILE}: review it against the English text, then run npm run docs:rehash -- --descriptions ${id}`
      );
    } else if (locked !== descriptionHash(english)) {
      errors.push(
        `English description of ${id} changed: review the Italian text in i18n/it.yaml, then run npm run docs:rehash -- --descriptions ${id}`
      );
    }
  }
  for (const id of Object.keys(lock)) {
    if (!(id in italian)) {
      errors.push(
        `${DESCRIPTIONS_LOCK_FILE}: entry ${id} has no Italian description in i18n/it.yaml. Any npm run docs:rehash -- --descriptions run removes it.`
      );
    }
  }
  return errors;
}

/**
 * Records that the Italian descriptions `ids` (or all of them) translate the current English
 * text. Lock entries without an Italian description are dropped. Nothing is written when an id
 * is invalid. Run only after review.
 */
export function rehashDescriptions(ids: string[] | 'all'): { stamped: Array<[string, string]>; errors: string[] } {
  const items = describedItems();
  const italian = italianDescriptions();
  const lock = Object.fromEntries(Object.entries(readDescriptionsLock()).filter(([id]) => id in italian));
  const targets = ids === 'all' ? Object.keys(italian) : ids;
  const stamped: Array<[string, string]> = [];
  const errors: string[] = [];
  for (const id of targets) {
    const english = items.get(id);
    if (!(id in italian)) {
      errors.push(`${id} has no Italian description in i18n/it.yaml (descriptions:).`);
    } else if (english === undefined) {
      errors.push(`${id} matches no generated item (renamed or removed): fix i18n/it.yaml first.`);
    } else {
      lock[id] = descriptionHash(english);
      stamped.push([id, lock[id]]);
    }
  }
  if (errors.length === 0) writeDescriptionsLock(lock);
  return { stamped, errors };
}

/**
 * Stale Italian descriptions (errors) and the ids of described items that have none yet.
 * Items without an English description need no Italian one and are not counted.
 */
export function checkItalianDescriptions(): { errors: string[]; untranslated: string[] } {
  const items = describedItems();
  const italian = italianDescriptions();
  const errors = Object.keys(italian)
    .filter((id) => !items.has(id))
    .map((id) => `i18n/it.yaml: Italian description "${id}" matches no generated item (renamed or removed). Remove or rename it.`);
  for (const [id, text] of Object.entries(italian)) {
    if (typeof text !== 'string' || text.trim() === '') {
      errors.push(`i18n/it.yaml: Italian description "${id}" is empty.`);
    }
  }
  const untranslated = [...items.entries()]
    .filter(([id, english]) => english.trim() !== '' && !(id in italian))
    .map(([id]) => id);
  return { errors, untranslated };
}

/** Every vw_ba_* view needs the comment block that documents it. */
function checkViewComments(): string[] {
  return ddlViews()
    .filter((v) => v.name.startsWith('vw_ba_') && v.description === '')
    .map((v) => `src/db.ts: view ${v.name} has no comment block above CREATE OR REPLACE VIEW.`);
}

// ---------------------------------------------------------------------------------------------
// IEC 62443-4-2 self-assessment (docs/assessments/iec62443-4-2.yaml)

const IEC_FILE = 'docs/assessments/iec62443-4-2.yaml';
const IEC_PAGE = 'concepts/iec-62443.md';
const IEC_STATUSES = {
  supported: 'Supported',
  partial: 'Partial',
  deployment: 'Plant infrastructure',
  'not-supported': 'Not supported',
  'not-applicable': 'Not applicable',
} as const;
type IecStatus = keyof typeof IEC_STATUSES;

interface IecRequirement {
  id: string;
  title: string;
  sl: number;
  status: IecStatus;
  evidence: string[];
  note: string;
}

interface IecAssessment {
  assessed_on: string;
  /** Version that was assessed: a release does not re-assess itself by bumping the version. */
  assessed_version: string;
  standard: string;
  requirements: IecRequirement[];
}

function loadIecAssessment(): IecAssessment {
  return YAML.parse(fs.readFileSync(path.join(ROOT_DIR, IEC_FILE), 'utf-8')) as IecAssessment;
}

const iecSlug = (id: string) => id.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** Link to an evidence: a page of the same documentation site (relative, so each language links to its own page), or a repository file. */
function iecEvidenceLink(evidence: string): string {
  if (evidence.startsWith('docs:')) {
    const page = evidence.slice('docs:'.length);
    const fromPage = path.posix.relative(path.posix.dirname(IEC_PAGE), page);
    return `[${path.posix.basename(page, '.md')}](${fromPage})`;
  }
  return `[${path.posix.basename(evidence)}](https://github.com/salvo8519/plclake/blob/main/${evidence})`;
}

function renderIecSummary(lang: Lang): string {
  const { requirements, assessed_on, assessed_version, standard } = loadIecAssessment();
  const rows = (Object.keys(IEC_STATUSES) as IecStatus[]).map((status) => [
    t(lang, IEC_STATUSES[status]),
    String(requirements.filter((r) => r.status === status).length),
  ]);
  rows.push([t(lang, 'Total'), String(requirements.length)]);
  return [
    `${t(lang, 'Assessed on')} ${assessed_on} · PLCLake ${assessed_version} · ${standard}`,
    '',
    table([t(lang, 'Status'), t(lang, 'Requirements')], rows),
  ].join('\n');
}

function renderIecRequirements(lang: Lang): string {
  const { requirements } = loadIecAssessment();
  // Four columns keep the table readable on a laptop: the evidence closes the note it supports.
  return table(
    [t(lang, 'Requirement'), 'SL', t(lang, 'Status'), t(lang, 'How PLCLake addresses it')],
    requirements.map((r) => {
      const note = describe(lang, `iec62443.${iecSlug(r.id)}.note`, r.note);
      const evidence = r.evidence.map((e) => iecEvidenceLink(e)).join(', ');
      return [
        `${r.id} ${describe(lang, `iec62443.${iecSlug(r.id)}.title`, r.title)}`,
        String(r.sl),
        t(lang, IEC_STATUSES[r.status] ?? r.status),
        evidence ? `${note} ${t(lang, 'Evidence')}: ${evidence}.` : note,
      ];
    })
  );
}

/**
 * The self-assessment stays honest only if every claim points to something that exists: known
 * statuses, unique identifiers, an evidence for each supported or partial row, and every
 * evidence still present in the repository.
 */
export function checkIecAssessment(): string[] {
  const errors: string[] = [];
  const { requirements } = loadIecAssessment();
  const seen = new Set<string>();
  for (const r of requirements) {
    const where = `${IEC_FILE}: ${r.id}`;
    if (seen.has(r.id)) errors.push(`${where} is listed twice.`);
    seen.add(r.id);
    if (!(r.status in IEC_STATUSES)) {
      errors.push(`${where} has status "${r.status}"; use one of ${Object.keys(IEC_STATUSES).join(', ')}.`);
    }
    if (!Number.isInteger(r.sl) || r.sl < 1 || r.sl > 4) errors.push(`${where} needs a security level from 1 to 4.`);
    if ((r.status === 'supported' || r.status === 'partial') && r.evidence.length === 0) {
      errors.push(`${where} is "${r.status}" without evidence: link the page, test or file that proves it.`);
    }
    if (!r.note?.trim()) errors.push(`${where} has no note.`);
    for (const e of r.evidence) {
      const file = e.startsWith('docs:') ? path.join(DOCS_DIR, 'en', e.slice('docs:'.length)) : path.join(ROOT_DIR, e);
      if (!fs.existsSync(file)) errors.push(`${where}: evidence "${e}" does not exist.`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------
// Registry

interface Generator {
  /** Page (relative to docs/<lang>) where the section must exist. Null: optional anywhere. */
  home: string | null;
  render: (lang: Lang) => string;
}

export const GENERATORS: Record<string, Generator> = {
  'api-endpoints': { home: 'reference/api.md', render: renderApiEndpoints },
  'role-policy': { home: 'reference/credentials-and-scopes.md', render: renderRolePolicy },
  'scope-operations': { home: 'reference/credentials-and-scopes.md', render: renderScopeOperations },
  'env-server': { home: 'reference/configuration.md', render: (l) => renderEnv(l, SERVER_ENV_EXAMPLE) },
  'env-edge': { home: 'reference/configuration.md', render: (l) => renderEnv(l, EDGE_ENV_EXAMPLE) },
  'plc-types': { home: 'reference/plc-types.md', render: renderPlcTypes },
  'plc-enums': { home: 'reference/plc-types.md', render: renderPlcEnums },
  'telemetry-envelope': { home: 'reference/dataset-schema.md', render: renderEnvelope },
  'feature-table': { home: 'reference/dataset-schema.md', render: renderFeatureTable },
  'bi-views': { home: 'reference/dataset-schema.md', render: renderBiViews },
  metrics: { home: 'reference/observability.md', render: renderMetrics },
  version: { home: null, render: () => APP_META.version },
  'api-operation-count': { home: null, render: renderOperationCount },
  'iec62443-summary': { home: IEC_PAGE, render: renderIecSummary },
  'iec62443-requirements': { home: IEC_PAGE, render: renderIecRequirements },
};

function fillBlocks(text: string, lang: Lang, file: string, errors: string[]): string {
  return text.replace(BLOCK, (whole, name: string, inner: string) => {
    const gen = GENERATORS[name];
    if (!gen) {
      errors.push(`${file}: unknown generated section "${name}".`);
      return whole;
    }
    const body = gen.render(lang);
    return inner.includes('\n')
      ? `<!-- BEGIN GENERATED: ${name} -->\n\n${body}\n\n<!-- END GENERATED -->`
      : `<!-- BEGIN GENERATED: ${name} -->${body}<!-- END GENERATED -->`;
  });
}

/**
 * Regenerates every section (write) or compares it with the committed text (check). Missing
 * home sections are appended to their page in write mode and reported in check mode.
 */
export function runGenerators(
  mode: 'write' | 'check',
  options: { skipDescriptionFreshness?: boolean } = {}
): string[] {
  const errors: string[] = [];
  missingLabels.clear();
  const itRequired = new Set(listPages(path.join(DOCS_DIR, 'it')));
  for (const lang of ['en', 'it'] as const) {
    const langDir = path.join(DOCS_DIR, lang);
    const pages = new Set(listPages(langDir));
    for (const [name, gen] of Object.entries(GENERATORS)) {
      if (!gen.home) continue;
      if (lang === 'it' && !itRequired.has(gen.home)) continue;
      if (!pages.has(gen.home)) {
        errors.push(`docs/${lang}/${gen.home}: page missing (home of generated section "${name}").`);
      }
    }
    for (const rel of pages) {
      const file = path.join(langDir, rel);
      const label = `docs/${lang}/${rel}`;
      const original = fs.readFileSync(file, 'utf-8');
      let updated = fillBlocks(original, lang, label, errors);
      const present = new Set([...updated.matchAll(BLOCK)].map((m) => m[1]));
      for (const [name, gen] of Object.entries(GENERATORS)) {
        if (gen.home !== rel || present.has(name)) continue;
        if (mode === 'check') {
          errors.push(`${label}: generated section "${name}" is missing. Run "npm run docs:gen".`);
        } else {
          updated = `${updated.trimEnd()}\n\n<!-- BEGIN GENERATED: ${name} -->\n\n${gen.render(lang)}\n\n<!-- END GENERATED -->\n`;
        }
      }
      if (updated === original) continue;
      if (mode === 'check') {
        errors.push(`${label}: generated sections are out of date. Run "npm run docs:gen".`);
      } else {
        fs.writeFileSync(file, updated, 'utf-8');
        console.log(`[docs:gen] updated ${label}`);
      }
    }
  }
  for (const label of missingLabels) {
    errors.push(`i18n/it.yaml: missing Italian label "${label}" (labels:).`);
  }
  errors.push(...checkEnvCoverage());
  errors.push(...checkEnvDescriptions());
  errors.push(...checkColumnDescriptions());
  errors.push(...checkIecAssessment());
  errors.push(...checkViewComments());
  const descriptions = checkItalianDescriptions();
  errors.push(...descriptions.errors);
  if (!options.skipDescriptionFreshness) errors.push(...checkDescriptionFreshness());
  if (descriptions.untranslated.length > 0) {
    console.log(
      `[docs:gen] ${descriptions.untranslated.length} generated item(s) have no Italian description yet (i18n/it.yaml descriptions:); the English text is used.`
    );
  }
  return errors;
}

function main(): void {
  const mode = process.argv.includes('--check') ? 'check' : 'write';
  const errors = runGenerators(mode);
  if (errors.length > 0) {
    console.error(`[docs:gen] ${errors.length} issue(s):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(mode === 'check' ? '[docs:gen] generated sections are current.' : '[docs:gen] done.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
