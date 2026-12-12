/**
 * Documentation gate (npm run check:docs; npm run check:i18n is an alias):
 * - app metadata: package.json and the Helm chart agree with config/app.json;
 * - UI locales: EN/IT key parity, non-empty values, placeholder integrity;
 * - OpenAPI: EN/IT summary for every operation; static specs in docs/_shared/api equal to
 *   the generated ones (never regenerated here: the check must fail, not repair);
 * - generated reference sections current, every environment variable read by the code
 *   listed and described in its .env.example (scripts/gen-reference.ts);
 * - site structure: nav and pages agree, EN/IT parity outside project/ (i18n/it.yaml);
 * - translation freshness: each Italian page carries the source_hash of its current English
 *   source, and each Italian description of i18n/it.yaml the hash of its current English text in
 *   i18n/it.descriptions.lock.json (skip both with --skip-translation-freshness, used by CI for
 *   the translation-pending label);
 * - relative links in pages and READMEs; README badges in sync with the code.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateOpenApiSpec } from '../src/apiSchemas.ts';
import { APP_META } from '../src/config/appMeta.ts';
import { parse as parseToml } from 'smol-toml';
import { runGenerators } from './gen-reference.ts';
import {
  EN_DIR,
  IT_DIR,
  type ItalianConfig,
  listPages,
  loadItalianConfig,
  type NavEntry,
  navPages,
  readTranslationMeta,
  requiredPairs,
  SHARED_DIR,
  sharedEntries,
  sourceHash,
} from './lib/docs-i18n.ts';
import {
  BADGES_ASSET_REL_DIR,
  buildBadgesBlock,
  collectCodeMetrics,
  collectExpectedBadgeSvgs,
  extractBadgesSection,
} from './sync-readme-badges.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const errors: string[] = [];

function fail(scope: string, message: string) {
  errors.push(`[${scope}] ${message}`);
}

function flattenJson(
  obj: unknown,
  prefix = '',
  out: Map<string, string | string[]> = new Map()
): Map<string, string | string[]> {
  if (typeof obj === 'string') {
    out.set(prefix, obj);
    return out;
  }
  if (Array.isArray(obj)) {
    out.set(prefix, obj.map((item) => String(item)));
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj)) {
      const next = prefix ? `${prefix}.${key}` : key;
      flattenJson(value, next, out);
    }
  }
  return out;
}

function extractPlaceholders(value: string | string[]): string[] {
  const text = Array.isArray(value) ? value.join('\n') : value;
  const matches = text.match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.replace(/\s+/g, '')))).sort();
}

function checkLocales() {
  const enDir = path.join(ROOT_DIR, 'src/i18n/locales/en');
  const itDir = path.join(ROOT_DIR, 'src/i18n/locales/it');

  if (!fs.existsSync(enDir) || !fs.existsSync(itDir)) {
    fail('i18n', 'Missing src/i18n/locales/en or src/i18n/locales/it directory.');
    return;
  }

  const enFiles = fs.readdirSync(enDir).filter((f) => f.endsWith('.json')).sort();
  const itFiles = fs.readdirSync(itDir).filter((f) => f.endsWith('.json')).sort();

  for (const f of enFiles) {
    if (!itFiles.includes(f)) fail('i18n:namespace', `Missing Italian namespace file: it/${f}`);
  }
  for (const f of itFiles) {
    if (!enFiles.includes(f)) fail('i18n:namespace', `Missing English namespace file: en/${f}`);
  }

  const shared = enFiles.filter((f) => itFiles.includes(f));
  for (const file of shared) {
    const enJson = JSON.parse(fs.readFileSync(path.join(enDir, file), 'utf-8'));
    const itJson = JSON.parse(fs.readFileSync(path.join(itDir, file), 'utf-8'));

    const enMap = flattenJson(enJson);
    const itMap = flattenJson(itJson);

    for (const [key, enVal] of enMap.entries()) {
      if (!itMap.has(key)) {
        fail('i18n:keys', `Missing Italian translation for ${file} -> "${key}"`);
        continue;
      }
      const itVal = itMap.get(key)!;
      if (typeof enVal === 'string' && enVal.trim().length === 0) {
        fail('i18n:empty', `Empty English translation for ${file} -> "${key}"`);
      }
      if (typeof itVal === 'string' && itVal.trim().length === 0) {
        fail('i18n:empty', `Empty Italian translation for ${file} -> "${key}"`);
      }
      const enPh = extractPlaceholders(enVal);
      const itPh = extractPlaceholders(itVal);
      if (enPh.join(',') !== itPh.join(',')) {
        fail(
          'i18n:placeholders',
          `Mismatched placeholders in ${file} -> "${key}": EN=[${enPh.join(', ')}] vs IT=[${itPh.join(', ')}]`
        );
      }
    }

    for (const key of itMap.keys()) {
      if (!enMap.has(key)) {
        fail('i18n:keys', `Extra Italian translation not found in English: ${file} -> "${key}"`);
      }
    }
  }
}

function checkOpenApiTranslations() {
  const enOpenApi = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'src/i18n/locales/en/openapi.json'), 'utf-8')
  ) as { operations?: Record<string, string> };
  const itOpenApi = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'src/i18n/locales/it/openapi.json'), 'utf-8')
  ) as { operations?: Record<string, string> };

  const spec = generateOpenApiSpec(undefined, 'en') as {
    paths?: Record<string, Record<string, unknown>>;
  };

  const httpMethods = new Set(['get', 'post', 'put', 'patch', 'delete']);
  for (const [routePath, pathItem] of Object.entries(spec.paths ?? {})) {
    for (const method of Object.keys(pathItem ?? {})) {
      if (!httpMethods.has(method.toLowerCase())) continue;
      const opKey = `${method.toUpperCase()} ${routePath}`;
      if (!enOpenApi.operations?.[opKey]) {
        fail('openapi:i18n', `Missing EN operation summary in openapi.json for "${opKey}"`);
      }
      if (!itOpenApi.operations?.[opKey]) {
        fail('openapi:i18n', `Missing IT operation summary in openapi.json for "${opKey}"`);
      }
    }
  }
}

function checkOpenApiStaticDrift() {
  const apiDir = path.join(ROOT_DIR, 'docs/_shared/api');
  const expectedFiles: Array<{ file: string; lang: 'en' | 'it' }> = [
    { file: 'openapi.en.json', lang: 'en' },
    { file: 'openapi.it.json', lang: 'it' },
    { file: 'openapi.json', lang: 'en' },
  ];

  for (const { file, lang } of expectedFiles) {
    const fullPath = path.join(apiDir, file);
    if (!fs.existsSync(fullPath)) {
      fail('openapi:drift', `Missing static spec docs/_shared/api/${file}. Run "npm run docs:openapi".`);
      continue;
    }
    const expected = `${JSON.stringify(generateOpenApiSpec(undefined, lang), null, 2)}\n`;
    const actual = fs.readFileSync(fullPath, 'utf-8');
    if (actual !== expected) {
      fail(
        'openapi:drift',
        `Static spec docs/_shared/api/${file} is out of sync with src/apiSchemas.ts (Scalar live spec). Run "npm run docs:openapi".`
      );
    }
  }
}

/**
 * Structure of the bilingual site: every page listed in zensical.toml exists in docs/en and every
 * English page is in the nav; every required page (i18n/it.yaml) has an Italian twin; no Italian
 * page lacks an English source; English-only pages (project/**) have no Italian copy.
 */
