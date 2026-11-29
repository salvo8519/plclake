/**
 * Records that an Italian page is translated from the current English source, by writing the
 * source hash into its front matter (or first-line comment for README.it.md / DISCLAIMER.it.md).
 * Run it only after reviewing the Italian text against the English page.
 *
 *   npm run docs:rehash -- docs/it/guides/plc-catalog.md
 *   npm run docs:rehash -- guides/plc-catalog.md README.it.md
 */
import path from 'node:path';
import { requiredPairs, ROOT_DIR, stampTranslation } from './lib/docs-i18n.ts';

function normalise(arg: string): string {
  const rel = path.relative(ROOT_DIR, path.resolve(process.cwd(), arg)).replace(/\\/g, '/');
  if (/^(README|DISCLAIMER)(\.it)?\.md$/.test(rel)) return rel.replace(/(\.it)?\.md$/, '.it.md');
  return `docs/it/${rel.replace(/^docs\/(en|it)\//, '')}`;
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('Usage: npm run docs:rehash -- <docs/it/page.md | page.md | README.it.md> [...]');
    process.exit(2);
  }
  const pairs = new Map(requiredPairs().map((p) => [p.label, p]));
  let failed = false;
  for (const arg of args) {
    const label = normalise(arg);
    const pair = pairs.get(label);
    if (!pair) {
      console.error(`[docs:rehash] ${label} is not a tracked Italian translation (see i18n/it.yaml).`);
      failed = true;
      continue;
    }
    const hash = stampTranslation(pair);
    console.log(`[docs:rehash] ${label} <- ${pair.sourceRef} (${hash})`);
  }
  if (failed) process.exit(1);
}

main();
