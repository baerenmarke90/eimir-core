import type { AccountView } from '../api/generated/models/AccountView';
import type { TokenView } from '../api/generated/models/TokenView';
import { SESSION_LANGUAGE_EVENT, SESSION_LANGUAGE_KEY } from '../i18n/locale';
import { clearAppearanceDrafts } from './appearanceDraft';
import { clearAuthorizedMediaCache } from './authorizedMediaCache';
import {
  clearBackgroundVideoTransfers,
  hasNativeVideoTransfers,
  observeNativeVideoTransfers,
} from './backgroundVideoUploads';
import {
  clearRetainedSession,
  isSessionRetained,
  LEGACY_TAB_SESSION_KEY,
  RETAINED_SESSION_KEY,
  readRetainedSession,
  restoreRetainedSession,
  retainedIdentity,
  SESSION_REFRESH_LOCK,
  writeRetainedSession,
} from './browserSessionRetention';
import { loadReferenceClientConfig } from './config';
import { clearDiaryBackgroundPreferences } from './diaryBackground';
import { clearFailureReference } from './failureReference';
import { clearMemoryDiaryDrafts } from './memoryDiaryDraft';
import { clearMemoryWorldPreferences } from './memoryWorld';
import {
  isNativeSessionStorageAvailable,
  readNativeSessionSnapshot,
  writeNativeSessionSnapshot,
} from './nativeSessionStorage';
import { clearPersonalSettingsSyncState } from './personalSettingsBus';
import { clearPersonColourPreferences } from './personColoursStore';
import { normalizeClientError } from './problemDetails';
import { createReferenceApis } from './referenceFlow';
import { clearSupportReportDrafts } from './supportReportDraftCleanup';
import { clearRetrospectiveDismissal } from './todayRetrospectiveDismissal';
import { clearWirDesignPreferences } from './wirDesignPreferenceStore';
import { clearWirDistanceSeen } from './wirDistanceSeen';
import { clearWirReelStylePreferences } from './wirReelStyle';

export const SESSION_STORAGE_KEY = SESSION_LANGUAGE_KEY;
export const LEGACY_SESSION_STORAGE_KEY = LEGACY_TAB_SESSION_KEY;

const inFlightRefreshes = new Map<string, Promise<TokenView>>();
let nativeWrites: Promise<void> = Promise.resolve();
let storageRevision = 0;

/** In-memory identity of one login, retained only across its own rotations. */
export type SessionOwner = {
  accountId: string;
  tokens: TokenView;
  previousTokens?: TokenView;
  refreshApiBaseUrl?: string;
};
let sessionOwner: SessionOwner | null = null;
/**
 * Refresh tokens this page has seen rotated away. With several tabs a late
 * write can carry one that is more than one generation old.
 */
const consumedRefreshTokens = new Set<string>();
const refreshListeners = new Set<
  (tokens: TokenView | null, previousRefreshToken: string) => void
>();

export function captureSessionOwner(accessToken: string): SessionOwner | null {
  const stored = loadStoredSession();
  if (!stored) return null;
  if (
    !sessionOwner ||
    sessionOwner.accountId !== stored.account.id ||
    sessionOwner.tokens.refreshToken !== stored.tokens.refreshToken
  ) {
    sessionOwner = { accountId: stored.account.id, tokens: stored.tokens };
  }
  return sessionOwner.tokens.accessToken === accessToken ||
    sessionOwner.previousTokens?.accessToken === accessToken
    ? sessionOwner
    : null;
}

export function currentSessionTokens(owner: SessionOwner): TokenView | null {
  const stored = loadStoredSession();
  return sessionOwner === owner &&
    stored?.account.id === owner.accountId &&
    stored.tokens.accessToken === owner.tokens.accessToken &&
    stored.tokens.refreshToken === owner.tokens.refreshToken
    ? owner.tokens
    : null;
}

export function subscribeSessionRefresh(
  listener: (tokens: TokenView | null, previousRefreshToken: string) => void,
): () => void {
  refreshListeners.add(listener);
  return () => {
    refreshListeners.delete(listener);
  };
}

