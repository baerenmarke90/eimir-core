import { isCapacitorNativePlatform } from './config';
import { isDemoModeConfigured } from './demoMode';
import { isNativeSessionStorageAvailable } from './nativeSessionStorage';

/**
 * A browser stays signed in until sign-out (#103).
 *
 * The tab keeps working from its own copy in `sessionStorage`. This module
 * keeps one more copy in the browser profile's `localStorage`: what a new tab
 * or a restarted browser starts from, and where the tabs of one account find
 * the current token generation. The native apps never use it; their credential
 * stays in the platform's secure storage. Demo mode never retains a session.
 */
export const TAB_SESSION_KEY = 'eimir-session-v1';
export const LEGACY_TAB_SESSION_KEY = 'sidebyside-session-v1';
export const RETAINED_SESSION_KEY = 'eimir-session-retained-v1';

/** Serializes the token refresh between the tabs of one browser profile. */
export const SESSION_REFRESH_LOCK = 'eimir-session-refresh';

/** What the retention rules need from a stored record; the rest stays opaque. */
export type RetainedIdentity = {
  accountId: string;
  refreshToken: string;
  refreshExpiresAt: number;
};

let restoreDone = false;
// A refused write leaves an older copy behind. Taking tokens from it would
// roll this tab back to a consumed generation, so the page stops reading it.
let unreliable = false;

function retentionStorage(): Storage | null {
  if (typeof window === 'undefined' || unreliable) return null;
  try {
    if (
      isCapacitorNativePlatform() ||
      isNativeSessionStorageAvailable() ||
      isDemoModeConfigured()
    )
      return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function isSessionRetained(): boolean {
  return retentionStorage() !== null;
}

export function retainedIdentity(raw: string | null): RetainedIdentity | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      account?: { id?: unknown };
      tokens?: { refreshToken?: unknown; refreshExpiresAt?: unknown };
    };
    const accountId = parsed?.account?.id;
    const refreshToken = parsed?.tokens?.refreshToken;
    const refreshExpiresAt = new Date(
      parsed?.tokens?.refreshExpiresAt as string,
    ).getTime();
    if (
      typeof accountId !== 'string' ||
      typeof refreshToken !== 'string' ||
      Number.isNaN(refreshExpiresAt)
    )
      return null;
    return { accountId, refreshToken, refreshExpiresAt };
  } catch {
    return null;
  }
}

export function readRetainedSession(): string | null {
  try {
    return retentionStorage()?.getItem(RETAINED_SESSION_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeRetainedSession(raw: string): void {
  const storage = retentionStorage();
  if (!storage) return;
  try {
    storage.setItem(RETAINED_SESSION_KEY, raw);
  } catch {
    unreliable = true;
  }
}

export function clearRetainedSession(): void {
  try {
    retentionStorage()?.removeItem(RETAINED_SESSION_KEY);
  } catch {
    // Storage might be disabled in restrictive environments.
  }
}

/**
 * Runs once per page load, on the first read of the session: a tab without a
 * session starts from the retained one, and a tab the browser restored with an
 * older copy of the same account takes the current generation. A signed-out
 * tab stays signed out when another tab signs in afterwards.
 */
export function restoreRetainedSession(): void {
  if (restoreDone || typeof window === 'undefined') return;
  restoreDone = true;
  try {
    const tab = window.sessionStorage;
    const raw = readRetainedSession();
    if (!tab || raw === null) return;
    const retained = retainedIdentity(raw);
    if (!retained || retained.refreshExpiresAt <= Date.now()) {
      clearRetainedSession();
      return;
    }
    const current =
      tab.getItem(TAB_SESSION_KEY) ?? tab.getItem(LEGACY_TAB_SESSION_KEY);
    const own = retainedIdentity(current);
    if (
      current !== null &&
      (own?.accountId !== retained.accountId ||
        own.refreshToken === retained.refreshToken)
    )
      return;
    tab.setItem(TAB_SESSION_KEY, raw);
    tab.removeItem(LEGACY_TAB_SESSION_KEY);
  } catch {
    // Unavailable storage is equivalent to a signed-out browser.
  }
}
