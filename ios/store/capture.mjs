// Store phone screenshots for de.eimir.app: eight captioned images per locale, for the App Store
// and for Google Play, with the same motifs, headlines and content.
//
//   node ios/store/capture.mjs [--store ios|play] [--locale en-US] [--base https://demo.eimir.de]
//                              [--out <directory>] [--only <id>[,<id>]] [--dump <directory>]
//
// Run it from the repository root after `npm ci` in web/e2e; it reuses that pinned Playwright.
// --store ios (default) writes ios/fastlane/screenshots/<locale>/iphone-NN_<id>.png at 1320 x 2868
// (the large-display size); derive the required 1206 x 2622 medium-display set as described in
// ios/store/README.md. --store play writes
// android/fastlane/metadata/android/<locale>/images/phoneScreenshots/NN_<id>.png at 1080 x 1920.
// Both are RGB PNG without an alpha channel.
//
// Each image is the app screen of the public demo Space (fictional data only, see
// docs/DEMO-SPACE.md) at a 440 x 956 CSS-pixel phone layout with the store's safe areas, set in a
// drawn iPhone or Android device frame below a localized headline on the brand background. The demo
// banner, the tour offer and one-time hints are hidden because the installed app does not show
// them. The capture only reads: the app language and, for languages with a sample-content table,
// the demo content and the saying of the day are replaced in the answers this browser receives,
// never in the shared demo. The table is the one the demo client itself shows to visitors:
// web/src/i18n/locales/demoSampleContent.<language>.json.
//
// --dump writes the raw app screen and its visible text per screen, to find content that still
// needs a line in that table.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'web/e2e/package.json'));
const { chromium } = require('@playwright/test');

// Order is the listing order. `tab` picks a tab by its localized name, `theme` the appearance.
export const SCREENS = [
  { id: 'today', route: '/today' },
  // The memories story opens with the day's rediscovery, which may have no photo; `advance` taps
  // forward to a memory with one.
  { id: 'story', route: '/story', tab: 'memoriesTab', advance: 7 },
  { id: 'plan', route: '/plan' },
  { id: 'plan-ideas', route: '/plan/ideas' },
  { id: 'story-our-story', route: '/story/our-story' },
  { id: 'story-years', route: '/story/years' },
  // The map draws its tiles after the style has loaded.
  { id: 'story-map', route: '/story/map', settle: 6000 },
  { id: 'more-collections', route: '/more/collections', theme: 'dark' },
];

// The status bar and the home indicator the frame draws over the screen, in canvas pixels.
const IPHONE_CHROME = {
  css: (ink) => `.island { position: absolute; left: 50%; top: 26px; width: 285px; height: 84px; margin-left: -142.5px; border-radius: 42px; background: #000; }
.time { position: absolute; left: 94px; top: 45px; font: 600 41px/48px "Instrument Sans", Arial, sans-serif; letter-spacing: -0.01em; color: ${ink}; }
.status { position: absolute; right: 52px; top: 50px; height: 38px; }
.home { position: absolute; left: 50%; bottom: 12px; width: 314px; height: 12px; margin-left: -157px; border-radius: 6px; background: ${ink}; }`,
  html: (ink) => `<span class="island"></span><span class="time">9:41</span>
<svg class="status" viewBox="0 0 190 38" width="190" height="38" fill="${ink}">
<rect x="0" y="24" width="8" height="10" rx="2.5"/><rect x="12" y="18" width="8" height="16" rx="2.5"/>
<rect x="24" y="11" width="8" height="23" rx="2.5"/><rect x="36" y="4" width="8" height="30" rx="2.5"/>
<path d="M82 9.5c8.6 0 16.400 3.400 22.200 9l-4.300 4.400c-4.700-4.500-11-7.200-17.900-7.200s-13.200 2.700-17.900 7.200l-4.300-4.400c5.800-5.600 13.600-9 22.200-9zm0 10.800c5.400 0 10.300 2.100 14 5.600l-4.400 4.500c-2.500-2.400-5.900-3.800-9.600-3.800s-7.100 1.400-9.600 3.800l-4.400-4.500c3.700-3.500 8.600-5.600 14-5.600zm0 10.200c2.500 0 4.800 1 6.500 2.600L82 39.700l-6.500-6.600c1.700-1.600 4-2.600 6.500-2.600z" transform="translate(0 -4)"/>
<rect x="119.500" y="5.500" width="60" height="28" rx="9" fill="none" stroke="${ink}" stroke-width="3" opacity="0.45"/>
<rect x="124" y="10" width="51" height="19" rx="5"/><path d="M183.500 14v11c2.600-1 4.300-3.100 4.300-5.500s-1.700-4.500-4.300-5.500z" opacity="0.5"/>
</svg><span class="home"></span>`,
};
const ANDROID_CHROME = {
  css: (ink) => `.camera { position: absolute; left: 50%; top: 30px; width: 32px; height: 32px; margin-left: -16px; border-radius: 50%; background: #000; }
.time { position: absolute; left: 60px; top: 29px; font: 600 27px/34px "Instrument Sans", Arial, sans-serif; letter-spacing: -0.01em; color: ${ink}; }
.status { position: absolute; right: 46px; top: 26px; height: 40px; }
.home { position: absolute; left: 50%; bottom: 8px; width: 156px; height: 6px; margin-left: -78px; border-radius: 3px; background: ${ink}; }`,
  html: (ink) => `<span class="camera"></span><span class="time">12:00</span>
<svg class="status" viewBox="0 0 112 40" width="112" height="40" fill="${ink}">
<path d="M17 33 0 13.500C4.500 9.400 10.400 7 17 7s12.500 2.400 17 6.500L17 33z"/>
<path d="M78 5v28H50L78 5z"/><rect x="95" y="8" width="16" height="25" rx="3.500"/><rect x="99" y="4" width="8" height="6" rx="1.500"/>
</svg><span class="home"></span>`,
};

