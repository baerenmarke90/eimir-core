/**
 * Shows the public demo's sample content in the interface language.
 *
 * The demo Space stores its sample texts in one language. For an interface
 * language with a table, the answers of the product interface are shown from
 * that table, and an unchanged shown text is sent back as stored, so saving
 * never rewrites the shared Space. Only whole values that equal a sample text
 * or one of its lines change, and an excerpt that begins one sample text; what
 * a visitor writes stays as written (docs/DEMO-SPACE.md,
 * "Sample content in English").
 */

/** Stored sample text to the text shown for one interface language. */
export type SampleContentTable = Readonly<Record<string, string>>;

export interface SampleContentIndex {
  readonly shown: ReadonlyMap<string, string>;
  readonly stored: ReadonlyMap<string, string>;
  /** Sample texts as the server words them in an excerpt: [stored, shown]. */
  readonly plain: readonly (readonly [string, string])[];
}

const LINE_MARKER = /^\s*(?:[•*-]|\[[ xX]\])\s+/;
const ELLIPSIS = /(?:…|\.\.\.)$/;
const TRAILING_PUNCTUATION = /[\s,;:.\-–—]+$/;
const EXCERPT_BOUNDARY = /^[\s,;:.\-–—]/;
const EXCERPT_MIN_WORDS = 3;
const EXCERPT_MIN_LENGTH = 12;

