import { App } from '@capacitor/app';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { isCapacitorNative } from '../pwa';
import { appOpenLinkTarget } from './appOpenLink';

/**
 * Native apps: an HTTPS link that opened the app (Android App Link, iOS
 * Universal Link) shows its screen in the app instead of the browser. Handles
 * plan links from calendar events (`https://<instance>/p/<id>`) and the date
 * ideas link of the App Store In-App Event (`https://app.eimir.de/plan/ideas`).
 * Mounted once at the app root so a cold start from the link works too.
 */
export function useAppLinkOpen(apiBaseUrl: string) {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!isCapacitorNative()) return;
    let cancelled = false;
    const receive = (url: string) => {
      const target = cancelled ? null : appOpenLinkTarget(url, apiBaseUrl);
      if (!target) return false;
      navigateRef.current(target);
      return true;
    };
    let warmReceived = false;
    const subscription = App.addListener('appUrlOpen', ({ url }) => {
      warmReceived = receive(url) || warmReceived;
    }).catch(() => null);
    void subscription
      .then((listener) => (listener ? App.getLaunchUrl() : undefined))
      .then((launch) => {
        if (!warmReceived && launch?.url) receive(launch.url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      void subscription
        .then((listener) => listener?.remove())
        .catch(() => undefined);
    };
  }, [apiBaseUrl]);
}