export function pendingSessionRefresh(
  apiBaseUrl: string,
  refreshToken: string,
): Promise<TokenView> | undefined {
  return inFlightRefreshes.get(`${apiBaseUrl}\u0000${refreshToken}`);
}

function persistNativeSnapshot(value: string | null): Promise<void> {
  storageRevision += 1;
  if (!isNativeSessionStorageAvailable()) return Promise.resolve();
  nativeWrites = nativeWrites.then(async () => {
    try {
      await writeNativeSessionSnapshot(value);
    } catch {
      // Never retain an obsolete refresh generation or use plaintext fallback.
      try {
        await writeNativeSessionSnapshot(null);
      } catch {
        // The current in-memory/WebView session can still be used.
      }
    }
  });
  return nativeWrites;
}

export async function restoreNativeSession(): Promise<void> {
  if (!isNativeSessionStorageAvailable()) return;
  const existing = loadStoredSession();
  if (existing) {
    await storeSession(existing);
    return;
  }
  const revision = storageRevision;
  try {
    await nativeWrites;
    // The native plugin always resolves/rejects its read. A fixed timer could
    // discard a valid session on a slow Android Keystore cold start.
    const raw = await readNativeSessionSnapshot();
    if (revision !== storageRevision || raw === null) return;
    if (raw.length > 16_384) {
      await clearStoredSession();
      return;
    }
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, raw);
    const restored = loadStoredSession();
    if (!restored || !isRefreshTokenValid(restored.tokens)) {
      await clearStoredSession();
    }
    window.dispatchEvent?.(new Event(SESSION_LANGUAGE_EVENT));
  } catch {
    // No native credential is usable; never fall back to localStorage.
  }
}

function parseStoredDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date(0);
}

function parseStoredTokens(raw: unknown): TokenView | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.accessToken !== 'string' ||
    typeof obj.refreshToken !== 'string'
  ) {
    return null;
  }

  return {
    accessToken: obj.accessToken,
    refreshToken: obj.refreshToken,
    accessExpiresAt: parseStoredDate(obj.accessExpiresAt),
    refreshExpiresAt: parseStoredDate(obj.refreshExpiresAt),
  };
}

function parseStoredAccount(raw: unknown): AccountView | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.displayName !== 'string') {
    return null;
  }
  return {
    id: obj.id,
    displayName: obj.displayName,
    ...(typeof obj.gentlePromptsEnabled === 'boolean'
      ? { gentlePromptsEnabled: obj.gentlePromptsEnabled }
      : {}),
    ...(typeof obj.languagePreference === 'string'
      ? { languagePreference: obj.languagePreference }
      : {}),
    ...(typeof obj.locale === 'string' ? { locale: obj.locale } : {}),
    ...(typeof obj.languageVersion === 'number' &&
    Number.isSafeInteger(obj.languageVersion) &&
    obj.languageVersion >= 0
      ? { languageVersion: obj.languageVersion }
      : {}),
  };
}

export type StoredSession = {
  account: AccountView;
  tokens: TokenView;
  spaceId?: string | null;
};

export function storeSession(session: StoredSession): Promise<void> {
  const known = loadStoredSession();
  // A write on this tab's own generation carries metadata, not a new sign-in.
  // Another tab may have rotated since; its tokens must survive this write.
  if (
    known?.account.id === session.account.id &&
    known.tokens.refreshToken === session.tokens.refreshToken
  )
    adoptRetainedGeneration();
  const current = loadStoredSession();
  if (
    current?.account.id === session.account.id &&
    (current.account.languageVersion ?? 0) >
      (session.account.languageVersion ?? 0)
  ) {
    session = {
      ...session,
      account: {
        ...session.account,
        languagePreference: current.account.languagePreference,
        languageVersion: current.account.languageVersion,
        locale: current.account.locale,
      },
    };
  }
  // Space selection or a late verified read can still carry the previous
  // render's tokens. Metadata updates must not roll back a consumed generation.
  if (
    sessionOwner?.accountId === session.account.id &&
    sessionOwner.previousTokens?.refreshToken === session.tokens.refreshToken &&
    currentSessionTokens(sessionOwner)
  ) {
    session = { ...session, tokens: sessionOwner.tokens };
  }
  if (
    current?.account.id === session.account.id &&
    consumedRefreshTokens.has(session.tokens.refreshToken)
  ) {
    session = { ...session, tokens: current.tokens };
  }
  return persistSession(session);
}

