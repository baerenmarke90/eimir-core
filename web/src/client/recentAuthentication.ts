import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { AuthApi } from '../api/generated/apis/AuthApi';
import type { CapabilitiesView } from '../api/generated/models/CapabilitiesView';
import { RecentAuthenticationClient } from '../api/generated/models/RecentAuthenticationClient';
import type { RecentAuthenticationView } from '../api/generated/models/RecentAuthenticationView';
import { isCapacitorNative } from '../pwa';
import { Configuration } from './apiConfiguration';
import { authorizeWithAppleSheet } from './appleSignIn';
import { isIosApp } from './config';
import { claimOidcReturn } from './oidcReturnClaim';
import { openProviderOnIos } from './oidcSignIn';
import { normalizeClientError } from './problemDetails';
import { assertionToJson, requestOptionsFromJson } from './webauthnCodec';

const OIDC_POPUP_POLL_MS = 200;
const OIDC_POPUP_TIMEOUT_MS = 2 * 60 * 1000;

function api(apiBaseUrl: string, accessToken: string): AuthApi {
  return new AuthApi(
    new Configuration({
      basePath: apiBaseUrl,
      headers: { Authorization: `Bearer ${accessToken}` },
    }),
  );
}

async function normalize<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw await normalizeClientError(error);
  }
}

export async function loadRecentAuthenticationCapabilities(
  apiBaseUrl: string,
  accessToken: string,
  client?: RecentAuthenticationClient,
): Promise<CapabilitiesView> {
  const isNative = isCapacitorNative();
  const nativeClient = isIosApp()
    ? RecentAuthenticationClient.ios
    : RecentAuthenticationClient.android;
  const effectiveClient = client ?? (isNative ? nativeClient : undefined);

  const authApi = api(apiBaseUrl, accessToken);
  const capabilities = await normalize(() =>
    authApi.capabilitiesApiV1AuthRecentAuthenticationAccountDeletionGet({
      client: effectiveClient,
    }),
  );

  if (isNative) {
    // Direct eimir.-WebAuthn via navigator.credentials in Android WebView is not
    // proven/supported in this foundational slice (no Credential Manager/DAL integration).
    // Native container must not offer direct passkey re-authentication.
    return {
      ...capabilities,
      passkey: false,
    };
  }

  return capabilities;
}

export async function authenticateRecentPassword(
  apiBaseUrl: string,
  accessToken: string,
  password: string,
): Promise<RecentAuthenticationView> {
  return normalize(() =>
    api(
      apiBaseUrl,
      accessToken,
    ).passwordApiV1AuthRecentAuthenticationAccountDeletionPasswordPost({
      passwordRequest: { password },
    }),
  );
}

/** Error code of a wrong or expired emailed confirmation code (HTTP 422). */
export const EMAIL_CODE_INVALID = 'RECENT_AUTHENTICATION_CODE_INVALID';

/**
 * Send a one-time code to the Account's verified email address. It works in
 * every client, including the iOS app, for Accounts that sign in only with an
 * email link or a passkey.
 */
export async function sendRecentEmailCode(
  apiBaseUrl: string,
  accessToken: string,
): Promise<void> {
  await normalize(() =>
    api(
      apiBaseUrl,
      accessToken,
    ).sendEmailCodeApiV1AuthRecentAuthenticationAccountDeletionEmailCodePost(),
  );
}

export async function authenticateRecentEmailCode(
  apiBaseUrl: string,
  accessToken: string,
  code: string,
): Promise<RecentAuthenticationView> {
  return normalize(() =>
    api(
      apiBaseUrl,
      accessToken,
    ).verifyEmailCodeApiV1AuthRecentAuthenticationAccountDeletionEmailCodeVerifyPost(
      { emailCodeRequest: { code } },
    ),
  );
}

