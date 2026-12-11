// Check the App Store listing texts (and optionally screenshots) against the App Store Connect
// limits.
//
//   node ios/store/check-listing.mjs
//   node ios/store/check-listing.mjs --screenshots <directory with iPhone/iPad PNGs>
//
// Text limits count Unicode code points like App Store Connect; keywords count UTF-8 bytes, which
// is the stricter reading of Apple's 100-character keyword limit for umlauts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const METADATA = path.join(ROOT, 'ios/fastlane/metadata');
const LOCALES = ['de-DE', 'en-US'];
const LIMITS = {
  'name.txt': 30,
  'subtitle.txt': 30,
  'promotional_text.txt': 170,
  'description.txt': 4000,
};
const URLS = ['support_url.txt', 'marketing_url.txt', 'privacy_url.txt'];
const KEYWORD_BYTES = 100;
const REVIEW_NOTES_LIMIT = 4000;
// Portrait sizes App Store Connect accepts: iPhone with Dynamic Island (medium display, the required
// iPhone slot), iPhone with Dynamic Island (large display) and iPad 13". See ios/store/README.md.
const SCREENSHOT_SIZES = ['1206x2622', '1179x2556', '1320x2868', '1290x2796', '1260x2736', '2064x2752', '2048x2732'];
const SCREENSHOT_MAX = 10;

const problems = [];
const read = (file) => fs.readFileSync(file, 'utf8').trimEnd();
const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

for (const locale of LOCALES) {
  const dir = path.join(METADATA, locale);
  for (const [name, limit] of Object.entries(LIMITS)) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) {
      problems.push(`${locale}/${name}: missing`);
      continue;
    }
    const text = read(file);
    const length = [...text].length;
    if (length === 0 || length > limit) problems.push(`${locale}/${name}: ${length} characters, limit ${limit}`);
    if (/<\/?[a-z][^>]*>/i.test(text)) problems.push(`${locale}/${name}: App Store text must not contain HTML`);
    console.log(`${locale}/${name}: ${length}/${limit}`);
  }

  const keywordFile = path.join(dir, 'keywords.txt');
  if (!fs.existsSync(keywordFile)) {
    problems.push(`${locale}/keywords.txt: missing`);
  } else {
    const keywords = read(keywordFile);
    const bytes = Buffer.byteLength(keywords, 'utf8');
    console.log(`${locale}/keywords.txt: ${bytes}/${KEYWORD_BYTES} bytes`);
    if (bytes === 0 || bytes > KEYWORD_BYTES) problems.push(`${locale}/keywords.txt: ${bytes} bytes, limit ${KEYWORD_BYTES}`);
    const entries = keywords.split(',');
    if (entries.some((entry) => entry !== entry.trim() || entry === '')) {
      problems.push(`${locale}/keywords.txt: entries must be non-empty, without spaces around commas`);
    }
    const lowered = entries.map((entry) => entry.toLowerCase());
    if (new Set(lowered).size !== lowered.length) problems.push(`${locale}/keywords.txt: repeated keyword`);
    // Apple indexes the name and subtitle already; repeating their words wastes keyword space.
    const indexed = new Set(['name.txt', 'subtitle.txt']
      .map((name) => path.join(dir, name))
      .filter((file) => fs.existsSync(file))
      .flatMap((file) => words(read(file))));
    for (const word of new Set(entries.flatMap(words))) {
      if (indexed.has(word)) problems.push(`${locale}/keywords.txt: "${word}" repeats the name or subtitle`);
    }
  }

  for (const name of URLS) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) {
      problems.push(`${locale}/${name}: missing`);
    } else if (!/^https:\/\/\S+$/.test(read(file))) {
      problems.push(`${locale}/${name}: must be one https URL`);
    }
  }
}

const notes = path.join(METADATA, 'review_information/notes.txt');
if (!fs.existsSync(notes)) {
  problems.push('review_information/notes.txt: missing');
} else {
  const length = [...read(notes)].length;
  console.log(`review_information/notes.txt: ${length}/${REVIEW_NOTES_LIMIT}`);
  if (length > REVIEW_NOTES_LIMIT) problems.push(`review_information/notes.txt: ${length} characters, limit ${REVIEW_NOTES_LIMIT}`);
}
// Credentials and contact data are entered in App Store Connect only.
for (const name of ['demo_user.txt', 'demo_password.txt', 'phone_number.txt', 'email_address.txt']) {
  if (fs.existsSync(path.join(METADATA, 'review_information', name))) {
    problems.push(`review_information/${name}: must not be committed`);
  }
}

const shotsIndex = process.argv.indexOf('--screenshots');
if (shotsIndex !== -1) {
  const dir = process.argv[shotsIndex + 1];
  if (!dir || !fs.existsSync(dir)) {
    problems.push('--screenshots needs an existing directory');
  } else {
    const shots = fs.readdirSync(dir).filter((name) => name.endsWith('.png'));
    const perSize = {};
    for (const name of shots) {
      const bytes = fs.readFileSync(path.join(dir, name));
      if (bytes.toString('ascii', 1, 4) !== 'PNG') {
        problems.push(`${name}: not a PNG`);
        continue;
      }
      const size = `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
      if (!SCREENSHOT_SIZES.includes(size)) problems.push(`${name}: ${size} is not an accepted iPhone (medium or large Dynamic Island display) or 13" iPad portrait size`);
      if ([4, 6].includes(bytes[25])) problems.push(`${name}: must not have an alpha channel`);
      perSize[size] = (perSize[size] ?? 0) + 1;
    }
    for (const [size, count] of Object.entries(perSize)) {
      if (count > SCREENSHOT_MAX) problems.push(`${size}: ${count} screenshots, at most ${SCREENSHOT_MAX}`);
    }
    console.log(`screenshots: ${JSON.stringify(perSize)}`);
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('App Store listing is within the App Store Connect limits.');
