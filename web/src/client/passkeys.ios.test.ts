// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({
  isAvailable: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
}));
const apis = vi.hoisted(() => ({
  startAuthentication: vi.fn(),
  finishAuthentication: vi.fn(),
  startRegistration: vi.fn(),
  finishRegistration: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
  registerPlugin: () => bridge,
}));
vi.mock('./referenceFlow', () => ({
  createReferenceApis: () => ({
    auth: {
      startPasskeyAuthenticationApiV1AuthPasskeysAuthenticationStartPost:
        apis.startAuthentication,
      finishPasskeyAuthenticationApiV1AuthPasskeysAuthenticationFinishPost:
        apis.finishAuthentication,
      startPasskeyRegistrationApiV1AuthPasskeysRegistrationStartPost:
        apis.startRegistration,
      finishPasskeyRegistrationApiV1AuthPasskeysRegistrationFinishPost:
        apis.finishRegistration,
    },
  }),
}));

const options = { challenge: 'abc', rpId: 'app.eimir.de' };

async function load() {
  vi.resetModules();
  return import('./passkeys');
}

describe('native passkeys in the iOS app', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apis.startAuthentication.mockResolvedValue(options);
    apis.startRegistration.mockResolvedValue(options);
  });
  afterEach(() => vi.resetModules());

  it('offers passkeys once the app reported itself available', async () => {
    bridge.isAvailable.mockResolvedValue({ available: true });
    const passkeys = await load();
    expect(passkeys.passkeysAvailable()).toBe(false);
    await passkeys.primePasskeyAvailability();
    expect(passkeys.passkeysAvailable()).toBe(true);
  });

  it('signs in through the same bridge and records an iOS session', async () => {
    const credential = { id: 'cred', type: 'public-key', response: {} };
    bridge.get.mockResolvedValue({ responseJson: JSON.stringify(credential) });
    apis.finishAuthentication.mockResolvedValue({ account: { id: 'a' } });
    const passkeys = await load();

    await passkeys.signInWithPasskey('https://app.eimir.de');

    expect(bridge.get).toHaveBeenCalledWith({
      requestJson: JSON.stringify(options),
    });
    expect(apis.finishAuthentication).toHaveBeenCalledWith({
      passkeyAuthenticationRequest: {
        credential,
        deviceName: 'eimir. iOS',
        platform: 'ios',
      },
    });
  });

  it('registers a passkey with the platform response', async () => {
    const credential = { id: 'cred', type: 'public-key', response: {} };
    bridge.create.mockResolvedValue({
      responseJson: JSON.stringify(credential),
    });
    apis.finishRegistration.mockResolvedValue({});
    const passkeys = await load();

    await passkeys.registerPasskey('https://app.eimir.de', 'token', 'iPhone');

    expect(bridge.create).toHaveBeenCalledWith({
      requestJson: JSON.stringify(options),
    });
    expect(apis.finishRegistration).toHaveBeenCalledWith({
      passkeyRegistrationRequest: { credential, name: 'iPhone' },
    });
  });
});
