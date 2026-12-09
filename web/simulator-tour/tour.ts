/**
 * iOS simulator screen tour (CI only, never shipped).
 *
 * Boots the real app on the recorded demo Space (`../preview/replay.ts`,
 * fictional data only) and walks through the key screens. Each step writes
 * a marker to the console; Capacitor's Debug bridge forwards it to the app's
 * stdout, where `ios/scripts/simulator-tour.sh` takes the screenshot.
 *
 * Markers: `EIMIR_TOUR_SHOT <name>`, `EIMIR_TOUR_TAP <name> <x%> <y%>`
 * (the script taps the point so iOS shows the software keyboard, which a
 * programmatic focus never does), `EIMIR_TOUR_SKIP <name> <reason>` and
 * `EIMIR_TOUR_DONE`.
 */
import { replayApiRequest, seedPreviewSession } from '../preview/replay';

const STEP_KEY = 'eimir-simulator-tour-step';
const ACK_TIMEOUT_MS = 120_000;
const SETTLE_MS = 3500;
const FOCUS_TIMEOUT_MS = 150_000;
const CONTENT_TIMEOUT_MS = 30_000;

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
const pageFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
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
  return replayApiRequest(request.method.toUpperCase(), url);
};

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

const steps: Step[] = [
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

async function runTour(): Promise<void> {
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