function persistSession(
  session: StoredSession,
  rotatedFrom?: string,
  refreshApiBaseUrl?: string,
): Promise<void> {
  if (typeof window === 'undefined' || !window.sessionStorage)
    return Promise.resolve();
  try {
    const previous = loadStoredSession();
    if (
      previous?.account.id !== session.account.id ||
      previous?.spaceId !== (session.spaceId ?? null) ||
      (sessionOwner &&
        sessionOwner.tokens.refreshToken !== session.tokens.refreshToken &&
        sessionOwner.tokens.refreshToken !== rotatedFrom)
    ) {
      clearAuthorizedMediaCache();
      clearMemoryDiaryDrafts();
      clearSupportReportDrafts();
      clearFailureReference();
      clearBackgroundVideoTransfers();
    }
    const serialized = JSON.stringify({
      account: session.account,
      tokens: {
        accessToken: session.tokens.accessToken,
        refreshToken: session.tokens.refreshToken,
        accessExpiresAt:
          session.tokens.accessExpiresAt instanceof Date
            ? session.tokens.accessExpiresAt.toISOString()
            : new Date(session.tokens.accessExpiresAt).toISOString(),
        refreshExpiresAt:
          session.tokens.refreshExpiresAt instanceof Date
            ? session.tokens.refreshExpiresAt.toISOString()
            : new Date(session.tokens.refreshExpiresAt).toISOString(),
      },
      spaceId: session.spaceId ?? null,
    });
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, serialized);
    writeRetainedSession(serialized);
    if (rotatedFrom) consumedRefreshTokens.add(rotatedFrom);
    window.dispatchEvent?.(new Event(SESSION_LANGUAGE_EVENT));
    if (
      sessionOwner?.accountId === session.account.id &&
      (sessionOwner.tokens.refreshToken === session.tokens.refreshToken ||
        sessionOwner.tokens.refreshToken === rotatedFrom)
    ) {
      if (sessionOwner.tokens.refreshToken === rotatedFrom) {
        sessionOwner.previousTokens = sessionOwner.tokens;
        sessionOwner.refreshApiBaseUrl = refreshApiBaseUrl;
      }
      sessionOwner.tokens = session.tokens;
    } else {
      sessionOwner = { accountId: session.account.id, tokens: session.tokens };
    }
    return persistNativeSnapshot(serialized).then(() => {
      const current = loadStoredSession();
      if (
        hasNativeVideoTransfers() &&
        current?.account.id === session.account.id &&
        current.spaceId === session.spaceId &&
        session.spaceId
      )
        observeNativeVideoTransfers({
          instance: loadReferenceClientConfig().apiBaseUrl,
          accountId: session.account.id,
          spaceId: session.spaceId,
        });
    });
  } catch {
    // Storage might be disabled or quota exceeded in restrictive environments.
    return Promise.resolve();
  }
}

export function loadStoredSession(): StoredSession | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  restoreRetainedSession();
  try {
    const canonical = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    const raw =
      canonical ?? window.sessionStorage.getItem(LEGACY_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      account?: unknown;
      tokens?: unknown;
      spaceId?: unknown;
    };
    const tokens = parseStoredTokens(parsed.tokens);
    const account = parseStoredAccount(parsed.account);
    if (!tokens || !account) {
      clearStoredSession();
      return null;
    }
    const spaceId =
      typeof parsed.spaceId === 'string' && parsed.spaceId.trim()
        ? parsed.spaceId.trim()
        : null;
    if (canonical === null) {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, raw);
      window.sessionStorage.removeItem(LEGACY_SESSION_STORAGE_KEY);
    }
    return { account, tokens, spaceId };
  } catch {
    clearStoredSession();
    return null;
  }
}