// Per store: the phone layout in CSS pixels with its status-bar and home-indicator areas, the
// canvas, the frame in canvas pixels (the screen inside it keeps the device's proportions), the
// headline type and the output files.
const STORES = {
  // The large iPhone display: 440 x 956 points.
  ios: {
    device: { width: 440, height: 956, scale: 3, safeTop: 59, safeBottom: 34 },
    canvas: { width: 1320, height: 2868 },
    frame: { left: 133, top: 620, width: 1052, bezel: 21, radius: 150 },
    title: 'padding: 191px 70px 0; font: 560 110px/128px "Literata", Georgia, serif;',
    subtitle: 'margin: 16px 0 0; padding: 0 110px; font: 500 52px/68px "Instrument Sans", Arial, sans-serif;',
    chrome: IPHONE_CHROME,
    directory: (locale) => path.join(ROOT, 'ios/fastlane/screenshots', locale),
    fileName: (number, id) => `iphone-${number}_${id}.png`,
  },
  // An Android phone with gesture navigation at the same layout width as the App Store set, so
  // both stores show the same amount of each screen; the frame runs to the lower canvas edge.
  play: {
    device: { width: 440, height: 956, scale: 3, safeTop: 52, safeBottom: 34 },
    canvas: { width: 1080, height: 1920 },
    frame: { left: 180, top: 408, width: 720, bezel: 21, radius: 104 },
    title: 'padding: 108px 56px 0; font: 560 84px/96px "Literata", Georgia, serif;',
    subtitle: 'margin: 12px 0 0; padding: 0 56px; font: 500 40px/52px "Instrument Sans", Arial, sans-serif;',
    chrome: ANDROID_CHROME,
    directory: (locale) => path.join(ROOT, 'android/fastlane/metadata/android', locale, 'images/phoneScreenshots'),
    fileName: (number, id) => `${number}_${id}.png`,
  },
};
// The demo banner normally covers the status-bar area, so the shell below it drops its own top
// inset; with the banner hidden the shell has to keep it, as in the installed app.
const STORE_ONLY_CSS = `.demo-instance-banner, .demo-tour-offer, .quiet-hint { display: none !important; }
#root:has(> .demo-instance-banner) .product-shell {
  --shell-header-safe-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px)) !important; }`;

function parseArgs(argv) {
  const args = { store: 'ios', locale: 'en-US', base: 'https://demo.eimir.de', out: null, only: null, dump: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--locale') args.locale = argv[++index];
    else if (flag === '--store') args.store = argv[++index];
    else if (flag === '--base') args.base = argv[++index];
    else if (flag === '--out') args.out = path.resolve(argv[++index]);
    else if (flag === '--only') args.only = argv[++index].split(',');
    else if (flag === '--dump') args.dump = path.resolve(argv[++index]);
    else throw new Error(`unknown argument ${flag}`);
  }
  if (!args.base.startsWith('https://')) throw new Error('--base must be an https URL');
  if (!Object.hasOwn(STORES, args.store)) throw new Error('--store must be ios or play');
  args.out ??= STORES[args.store].directory(args.locale);
  return args;
}

function readLocale(locale) {
  const text = JSON.parse(fs.readFileSync(path.join(ROOT, 'ios/store/locales', `${locale}.json`), 'utf8'));
  const table = path.join(ROOT, 'web/src/i18n/locales', `demoSampleContent.${locale.split('-')[0]}.json`);
  if (fs.existsSync(table)) text.content = JSON.parse(fs.readFileSync(table, 'utf8'));
  return text;
}

function dataUrl(file, type) {
  return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
}

