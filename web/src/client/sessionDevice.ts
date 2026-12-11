import { isAndroidApp, isIosApp } from './config';

/**
 * Where a new session is created. The session records it, and messages are
 * received only in the apps (#683), so every sign-in path names its client.
 */
export function sessionDevice(): { deviceName: string; platform: string } {
  if (isIosApp()) return { deviceName: 'eimir. iOS', platform: 'ios' };
  if (isAndroidApp())
    return { deviceName: 'eimir. Android', platform: 'android' };
  return { deviceName: 'eimir. Web', platform: 'web' };
}
