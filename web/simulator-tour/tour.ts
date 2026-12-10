/**
 * iOS simulator screen tour (CI only, never shipped).
 *
 * Boots the real app on the recorded demo Space (`../preview/replay.ts`,
 * fictional data only) and walks through the key screens. Each step writes
 * a marker to the console; Capacitor's Debug bridge forwards it to the app's
 * stdout, where `ios/scripts/simulator-tour.sh` takes the screenshot.
 *
 * With `VITE_SIMULATOR_TOUR=store` it captures the App Store screenshot set
 * instead (`ios/store/README.md`): the real app on the public demo Space,
 * joined as the persona Lea like the Play screenshots, with the demo banner,
 * tour offer and one-time hints hidden.
 *
 * With `VITE_SIMULATOR_TOUR=native` it checks Apple Calendar and Apple
 * Fotos through their native code instead (`./native.ts`).
 *
 * Markers: `EIMIR_TOUR_SHOT <name>`, `EIMIR_TOUR_TAP <name> <x%> <y%>`
 * (the script taps the point so iOS shows the software keyboard, which a
 * programmatic focus never does), `EIMIR_TOUR_SKIP <name> <reason>` and
 * `EIMIR_TOUR_DONE`.
 */
import { replayApiRequest, seedPreviewSession } from '../preview/replay';
import photoSources from '../src/i18n/locales/photoSources';
import { nativeStubs } from './native';

const STEP_KEY = 'eimir-simulator-tour-step';
const ACK_TIMEOUT_MS = 120_000;
const SETTLE_MS = 3500;
const FOCUS_TIMEOUT_MS = 150_000;
const CONTENT_TIMEOUT_MS = 30_000;
const STORE_MODE = import.meta.env.VITE_SIMULATOR_TOUR === 'store';
// The native feature check (./native.ts): Apple Calendar and Apple Fotos.
const NATIVE_MODE = import.meta.env.VITE_SIMULATOR_TOUR === 'native';
const NATIVE_TIMEOUT_MS = 240_000;
const stubs = NATIVE_MODE ? nativeStubs() : null;

const apiOrigin = new URL(
  String(import.meta.env.VITE_EIMIR_API_BASE_URL ?? window.location.origin),
).origin;

/** A Cloud-like entry: self-service signup, Google and Sign in with Apple. */
const INSTANCE_STATUS = {
  maintenanceMode: false,
  registrationAvailable: true,
  registrationUnavailableReason: null,
  auth: { localPassword: true, passkey: true, magicLink: true, oidc: true },
  accountCreation: 'self_service',
  selfServiceSignupAvailable: true,
  oidcConnections: [
    {
      brand: 'apple',
      id: 'apple',
      label: 'Apple',
      nativeAvailable: true,
      iosAvailable: true,
    },
    { brand: 'google', id: 'google', label: 'Google', nativeAvailable: true },
  ],
  oidcSignupAvailable: true,
  termsOfUseVersion: null,
  supportReportsAvailable: false,
  giftCodesAvailable: false,
};

