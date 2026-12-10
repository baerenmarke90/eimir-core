import { readPlanShortLinkUrl } from './planShortLink';
import { DATE_IDEAS_ROUTE, planDetailPath } from './routes';

/**
 * The eimir. Cloud host whose links the iOS app claims as Universal Links
 * (`applinks:app.eimir.de`) and the Android app as verified App Links.
 */
export const CLOUD_APP_LINK_ORIGIN = 'https://app.eimir.de';

const MAX_URL_LENGTH = 2048;

/**
 * True when an opened URL is the date ideas link (`/plan/ideas`), used as the
 * App Store In-App Event deep link (#63). The route carries no data, so the
 * Cloud host counts besides the configured instance: a Self-Hosted app opened
 * from the store event still lands on its own date ideas screen. A query
 * string (for example campaign parameters) is ignored.
 */
export function isDateIdeasLinkUrl(
  rawUrl: string,
  instanceOrigin: string,
): boolean {
  if (rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const origins = [CLOUD_APP_LINK_ORIGIN];
    try {
      origins.push(new URL(instanceOrigin).origin);
    } catch {
      // A missing or malformed instance origin leaves the Cloud host only.
    }
    if (!origins.includes(url.origin)) return false;
    const pathname = url.pathname.replace(/\/$/, '');
    return pathname === DATE_IDEAS_ROUTE;
  } catch {
    return false;
  }
}

/**
 * The in-app path for a link that opened the native app, or null when the
 * link is not one the app handles here. Identity links (`/auth/...`) have
 * their own intake and are left alone.
 */
export function appOpenLinkTarget(
  rawUrl: string,
  instanceOrigin: string,
): string | null {
  const planId = readPlanShortLinkUrl(rawUrl, instanceOrigin);
  if (planId) return planDetailPath(planId);
  if (isDateIdeasLinkUrl(rawUrl, instanceOrigin)) return DATE_IDEAS_ROUTE;
  return null;
}
