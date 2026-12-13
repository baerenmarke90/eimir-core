import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenView } from '../api/generated/models/TokenView';

/**
 * One module instance stands for one page load of one tab. `openTab` starts a
 * fresh one over the same browser profile; the profile's `localStorage`
 * outlives it, the tab's `sessionStorage` does not.
 */

type FakeStorage = Storage & { entries: Map<string, string> };

function fakeStorage(): FakeStorage {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, String(value));
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
    clear: () => entries.clear(),
    key: (index: number) => Array.from(entries.keys())[index] ?? null,
    get length() {
      return entries.size;
    },
  } as FakeStorage;
}

const RETAINED_KEY = 'eimir-session-retained-v1';
const TAB_KEY = 'eimir-session-v1';
const API = 'https://app.example';

const alex = { id: 'account-alex', displayName: 'Alex' };
const sam = { id: 'account-sam', displayName: 'Sam' };

function tokens(generation: string, refreshValidForMs = 86_400_000): TokenView {
  return {
    accessToken: `access-${generation}`,
    refreshToken: `refresh-${generation}`,
    accessExpiresAt: new Date(Date.now() + 3_600_000),
    refreshExpiresAt: new Date(Date.now() + refreshValidForMs),
  };
}

function record(
  account: { id: string; displayName: string; languagePreference?: string },
  sessionTokens: TokenView,
  spaceId: string | null = null,
): string {
  return JSON.stringify({
    account,
    tokens: {
      ...sessionTokens,
      accessExpiresAt: sessionTokens.accessExpiresAt.toISOString(),
      refreshExpiresAt: sessionTokens.refreshExpiresAt.toISOString(),
    },
    spaceId,
  });
}

let profile: FakeStorage;
let tab: FakeStorage;
let listeners: Map<string, (event: unknown) => void>;
let search: string;

async function openTab() {
  vi.resetModules();
  tab = fakeStorage();
  listeners = new Map();
  vi.stubGlobal('window', {
    sessionStorage: tab,
    localStorage: profile,
    location: { origin: API, search, href: `${API}/${search}` },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
    removeEventListener: (type: string) => {
      listeners.delete(type);
    },
    dispatchEvent: () => true,
  });
  return import('./sessionPersistence');
}

/** What the browser tells this tab after another tab changed the profile. */
function anotherTabWrote(oldValue: string | null, newValue: string | null) {
  if (newValue === null) profile.entries.delete(RETAINED_KEY);
  else profile.entries.set(RETAINED_KEY, newValue);
  listeners.get('storage')?.({
    key: RETAINED_KEY,
    oldValue,
    newValue,
    storageArea: profile,
  });
}

async function serverRefresh(result: () => Promise<TokenView>) {
  const referenceFlow = await import('./referenceFlow');
  const refresh = vi.fn(result);
  vi.spyOn(referenceFlow, 'createReferenceApis').mockReturnValue({
    auth: { refreshApiV1AuthRefreshPost: refresh },
  } as unknown as ReturnType<typeof referenceFlow.createReferenceApis>);
  return refresh;
}

beforeEach(() => {
  profile = fakeStorage();
  search = '';
});