// Route every API request, whatever origin the app resolved, to the replay.
// The store set talks to the demo Space instead.
const pageFetch = window.fetch.bind(window);
const replayFetch: typeof window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url, window.location.href);
  const local = url.host === window.location.host;
  if (
    !url.pathname.startsWith('/api/') ||
    !(local || url.origin === apiOrigin)
  ) {
    return pageFetch(input, init);
  }
  if (url.pathname === '/api/v1/instance/status') {
    return new Response(JSON.stringify(INSTANCE_STATUS), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const method = request.method.toUpperCase();
  const stubbed = await stubs?.answer(method, url, request);
  if (stubbed) return stubbed;
  return replayApiRequest(method, url);
};
if (!STORE_MODE) window.fetch = replayFetch;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function marker(...parts: (string | number)[]): void {
  console.log(['EIMIR_TOUR', ...parts].join(' '));
}

async function shot(name: string): Promise<void> {
  const main = document.querySelector('main, .login-shell');
  const running = document
    .getAnimations()
    .filter((animation) => animation.playState === 'running').length;
  console.log(
    `tour: ${name} visibility=${document.visibilityState} animations=${running} opacity=${main ? getComputedStyle(main).opacity : 'none'}`,
  );
  marker('SHOT', name);
  // Hold the screen until the script has taken the shot: it writes the step
  // name to /tour-ack.txt in the app bundle. Without an answer, move on.
  const started = Date.now();
  while (Date.now() - started < ACK_TIMEOUT_MS) {
    const ack = await pageFetch(`/tour-ack.txt?${Date.now()}`, {
      cache: 'no-store',
    })
      .then((response) => (response.ok ? response.text() : ''))
      .catch(() => '');
    if (ack.trim() === name) return;
    await wait(300);
  }
  marker('SKIP', name, 'no-ack');
}

function navigate(path: string): void {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  window.scrollTo(0, 0);
}

/** Wait until the route rendered real content, not a loading placeholder. */
async function settled(): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < CONTENT_TIMEOUT_MS) {
    const main = document.querySelector('main, .login-shell');
    const busy = document.querySelector('[aria-busy="true"]');
    if (main && (main.textContent ?? '').trim().length > 40 && !busy) break;
    await wait(250);
  }
  await wait(SETTLE_MS);
}

function keyboardShown(): boolean {
  const viewport = window.visualViewport;
  return Boolean(viewport && viewport.height < window.innerHeight * 0.85);
}

async function visit(path: string, name: string): Promise<void> {
  navigate(path);
  await settled();
  if (window.location.pathname !== path) {
    console.log(`tour: ${path} showed ${window.location.pathname}`);
  }
  await shot(name);
}

/** Tap the composer's first text field so the software keyboard opens. */
async function keyboard(name: string): Promise<void> {
  const field = [
    ...document.querySelectorAll<HTMLElement>(
      'textarea, [contenteditable="true"], input[type="text"]',
    ),
  ].find((element) => element.getClientRects().length > 0);
  if (!field) {
    marker('SKIP', name, 'no-text-field');
    return;
  }
  field.scrollIntoView({ block: 'center' });
  await wait(600);
  // WKWebView may open the keyboard for a programmatic focus; otherwise tap.
  field.focus();
  await wait(1500);
  if (keyboardShown()) {
    await wait(1000);
    await shot(name);
    field.blur();
    await wait(1200);
    return;
  }
  field.blur();
  await wait(500);
  const box = field.getBoundingClientRect();
  const x =
    ((box.left + Math.min(box.width / 2, 120)) / window.innerWidth) * 100;
  const y =
    ((box.top + Math.min(box.height / 2, 24)) / window.innerHeight) * 100;
  marker('TAP', name, Math.round(x), Math.round(y));
  const started = Date.now();
  while (document.activeElement !== field) {
    if (Date.now() - started > FOCUS_TIMEOUT_MS) {
      marker('SKIP', name, 'not-focused');
      return;
    }
    await wait(250);
  }
  // Let the keyboard finish its slide-in and the layout react to it.
  await wait(2500);
  await shot(name);
  field.blur();
  await wait(1200);
}

type Step = () => Promise<'next' | 'reload'>;

