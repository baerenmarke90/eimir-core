// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ ios: false, android: false }));

vi.mock('./config', () => ({
  isIosApp: () => platform.ios,
  isAndroidApp: () => platform.android,
}));

import { sessionDevice } from './sessionDevice';

describe('the device a new session records', () => {
  beforeEach(() => {
    platform.ios = false;
    platform.android = false;
  });

  it('is the Web client in a browser', () => {
    expect(sessionDevice()).toEqual({
      deviceName: 'eimir. Web',
      platform: 'web',
    });
  });

  it('is the Android app in the Android app', () => {
    platform.android = true;
    expect(sessionDevice()).toEqual({
      deviceName: 'eimir. Android',
      platform: 'android',
    });
  });

  it('is the iOS app in the iOS app', () => {
    platform.ios = true;
    expect(sessionDevice()).toEqual({
      deviceName: 'eimir. iOS',
      platform: 'ios',
    });
  });
});