function checkDocsStructure(cfg: ItalianConfig) {
  const enPages = listPages(EN_DIR);
  const itPages = listPages(IT_DIR);
  if (enPages.length === 0) fail('docs:structure', 'No English documentation pages found in docs/en/.');

  const config = parseToml(fs.readFileSync(path.join(ROOT_DIR, 'zensical.toml'), 'utf-8')) as {
    project?: { nav?: NavEntry[] };
  };
  const nav = navPages(config.project?.nav ?? []);
  for (const page of nav) {
    if (!enPages.includes(page)) fail('docs:nav', `zensical.toml lists a missing page: docs/en/${page}`);
  }
  for (const page of enPages) {
    if (!nav.includes(page)) fail('docs:nav', `docs/en/${page} is not in the zensical.toml nav.`);
  }

  const required = new Set(requiredPairs(cfg).filter((p) => p.kind === 'page').map((p) => p.sourceRef));
  for (const page of required) {
    if (!itPages.includes(page)) {
      fail('docs:parity', `Missing Italian page docs/it/${page} (required by i18n/it.yaml).`);
    }
  }
  for (const page of itPages) {
    if (!enPages.includes(page)) {
      fail('docs:parity', `docs/it/${page} has no English source docs/en/${page}.`);
    } else if (!required.has(page)) {
      fail('docs:parity', `docs/it/${page} is English-only (i18n/it.yaml english_only): remove the Italian copy.`);
    }
  }
}