afterEach(() => {
  vi.doUnmock('./nativeSessionStorage');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a browser stays signed in', () => {
  it('opens a new tab signed in after a sign-in in another tab', async () => {
    const first = await openTab();
    await first.storeSession({
      account: alex,
      tokens: tokens('1'),
      spaceId: 'space-1',
    });

    const second = await openTab();

    const restored = second.loadStoredSession();
    expect(restored?.account.id).toBe(alex.id);
    expect(restored?.tokens.refreshToken).toBe('refresh-1');
    expect(restored?.spaceId).toBe('space-1');
    expect(tab.getItem(TAB_KEY)).not.toBeNull();
  });

  it('opens a new tab signed out after sign-out', async () => {
    const first = await openTab();
    await first.storeSession({ account: alex, tokens: tokens('1') });
    await first.clearStoredSession();

    const second = await openTab();

    expect(second.loadStoredSession()).toBeNull();
    expect(profile.getItem(RETAINED_KEY)).toBeNull();
  });

  it('removes a retained session whose refresh token has expired', async () => {
    profile.setItem(RETAINED_KEY, record(alex, tokens('1', -1_000)));

    const opened = await openTab();

    expect(opened.loadStoredSession()).toBeNull();
    expect(profile.getItem(RETAINED_KEY)).toBeNull();
  });

  it('removes a retained session that cannot be read', async () => {
    profile.setItem(RETAINED_KEY, '{"account":');

    const opened = await openTab();

    expect(opened.loadStoredSession()).toBeNull();
    expect(profile.getItem(RETAINED_KEY)).toBeNull();
  });

  it('leaves a signed-out tab signed out when another tab signs in', async () => {
    const opened = await openTab();
    expect(opened.loadStoredSession()).toBeNull();
    opened.observeRetainedSession();

    anotherTabWrote(null, record(alex, tokens('1')));

    expect(opened.loadStoredSession()).toBeNull();
  });

  it('paints a new tab in the language of the retained session', async () => {
    profile.setItem(
      RETAINED_KEY,
      record({ ...alex, languagePreference: 'en' }, tokens('1')),
    );
    await openTab();
    const { initialLanguage } = await import('../i18n/locale');

    expect(initialLanguage()).toBe('en');
  });

  it('keeps the credential out of Web storage in the native app', async () => {
    vi.doMock('./nativeSessionStorage', () => ({
      isNativeSessionStorageAvailable: () => true,
      readNativeSessionSnapshot: async () => null,
      writeNativeSessionSnapshot: async () => undefined,
    }));
    const other = record(sam, tokens('other'));
    profile.setItem(RETAINED_KEY, other);
    const opened = await openTab();

    expect(opened.loadStoredSession()).toBeNull();
    await opened.storeSession({ account: alex, tokens: tokens('1') });

    expect(profile.getItem(RETAINED_KEY)).toBe(other);
  });

  it('does not retain a demo session', async () => {
    search = '?demo=true';
    const opened = await openTab();

    await opened.storeSession({ account: alex, tokens: tokens('1') });

    expect(profile.getItem(RETAINED_KEY)).toBeNull();
  });

  it('keeps working in the tab when the profile storage refuses writes', async () => {
    profile.setItem(RETAINED_KEY, record(alex, tokens('0')));
    const opened = await openTab();
    tab.setItem(TAB_KEY, record(alex, tokens('1')));
    profile.setItem = () => {
      throw new Error('quota');
    };

    await opened.storeSession({
      account: { ...alex, displayName: 'Alexandra' },
      tokens: tokens('1'),
    });

    const current = opened.loadStoredSession();
    expect(current?.account.displayName).toBe('Alexandra');
    expect(current?.tokens.refreshToken).toBe('refresh-1');
  });
});