// The site stylesheet carries the brand fonts. A page set from a string cannot load local files,
// so the fonts travel as data URLs.
function brandFonts() {
  const css = fs.readFileSync(path.join(ROOT, 'site/assets/site.css'), 'utf8');
  return [...css.matchAll(/@font-face\s*{[^}]+}/g)]
    .map((match) => match[0])
    .join('\n')
    .replace(/url\("\/fonts\/([^"]+)"\)/g, (_, name) => `url("${dataUrl(path.join(ROOT, 'web/public/fonts', name), 'font/woff2')}")`);
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}

// Replaces the app language and, where the locale has a table, the demo content in one answer.
function localized(value, text) {
  if (typeof value === 'string') return translate(value, text);
  if (Array.isArray(value)) return value.map((item) => localized(item, text));
  if (!value || typeof value !== 'object') return value;
  const result = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, localized(item, text)]));
  if ('languagePreference' in result) result.languagePreference = text.appLanguage;
  if ('effectiveLocale' in result) {
    result.effectiveLocale = text.appLanguage;
    if ('preference' in result) result.preference = text.appLanguage;
  }
  if ('locale' in result && ('languagePreference' in result || 'effectiveLocale' in result)) result.locale = text.appLanguage;
  // The saying of the day changes daily and carries its own language.
  if (text.dailyQuote && 'attributionRequired' in result && 'text' in result && 'locale' in result) {
    result.text = text.dailyQuote;
    result.locale = text.appLanguage;
  }
  return result;
}

// A whole value is looked up first; composed values get each known phrase replaced, longest first.
function translate(value, text) {
  if (!text.content) return value;
  if (text.content[value] !== undefined) return text.content[value];
  text.phrases ??= Object.keys(text.content).sort((first, second) => second.length - first.length);
  let result = value;
  for (const phrase of text.phrases) if (result.includes(phrase)) result = result.split(phrase).join(text.content[phrase]);
  return result;
}

async function captureScreens(browser, args, text) {
  const { device } = STORES[args.store];
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.scale,
    isMobile: true,
    hasTouch: true,
    locale: text.appLanguage,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    // Lets the capture add STORE_ONLY_CSS under the app's strict style-src; only this local browser.
    bypassCSP: true,
  });
  await context.route('**/api/v1/**', async (route) => {
    const response = await route.fetch();
    if (!(response.headers()['content-type'] ?? '').includes('json')) return route.fulfill({ response });
    return route.fulfill({ response, body: JSON.stringify(localized(JSON.parse(await response.text()), text)) });
  });
  const page = await context.newPage();
  // The app lays itself out around the status bar and the home indicator as on the device.
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { top: device.safeTop, bottom: device.safeBottom, left: 0, right: 0 },
  });
  await page.goto(`${args.base}/?demo=true`);
  await page.getByRole('button', { name: text.joinButton }).click();
  await page.waitForURL('**/today');
  await page.addStyleTag({ content: STORE_ONLY_CSS });

  const go = (route) =>
    page.evaluate((target) => {
      history.pushState({}, '', target);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, route);

  const shots = [];
  for (const [index, screen] of SCREENS.entries()) {
    if (args.only && !args.only.includes(screen.id)) continue;
    const theme = screen.theme ?? 'light';
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.evaluate((value) => {
      localStorage.setItem('eimir.theme', value);
      window.dispatchEvent(new CustomEvent('eimir:theme-preference', { detail: value }));
      document.documentElement.dataset.theme = value;
      document.documentElement.style.colorScheme = value;
    }, theme);
    await go(screen.route);
    await page.waitForLoadState('networkidle');
    if (screen.tab) await page.getByRole('tab', { name: text[screen.tab] }).click();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => window.scrollTo(0, 0));
    for (let step = 0; step < (screen.advance ?? 0); step += 1) {
      await page.waitForTimeout(1200);
      await page.touchscreen.tap(device.width - 60, Math.round(device.height / 2));
    }
    await page.waitForTimeout(screen.settle ?? 1500);
    const shot = await page.screenshot({ type: 'png' });
    if (args.dump) {
      fs.mkdirSync(args.dump, { recursive: true });
      fs.writeFileSync(path.join(args.dump, `${screen.id}.png`), shot);
      fs.writeFileSync(path.join(args.dump, `${screen.id}.txt`), await page.evaluate(() => document.body.innerText));
    }
    shots.push({ index, screen, theme, shot });
  }
  await context.close();
  return shots;
}

