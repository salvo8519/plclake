/**
 * Records that an Italian translation matches its current English source. Run it only after
 * reviewing the Italian text against the English one.
 *
 * Pages: writes the source hash into the front matter (or first-line comment for README.it.md /
 * DISCLAIMER.it.md).
 *
 *   npm run docs:rehash -- docs/it/data/catalog.md
 *   npm run docs:rehash -- data/catalog.md README.it.md
 *
 * Descriptions of the generated reference (i18n/it.yaml, descriptions:): writes the hash of the
 * English text into i18n/it.descriptions.lock.json, for the given ids or for all of them.
 *
 *   npm run docs:rehash -- --descriptions env.server.PORT metric.telemetry_db_connected
 *   npm run docs:rehash -- --descriptions --all
 */
import path from 'node:path';
import { DESCRIPTIONS_LOCK_FILE, rehashDescriptions } from './gen-reference.ts';
import { requiredPairs, ROOT_DIR, stampTranslation } from './lib/docs-i18n.ts';

const USAGE = [
  'Usage: npm run docs:rehash -- <docs/it/page.md | page.md | README.it.md> [...]',
  '       npm run docs:rehash -- --descriptions <id> [...] | --descriptions --all',
].join('\n');

function normalise(arg: string): string {
  const rel = path.relative(ROOT_DIR, path.resolve(process.cwd(), arg)).replace(/\\/g, '/');
  if (/^(README|DISCLAIMER)(\.it)?\.md$/.test(rel)) return rel.replace(/(\.it)?\.md$/, '.it.md');
  return `docs/it/${rel.replace(/^docs\/(en|it)\//, '')}`;
}

/** Stamps the given pages; returns false when one is not a tracked translation. */
function rehashPages(args: string[]): boolean {
  const pairs = new Map(requiredPairs().map((p) => [p.label, p]));
  let ok = true;
  for (const arg of args) {
    const label = normalise(arg);
    const pair = pairs.get(label);
    if (!pair) {
      console.error(`[docs:rehash] ${label} is not a tracked Italian translation (see i18n/it.yaml).`);
      ok = false;
      continue;
    }
    const hash = stampTranslation(pair);
    console.log(`[docs:rehash] ${label} <- ${pair.sourceRef} (${hash})`);
  }
  return ok;
}

/** Locks the given description ids (or `--all`); returns false when one is invalid. */
function rehashDescriptionIds(args: string[]): boolean {
  const all = args.includes('--all');
  if ((all && args.length > 1) || (!all && args.length === 0)) {
    console.error(USAGE);
    return false;
  }
  const { stamped, errors } = rehashDescriptions(all ? 'all' : args);
  for (const e of errors) console.error(`[docs:rehash] ${e}`);
  if (errors.length > 0) {
    console.error(`[docs:rehash] ${DESCRIPTIONS_LOCK_FILE} not written.`);
    return false;
  }
  for (const [id, hash] of stamped) console.log(`[docs:rehash] description ${id} (${hash})`);
  console.log(`[docs:rehash] ${DESCRIPTIONS_LOCK_FILE}: ${stamped.length} description(s) locked.`);
  return true;
}

function main(): void {
  const args = process.argv.slice(2);
  const at = args.indexOf('--descriptions');
  const pages = at < 0 ? args : args.slice(0, at);
  const ids = at < 0 ? null : args.slice(at + 1);
  if (pages.length === 0 && ids === null) {
    console.error(USAGE);
    process.exit(2);
  }
  let ok = rehashPages(pages);
  if (ids !== null) ok = rehashDescriptionIds(ids) && ok;
  if (!ok) process.exit(1);
}

main();