const qaSteps: Step[] = [
  async () => {
    await settled();
    await shot('01-sign-in');
    return 'next';
  },
  async () => {
    const signup = document.querySelector<HTMLButtonElement>(
      '.entry-mode-toggle .entry-mode-btn:nth-of-type(2)',
    );
    if (signup) {
      signup.click();
      await wait(SETTLE_MS);
      // The mode switch focuses the address field and may open the keyboard.
      if (keyboardShown()) await shot('02-registration-keyboard');
      (document.activeElement as HTMLElement | null)?.blur();
      await wait(1500);
      await shot('02-registration');
    } else marker('SKIP', '02-registration', 'no-signup-toggle');
    seedPreviewSession('de');
    window.history.replaceState({}, '', '/today');
    return 'reload';
  },
  async () => {
    await settled();
    await shot('03-today');
    await visit('/plan', '04-plan');
    await visit('/more/settings', '06-settings');
    await visit('/more/pro', '07-pro-paywall');
    // Leaving a composer with a draft is guarded, so a reload follows it.
    await visit('/story/memories/new', '08-composer');
    await keyboard('09-composer-keyboard');
    window.history.replaceState({}, '', '/story');
    return 'reload';
  },
  // Momente runs last: on the GitHub macOS runners its media and map
  // snapshots crash the simulator's paravirtual GPU host (SimMetalHost),
  // after which the WebView renders blank for the rest of the pass.
  async () => {
    await settled();
    await shot('05-moments');
    return 'next';
  },
];

function fail(name: string, reason: string): void {
  marker('FAIL', name, reason.replaceAll(/\s+/g, '_'));
}

function visible(element: Element): boolean {
  return element.getClientRects().length > 0;
}

function buttonWith(root: ParentNode, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => visible(button) && (button.textContent ?? '').includes(text),
    ) ?? null
  );
}

/** Apple Calendar on the iPhone (#55): permission, calendar, EventKit. */
async function nativeCalendar(): Promise<void> {
  await settled();
  await shot('n01-calendar');
  const apple = buttonWith(document, 'Apple');
  if (!apple) return fail('n01-calendar', 'no-apple-calendar-entry');
  apple.click();
  await wait(2500);
  // iOS asks for full calendar access; the script allows it.
  marker('ALLOW', 'n02-calendar-permission');
  const radio = await until(
    () =>
      [
        ...document.querySelectorAll<HTMLInputElement>(
          '.calendar-sync-calendars input[type="radio"]',
        ),
      ].find((input) => !input.disabled && visible(input)),
    NATIVE_TIMEOUT_MS,
  );
  if (!radio) {
    const shown = document.querySelector('[role="alert"]')?.textContent ?? '';
    return fail('n03-calendar-choose', `no-writable-calendar ${shown}`);
  }
  radio.click();
  await wait(1500);
  await shot('n03-calendar-choose');
  const sheet = radio.closest('[role="dialog"]') ?? document;
  const confirm = [...sheet.querySelectorAll<HTMLButtonElement>('button')]
    .filter((button) => visible(button) && !button.disabled)
    .at(-1);
  console.log(`tour: confirming with "${confirm?.textContent ?? ''}"`);
  confirm?.click();
  const results = await until(
    () => stubs?.calendarResults(),
    NATIVE_TIMEOUT_MS,
  );
  if (!results) return fail('n04-calendar-synced', 'no-device-results');
  const written = results.filter(
    (result) => result.outcome === 'SYNCED' && result.eventRef,
  );
  if (written.length !== 2)
    return fail('n04-calendar-synced', JSON.stringify(results));
  console.log('tour: calendar check passed, 2 events written by EventKit');
  await wait(SETTLE_MS);
  await shot('n04-calendar-synced');
}

