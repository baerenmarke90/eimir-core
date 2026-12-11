// Google Play feature graphic for de.eimir.app.
//
//   node android/store/capture.mjs feature [--locale de-DE]
//
// Run it from the repository root after `npm ci` in web/e2e; it reuses that pinned Playwright.
// Output goes to the fastlane layout android/fastlane/metadata/android/<locale>/images/, which
// Play Console and `fastlane supply` both accept. The tagline comes from android/store/locales/.
//
// The graphic is a 1024 x 500 PNG from the site's design tokens, fonts and the app icon. It shows
// no app screens, so it does not depend on the demo data.
//
// The phone screenshots come from `node ios/store/capture.mjs --store play`, which produces the
// same motifs, headlines and content for both stores.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'web/e2e/package.json'));
const { chromium } = require('@playwright/test');

const FEATURE = { width: 1024, height: 500 };

function parseArgs(argv) {
  const args = { mode: argv[0], locale: 'de-DE' };
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--locale') args.locale = argv[++index];
    else throw new Error(`unknown argument ${flag}`);
  }
  if (args.mode === 'screens') {
    throw new Error('the phone screenshots come from: node ios/store/capture.mjs --store play --locale <locale>');
  }
  if (args.mode !== 'feature') throw new Error('usage: capture.mjs feature [--locale de-DE]');
  return args;
}

function readLocale(locale) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'android/store/locales', `${locale}.json`), 'utf8'));
}

function imagesDir(locale) {
  return path.join(ROOT, 'android/fastlane/metadata/android', locale, 'images');
}

// The site stylesheet carries the design tokens and the self-hosted fonts. A page set from a string
// cannot load local files, so the fonts and images travel as data URLs.
function dataUrl(file, type) {
  return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
}

function brandStyles() {
  return fs
    .readFileSync(path.join(ROOT, 'site/assets/site.css'), 'utf8')
    .replace(/url\("\/fonts\/([^"]+)"\)/g, (_, name) => `url("${dataUrl(path.join(ROOT, 'web/public/fonts', name), 'font/woff2')}")`);
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}

function brandPage(body, size) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>${brandStyles()}
html, body { margin: 0; width: ${size.width}px; height: ${size.height}px; overflow: hidden; }
.store-canvas { position: relative; width: 100%; height: 100%; overflow: hidden; color: var(--color-text-inverse);
  background: linear-gradient(160deg, var(--color-entry-hero-start), var(--color-entry-hero-middle) 55%, var(--color-entry-hero-end)); }
.store-canvas .ring { position: absolute; border-radius: 50%; border: 2px solid var(--color-entry-mark-border); }
</style></head><body>${body}</body></html>`;
}

async function renderFeature(browser, locale) {
  const text = readLocale(locale);
  const icon = dataUrl(path.join(ROOT, 'web/public/identity/app-icon-dark.png'), 'image/png');
  const body = `<div class="store-canvas feature">
<span class="ring" style="width:620px;height:620px;right:-160px;top:-180px"></span>
<span class="ring" style="width:420px;height:420px;right:-60px;top:-80px"></span>
<div style="position:absolute;left:88px;top:50%;transform:translateY(-50%);max-width:620px">
<div style="display:flex;align-items:center;gap:24px"><img src="${icon}" width="112" height="112" alt="" style="border-radius:26px">
<span style="font:600 88px/1 var(--font-display);letter-spacing:-0.02em">eimir.</span></div>
<p style="margin:36px 0 0;font:500 40px/1.2 var(--font-display);color:var(--color-text-inverse-muted)">${escapeHtml(text.featureGraphic.tagline)}</p>
</div></div>`;
  const page = await browser.newPage({ viewport: FEATURE, deviceScaleFactor: 1 });
  await page.setContent(brandPage(body, FEATURE), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const target = path.join(imagesDir(locale), 'featureGraphic.png');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await page.screenshot({ path: target, omitBackground: false });
  await page.close();
  return target;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const browser = await chromium.launch();
  try {
    console.log(path.relative(ROOT, await renderFeature(browser, args.locale)));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