function framePage({ shot, theme, caption, store }) {
  const dark = theme === 'dark';
  const { canvas, device, frame, title, subtitle, chrome } = STORES[store];
  const screenWidth = frame.width - 2 * frame.bezel;
  const unit = screenWidth / device.width;
  const screenHeight = Math.round(device.height * unit);
  const ink = dark ? '#ffffff' : '#000000';
  return `<!doctype html><html><head><meta charset="utf-8"><style>${brandFonts()}
html, body { margin: 0; width: ${canvas.width}px; height: ${canvas.height}px; overflow: hidden; }
.canvas { position: relative; width: 100%; height: 100%; overflow: hidden; text-align: center;
  background: ${dark ? 'linear-gradient(180deg, #353c6a, #2d2646 50%, #392749)' : 'linear-gradient(180deg, #f4f5fb, #eee1f0 50%, #f5d9ea)'}; }
h1 { margin: 0; ${title} letter-spacing: 0.012em;
  color: ${dark ? '#ffffff' : '#1b2446'}; }
p { ${subtitle}
  color: ${dark ? '#c9d3f6' : '#4a6fd4'}; }
.phone { position: absolute; left: ${frame.left}px; top: ${frame.top}px; width: ${frame.width}px;
  height: ${screenHeight + 2 * frame.bezel}px; box-sizing: border-box; border-radius: ${frame.radius}px;
  background: #161820; box-shadow: inset 0 0 0 3px ${dark ? '#4b5069' : '#3a4055'},
  0 30px 80px ${dark ? 'rgb(8 6 20 / 45%)' : 'rgb(60 40 90 / 22%)'}; }
.screen { position: absolute; left: ${frame.bezel}px; top: ${frame.bezel}px; width: ${screenWidth}px; height: ${screenHeight}px;
  border-radius: ${frame.radius - frame.bezel}px; overflow: hidden; background: ${dark ? '#1c2038' : '#ffffff'}; }
.screen img { display: block; width: 100%; height: 100%; }
${chrome.css(ink)}
</style></head><body><div class="canvas">
<h1>${escapeHtml(caption.title)}</h1><p>${escapeHtml(caption.subtitle)}</p>
<div class="phone"><div class="screen"><img src="data:image/png;base64,${shot.toString('base64')}" alt="">
${chrome.html(ink)}</div></div></div></body></html>`;
}

// Chromium writes RGBA; App Store Connect rejects an alpha channel and Google Play asks for 24-bit
// PNG. The canvas is opaque, so the alpha bytes are dropped.
export function withoutAlpha(png) {
  const chunks = [];
  let header = null;
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') header = data;
    if (type === 'IDAT') chunks.push(data);
    offset += 12 + length;
  }
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  if (header[8] === 8 && header[9] === 2) return png;
  if (header[8] !== 8 || header[9] !== 6) throw new Error('expected an 8-bit RGB or RGBA PNG');
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const rgb = Buffer.alloc(height * (1 + width * 3));
  let previous = Buffer.alloc(stride);
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)];
    const line = Buffer.from(raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)));
    for (let index = 0; index < stride; index += 1) {
      const left = index >= 4 ? line[index - 4] : 0;
      const up = previous[index];
      const upLeft = index >= 4 ? previous[index - 4] : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const distanceLeft = Math.abs(estimate - left);
        const distanceUp = Math.abs(estimate - up);
        const distanceUpLeft = Math.abs(estimate - upLeft);
        predicted = distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft ? left : distanceUp <= distanceUpLeft ? up : upLeft;
      }
      line[index] = (line[index] + predicted) & 0xff;
    }
    const target = row * (1 + width * 3);
    for (let pixel = 0; pixel < width; pixel += 1) line.copy(rgb, target + 1 + pixel * 3, pixel * 4, pixel * 4 + 3);
    previous = line;
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const result = Buffer.alloc(body.length + 8);
    result.writeUInt32BE(data.length, 0);
    body.copy(result, 4);
    result.writeUInt32BE(zlib.crc32(body) >>> 0, body.length + 4);
    return result;
  };
  const rgbHeader = Buffer.from(header);
  rgbHeader[9] = 2;
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', rgbHeader), chunk('IDAT', zlib.deflateSync(rgb, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const text = readLocale(args.locale);
  const browser = await chromium.launch();
  try {
    const shots = await captureScreens(browser, args, text);
    fs.mkdirSync(args.out, { recursive: true });
    const store = STORES[args.store];
    const page = await browser.newPage({ viewport: store.canvas, deviceScaleFactor: 1 });
    for (const { index, screen, theme, shot } of shots) {
      await page.setContent(framePage({ shot, theme, caption: text.captions[screen.id], store: args.store }), { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const headlineEnd = await page.evaluate(() => document.querySelector('p').getBoundingClientRect().bottom);
      if (headlineEnd > store.frame.top) throw new Error(`${screen.id}: the headline runs into the phone; shorten it in the locale file`);
      const target = path.join(args.out, store.fileName(String(index + 1).padStart(2, '0'), screen.id));
      fs.writeFileSync(target, withoutAlpha(await page.screenshot({ type: 'png' })));
      console.log(path.relative(ROOT, target));
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