describe('tabs of one browser share one session', () => {
  it('takes over a rotation another tab made', async () => {
    const opened = await openTab();
    await opened.storeSession({
      account: alex,
      tokens: tokens('1'),
      spaceId: 'space-1',
    });
    opened.observeRetainedSession();
    const seen: Array<[string | undefined, string]> = [];
    opened.subscribeSessionRefresh((next, previous) => {
      seen.push([next?.refreshToken, previous]);
    });

    anotherTabWrote(
      record(alex, tokens('1')),
      record(alex, tokens('2'), 'space-1'),
    );

    expect(opened.loadStoredSession()?.tokens.refreshToken).toBe('refresh-2');
    expect(opened.loadStoredSession()?.tokens.accessToken).toBe('access-2');
    expect(seen).toEqual([['refresh-2', 'refresh-1']]);
  });

  it('ends its session when another tab signs the account out', async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    opened.observeRetainedSession();
    const seen: Array<[TokenView | null, string]> = [];
    opened.subscribeSessionRefresh((next, previous) => {
      seen.push([next, previous]);
    });

    anotherTabWrote(record(alex, tokens('1')), null);

    expect(opened.loadStoredSession()).toBeNull();
    expect(seen).toEqual([[null, 'refresh-1']]);
  });

  it('keeps its session when another account is signed out elsewhere', async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    opened.observeRetainedSession();

    anotherTabWrote(record(sam, tokens('other')), null);

    expect(opened.loadStoredSession()?.account.id).toBe(alex.id);
  });

  it('keeps its own account when another tab signs in as someone else', async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    opened.observeRetainedSession();

    anotherTabWrote(record(alex, tokens('1')), record(sam, tokens('other')));

    expect(opened.loadStoredSession()?.account.id).toBe(alex.id);
    expect(opened.loadStoredSession()?.tokens.refreshToken).toBe('refresh-1');
  });

  it("leaves another account's retained session in place on sign-out", async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    const other = record(sam, tokens('other'));
    profile.setItem(RETAINED_KEY, other);

    await opened.clearStoredSession();

    expect(profile.getItem(RETAINED_KEY)).toBe(other);
  });

  it('never sends a refresh token another tab has already used', async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    const refresh = await serverRefresh(async () => tokens('server'));
    // The other tab rotated while this one was asleep: no event arrived.
    profile.setItem(RETAINED_KEY, record(alex, tokens('2')));

    const result = await opened.refreshSessionTokens(API, 'refresh-1');

    expect(refresh).not.toHaveBeenCalled();
    expect(result.refreshToken).toBe('refresh-2');
    expect(opened.loadStoredSession()?.tokens.refreshToken).toBe('refresh-2');
  });

  it('waits for a refresh another tab is running', async () => {
    let release: () => void = () => undefined;
    const otherTabDone = new Promise<void>((resolve) => {
      release = resolve;
    });
    const request = vi.fn((_name: string, run: () => Promise<unknown>) =>
      otherTabDone.then(run),
    );
    vi.stubGlobal('navigator', { locks: { request } });
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    const refresh = await serverRefresh(async () => tokens('server'));

    const pending = opened.refreshSessionTokens(API, 'refresh-1');
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
    profile.setItem(RETAINED_KEY, record(alex, tokens('2')));
    release();

    expect((await pending).refreshToken).toBe('refresh-2');
    expect(refresh).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('refreshes on the server when no other tab did', async () => {
    const request = vi.fn((_name: string, run: () => Promise<unknown>) =>
      run(),
    );
    vi.stubGlobal('navigator', { locks: { request } });
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    const refresh = await serverRefresh(async () => tokens('2'));

    const result = await opened.refreshSessionTokens(API, 'refresh-1');

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.refreshToken).toBe('refresh-2');
    const retained = JSON.parse(profile.getItem(RETAINED_KEY) ?? 'null');
    expect(retained.tokens.refreshToken).toBe('refresh-2');
  });

  it('never writes older tokens over a newer generation', async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    // The other tab rotated while this one was asleep: no event arrived.
    profile.setItem(RETAINED_KEY, record(alex, tokens('2')));

    await opened.storeSession({
      account: { ...alex, displayName: 'Alexandra' },
      tokens: tokens('1'),
    });

    const retained = JSON.parse(profile.getItem(RETAINED_KEY) ?? 'null');
    expect(retained.tokens.refreshToken).toBe('refresh-2');
    expect(retained.account.displayName).toBe('Alexandra');
    expect(opened.loadStoredSession()?.tokens.refreshToken).toBe('refresh-2');
  });

  it('keeps the current generation when a late write carries a token rotated away twice', async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    opened.observeRetainedSession();
    anotherTabWrote(record(alex, tokens('1')), record(alex, tokens('2')));
    anotherTabWrote(record(alex, tokens('2')), record(alex, tokens('3')));

    await opened.storeSession({
      account: { ...alex, displayName: 'Alexandra' },
      tokens: tokens('1'),
    });

    const retained = JSON.parse(profile.getItem(RETAINED_KEY) ?? 'null');
    expect(retained.tokens.refreshToken).toBe('refresh-3');
    expect(opened.loadStoredSession()?.tokens.refreshToken).toBe('refresh-3');
    expect(opened.loadStoredSession()?.account.displayName).toBe('Alexandra');
  });

  it('follows a sign-out and new sign-in of the account in another tab', async () => {
    const opened = await openTab();
    await opened.storeSession({ account: alex, tokens: tokens('1') });
    opened.observeRetainedSession();
    const again = record(alex, tokens('again'));
    // The removal is reported after the other tab has already signed in again.
    profile.setItem(RETAINED_KEY, again);
    listeners.get('storage')?.({
      key: RETAINED_KEY,
      oldValue: record(alex, tokens('1')),
      newValue: null,
      storageArea: profile,
    });

    expect(profile.getItem(RETAINED_KEY)).not.toBeNull();
    expect(opened.loadStoredSession()?.tokens.refreshToken).toBe(
      'refresh-again',
    );
  });

  it('takes the newer generation when a restored tab starts', async () => {
    profile.setItem(RETAINED_KEY, record(alex, tokens('2'), 'space-1'));
    const opened = await openTab();
    // The browser restored the tab with the copy it had when it was closed.
    tab.setItem(TAB_KEY, record(alex, tokens('1'), 'space-1'));

    expect(opened.loadStoredSession()?.tokens.refreshToken).toBe('refresh-2');
  });
});
