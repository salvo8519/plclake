/**
 * Generates the PLCLake brand assets in docs/_shared/assets/brand/.
 *
 *   npm run brand
 *
 * One palette (see docs/en/project/brand.md): Midnight #0B1622 and Brass #C88A1E, taken from
 * the mark, with Steel, Slate, Mist and Paper as neutrals. The mark is three channels on a
 * Midnight seal, with the brass line of the signal they carry.
 *
 * Text is live SVG text set in Inter (SIL Open Font License) with a system fallback.
 * social-preview.png is rendered from social-preview.svg with rsvg-convert when it is
 * installed; otherwise the PNG is left as it is and a notice is printed.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', '_shared', 'assets', 'brand');

export const PALETTE = {
  midnight: '#0B1622',
  steel: '#16324F',
  brass: '#C88A1E',
  slate: '#475569',
  mist: '#E6EBF2',
  paper: '#F8F9FA',
  white: '#FFFFFF',
} as const;

const NAME = 'PLCLake';
const TAGLINE = 'Collect and catalog PLC data';
const FONT = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

/** The mark on a 64 x 64 grid. `inverted` is the light seal used on Midnight surfaces. */
function markBody(inverted: boolean): string {
  const seal = inverted ? PALETTE.white : PALETTE.midnight;
  const channel = inverted ? PALETTE.midnight : PALETTE.mist;
  return [
    `<rect x="2" y="2" width="60" height="60" rx="2" fill="${seal}" stroke="${PALETTE.brass}" stroke-width="2"/>`,
    `<rect x="10" y="12" width="44" height="3" fill="${PALETTE.brass}"/>`,
    `<rect x="14" y="22" width="8" height="28" fill="${channel}"/>`,
    `<rect x="28" y="22" width="8" height="28" fill="${channel}"/>`,
    `<rect x="42" y="30" width="8" height="20" fill="${channel}"/>`,
    `<polyline points="14,34 26,28 36,36 50,22" fill="none" stroke="${PALETTE.brass}" stroke-width="2.5" stroke-linecap="square" stroke-linejoin="miter"/>`,
  ].join('');
}

function svg(width: number, height: number, label: string, body: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">` +
    `<title>${label}</title>${body}</svg>\n`
  );
}

function placedMark(x: number, y: number, scale: number, inverted = false): string {
  return `<g transform="translate(${x} ${y}) scale(${scale})">${markBody(inverted)}</g>`;
}

function text(
  x: number,
  y: number,
  size: number,
  weight: number,
  fill: string,
  value: string,
  anchor: 'start' | 'middle' = 'start'
): string {
  return (
    `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" ` +
    `fill="${fill}" text-anchor="${anchor}" letter-spacing="-0.01em">${value}</text>`
  );
}

function logo(dark: boolean): string {
  const ink = dark ? PALETTE.white : PALETTE.midnight;
  return svg(230, 64, NAME, placedMark(0, 0, 1) + text(78, 43, 30, 700, ink, NAME));
}

function banner(dark: boolean): string {
  const bg = dark ? PALETTE.midnight : PALETTE.paper;
  const ink = dark ? PALETTE.white : PALETTE.midnight;
  const sub = dark ? PALETTE.mist : PALETTE.slate;
  const label = `${NAME}. ${TAGLINE}.`;
  return svg(
    1280,
    320,
    label,
    `<rect width="1280" height="320" rx="16" fill="${bg}"/>` +
      `<rect y="312" width="1280" height="8" fill="${PALETTE.brass}"/>${ 
      placedMark(300, 86, 2.3125) 
      }${text(480, 172, 88, 700, ink, NAME) 
      }${text(484, 222, 34, 500, sub, TAGLINE)}`
  );
}

function socialPreview(): string {
  const label = `${NAME}. ${TAGLINE}.`;
  return svg(
    1280,
    640,
    label,
    `<rect width="1280" height="640" fill="${PALETTE.midnight}"/>` +
      `<rect y="628" width="1280" height="12" fill="${PALETTE.brass}"/>${ 
      placedMark(560, 112, 2.5) 
      }${text(640, 402, 104, 700, PALETTE.white, NAME, 'middle') 
      }${text(640, 466, 38, 500, PALETTE.mist, TAGLINE, 'middle')}`
  );
}

function main(): void {
  fs.mkdirSync(OUT, { recursive: true });
  const files: Record<string, string> = {
    'mark.svg': svg(64, 64, NAME, markBody(false)),
    'mark-inverted.svg': svg(64, 64, NAME, markBody(true)),
    'logo-light.svg': logo(false),
    'logo-dark.svg': logo(true),
    'banner-light.svg': banner(false),
    'banner-dark.svg': banner(true),
    'social-preview.svg': socialPreview(),
  };
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(OUT, name), content, 'utf-8');
    console.log(`[brand] wrote docs/_shared/assets/brand/${name}`);
  }
  const png = spawnSync(
    'rsvg-convert',
    ['-w', '1280', '-h', '640', '-o', path.join(OUT, 'social-preview.png'), path.join(OUT, 'social-preview.svg')],
    { stdio: 'inherit' }
  );
  if (png.error || png.status !== 0) {
    console.warn('[brand] rsvg-convert not available: social-preview.png not regenerated.');
  } else {
    console.log('[brand] wrote docs/_shared/assets/brand/social-preview.png');
  }
}

main();