export async function authenticateRecentPasskey(
  apiBaseUrl: string,
  accessToken: string,
): Promise<RecentAuthenticationView> {
  if (isCapacitorNative()) {
    throw new Error(
      'Direct passkey authentication is not supported in the native Android container.',
    );
  }
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('WebAuthn is not available in this browser.');
  }

  return normalize(async () => {
    const authApi = api(apiBaseUrl, accessToken);
    const options =
      await authApi.startPasskeyApiV1AuthRecentAuthenticationAccountDeletionPasskeysStartPost();
    const result = await navigator.credentials.get({
      publicKey: requestOptionsFromJson(options),
    });
    if (!(result instanceof PublicKeyCredential)) {
      throw new Error('Passkey authentication was cancelled or unavailable.');
    }
    const passkeyFinishRequest = { credential: assertionToJson(result) };
    return authApi.finishPasskeyApiV1AuthRecentAuthenticationAccountDeletionPasskeysFinishPost(
      { passkeyFinishRequest },
    );
  });
}

function waitForOidcCallback(
  popup: Window,
  expectedState: string,
): Promise<{ code: string; state: string }> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (popup.closed) {
        window.clearInterval(timer);
        reject(new Error('OIDC reauthentication was cancelled.'));
        return;
      }
      if (Date.now() - startedAt > OIDC_POPUP_TIMEOUT_MS) {
        popup.close();
        window.clearInterval(timer);
        reject(new Error('OIDC reauthentication timed out.'));
        return;
      }

      try {
        const callback = new URL(popup.location.href);
        const state = callback.searchParams.get('state');
        if (state !== expectedState) return;

        const providerError = callback.searchParams.get('error');
        if (providerError) {
          popup.close();
          window.clearInterval(timer);
          reject(new Error('The identity provider rejected reauthentication.'));
          return;
        }

        const code = callback.searchParams.get('code');
        if (!code) return;
        popup.close();
        window.clearInterval(timer);
        resolve({ code, state });
      } catch {
        // Cross-origin reads fail while the popup is at the identity provider.
        // Once it reaches the configured Eimir redirect URI the URL is
        // same-origin again and can be consumed without exposing provider data.
      }
    }, OIDC_POPUP_POLL_MS);
  });
}

/** Whether `callback` is the HTTPS return address the provider was given. */
function isExpectedHttpsReturn(
  callback: URL,
  expectedReturn?: string,
): boolean {
  if (!expectedReturn || callback.protocol !== 'https:') return false;
  try {
    const expected = new URL(expectedReturn);
    return (
      expected.protocol === 'https:' &&
      callback.origin === expected.origin &&
      callback.pathname === expected.pathname
    );
  } catch {
    return false;
  }
}

/**
 * Read a delivered provider return. The app scheme callback is always
 * accepted; an HTTPS return (App Link, Universal Link or authentication
 * session callback) only when it is exactly the `redirect_uri` this flow sent.
 */
export function parseOidcCallbackUrl(
  rawUrl: string,
  expectedState: string,
  expectedReturn?: string,
): { code: string; state: string } | null {
  try {
    const callback = new URL(rawUrl);
    if (
      (callback.protocol === 'de.eimir.app:' &&
        callback.host === 'recent-authentication' &&
        callback.pathname === '/oidc') ||
      isExpectedHttpsReturn(callback, expectedReturn)
    ) {
      const state = callback.searchParams.get('state');
      if (state !== expectedState) return null;

      const providerError = callback.searchParams.get('error');
      if (providerError) {
        throw new Error('The identity provider rejected reauthentication.');
      }

      const code = callback.searchParams.get('code');
      if (!code) return null;
      return { code, state };
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('identity provider rejected')
    ) {
      throw error;
    }
  }
  return null;
}