/** Every Italian page and root translation names its source and the hash of its current text. */
function checkTranslationFreshness(cfg: ItalianConfig) {
  for (const pair of requiredPairs(cfg)) {
    if (!fs.existsSync(pair.translation)) {
      if (pair.kind === 'root') fail('i18n:stale', `Missing ${pair.label} (translation of ${pair.sourceRef}).`);
      continue;
    }
    const meta = readTranslationMeta(pair.translation);
    const current = sourceHash(pair.source);
    const sourceLabel = pair.kind === 'page' ? `docs/en/${pair.sourceRef}` : pair.sourceRef;
    if (!meta.source_hash) {
      fail(
        'i18n:stale',
        `${pair.label} has no source_hash. Translate it from ${sourceLabel}, then run "npm run docs:rehash -- ${pair.label}".`
      );
    } else if (meta.source !== pair.sourceRef) {
      fail('i18n:stale', `${pair.label} names source "${meta.source ?? ''}", expected "${pair.sourceRef}".`);
    } else if (meta.source_hash !== current) {
      fail(
        'i18n:stale',
        `${pair.label} is out of date: ${sourceLabel} changed since it was translated (hash ${meta.source_hash}, now ${current}). Review the Italian page against the English source, update it, then run "npm run docs:rehash -- ${pair.label}".`
      );
    }
  }
}

/**
 * Generated reference sections are current; every variable read by the code is documented;
 * Italian descriptions match the English text they were reviewed against (skipped with the
 * translation freshness check).
 */
function checkGeneratedSections(skipFreshness: boolean) {
  for (const message of runGenerators('check', { skipDescriptionFreshness: skipFreshness })) {
    fail('docs:generated', message);
  }
}

/**
 * Relative links in the documentation pages and the READMEs resolve on disk. Links into the
 * directories copied from docs/_shared at build time (assets/, api/, stylesheets/) are resolved
 * against docs/_shared.
 */