/** Apple Fotos (#56): Apple's picker returns the original into the draft. */
async function nativePhotos(): Promise<void> {
  navigate('/story/memories/new');
  await settled();
  const intake =
    document.querySelector<HTMLButtonElement>(
      '.composer-diary-intake [aria-haspopup="dialog"]',
    ) ??
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '.composer-tool-row button',
      ),
    ].find((button) => button.querySelector('.eimir-icon-foto')) ??
    buttonWith(document, photoSources.addMedia);
  if (!intake) return fail('n05-media-sheet', 'no-media-intake');
  intake.click();
  const sheet = await until(() =>
    [...document.querySelectorAll('.photo-source-sheet')].find(visible),
  );
  if (!sheet) return fail('n05-media-sheet', 'no-source-sheet');
  await wait(1500);
  await shot('n05-media-sheet');
  const apple = buttonWith(sheet, photoSources.apple);
  if (!apple) return fail('n05-media-sheet', 'no-apple-photos-entry');
  apple.click();
  await wait(3000);
  // Apple's picker is system UI; the script picks the first photo.
  marker('PICK', 'n06-apple-picker');
  const image = await until(
    () =>
      [...document.querySelectorAll<HTMLImageElement>('main img')].find(
        (candidate) =>
          visible(candidate) &&
          candidate.src.startsWith('blob:') &&
          candidate.complete &&
          candidate.naturalWidth > 0,
      ),
    NATIVE_TIMEOUT_MS,
  );
  if (!image) return fail('n07-photo-in-draft', 'no-photo-in-draft');
  console.log(
    `tour: picked photo ${image.naturalWidth}x${image.naturalHeight}, upload ${JSON.stringify(stubs?.photoUpload() ?? null)}`,
  );
  await wait(SETTLE_MS);
  await shot('n07-photo-in-draft');
}

const nativeSteps: Step[] = [
  async () => {
    await settled();
    seedPreviewSession('de');
    window.history.replaceState({}, '', '/more/settings/calendar');
    return 'reload';
  },
  async () => {
    await nativeCalendar();
    return 'next';
  },
  async () => {
    await nativePhotos();
    return 'next';
  },
];

// The installed app never shows these demo-only and one-time elements
// (the same list as android/store/capture.mjs). The demo banner normally
// takes the status-bar inset from the shell (shell.css); without the banner
// the shell takes it back, as in the installed app.
const STORE_ONLY_CSS = `.demo-instance-banner, .demo-tour-offer, .quiet-hint { display: none !important; }
#root:has(> .demo-instance-banner) .product-shell {
  --shell-header-safe-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
}`;

/**
 * One App Store screen; `file` gives the listing position and name. `load`
 * screens open by a fresh page load of their URL instead of in-app
 * navigation, and are shot once a visible `ready` image has loaded.
 */
type StoreScreen = {
  file: string;
  route: string;
  load?: boolean;
  ready?: string;
};

async function until<T>(
  find: () => T | null | undefined,
  timeout = CONTENT_TIMEOUT_MS,
): Promise<T | null> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const found = find();
    if (found) return found;
    await wait(250);
  }
  return null;
}

function hideStoreOnly(): void {
  if (document.getElementById('store-only-css')) return;
  const style = document.createElement('style');
  style.id = 'store-only-css';
  style.textContent = STORE_ONLY_CSS;
  document.head.append(style);
}

const STORE_INDEX_KEY = 'eimir-simulator-tour-store-index';
const STORE_JOINS_KEY = 'eimir-simulator-tour-store-joins';
const STORE_RELOADS_KEY = 'eimir-simulator-tour-store-reloads';
const MEMORY_KEY = 'eimir-simulator-tour-memory';
const MAX_JOINS = 6;
const MAX_RELOADS = 3;

// The screens of ios/store/README.md that the simulator renders reliably,
// in listing order. Without the garden: the simulator's WebView has no WebGL,
// so it shows only its still fallback. Without the diary: its photo wall
// crashes or blackens the runner's simulator GPU host (see the QA tour). The
// memory, Wir's moment of the day, loads directly by its URL while the
// WebView is fresh.
function storeScreens(): StoreScreen[] {
  return [
    { file: '01_today', route: '/today' },
    {
      file: '02_memory',
      route: window.sessionStorage.getItem(MEMORY_KEY) ?? '',
      load: true,
      ready: 'main img',
    },
    { file: '03_plan', route: '/plan' },
    { file: '04_lists', route: '/more/collections' },
    { file: '05_story', route: '/story/our-story' },
    { file: '06_recaps', route: '/story/recaps' },
  ];
}

/** The demo entry's join button while signed out, otherwise nothing. */
function demoJoin(): HTMLButtonElement | undefined {
  return [
    ...document.querySelectorAll<HTMLButtonElement>('.login-shell button'),
  ].find((button) => button.textContent?.includes('Lea'));
}