export function waitForCapacitorOidcCallback(
  expectedState: string,
  expectedReturn?: string,
  signal?: AbortSignal,
): Promise<{ code: string; state: string }> {
  return new Promise((resolve, reject) => {
    let resolved = false;
    const startedAt = Date.now();
    // Keep sign-in from taking this return while the flow waits for it.
    const release = claimOidcReturn(expectedState);

    const cleanup = () => {
      resolved = true;
      release();
      clearInterval(timer);
      void listenerPromise.then((handle) => handle.remove());
    };

    const handleUrl = (rawUrl: string) => {
      if (resolved) return;
      try {
        const result = parseOidcCallbackUrl(
          rawUrl,
          expectedState,
          expectedReturn,
        );
        if (result) {
          cleanup();
          resolve(result);
        }
      } catch (error) {
        cleanup();
        reject(error);
      }
    };

    // 1. Listen for intent URL open while running in background
    const listenerPromise = App.addListener('appUrlOpen', (event) => {
      handleUrl(event.url);
    });

    // 2. Check cold start launch URL
    void App.getLaunchUrl().then((launchUrl) => {
      if (launchUrl?.url) {
        handleUrl(launchUrl.url);
      }
    });

    // 3. Timeout polling
    const timer = setInterval(() => {
      if (Date.now() - startedAt > OIDC_POPUP_TIMEOUT_MS) {
        cleanup();
        reject(new Error('OIDC reauthentication timed out.'));
      }
    }, OIDC_POPUP_POLL_MS);

    // 4. The person closed the provider sheet.
    signal?.addEventListener('abort', () => {
      if (resolved) return;
      cleanup();
      reject(new Error('OIDC reauthentication was cancelled.'));
    });
  });
}

/** The `redirect_uri` a provider authorization address carries. */
function redirectUriOf(authorizationUrl: string): string | undefined {
  try {
    return (
      new URL(authorizationUrl).searchParams.get('redirect_uri') ?? undefined
    );
  } catch {
    return undefined;
  }
}

/**
 * Leave for the provider in the system browser and wait for its return,
 * delivered as an app link. The iOS app uses its authentication session.
 */
async function reauthenticateInSystemBrowser(
  authApi: AuthApi,
  connectionId: string,
  started: { authorizationUrl: string; state: string },
): Promise<RecentAuthenticationView> {
  const abort = new AbortController();
  const callbackPromise = waitForCapacitorOidcCallback(
    started.state,
    redirectUriOf(started.authorizationUrl),
    abort.signal,
  );
  // Rejected only after this function stopped waiting; never unhandled.
  callbackPromise.catch(() => {});
  try {
    if (isIosApp()) {
      if ((await openProviderOnIos(started.authorizationUrl)) === 'cancelled')
        abort.abort();
    } else {
      await Browser.open({ url: started.authorizationUrl });
    }
    const callback = await callbackPromise;
    return await authApi.completeOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdCallbackPost(
      {
        connectionId,
        eimirApiV1RecentAuthenticationOidcCallbackRequest: callback,
      },
    );
  } catch (error) {
    abort.abort();
    throw error;
  } finally {
    await Browser.close().catch(() => {});
  }
}

export async function authenticateRecentOidc(
  apiBaseUrl: string,
  accessToken: string,
  connectionId: string,
): Promise<RecentAuthenticationView> {
  return normalize(async () => {
    const authApi = api(apiBaseUrl, accessToken);

    if (isIosApp()) {
      const started =
        await authApi.startOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdStartPost(
          { connectionId, client: RecentAuthenticationClient.ios },
        );
      // The server sends a nonce only for providers with a native sheet
      // (Apple). Others, such as Google, refuse the app's web view and run in
      // the system authentication session.
      if (!started.nonce)
        return reauthenticateInSystemBrowser(authApi, connectionId, started);
      const sheet = await authorizeWithAppleSheet(started.nonce, false);
      return authApi.completeOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdCallbackPost(
        {
          connectionId,
          eimirApiV1RecentAuthenticationOidcCallbackRequest: {
            code: sheet.code,
            state: started.state,
          },
        },
      );
    }

    if (isCapacitorNative()) {
      const started =
        await authApi.startOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdStartPost(
          {
            connectionId,
            client: RecentAuthenticationClient.android,
          },
        );

      return reauthenticateInSystemBrowser(authApi, connectionId, started);
    }

    const started =
      await authApi.startOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdStartPost(
        { connectionId },
      );
    const popup = window.open(
      started.authorizationUrl,
      'eimir-recent-authentication',
      'popup,width=520,height=720',
    );
    if (!popup) {
      throw new Error('The browser blocked the reauthentication window.');
    }
    const callback = await waitForOidcCallback(popup, started.state);
    const request = {
      connectionId,
      eimirApiV1RecentAuthenticationOidcCallbackRequest: callback,
    };
    return authApi.completeOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdCallbackPost(
      request,
    );
  });
}
