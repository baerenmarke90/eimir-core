import { registerPlugin } from '@capacitor/core';
import type { OidcConnectionView } from '../api/generated/models/OidcConnectionView';
import { isCapacitorNative } from '../pwa';
import { isIosApp } from './config';

/**
 * The iOS app's Sign in with Apple sheet (`ios/App/App/IosAppleSignIn.swift`).
 * It returns an authorization code for the app's bundle ID; the server
 * exchanges and verifies it. Apple sends the name only on the first use.
 */
interface AppleSignInPlugin {
  authorize(options: {
    nonce: string;
    requestProfile: boolean;
  }): Promise<{ code: string; displayName?: string }>;
}

const appleSignIn = registerPlugin<AppleSignInPlugin>('AppleSignIn');

/** The person closed the Apple sheet; nothing to report. */
export class AppleSignInCancelledError extends Error {
  constructor() {
    super('Sign in with Apple was cancelled.');
    this.name = 'AppleSignInCancelledError';
  }
}

export async function authorizeWithAppleSheet(
  nonce: string,
  requestProfile: boolean,
): Promise<{ code: string; displayName?: string }> {
  try {
    return await appleSignIn.authorize({ nonce, requestProfile });
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'CANCELLED') {
      throw new AppleSignInCancelledError();
    }
    throw error;
  }
}

/** Whether this provider signs in through the iOS app's native sheet. */
export function usesAppleSheet(connection: OidcConnectionView): boolean {
  return isIosApp() && connection.brand === 'apple';
}

/**
 * Whether this client can use the provider at all: the Android app needs a
 * registered App Link callback, the iOS app offers Apple only through its
 * sheet. Browsers can use every configured provider.
 */
export function providerAvailableHere(connection: OidcConnectionView): boolean {
  if (isIosApp() && connection.brand === 'apple') {
    return connection.iosAvailable === true;
  }
  if (isCapacitorNative()) return connection.nativeAvailable;
  return true;
}