/**
 * Whoever joins the public demo as Lea, a visitor or another capture, ends
 * the earlier Lea session. Signed out, join again: the sign-in link loads
 * the app anew and the run resumes at the same screen. False when the page
 * is leaving.
 */
function stillSignedIn(): boolean {
  const join = demoJoin();
  if (!join) return true;
  const joins = Number(window.sessionStorage.getItem(STORE_JOINS_KEY) ?? '0');
  if (joins >= MAX_JOINS) throw new Error('signed out of the demo too often');
  window.sessionStorage.setItem(STORE_JOINS_KEY, String(joins + 1));
  console.log(`tour: joining the demo as Lea (${joins + 1})`);
  join.click();
  return false;
}

/** One page load of the store run: `leaving` when the page goes away. */
async function storeRun(): Promise<'done' | 'leaving'> {
  // Wait for either the demo entry or the signed-in shell.
  await until(() => demoJoin() ?? document.querySelector('.product-shell'));
  if (!stillSignedIn()) return 'leaving';
  hideStoreOnly();
  let index = Number(window.sessionStorage.getItem(STORE_INDEX_KEY) ?? '0');
  for (; index < storeScreens().length; index += 1) {
    // Read anew per screen: the memory's URL comes from the Wir screen.
    const screen = storeScreens()[index];
    if (!screen.route) throw new Error(`${screen.file}: Wir showed no memory`);
    const here = window.location.pathname + window.location.search;
    if (screen.load && here !== screen.route) {
      window.history.replaceState({}, '', screen.route);
      window.location.reload();
      return 'leaving';
    }
    if (!screen.load) navigate(screen.route);
    await settled();
    const ready = screen.ready;
    const shown = () =>
      [...document.querySelectorAll<HTMLImageElement>(ready ?? '')].some(
        (image) =>
          image.getClientRects().length > 0 &&
          image.complete &&
          image.naturalWidth > 0,
      );
    if (ready && !(await until(shown))) {
      // The page stayed empty, as after a WebView content crash: load it
      // once more.
      const reloads = Number(
        window.sessionStorage.getItem(STORE_RELOADS_KEY) ?? '0',
      );
      if (reloads >= MAX_RELOADS) throw new Error(`${screen.file}: empty`);
      window.sessionStorage.setItem(STORE_RELOADS_KEY, String(reloads + 1));
      console.log(`tour: ${screen.file} stayed empty, reloading`);
      window.location.reload();
      return 'leaving';
    }
    await wait(1500);
    if (!stillSignedIn()) return 'leaving';
    await shot(screen.file);
    if (screen.file === '01_today') {
      // Wir's moment of the day renders near the end of the page, possibly
      // only once it comes into view.
      window.scrollTo(0, document.documentElement.scrollHeight);
      const memory = await until(() =>
        document.querySelector('a[href^="/story/memories/"]'),
      );
      const href = memory?.getAttribute('href');
      if (href) window.sessionStorage.setItem(MEMORY_KEY, href);
      window.scrollTo(0, 0);
    }
    window.sessionStorage.setItem(STORE_INDEX_KEY, String(index + 1));
  }
  return 'done';
}

async function runTour(): Promise<void> {
  if (STORE_MODE) {
    if ((await storeRun()) === 'done') marker('DONE');
    return;
  }
  const steps = NATIVE_MODE ? nativeSteps : qaSteps;
  let index = Number(window.sessionStorage.getItem(STEP_KEY) ?? '0');
  while (index < steps.length) {
    const outcome = await steps[index]();
    index += 1;
    window.sessionStorage.setItem(STEP_KEY, String(index));
    if (outcome === 'reload') {
      window.location.reload();
      return;
    }
  }
  marker('DONE');
}

void runTour().catch((error: unknown) => {
  marker('SKIP', 'tour', String(error).replaceAll(/\s+/g, '_'));
  marker('DONE');
});