/** The words of a text without line markers and line breaks, as excerpts carry them. */
function plainWords(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(LINE_MARKER, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sampleContentIndex(
  table: SampleContentTable,
): SampleContentIndex {
  const entries = Object.entries(table);
  const shownTexts = new Map(entries);
  const storedTexts = new Map(
    entries.map(([stored, shown]) => [shown, stored]),
  );
  // A note travels as blocks, one per line, so the lines of a sample text with
  // several lines are known one by one as well.
  for (const [stored, shown] of entries) {
    const storedLines = stored.split('\n');
    const shownLines = shown.split('\n');
    if (storedLines.length < 2 || storedLines.length !== shownLines.length) {
      continue;
    }
    storedLines.forEach((line, position) => {
      const storedLine = line.replace(LINE_MARKER, '').trim();
      const shownLine = (shownLines[position] ?? '')
        .replace(LINE_MARKER, '')
        .trim();
      if (
        storedLine &&
        shownLine &&
        !shownTexts.has(storedLine) &&
        !storedTexts.has(shownLine)
      ) {
        shownTexts.set(storedLine, shownLine);
        storedTexts.set(shownLine, storedLine);
      }
    });
  }
  return {
    shown: shownTexts,
    stored: storedTexts,
    plain: entries.map(
      ([stored, shown]) => [plainWords(stored), plainWords(shown)] as const,
    ),
  };
}

/** The beginning of exactly one sample text, shown as the same number of words. */
function shownExcerpt(value: string, index: SampleContentIndex): string {
  const cut = ELLIPSIS.test(value);
  const beginning = plainWords(value.replace(ELLIPSIS, ''));
  const words = beginning.split(' ').length;
  if (words < EXCERPT_MIN_WORDS || beginning.length < EXCERPT_MIN_LENGTH) {
    return value;
  }
  const matches = index.plain.filter(
    ([stored]) =>
      stored.startsWith(beginning) &&
      (stored.length === beginning.length ||
        EXCERPT_BOUNDARY.test(stored.slice(beginning.length))),
  );
  const match = matches.length === 1 ? matches[0] : undefined;
  if (!match) return value;
  const [stored, shown] = match;
  if (stored.length === beginning.length) return shown;
  const head = shown.split(' ').slice(0, words).join(' ');
  return cut ? `${head.replace(TRAILING_PUNCTUATION, '')}…` : head;
}

function mapped(value: unknown, text: (value: string) => string): unknown {
  if (typeof value === 'string') return text(value);
  if (Array.isArray(value)) {
    let changed = false;
    const items = value.map((item) => {
      const next = mapped(item, text);
      changed ||= next !== item;
      return next;
    });
    return changed ? items : value;
  }
  if (!value || typeof value !== 'object') return value;
  let changed = false;
  const entries = Object.entries(value).map(([key, item]) => {
    const next = mapped(item, text);
    changed ||= next !== item;
    return [key, next] as const;
  });
  return changed ? Object.fromEntries(entries) : value;
}

/** An answer as the visitor reads it; the same value when it holds no sample text. */
export function shownSampleContent(
  value: unknown,
  index: SampleContentIndex,
): unknown {
  return mapped(
    value,
    (text) => index.shown.get(text) ?? shownExcerpt(text, index),
  );
}

/** A request as the Space stores it; the same value when nothing was shown from the table. */
export function storedSampleContent(
  value: unknown,
  index: SampleContentIndex,
): unknown {
  return mapped(value, (text) => index.stored.get(text) ?? text);
}

const PRODUCT_INTERFACE_PATH = '/api/v1/';
// Statuses whose answer has no body to read or rewrite.
const BODILESS_STATUSES = new Set([101, 204, 205, 304]);

interface FetchHost {
  fetch: typeof fetch;
}

export interface DemoSampleContentOptions {
  /** The interface language right now, as a supported locale. */
  language: () => string;
  /** One lazy table per interface language that differs from the stored one. */
  tables: Readonly<Record<string, () => Promise<SampleContentTable>>>;
}

function requestPath(input: RequestInfo | URL): string {
  const url =
    typeof input === 'string' || input instanceof URL ? input : input.url;
  try {
    return new URL(url, 'https://demo.invalid').pathname;
  } catch {
    return '';
  }
}

function storedRequest(
  init: RequestInit | undefined,
  index: SampleContentIndex,
): RequestInit | undefined {
  if (typeof init?.body !== 'string') return init;
  try {
    const body = JSON.parse(init.body) as unknown;
    const stored = storedSampleContent(body, index);
    return stored === body ? init : { ...init, body: JSON.stringify(stored) };
  } catch {
    return init;
  }
}

async function shownResponse(
  response: Response,
  index: SampleContentIndex,
): Promise<Response> {
  if (
    BODILESS_STATUSES.has(response.status) ||
    !(response.headers.get('Content-Type') ?? '').includes('json')
  ) {
    return response;
  }
  try {
    const body = JSON.parse(await response.clone().text()) as unknown;
    const shown = shownSampleContent(body, index);
    if (shown === body) return response;
    const headers = new Headers(response.headers);
    // The rewritten body has its own length and is no longer encoded.
    headers.delete('Content-Length');
    headers.delete('Content-Encoding');
    return new Response(JSON.stringify(shown), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch {
    return response;
  }
}

/**
 * Wraps `fetch` once, before the app starts. Outside the product interface,
 * for an interface language without a table, and when a table cannot be
 * loaded, every request and answer passes through as it is.
 */
export function installDemoSampleContent(
  host: FetchHost,
  options: DemoSampleContentOptions,
): void {
  const transport = host.fetch.bind(host);
  const loading = new Map<string, Promise<SampleContentIndex | null>>();

  function indexFor(language: string): Promise<SampleContentIndex | null> {
    const load = options.tables[language];
    if (!load) return Promise.resolve(null);
    let pending = loading.get(language);
    if (!pending) {
      pending = load().then(sampleContentIndex, () => {
        // A later request tries again; this one shows the stored text.
        loading.delete(language);
        return null;
      });
      loading.set(language, pending);
    }
    return pending;
  }

  host.fetch = async (input, init) => {
    if (!requestPath(input).includes(PRODUCT_INTERFACE_PATH)) {
      return transport(input, init);
    }
    const index = await indexFor(options.language());
    if (!index) return transport(input, init);
    return shownResponse(
      await transport(input, storedRequest(init, index)),
      index,
    );
  };
}
