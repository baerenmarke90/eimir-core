import { describe, expect, it } from 'vitest';
import {
  appOpenLinkTarget,
  CLOUD_APP_LINK_ORIGIN,
  isDateIdeasLinkUrl,
} from './appOpenLink';
import { DATE_IDEAS_ROUTE, planDetailPath } from './routes';

const PLAN_ID = '0f8e5b4a-1c2d-4e3f-9a8b-7c6d5e4f3a2b';
const SHORT_ID = 'D45bShwtTj-ai3xtXk86Kw';
const SELF_HOSTED = 'https://eimir.example.org';

describe('isDateIdeasLinkUrl', () => {
  it('accepts the App Store event deep link of the Cloud host', () => {
    expect(
      isDateIdeasLinkUrl(
        'https://app.eimir.de/plan/ideas',
        CLOUD_APP_LINK_ORIGIN,
      ),
    ).toBe(true);
    expect(
      isDateIdeasLinkUrl(
        'https://app.eimir.de/plan/ideas/',
        CLOUD_APP_LINK_ORIGIN,
      ),
    ).toBe(true);
    expect(
      isDateIdeasLinkUrl(
        'https://app.eimir.de/plan/ideas?utm_source=appstore#top',
        CLOUD_APP_LINK_ORIGIN,
      ),
    ).toBe(true);
  });

  it('accepts the configured instance and the Cloud host on Self-Hosted', () => {
    expect(
      isDateIdeasLinkUrl(`${SELF_HOSTED}/plan/ideas`, `${SELF_HOSTED}/`),
    ).toBe(true);
    expect(
      isDateIdeasLinkUrl('https://app.eimir.de/plan/ideas', SELF_HOSTED),
    ).toBe(true);
    expect(isDateIdeasLinkUrl('https://app.eimir.de/plan/ideas', '')).toBe(
      true,
    );
  });

  it('ignores other hosts, schemes, credentials, ports and paths', () => {
    for (const url of [
      'https://app.eimir.de.evil.example/plan/ideas',
      'https://evil.example/plan/ideas',
      'http://app.eimir.de/plan/ideas',
      'de.eimir.app://plan/ideas',
      'https://user:secret@app.eimir.de/plan/ideas',
      'https://app.eimir.de:8443/plan/ideas',
      'https://app.eimir.de/plan',
      'https://app.eimir.de/plan/ideas/extra',
      'https://app.eimir.de/plan/ideasx',
      'https://app.eimir.de/PLAN/IDEAS',
      'https://app.eimir.de//plan/ideas',
      'not a url',
      `https://app.eimir.de/plan/ideas?${'a'.repeat(2048)}`,
    ]) {
      expect(isDateIdeasLinkUrl(url, CLOUD_APP_LINK_ORIGIN), url).toBe(false);
    }
  });
});

describe('appOpenLinkTarget', () => {
  it('maps plan short links and the date ideas link to in-app routes', () => {
    expect(
      appOpenLinkTarget(
        `https://app.eimir.de/p/${SHORT_ID}`,
        CLOUD_APP_LINK_ORIGIN,
      ),
    ).toBe(planDetailPath(PLAN_ID));
    expect(
      appOpenLinkTarget(
        'https://app.eimir.de/plan/ideas',
        CLOUD_APP_LINK_ORIGIN,
      ),
    ).toBe(DATE_IDEAS_ROUTE);
  });

  it('keeps plan links bound to the configured instance', () => {
    expect(
      appOpenLinkTarget(`https://app.eimir.de/p/${SHORT_ID}`, SELF_HOSTED),
    ).toBeNull();
  });

  it('leaves identity links and unknown links to other handlers', () => {
    for (const url of [
      'https://app.eimir.de/auth/magic-link',
      'https://app.eimir.de/auth/oidc/google?code=x',
      'de.eimir.app://notifications',
      'https://app.eimir.de/',
    ]) {
      expect(appOpenLinkTarget(url, CLOUD_APP_LINK_ORIGIN), url).toBeNull();
    }
  });
});