export function clearStoredSession(): Promise<void> {
  clearBackgroundVideoTransfers();
  clearAuthorizedMediaCache();
  clearWirDesignPreferences();
  clearWirDistanceSeen();
  clearPersonColourPreferences();
  clearMemoryWorldPreferences();
  clearWirReelStylePreferences();
  clearDiaryBackgroundPreferences();
  clearAppearanceDrafts();
  clearPersonalSettingsSyncState();
  clearMemoryDiaryDrafts();
  clearSupportReportDrafts();
  clearFailureReference();
  clearRetrospectiveDismissal();
  sessionOwner = null;
  consumedRefreshTokens.clear();
  try {
    if (typeof window !== 'undefined') {
      const outgoing =
        window.sessionStorage?.getItem(SESSION_STORAGE_KEY) ??
        window.sessionStorage?.getItem(LEGACY_SESSION_STORAGE_KEY) ??
        null;
      window.sessionStorage?.removeItem(SESSION_STORAGE_KEY);
      window.sessionStorage?.removeItem(LEGACY_SESSION_STORAGE_KEY);
      forgetRetainedSession(outgoing);
      window.dispatchEvent?.(new Event(SESSION_LANGUAGE_EVENT));
    }
  } catch {
    // Storage might be disabled in restrictive environments.
  }
  return persistNativeSnapshot(null);
}

/**
 * Sign-out ends the retained session of the account that signs out. Another
 * account signed in from another tab keeps its own.
 */
function forgetRetainedSession(outgoing: string | null): void {
  const retained = readRetainedSession();
  if (retained === null) return;
  const kept = retainedIdentity(retained);
  if (
    !kept ||
    retained === outgoing ||
    kept.accountId === retainedIdentity(outgoing)?.accountId
  )
    clearRetainedSession();
}

/**
 * Takes over the token generation another tab of the same account stored.
 * Every tab writes each generation to the retained copy, so a differing one
 * there is the newer one. Returns the refresh token this tab held before.
 */
function adoptRetainedGeneration(): string | null {
  if (!isSessionRetained()) return null;
  const own = loadStoredSession();
  if (!own) return null;
  const raw = readRetainedSession();
  const retained = retainedIdentity(raw);
  if (
    !raw ||
    !retained ||
    retained.accountId !== own.account.id ||
    retained.refreshToken === own.tokens.refreshToken ||
    retained.refreshExpiresAt <= Date.now()
  )
    return null;
  const tokens = parseStoredTokens(
    (JSON.parse(raw) as { tokens?: unknown }).tokens,
  );
  if (!tokens) return null;
  const previous = own.tokens.refreshToken;
  // The login keeps its identity across the rotation another tab made.
  captureSessionOwner(own.tokens.accessToken);
  void persistSession(
    { account: own.account, tokens, spaceId: own.spaceId },
    previous,
    loadReferenceClientConfig().apiBaseUrl,
  );
  if (loadStoredSession()?.tokens.refreshToken === tokens.refreshToken) {
    for (const listener of refreshListeners) listener(tokens, previous);
  }
  return previous;
}

/**
 * Follows the other tabs of this browser: a rotation there becomes this tab's
 * generation, and a sign-out of this account there ends the session here.
 */
export function observeRetainedSession(): () => void {
  if (typeof window === 'undefined' || !isSessionRetained())
    return () => undefined;
  const follow = (event: StorageEvent) => {
    if (
      event.key !== RETAINED_SESSION_KEY ||
      event.storageArea !== window.localStorage
    )
      return;
    // A removal can be reported after the other tab has signed in again.
    if (event.newValue !== null || readRetainedSession() !== null) {
      adoptRetainedGeneration();
      return;
    }
    const own = loadStoredSession();
    if (!own || retainedIdentity(event.oldValue)?.accountId !== own.account.id)
      return;
    void clearStoredSession();
    if (!loadStoredSession()) {
      for (const listener of refreshListeners)
        listener(null, own.tokens.refreshToken);
    }
  };
  window.addEventListener('storage', follow);
  return () => window.removeEventListener('storage', follow);
}

