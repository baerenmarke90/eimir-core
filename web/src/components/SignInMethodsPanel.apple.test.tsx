// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as config from '../client/config';
import * as instanceStatus from '../client/instanceStatus';
import * as oidcSignIn from '../client/oidcSignIn';
import * as passkeys from '../client/passkeys';
import * as signInMethods from '../client/signInMethods';
import accountSettings from '../i18n/locales/accountSettings';
import * as pwa from '../pwa';
import { SignInMethodsPanel } from './SignInMethodsPanel';

const API = 'https://eimir.invalid';

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <SignInMethodsPanel
        apiBaseUrl={API}
        accessToken="token"
        accountId="acc-1"
        spaceId="space-1"
      />
    </QueryClientProvider>,
  );
}

describe('SignInMethodsPanel with Sign in with Apple', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(passkeys, 'passkeysAvailable').mockReturnValue(false);
    vi.spyOn(instanceStatus, 'loadInstanceAccessStatus').mockResolvedValue({
      availability: 'available',
      auth: {
        localPassword: false,
        magicLink: true,
        oidc: true,
        passkey: false,
      },
      accountCreation: 'self_service',
      selfServiceSignupAvailable: true,
      maintenanceMode: false,
      registrationAvailable: true,
      termsOfUseVersion: null,
      oidcConnections: [
        {
          id: 'apple',
          brand: 'apple',
          label: '',
          nativeAvailable: true,
          iosAvailable: true,
        },
      ],
      oidcSignupAvailable: true,
    });
    vi.spyOn(signInMethods, 'loadSignInMethods').mockResolvedValue({
      passkeys: [],
      oidc: [],
      emailLink: true,
      localPassword: false,
    });
  });
  afterEach(() => cleanup());

  it('lists Apple as a sign-in method and links it through the browser', async () => {
    const start = vi
      .spyOn(oidcSignIn, 'startOidcLink')
      .mockResolvedValue('https://appleid.apple.com/auth/authorize');
    const leave = vi.spyOn(oidcSignIn, 'goToProvider').mockResolvedValue();
    renderPanel();

    expect(await screen.findByText(accountSettings.appleTitle)).toBeDefined();
    fireEvent.click(
      screen.getByRole('button', { name: accountSettings.providerLink }),
    );
    await waitFor(() => expect(leave).toHaveBeenCalled());
    expect(start).toHaveBeenCalledWith(API, 'token', 'apple');
  });

  it('links Apple with the native sheet in the iOS app', async () => {
    vi.spyOn(pwa, 'isCapacitorNative').mockReturnValue(true);
    vi.spyOn(config, 'isIosApp').mockReturnValue(true);
    const sheet = vi
      .spyOn(oidcSignIn, 'linkWithAppleSheet')
      .mockResolvedValue();
    const leave = vi.spyOn(oidcSignIn, 'goToProvider').mockResolvedValue();
    renderPanel();

    fireEvent.click(
      await screen.findByRole('button', { name: accountSettings.providerLink }),
    );
    expect(
      await screen.findByText(accountSettings.providerLinkedMessage),
    ).toBeDefined();
    expect(sheet).toHaveBeenCalledWith(API, 'token', 'apple');
    expect(leave).not.toHaveBeenCalled();
  });
});