function checkMarkdownLinks() {
  const shared = new Set(sharedEntries());
  const pages = [
    ...listPages(EN_DIR).map((rel) => path.join(EN_DIR, rel)),
    ...listPages(IT_DIR).map((rel) => path.join(IT_DIR, rel)),
  ];
  const mdFiles = [path.join(ROOT_DIR, 'README.md'), path.join(ROOT_DIR, 'README.it.md'), ...pages].filter(
    (f) => fs.existsSync(f)
  );

  const linkRegex = /(?:\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(?:href|src|srcset)="([^"]+)")/g;

  for (const filePath of mdFiles) {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const withoutCode = raw.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    const fileDir = path.dirname(filePath);
    const relFile = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');

    for (const match of withoutCode.matchAll(linkRegex)) {
      const target = (match[1] ?? match[2] ?? '').trim();
      if (!target || /^(https?:|mailto:|#|\/api\/)/.test(target)) continue;

      const cleanTarget = target.split('#')[0].split('?')[0];
      if (!cleanTarget) continue;

      // Zensical rewrites both Markdown links and raw HTML attributes (img/iframe src) relative
      // to the source .md file, so every relative target resolves against the file's folder
      // (verified on the built site: the iframe in reference/api.md ends up at ../../api/).
      let resolved = path.resolve(fileDir, cleanTarget);
      for (const langDir of [EN_DIR, IT_DIR]) {
        const rel = path.relative(langDir, resolved);
        if (!rel.startsWith('..') && shared.has(rel.split(path.sep)[0])) {
          resolved = path.join(SHARED_DIR, rel);
        }
      }
      if (!fs.existsSync(resolved)) {
        fail('docs:links', `Broken relative link in ${relFile} -> "${target}"`);
      }
    }
  }
}

function checkReadmeBadges() {
  const metrics = collectCodeMetrics();
  const readmes: Array<{ file: string; lang: 'en' | 'it' }> = [
    { file: 'README.md', lang: 'en' },
    { file: 'README.it.md', lang: 'it' },
  ];

  for (const { file, lang } of readmes) {
    const fullPath = path.join(ROOT_DIR, file);
    if (!fs.existsSync(fullPath)) {
      fail('readme', `Missing ${file} at workspace root.`);
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf-8');
    const actualBlock = extractBadgesSection(content);
    const expectedBlock = buildBadgesBlock(lang, metrics);
    if (!actualBlock) {
      fail('readme:badges', `${file} is missing <!-- BADGES:START --> ... <!-- BADGES:END --> markers.`);
    } else if (actualBlock.trim() !== expectedBlock.trim()) {
      fail(
        'readme:badges',
        `${file} badges are out of sync with package.json/code. Run "npm run sync:badges".`
      );
    }
  }

  const badgeDir = path.join(ROOT_DIR, BADGES_ASSET_REL_DIR);
  for (const [filename, expectedSvg] of collectExpectedBadgeSvgs(metrics)) {
    const svgPath = path.join(badgeDir, filename);
    if (!fs.existsSync(svgPath)) {
      fail('readme:badges', `Missing generated badge SVG ${BADGES_ASSET_REL_DIR}/${filename}. Run "npm run sync:badges".`);
    } else if (fs.readFileSync(svgPath, 'utf-8').trim() !== expectedSvg.trim()) {
      fail('readme:badges', `Stale generated badge SVG ${BADGES_ASSET_REL_DIR}/${filename}. Run "npm run sync:badges".`);
    }
  }
}

function checkCentralizedAppMeta() {
  const configPath = path.join(ROOT_DIR, 'config/app.json');
  if (!fs.existsSync(configPath)) {
    fail('meta:config', 'Missing centralized config/app.json.');
    return;
  }
  const pkgPath = path.join(ROOT_DIR, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
    name?: string;
    version?: string;
  };
  if (pkg.version !== APP_META.version) {
    fail(
      'meta:version',
      `package.json version (${pkg.version ?? 'missing'}) differs from config/app.json (${APP_META.version}). Run "npm run sync:badges".`
    );
  }
  if (pkg.name !== APP_META.slug) {
    fail(
      'meta:name',
      `package.json name (${pkg.name ?? 'missing'}) differs from config/app.json slug (${APP_META.slug}). Run "npm run sync:badges".`
    );
  }
  const chartPath = path.join(ROOT_DIR, 'deploy/helm/plclake/Chart.yaml');
  if (fs.existsSync(chartPath)) {
    const chartRaw = fs.readFileSync(chartPath, 'utf-8');
    const chartAppVer = chartRaw.match(/^appVersion:\s*"?([^"\n]+)"?$/m)?.[1]?.trim();
    if (chartAppVer !== APP_META.version) {
      fail(
        'meta:helm',
        `deploy/helm/plclake/Chart.yaml appVersion (${chartAppVer ?? 'missing'}) differs from config/app.json (${APP_META.version}). Run "npm run sync:badges".`
      );
    }
  }
}

function main() {
  const cfg = loadItalianConfig();
  const skipFreshness = process.argv.includes('--skip-translation-freshness');
  checkCentralizedAppMeta();
  checkLocales();
  checkOpenApiTranslations();
  checkOpenApiStaticDrift();
  checkGeneratedSections(skipFreshness);
  checkDocsStructure(cfg);
  if (!skipFreshness) checkTranslationFreshness(cfg);
  checkMarkdownLinks();
  checkReadmeBadges();

  if (errors.length > 0) {
    console.error(`\n[check:docs] FAILED with ${errors.length} issue(s):\n`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `[check:docs] PASSED: app metadata, UI locales, OpenAPI summaries and static specs, generated reference sections, configuration coverage, site structure, EN/IT parity${skipFreshness ? '' : ' and translation freshness'}, links and README badges.`
  );
}

main();