/** One tab at a time talks to the server about a refresh token. */
function withRefreshLock<T>(run: () => Promise<T>): Promise<T> {
  const locks =
    isSessionRetained() && typeof navigator !== 'undefined'
      ? navigator.locks
      : undefined;
  return locks ? locks.request(SESSION_REFRESH_LOCK, run) : run();
}

/** The current tokens when `refreshToken` is this login's consumed generation. */
function tokensAfterRotation(
  apiBaseUrl: string,
  refreshToken: string,
): TokenView | null {
  const stored = loadStoredSession();
  const owner = stored ? captureSessionOwner(stored.tokens.accessToken) : null;
  return owner?.previousTokens?.refreshToken === refreshToken &&
    owner.refreshApiBaseUrl === apiBaseUrl &&
    currentSessionTokens(owner)
    ? owner.tokens
    : null;
}

export function hasStoredSession(): boolean {
  return loadStoredSession() !== null;
}

export const DEFAULT_ACCESS_TOKEN_REFRESH_BUFFER_MS = 60_000;

export function isAccessTokenValid(
  tokens: TokenView,
  thresholdMs = DEFAULT_ACCESS_TOKEN_REFRESH_BUFFER_MS,
): boolean {
  const expiresAt = new Date(tokens.accessExpiresAt).getTime();
  return expiresAt > Date.now() + thresholdMs;
}

export function isRefreshTokenValid(
  tokens: TokenView,
  thresholdMs = 0,
): boolean {
  const expiresAt = new Date(tokens.refreshExpiresAt).getTime();
  return expiresAt > Date.now() + thresholdMs;
}

export async function refreshSessionTokens(
  apiBaseUrl: string,
  refreshToken: string,
): Promise<TokenView> {
  const refreshKey = `${apiBaseUrl}\u0000${refreshToken}`;
  const existingRefresh = inFlightRefreshes.get(refreshKey);
  if (existingRefresh) return existingRefresh;

  // A queued timer/resume callback may outlive the completed promise. Sending
  // that consumed token again would correctly revoke the entire server family.
  const rotated = tokensAfterRotation(apiBaseUrl, refreshToken);
  if (rotated) return rotated;

  const refreshPromise = withRefreshLock(async () => {
    // Another tab may have used this token while this one slept or waited for
    // the lock. Its generation is in the retained copy; the server would treat
    // a second request with the old token as replay.
    const taken =
      adoptRetainedGeneration() === refreshToken
        ? (loadStoredSession()?.tokens ?? null)
        : tokensAfterRotation(apiBaseUrl, refreshToken);
    if (taken) return taken;
    try {
      const apis = createReferenceApis(apiBaseUrl);
      const newTokens = await apis.auth.refreshApiV1AuthRefreshPost({
        refreshRequest: { refreshToken },
      });

      // A refresh response belongs to exactly the session generation that
      // started it. Logout, re-authentication, or an Account switch may replace
      // sessionStorage while the request is in flight; never write old tokens
      // into that newer session.
      const currentSession = loadStoredSession();
      if (currentSession?.tokens.refreshToken === refreshToken) {
        await persistSession(
          {
            account: currentSession.account,
            tokens: newTokens,
            spaceId: currentSession.spaceId,
          },
          refreshToken,
          apiBaseUrl,
        );
        if (
          loadStoredSession()?.tokens.refreshToken === newTokens.refreshToken
        ) {
          for (const listener of refreshListeners)
            listener(newTokens, refreshToken);
        }
      }

      return newTokens;
    } catch (error) {
      const normalized = await normalizeClientError(error);
      if (normalized.status === 401 || normalized.status === 403) {
        const currentSession = loadStoredSession();
        if (currentSession?.tokens.refreshToken === refreshToken) {
          await clearStoredSession();
          if (!loadStoredSession()) {
            for (const listener of refreshListeners)
              listener(null, refreshToken);
          }
        }
      }
      throw normalized;
    }
  });

  inFlightRefreshes.set(refreshKey, refreshPromise);
  try {
    return await refreshPromise;
  } finally {
    if (inFlightRefreshes.get(refreshKey) === refreshPromise) {
      inFlightRefreshes.delete(refreshKey);
    }
  }
}
