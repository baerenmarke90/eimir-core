// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as appleSignIn from '../client/appleSignIn';
import * as config from '../client/config';
import * as instanceStatus from '../client/instanceStatus';
import * as oidcSignIn from '../client/oidcSignIn';
import * as passkeys from '../client/passkeys';
import de from '../i18n/locales/de';
import * as pwa from '../pwa';
import { IdentityEntry } from './IdentityEntry';
import { BUNDLED_TERMS_VERSION } from './TermsAcceptanceField';

const apiBaseUrl = 'https://eimir.invalid';
const GOOGLE = {
  id: 'google',
  brand: 'google' as const,
  label: '',
  nativeAvailable: true,
  iosAvailable: false,
};
const APPLE = {
  id: 'apple',
  brand: 'apple' as const,
  label: '',
  nativeAvailable: true,
  iosAvailable: true,
};

function status(
  oidcConnections = [GOOGLE, APPLE],
): instanceStatus.InstanceStatusResult {
  return {
    availability: 'available',
    auth: { localPassword: false, magicLink: true, oidc: true, passkey: false },
    accountCreation: 'self_service',
    selfServiceSignupAvailable: true,
    maintenanceMode: false,
    registrationAvailable: true,
    termsOfUseVersion: BUNDLED_TERMS_VERSION,
    oidcConnections,
    oidcSignupAvailable: true,
  };
}

function renderEntry() {
  const onSession = vi.fn();
  render(
    <IdentityEntry
      apiBaseUrl={apiBaseUrl}
      entryToken={null}
      onEntryTokenCleared={vi.fn()}
      onSession={onSession}
    />,
  );
  return { onSession };
}

const SESSION = {
  account: { id: 'a', displayName: 'Mara' },
  tokens: {
    accessToken: 'access',
    refreshToken: 'refresh',
    accessExpiresAt: new Date(),
    refreshExpiresAt: new Date(),
  },
} as unknown as Awaited<ReturnType<typeof oidcSignIn.signInWithAppleSheet>>;

describe('IdentityEntry with Sign in with Apple', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(passkeys, 'passkeysAvailable').mockReturnValue(false);
  });
  afterEach(() => cleanup());

  it('offers Apple beside Google with the same weight in the browser', async () => {
    vi.spyOn(instanceStatus, 'loadInstanceAccessStatus').mockResolvedValue(
      status(),
    );
    const start = vi
      .spyOn(oidcSignIn, 'startOidcSignIn')
      .mockResolvedValue('https://appleid.apple.com/auth/authorize?x=1');
    const leave = vi.spyOn(oidcSignIn, 'goToProvider').mockResolvedValue();
    renderEntry();

    const apple = await screen.findByRole('button', {
      name: de.identity.appleContinue,
    });
    const google = screen.getByRole('button', {
      name: de.identity.googleContinue,
    });
    expect(apple.className).toBe(google.className);
    fireEvent.click(apple);
    await waitFor(() => expect(leave).toHaveBeenCalled());
    expect(start).toHaveBeenCalledWith(apiBaseUrl, 'apple', {
      signup: false,
      acceptedTermsVersion: null,
      invitationToken: null,
    });
  });

  it('labels Apple as registering on the signup path', async () => {
    vi.spyOn(instanceStatus, 'loadInstanceAccessStatus').mockResolvedValue(
      status(),
    );
    renderEntry();
    fireEvent.click(
      await screen.findByRole('button', { name: de.identity.startTogether }),
    );
    expect(
      await screen.findByRole('button', { name: de.identity.appleSignUp }),
    ).toBeDefined();
  });

  it('uses the native sheet in the iOS app and signs in without a browser', async () => {
    vi.spyOn(pwa, 'isCapacitorNative').mockReturnValue(true);
    vi.spyOn(config, 'isIosApp').mockReturnValue(true);
    vi.spyOn(instanceStatus, 'loadInstanceAccessStatus').mockResolvedValue(
      status(),
    );
    const sheet = vi
      .spyOn(oidcSignIn, 'signInWithAppleSheet')
      .mockResolvedValue(SESSION);
    const leave = vi.spyOn(oidcSignIn, 'goToProvider').mockResolvedValue();
    const { onSession } = renderEntry();

    fireEvent.click(
      await screen.findByRole('button', { name: de.identity.appleContinue }),
    );
    await waitFor(() => expect(onSession).toHaveBeenCalledWith(SESSION));
    expect(sheet).toHaveBeenCalledWith(apiBaseUrl, 'apple', {
      signup: false,
      acceptedTermsVersion: null,
      invitationToken: null,
    });
    expect(leave).not.toHaveBeenCalled();
  });

  it('returns quietly when the person closes the Apple sheet', async () => {
    vi.spyOn(pwa, 'isCapacitorNative').mockReturnValue(true);
    vi.spyOn(config, 'isIosApp').mockReturnValue(true);
    vi.spyOn(instanceStatus, 'loadInstanceAccessStatus').mockResolvedValue(
      status(),
    );
    vi.spyOn(oidcSignIn, 'signInWithAppleSheet').mockRejectedValue(
      new appleSignIn.AppleSignInCancelledError(),
    );
    const { onSession } = renderEntry();

    const apple = await screen.findByRole('button', {
      name: de.identity.appleContinue,
    });
    fireEvent.click(apple);
    await waitFor(() => expect(apple.getAttribute('aria-busy')).toBeNull());
    expect(onSession).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hides Apple in the iOS app when no native sheet is configured', async () => {
    vi.spyOn(pwa, 'isCapacitorNative').mockReturnValue(true);
    vi.spyOn(config, 'isIosApp').mockReturnValue(true);
    vi.spyOn(instanceStatus, 'loadInstanceAccessStatus').mockResolvedValue(
      status([GOOGLE, { ...APPLE, iosAvailable: false }]),
    );
    renderEntry();
    await screen.findByRole('button', { name: de.identity.googleContinue });
    expect(
      screen.queryByRole('button', { name: de.identity.appleContinue }),
    ).toBeNull();
  });
});

describe('providerAvailableHere', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('offers every provider in the browser', () => {
    vi.spyOn(pwa, 'isCapacitorNative').mockReturnValue(false);
    expect(
      appleSignIn.providerAvailableHere({ ...APPLE, nativeAvailable: false }),
    ).toBe(true);
  });

  it('needs the App Link callback in the Android app', () => {
    vi.spyOn(pwa, 'isCapacitorNative').mockReturnValue(true);
    vi.spyOn(config, 'isIosApp').mockReturnValue(false);
    expect(appleSignIn.providerAvailableHere(APPLE)).toBe(true);
    expect(
      appleSignIn.providerAvailableHere({ ...APPLE, nativeAvailable: false }),
    ).toBe(false);
  });

  it('needs the native sheet for Apple in the iOS app', () => {
    vi.spyOn(pwa, 'isCapacitorNative').mockReturnValue(true);
    vi.spyOn(config, 'isIosApp').mockReturnValue(true);
    expect(appleSignIn.providerAvailableHere(APPLE)).toBe(true);
    expect(
      appleSignIn.providerAvailableHere({ ...APPLE, iosAvailable: false }),
    ).toBe(false);
  });
});
