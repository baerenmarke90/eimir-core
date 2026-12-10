import { Browser } from '@capacitor/browser';
import { registerPlugin } from '@capacitor/core';
import type { SessionView } from '../api/generated/models/SessionView';
import { authorizeWithAppleSheet } from './appleSignIn';
import { isAndroidApp, isIosApp } from './config';
import { normalizeClientError } from './problemDetails';
import { createReferenceApis } from './referenceFlow';

const WEB_DEVICE_NAME = 'eimir. Web';
const WEB_PLATFORM = 'web';
const NATIVE_DEVICE_NAME = 'eimir. Android';
const NATIVE_PLATFORM = 'android';
const IOS_DEVICE_NAME = 'eimir. iOS';
const IOS_PLATFORM = 'ios';

/**
 * The apps return through their verified link (Android App Link, iOS Universal
 * Link or authentication-session callback); the server picks that registered
 * native callback. `android` is the API's name for it, also for iOS.
 */
function clientKind(): 'web' | 'android' {
  return isAndroidApp() || isIosApp() ? 'android' : 'web';
}

/**
 * The iOS app's system authentication session (`ios/App/App/IosWebAuthSession.swift`).
 * It resolves once the provider reached the callback; the callback itself is
 * delivered as an `appUrlOpen` event like a Universal Link.
 */
interface WebAuthSessionPlugin {
  authenticate(options: {
    url: string;
    callbackHost: string;
    callbackPath: string;
  }): Promise<void>;
}

const webAuthSession = registerPlugin<WebAuthSessionPlugin>('WebAuthSession');

/** The HTTPS return the provider was asked to use, as host and path. */
export function providerCallback(
  url: string,
): { callbackHost: string; callbackPath: string } | null {
  try {
    const raw = new URL(url).searchParams.get('redirect_uri');
    if (!raw) return null;
    const callback = new URL(raw);
    if (callback.protocol !== 'https:' || !callback.hostname) return null;
    return { callbackHost: callback.hostname, callbackPath: callback.pathname };
  } catch {
    return null;
  }
}

/**
 * Open a provider address from the iOS app. `cancelled` means the person
 * closed the authentication sheet; otherwise the return arrives (or already
 * arrived) as an `appUrlOpen` event.
 */
export async function openProviderOnIos(
  url: string,
): Promise<'opened' | 'cancelled'> {
  const callback = providerCallback(url);
  if (callback) {
    try {
      await webAuthSession.authenticate({ url, ...callback });
      return 'opened';
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'CANCELLED')
        return 'cancelled';
      // Before iOS 17.4 (or if the session cannot start) the system browser
      // takes over; its return arrives through the Universal Link.
    }
  }
  await Browser.open({ url });
  return 'opened';
}

export interface OidcStartOptions {
  /** Create a new Account if the provider identity has none (Cloud). */
  signup?: boolean;
  /** Terms version accepted before leaving; stored with the request server-side. */
  acceptedTermsVersion?: string | null;
  /** Invitation to join; bound to the request server-side, never sent to the provider. */
  invitationToken?: string | null;
}

/**
 * Where the provider sends the person back to. The state travels in the URL;
 * everything that must survive the redirect (invitation, terms, intent) is
 * held by the server, so no client storage is needed.
 */
async function authorizationUrl(
  start: () => Promise<{ authorizationUrl: string }>,
): Promise<string> {
  try {
    const started = await start();
    const url = new URL(started.authorizationUrl);
    if (url.protocol !== 'https:') {
      throw new Error('The sign-in provider returned an unsafe address.');
    }
    return url.toString();
  } catch (error) {
    throw await normalizeClientError(error);
  }
}

export async function startOidcSignIn(
  apiBaseUrl: string,
  connectionId: string,
  options: OidcStartOptions = {},
): Promise<string> {
  const { auth } = createReferenceApis(apiBaseUrl);
  return authorizationUrl(() =>
    auth.startOidcApiV1AuthOidcConnectionIdStartPost({
      connectionId,
      oidcStartRequest: {
        client: clientKind(),
        ...(options.signup ? { signup: true } : {}),
        ...(options.acceptedTermsVersion
          ? { acceptedTermsVersion: options.acceptedTermsVersion }
          : {}),
        ...(options.invitationToken
          ? { invitationToken: options.invitationToken }
          : {}),
      },
    }),
  );
}

