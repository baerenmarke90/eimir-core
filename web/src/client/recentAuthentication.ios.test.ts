import { App } from '@capacitor/app';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApi } from '../api/generated/apis/AuthApi';
import { RecentAuthenticationClient } from '../api/generated/models/RecentAuthenticationClient';
import { isClaimedOidcReturn } from './oidcReturnClaim';
import { openProviderOnIos } from './oidcSignIn';
import {
  authenticateRecentOidc,
  parseOidcCallbackUrl,
} from './recentAuthentication';

vi.mock('../pwa', () => ({
  isCapacitorNative: vi.fn(() => true),
  canRegisterProductionServiceWorker: vi.fn(),
  registerProductionServiceWorker: vi.fn(),
}));

vi.mock('./config', async (original) => ({
  ...(await original<typeof import('./config')>()),
  isIosApp: vi.fn(() => true),
  isAndroidApp: vi.fn(() => false),
}));

vi.mock('./oidcSignIn', () => ({ openProviderOnIos: vi.fn() }));

vi.mock('./appleSignIn', () => ({ authorizeWithAppleSheet: vi.fn() }));

vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn(), getLaunchUrl: vi.fn() },
}));

vi.mock('@capacitor/browser', () => ({
  Browser: { open: vi.fn(), close: vi.fn(() => Promise.resolve()) },
}));

const RETURN = 'https://app.eimir.de/auth/oidc/google';
const AUTHORIZATION_URL = `https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=${encodeURIComponent(RETURN)}&state=s-1`;
const DELIVERED = `${RETURN}?code=c-1&state=s-1`;

let deliver: ((event: { url: string }) => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  deliver = undefined;
  vi.mocked(App.getLaunchUrl).mockResolvedValue(undefined);
  vi.mocked(App.addListener).mockImplementation(((
    _event: string,
    listener: (event: { url: string }) => void,
  ) => {
    deliver = listener;
    return Promise.resolve({ remove: vi.fn() });
  }) as never);
  vi.spyOn(
    AuthApi.prototype,
    'startOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdStartPost',
  ).mockResolvedValue({
    authorizationUrl: AUTHORIZATION_URL,
    state: 's-1',
    nonce: null,
  });
});

describe('HTTPS provider returns', () => {
  it('accepts exactly the redirect_uri this flow sent', () => {
    expect(parseOidcCallbackUrl(DELIVERED, 's-1', RETURN)).toEqual({
      code: 'c-1',
      state: 's-1',
    });
  });

  it('rejects other origins, other paths and flows without a return', () => {
    expect(
      parseOidcCallbackUrl(
        'https://evil.example/auth/oidc/google?code=c-1&state=s-1',
        's-1',
        RETURN,
      ),
    ).toBeNull();
    expect(
      parseOidcCallbackUrl(
        'https://app.eimir.de/auth/oidc/apple?code=c-1&state=s-1',
        's-1',
        RETURN,
      ),
    ).toBeNull();
    expect(parseOidcCallbackUrl(DELIVERED, 's-1')).toBeNull();
  });
});

describe('iOS re-authentication with a provider that has no native sheet', () => {
  it('runs in the authentication session and keeps the return from sign-in', async () => {
    const complete = vi
      .spyOn(
        AuthApi.prototype,
        'completeOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdCallbackPost',
      )
      .mockResolvedValue({} as never);
    let claimedWhileWaiting = false;
    vi.mocked(openProviderOnIos).mockImplementation(async () => {
      claimedWhileWaiting = isClaimedOidcReturn(DELIVERED);
      deliver?.({ url: DELIVERED });
      return 'opened';
    });

    await authenticateRecentOidc('https://api.example', 'token', 'google');

    expect(
      AuthApi.prototype
        .startOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdStartPost,
    ).toHaveBeenCalledWith({
      connectionId: 'google',
      client: RecentAuthenticationClient.ios,
    });
    expect(openProviderOnIos).toHaveBeenCalledWith(AUTHORIZATION_URL);
    expect(claimedWhileWaiting).toBe(true);
    expect(complete).toHaveBeenCalledWith({
      connectionId: 'google',
      eimirApiV1RecentAuthenticationOidcCallbackRequest: {
        code: 'c-1',
        state: 's-1',
      },
    });
    expect(isClaimedOidcReturn(DELIVERED)).toBe(false);
  });

  it('stops at once when the person closes the sheet', async () => {
    const complete = vi.spyOn(
      AuthApi.prototype,
      'completeOidcApiV1AuthRecentAuthenticationAccountDeletionOidcConnectionIdCallbackPost',
    );
    vi.mocked(openProviderOnIos).mockResolvedValue('cancelled');

    await expect(
      authenticateRecentOidc('https://api.example', 'token', 'google'),
    ).rejects.toBeInstanceOf(Error);
    expect(complete).not.toHaveBeenCalled();
    expect(isClaimedOidcReturn(DELIVERED)).toBe(false);
  });
});
