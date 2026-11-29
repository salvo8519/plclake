/**
 * Shared rules of the bilingual documentation (English source in docs/en, Italian edition in
 * docs/it), used by scripts/build-docs.ts, scripts/check-i18n-docs.ts and scripts/docs-rehash.ts.
 *
 * Every Italian page starts with front matter naming its English source and the hash of the
 * source it was translated from:
 *
 *   ---
 *   source: guides/plc-catalog.md
 *   source_hash: 3f9a1c0b7d2e
 *   ---
 *
 * Translations of root documents (README.it.md, DISCLAIMER.it.md) carry the same data in an
 * HTML comment on the first line, because GitHub would render front matter:
 *
 *   <!-- i18n source: README.md source_hash: 3f9a1c0b7d2e -->
 *
 * The hash is the first 12 hex digits of the SHA-256 of the English file, with generated blocks
 * removed (they are produced in both languages by a generator, so they never make a
 * translation stale).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DOCS_DIR = path.join(ROOT_DIR, 'docs');
export const SHARED_DIR = path.join(DOCS_DIR, '_shared');
export const EN_DIR = path.join(DOCS_DIR, 'en');
export const IT_DIR = path.join(DOCS_DIR, 'it');
export const LANGS = ['en', 'it'] as const;

/** Root documents translated as <NAME>.it.md and tracked with a first-line comment. */
export const ROOT_DOCUMENTS = ['README.md', 'DISCLAIMER.md'] as const;

const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/;
const ROOT_COMMENT = /^<!-- i18n source: (\S+) source_hash: (\S+) -->\n/;
const GENERATED_BLOCKS =
  /<!-- BEGIN GENERATED: [a-z0-9-]+ -->[\s\S]*?<!-- END GENERATED -->|<!-- BADGES:START -->[\s\S]*?<!-- BADGES:END -->/g;

export interface ItalianConfig {
  language: string;
  name: string;
  site_description: string;
  copyright?: string;
  sections: Record<string, string>;
  required: string[];
  english_only: string[];
  redirects?: Record<string, string>;
}

export function loadItalianConfig(): ItalianConfig {
  const raw = fs.readFileSync(path.join(ROOT_DIR, 'i18n', 'it.yaml'), 'utf-8');
  return YAML.parse(raw) as ItalianConfig;
}

/** Minimal glob for the patterns of i18n/it.yaml: `*` matches within one path segment. */
export function globMatch(rel: string, pattern: string): boolean {
  const re = new RegExp(
    `^${pattern
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*')}$`
  );
  return re.test(rel);
}

export function matchesAny(rel: string, patterns: readonly string[] = []): boolean {
  return patterns.some((p) => globMatch(rel, p));
}

/** Directory names copied from docs/_shared into each language at build time. */
export function sharedEntries(): string[] {
  return fs.existsSync(SHARED_DIR) ? fs.readdirSync(SHARED_DIR).sort() : [];
}

/** Markdown pages of one language, relative to its docs dir, without the copied _shared dirs. */
export function listPages(langDir: string): string[] {
  const skip = new Set(sharedEntries());
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(langDir, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (dir === langDir && skip.has(entry.name)) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        out.push(rel);
      }
    }
  };
  walk(langDir);
  return out.sort();
}

export function sourceHash(file: string): string {
  const text = fs.readFileSync(file, 'utf-8').replace(GENERATED_BLOCKS, '');
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex').slice(0, 12);
}

export interface TranslationMeta {
  source?: string;
  source_hash?: string;
  [key: string]: unknown;
}

export function readTranslationMeta(file: string): TranslationMeta {
  const text = fs.readFileSync(file, 'utf-8');
  const comment = text.match(ROOT_COMMENT);
  if (comment) return { source: comment[1], source_hash: comment[2] };
  const front = text.match(FRONT_MATTER);
  if (!front) return {};
  const data = YAML.parse(front[1]);
  return data && typeof data === 'object' ? (data as TranslationMeta) : {};
}

export interface TranslationPair {
  /** Path shown in messages and accepted by docs:rehash. */
  label: string;
  source: string;
  translation: string;
  /** Value expected in `source:` (page path relative to docs/en, or root file name). */
  sourceRef: string;
  kind: 'page' | 'root';
}

/** Every Italian page and root translation that must exist, with its English source. */
export function requiredPairs(cfg: ItalianConfig = loadItalianConfig()): TranslationPair[] {
  const pairs: TranslationPair[] = [];
  for (const rel of listPages(EN_DIR)) {
    if (matchesAny(rel, cfg.english_only) && !matchesAny(rel, cfg.required)) continue;
    if (!matchesAny(rel, cfg.required)) continue;
    pairs.push({
      label: `docs/it/${rel}`,
      source: path.join(EN_DIR, rel),
      translation: path.join(IT_DIR, rel),
      sourceRef: rel,
      kind: 'page',
    });
  }
  for (const name of ROOT_DOCUMENTS) {
    const translated = name.replace(/\.md$/, '.it.md');
    if (!fs.existsSync(path.join(ROOT_DIR, name))) continue;
    pairs.push({
      label: translated,
      source: path.join(ROOT_DIR, name),
      translation: path.join(ROOT_DIR, translated),
      sourceRef: name,
      kind: 'root',
    });
  }
  return pairs;
}

/** Writes the current source hash into a translation (front matter or first-line comment). */
export function stampTranslation(pair: TranslationPair): string {
  const hash = sourceHash(pair.source);
  const text = fs.readFileSync(pair.translation, 'utf-8');
  if (pair.kind === 'root') {
    const body = text.replace(ROOT_COMMENT, '');
    fs.writeFileSync(
      pair.translation,
      `<!-- i18n source: ${pair.sourceRef} source_hash: ${hash} -->\n${body}`,
      'utf-8'
    );
    return hash;
  }
  const front = text.match(FRONT_MATTER);
  const data: TranslationMeta = front ? (YAML.parse(front[1]) ?? {}) : {};
  const body = front ? text.slice(front[0].length) : text;
  const { source: _s, source_hash: _h, ...rest } = data;
  const meta = { ...rest, source: pair.sourceRef, source_hash: hash };
  fs.writeFileSync(
    pair.translation,
    `---\n${YAML.stringify(meta).trimEnd()}\n---\n${body.replace(/^\n+/, '')}`,
    'utf-8'
  );
  return hash;
}

/** Nav entries of zensical.toml: a string path, or a one-key table (label -> path | children). */
export type NavEntry = string | Record<string, string | NavEntry[]>;

export function navPages(nav: NavEntry[]): string[] {
  const out: string[] = [];
  for (const entry of nav) {
    if (typeof entry === 'string') {
      out.push(entry);
      continue;
    }
    for (const value of Object.values(entry)) {
      if (typeof value === 'string') out.push(value);
      else out.push(...navPages(value));
    }
  }
  return out.filter((p) => !/^https?:/.test(p));
}

/** First H1 of a Markdown page (front matter skipped), or a title derived from the file name. */
export function pageH1(file: string): string {
  const text = fs.readFileSync(file, 'utf-8').replace(FRONT_MATTER, '');
  const snippet = text.match(/^--8<-- "([^"]+)"/m);
  const body = snippet ? fs.readFileSync(path.join(ROOT_DIR, snippet[1]), 'utf-8') : text;
  const h1 = body.match(/^# (.+)$/m);
  if (h1) return h1[1].trim();
  const stem = path.basename(file, '.md').replace(/-/g, ' ');
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

export function stripFrontMatter(text: string): string {
  return text.replace(FRONT_MATTER, '');
}