export async function startOidcLink(
  apiBaseUrl: string,
  accessToken: string,
  connectionId: string,
): Promise<string> {
  const { auth } = createReferenceApis(apiBaseUrl, accessToken);
  return authorizationUrl(() =>
    auth.linkOidcApiV1AuthOidcConnectionIdLinkPost({
      connectionId,
      oidcLinkRequest: { client: clientKind() },
    }),
  );
}

function device(): { deviceName: string; platform: string } {
  if (isIosApp())
    return { deviceName: IOS_DEVICE_NAME, platform: IOS_PLATFORM };
  if (isAndroidApp())
    return { deviceName: NATIVE_DEVICE_NAME, platform: NATIVE_PLATFORM };
  return { deviceName: WEB_DEVICE_NAME, platform: WEB_PLATFORM };
}

export async function completeOidcSignIn(
  apiBaseUrl: string,
  connectionId: string,
  code: string,
  state: string,
  displayName?: string,
): Promise<SessionView> {
  try {
    return await createReferenceApis(
      apiBaseUrl,
    ).auth.completeOidcApiV1AuthOidcConnectionIdCallbackPost({
      connectionId,
      eimirApiV1AuthOidcCallbackRequest: {
        code,
        state,
        ...device(),
        ...(displayName ? { displayName } : {}),
      },
    });
  } catch (error) {
    throw await normalizeClientError(error);
  }
}

/**
 * Sign in or register with the iOS app's Apple sheet. The server starts the
 * flow and supplies the nonce; the sheet's code returns straight to the
 * server, so no browser round trip and no entry link is involved.
 */
export async function signInWithAppleSheet(
  apiBaseUrl: string,
  connectionId: string,
  options: OidcStartOptions = {},
): Promise<SessionView> {
  const { auth } = createReferenceApis(apiBaseUrl);
  let started: { state: string; nonce?: string | null };
  try {
    started = await auth.startOidcApiV1AuthOidcConnectionIdStartPost({
      connectionId,
      oidcStartRequest: {
        client: 'ios',
        ...(options.signup ? { signup: true } : {}),
        ...(options.acceptedTermsVersion
          ? { acceptedTermsVersion: options.acceptedTermsVersion }
          : {}),
        ...(options.invitationToken
          ? { invitationToken: options.invitationToken }
          : {}),
      },
    });
  } catch (error) {
    throw await normalizeClientError(error);
  }
  if (!started.nonce) throw new Error('Sign in with Apple did not start.');
  const result = await authorizeWithAppleSheet(started.nonce, true);
  return completeOidcSignIn(
    apiBaseUrl,
    connectionId,
    result.code,
    started.state,
    result.displayName,
  );
}

/** Link Apple to the signed-in Account with the iOS app's Apple sheet. */
export async function linkWithAppleSheet(
  apiBaseUrl: string,
  accessToken: string,
  connectionId: string,
): Promise<void> {
  const { auth } = createReferenceApis(apiBaseUrl, accessToken);
  let started: { state: string; nonce?: string | null };
  try {
    started = await auth.linkOidcApiV1AuthOidcConnectionIdLinkPost({
      connectionId,
      oidcLinkRequest: { client: 'ios' },
    });
  } catch (error) {
    throw await normalizeClientError(error);
  }
  if (!started.nonce) throw new Error('Sign in with Apple did not start.');
  const result = await authorizeWithAppleSheet(started.nonce, false);
  // Completing a link flow issues a session for the same Account. This device
  // keeps its current one, so the extra session is ended right away.
  const linked = await completeOidcSignIn(
    apiBaseUrl,
    connectionId,
    result.code,
    started.state,
  );
  try {
    await createReferenceApis(
      apiBaseUrl,
      linked.tokens.accessToken,
    ).auth.signOutApiV1AuthSignOutPost();
  } catch {
    // Best effort; the session expires on its own.
  }
}

/**
 * Leave for the provider. Browsers navigate in this window; the Android app
 * opens the system browser tab and the iOS app the system authentication
 * session, because providers such as Google refuse sign-in inside the app's
 * web view. Either way the return arrives as an entry link: a route in the
 * browser, a verified App Link or Universal Link in the app.
 */
export async function goToProvider(url: string): Promise<void> {
  if (isIosApp()) {
    // Closing the sheet keeps the person on the sign-in screen.
    await openProviderOnIos(url);
    return;
  }
  if (isAndroidApp()) {
    await Browser.open({ url });
    return;
  }
  window.location.assign(url);
}
