import { beforeEach, describe, expect, it, vi } from 'vitest';

const authenticate = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const platform = vi.hoisted(() => ({ ios: false, android: false }));
const startOidc = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({ authenticate }),
}));
vi.mock('@capacitor/browser', () => ({ Browser: { open } }));
vi.mock('./config', () => ({
  isIosApp: () => platform.ios,
  isAndroidApp: () => platform.android,
}));
vi.mock('./referenceFlow', () => ({
  createReferenceApis: () => ({
    auth: { startOidcApiV1AuthOidcConnectionIdStartPost: startOidc },
  }),
}));

import { goToProvider, providerCallback, startOidcSignIn } from './oidcSignIn';

const GOOGLE_URL =
  'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=s&redirect_uri=' +
  encodeURIComponent('https://app.eimir.de/auth/oidc/google');

describe('Google sign-in outside the app web view', () => {
  beforeEach(() => {
    authenticate.mockReset();
    open.mockReset();
    startOidc.mockReset();
    platform.ios = false;
    platform.android = false;
  });

  it('reads the HTTPS callback the provider was asked to use', () => {
    expect(providerCallback(GOOGLE_URL)).toEqual({
      callbackHost: 'app.eimir.de',
      callbackPath: '/auth/oidc/google',
    });
    expect(providerCallback('https://accounts.google.com/auth')).toBeNull();
    expect(
      providerCallback(
        `https://p.example/auth?redirect_uri=${encodeURIComponent('de.eimir.app://x/y')}`,
      ),
    ).toBeNull();
  });

  it('opens the iOS authentication session and not the web view', async () => {
    platform.ios = true;
    authenticate.mockResolvedValue(undefined);
    // Node has no window: navigating the web view would throw here.
    await goToProvider(GOOGLE_URL);
    expect(authenticate).toHaveBeenCalledWith({
      url: GOOGLE_URL,
      callbackHost: 'app.eimir.de',
      callbackPath: '/auth/oidc/google',
    });
    expect(open).not.toHaveBeenCalled();
  });

  it('stays on the sign-in screen when the person closes the sheet', async () => {
    platform.ios = true;
    authenticate.mockRejectedValue({ code: 'CANCELLED' });
    await goToProvider(GOOGLE_URL);
    expect(open).not.toHaveBeenCalled();
  });

  it('falls back to the system browser before iOS 17.4', async () => {
    platform.ios = true;
    authenticate.mockRejectedValue({ code: 'UNAVAILABLE' });
    await goToProvider(GOOGLE_URL);
    expect(open).toHaveBeenCalledWith({ url: GOOGLE_URL });
  });

  it('keeps the Android system browser tab', async () => {
    platform.android = true;
    await goToProvider(GOOGLE_URL);
    expect(open).toHaveBeenCalledWith({ url: GOOGLE_URL });
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('asks the server for the native app callback on iOS', async () => {
    platform.ios = true;
    startOidc.mockResolvedValue({ authorizationUrl: GOOGLE_URL });
    await startOidcSignIn('https://app.eimir.de', 'google');
    expect(startOidc).toHaveBeenCalledWith({
      connectionId: 'google',
      oidcStartRequest: { client: 'android' },
    });
  });
});
