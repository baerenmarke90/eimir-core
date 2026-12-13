import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, type TestInfo, test } from '@playwright/test';
import de from '../../src/i18n/locales/de';
import serverAdmin from '../../src/i18n/locales/serverAdmin';
import AxeBuilder from '../support/axe';
import { installMocks } from '../support/storyTimelineFixture';

/*
 * ServerAdmin › System › Monitoring (redesign part 2, #2317). The monitoring
 * and overview routes are mocked with their live contract; history, liveness
 * and alerts (mail and push, #2314 part 2b) are covered by the backend tests.
 */

const monitoring = serverAdmin.monitoring;
const areas = serverAdmin.areas;

type Overview = Record<string, unknown>;

function overview(overrides: Overview = {}): Overview {
  return {
    accountCount: 4,
    accountsLast24h: 1,
    accountsLast30d: 9,
    accountsLast7d: 3,
    activeSessionCount: 2,
    activeSpaceCount: 2,
    applicationStatus: 'ok',
    buildRevision: 'e2e',
    databaseProvider: 'postgresql',
    databaseStatus: 'ok',
    demoMode: false,
    deployment: 'cloud',
    enabledAccountCount: 4,
    environment: 'test',
    expiringAdminGrantCount: 0,
    expiringAdminGrants: [],
    jobsFailed: 0,
    jobsFailedUnseen: 0,
    jobsPending: 0,
    jobsRunning: 0,
    lastSuccessfulJobAt: null,
    localPasswordAccountCount: 4,
    mailTransport: 'smtp',
    mediaObjectCount: 0,
    mediaStatus: 'not_probed',
    mediaStore: 'filesystem',
    mediaStoredBytes: 0,
    oidcAccountCount: 0,
    oidcConnectionCount: 0,
    oldestPendingJobAt: null,
    passkeyAccountCount: 0,
    processStartedAt: '2026-11-23T08:00:00Z',
    publicBaseUrl: 'https://eimir.test',
    recentFailedJobs: [],
    serverAdminAllowlistCount: 1,
    serverAdminVerifiedMatchCount: 1,
    workerLastSeenAt: null,
    videoWorkerStatus: 'no_heartbeat_signal',
    emailFailuresLastHour: 0,
    pushFailuresLastHour: 0,
    backupStatus: 'not_configured',
    lastBackupAt: null,
    storagePressure: [],
    storagePressureCount: 0,
    supportReportsNew: 0,
    supportReportsOperatorAvailable: false,
    suspendedAccountCount: 0,
    unverifiedPrimaryEmailCount: 0,
    verifiedPrimaryEmailCount: 4,
    warningCodes: [],
    workerStatus: 'no_heartbeat_signal',
    ...overrides,
  };
}

type Monitoring = Record<string, unknown>;

function point(hoursAgo: number, extra: Record<string, unknown> = {}) {
  return {
    at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    requests: 120,
    serverErrors: hoursAgo === 5 ? 6 : 0,
    // Mostly fast, with one slow bucket that sets the chart's peak.
    p95Ms: hoursAgo === 9 ? 1000 : hoursAgo % 3 === 0 ? 250 : 100,
    newAccounts: 1,
    activeSpaces: 3,
    storedBytes: 1_000_000_000,
    diskUsedBytes: 61_000_000_000 - hoursAgo * 20_000_000,
    diskTotalBytes: 100_000_000_000,
    failedJobs: 0,
    failedEmails: 0,
    failedPushes: 0,
    ...extra,
  };
}

/** What three failed requests leave: never a path, an account or a text. */
function latestServerErrors() {
  const at = (minutesAgo: number) =>
    new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return [
    {
      occurredAt: at(12),
      method: 'POST',
      route: '/api/v1/spaces/{space_id}/memories/{memory_id}/attachments',
      status: 500,
      errorKind: 'IntegrityError',
      requestId: '01a26eca-8fbf-7fa0-8ccb-b7fcd162610c',
    },
    {
      occurredAt: at(47),
      method: 'GET',
      route: '/api/v1/media/{attachment_id}',
      status: 503,
      errorKind: 'MEDIA_STORE_UNAVAILABLE',
      requestId: '01a26eca-d359-7f60-94a6-f6b117b501c0',
    },
    {
      occurredAt: at(301),
      method: 'PUT',
      route: null,
      status: 500,
      errorKind: null,
      requestId: null,
    },
  ];
}

function monitoringData(
  range: string,
  filled: boolean,
  alertsEnabled = true,
  pushEnabled = true,
  backup: { status: string; lastSeenAt: string | null } = {
    status: 'not_configured',
    lastSeenAt: null,
  },
): Monitoring {
  // Hourly buckets for a day, daily ones beyond it, as the server sends them.
  const points = !filled
    ? []
    : range === '24h'
      ? Array.from({ length: 12 }, (_, index) => point(23 - index * 2))
      : Array.from({ length: 30 }, (_, index) => point((29 - index) * 24 + 6));
  return {
    range,
    points,
    // The mocked errors lie in the last day, like the counted ones.
    latestServerErrors: filled && range === '24h' ? latestServerErrors() : [],
    storage: filled
      ? {
          usedBytes: 61_000_000_000,
          totalBytes: 100_000_000_000,
          fullInDays: 150,
        }
      : { usedBytes: 0, totalBytes: null, fullInDays: null },
    services: [
      { key: 'worker', status: 'ok', lastSeenAt: new Date().toISOString() },
      { key: 'video_worker', status: 'no_heartbeat_signal', lastSeenAt: null },
      { key: 'email', status: 'ok', lastSeenAt: null },
      { key: 'push', status: 'ok', lastSeenAt: null },
      { key: 'backup', ...backup },
    ],
    alertsEnabled,
    pushEnabled,
  };
}

async function install(
  page: Page,
  {
    data = overview(),
    filled = false,
  }: { data?: Overview; filled?: boolean } = {},
) {
  const recorded = {
    // A test may replace the overview; the next read answers with it.
    data,
    ranges: [] as string[],
    alertWrites: [] as unknown[],
    alertsEnabled: true,
    pushWrites: [] as unknown[],
    pushEnabled: true,
  };
  await installMocks(page);
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    if (request.method() === 'GET' && pathname === '/api/v1/auth/capabilities')
      return route.fulfill({ json: { serverAdmin: true } });
    if (
      request.method() === 'GET' &&
      pathname === '/api/v1/server-admin/overview'
    )
      return route.fulfill({ json: recorded.data });
    if (
      request.method() === 'GET' &&
      pathname === '/api/v1/server-admin/monitoring'
    ) {
      const range = url.searchParams.get('range') ?? '24h';
      recorded.ranges.push(range);
      return route.fulfill({
        json: monitoringData(
          range,
          filled,
          recorded.alertsEnabled,
          recorded.pushEnabled,
          {
            status: recorded.data.backupStatus as string,
            lastSeenAt: recorded.data.lastBackupAt as string | null,
          },
        ),
      });
    }
    if (
      request.method() === 'PUT' &&
      pathname === '/api/v1/server-admin/settings/monitoring-alerts'
    ) {
      const body = request.postDataJSON() as { enabled: boolean };
      recorded.alertWrites.push(body);
      recorded.alertsEnabled = body.enabled;
      return route.fulfill({
        json: {
          registrationEnabled: true,
          maintenanceMode: false,
          effectiveRegistrationEnabled: true,
          monitoringAlertsEnabled: recorded.alertsEnabled,
          monitoringPushEnabled: recorded.pushEnabled,
          version: 2,
        },
      });
    }
    if (
      request.method() === 'PUT' &&
      pathname === '/api/v1/server-admin/settings/monitoring-push'
    ) {
      const body = request.postDataJSON() as { enabled: boolean };
      recorded.pushWrites.push(body);
      recorded.pushEnabled = body.enabled;
      return route.fulfill({
        json: {
          registrationEnabled: true,
          maintenanceMode: false,
          effectiveRegistrationEnabled: true,
          monitoringAlertsEnabled: recorded.alertsEnabled,
          monitoringPushEnabled: recorded.pushEnabled,
          version: 3,
        },
      });
    }
    return route.fallback();
  });
  return recorded;
}

/** Opens a route and signs in; the app returns to it after the sign-in. */
async function openSignedIn(page: Page, route: string) {
  await page.goto(route);
  await page.getByLabel(de.login.email).fill('operator@example.org');
  await page.getByLabel(de.login.password).fill('a-long-enough-test-password');
  await page.getByRole('button', { name: de.login.submit }).click();
  await expect(page.getByLabel(de.login.email)).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: serverAdmin.title }),
  ).toBeVisible();
}

function areaNavigation(page: Page) {
  // Only one of the two area navigations is visible at a time.
  return page
    .getByRole('navigation', { name: areas.aria })
    .filter({ visible: true });
}

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.evaluate((value) => {
    localStorage.setItem('eimir.theme', value);
    window.dispatchEvent(new Event('storage'));
  }, theme);
  await page.emulateMedia({ colorScheme: theme });
}

/** No horizontal page scrolling; the sub-page pills may scroll inside. */
async function expectReflow(page: Page) {
  const outside = await page.evaluate(() =>
    Array.from(document.querySelectorAll('body *'))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const scroller = element.parentElement?.closest('.server-admin-subnav');
        return (
          box.width > 1 &&
          (box.right > window.innerWidth + 1 || box.left < -1) &&
          getComputedStyle(element).visibility !== 'hidden' &&
          !element.closest('.sr-only, .skip-link') &&
          !(scroller && getComputedStyle(scroller).overflowX === 'auto')
        );
      })
      .map((element) => element.className),
  );
  expect(outside).toEqual([]);
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectAccessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .include('#server-admin-main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(result.violations).toEqual([]);
}

async function capture(page: Page, info: TestInfo, name: string) {
  const directory = process.env.VISUAL_EVIDENCE_DIR;
  if (!directory) return;
  const output = info.outputPath(name);
  await page.screenshot({ path: output, animations: 'disabled' });
  fs.mkdirSync(directory, { recursive: true });
  fs.copyFileSync(output, path.join(directory, name));
}

test('the operator reads monitoring, switches the range and turns alert mails and push off', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const recorded = await install(page);
  await openSignedIn(page, '/server-admin?section=monitoring');

  // Open: a fresh installation shows a calm empty history, not zero lines.
  await expect(page.getByText(monitoring.emptyHistory)).toBeVisible();
  await expect(
    page.getByRole('heading', { name: monitoring.latestErrors }),
  ).toHaveCount(0);
  await expect(
    areaNavigation(page).getByRole('link', { name: areas.system }),
  ).toHaveAttribute('aria-current', 'page');

  // Interact: another range asks the server for it.
  await page.getByRole('button', { name: monitoring.ranges['30d'] }).click();
  await expect(
    page.getByRole('button', { name: monitoring.ranges['30d'] }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => recorded.ranges).toContain('30d');

  // Save: the alert switch writes once.
  const alerts = page.getByRole('checkbox', { name: monitoring.alertsLabel });
  await alerts.uncheck();
  await expect(alerts).not.toBeChecked();
  await expect.poll(() => recorded.alertWrites).toEqual([{ enabled: false }]);

  // Save: the separate push switch writes once and leaves the mails alone.
  const push = page.getByRole('checkbox', { name: monitoring.pushLabel });
  await expect(push).toBeChecked();
  await push.uncheck();
  await expect(push).not.toBeChecked();
  await expect.poll(() => recorded.pushWrites).toEqual([{ enabled: false }]);
  expect(recorded.alertWrites).toEqual([{ enabled: false }]);

  // Return: another range is read fresh and both switches show what was saved.
  await page.getByRole('button', { name: monitoring.ranges['90d'] }).click();
  await expect.poll(() => recorded.ranges).toContain('90d');
  await expect(
    page.getByRole('checkbox', { name: monitoring.pushLabel }),
  ).not.toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: monitoring.alertsLabel }),
  ).not.toBeChecked();
});

test('the backup state reads on the Situation and in Monitoring', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const tile = page
    .locator('.server-admin-service')
    .filter({ hasText: serverAdmin.situation.backup });
  const service = page
    .locator('.server-admin-monitoring-services li')
    .filter({ hasText: monitoring.services.backup });
  const queue = page.locator('.server-admin-needs-you');
  // The page keeps what it read; Refresh asks the server again.
  const refresh = () =>
    page.getByRole('button', { name: de.common.refresh }).click();
  const backToSituation = async () => {
    await areaNavigation(page)
      .getByRole('link', { name: areas.situation })
      .click();
    await refresh();
  };

  // No backup job has ever reported: on Cloud that needs the operator.
  const recorded = await install(page, {
    data: overview({
      deployment: 'cloud',
      warningCodes: ['backup_not_configured'],
    }),
  });
  await openSignedIn(page, '/server-admin');
  await expect(tile).toContainText(serverAdmin.situation.backupMissing);
  await queue
    .getByRole('link', { name: serverAdmin.situation.backupNotConfigured })
    .click();
  await expect(page).toHaveURL(/[?&]section=monitoring(?:&|$)/);
  await expect(page.getByText(monitoring.emptyHistory)).toBeVisible();
  await expect(service).toContainText(monitoring.backupStatus.not_configured);

  // A job reported, but three days ago: late, and the queue says how late.
  recorded.data = overview({
    deployment: 'cloud',
    backupStatus: 'stale',
    lastBackupAt: new Date(Date.now() - 3.2 * 86_400_000).toISOString(),
    warningCodes: ['backup_stale'],
  });
  await backToSituation();
  await expect(tile).toContainText(serverAdmin.situation.backupLate);
  const late = queue.getByRole('link', {
    name: serverAdmin.situation.backupStale_other.replace(
      '{{count, number}}',
      '3',
    ),
  });
  await expect(late).toBeVisible();
  await capture(page, info, 'situation-backup-late-compact-390-light.png');
  await late.click();
  await refresh();
  await expect(service).toContainText(monitoring.backupStatus.stale);
  await expect(service).toContainText(/\d{2}\.\d{2}\./);

  // Last night's report: the tile reads current and nothing needs the operator.
  recorded.data = overview({
    deployment: 'cloud',
    backupStatus: 'ok',
    lastBackupAt: new Date(Date.now() - 6 * 3_600_000).toISOString(),
  });
  await backToSituation();
  await expect(tile).toContainText(serverAdmin.situation.backupOk);
  await expect(queue).toHaveCount(0);
  await capture(page, info, 'situation-backup-current-compact-390-light.png');
  await areaNavigation(page).getByRole('link', { name: areas.system }).click();
  await refresh();
  await expect(service).toContainText(monitoring.backupStatus.ok);
  await service.scrollIntoViewIfNeeded();
  await capture(page, info, 'monitoring-backup-current-compact-390-light.png');
});

test('Monitoring layout in Compact and Expanded, Light and Dark', async ({
  page,
}, info) => {
  await install(page, { filled: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await openSignedIn(page, '/server-admin?section=monitoring');
  await expect(
    page.getByRole('slider', { name: monitoring.errorsTrend }),
  ).toBeVisible();
  // Within a day the storage reads as a number with its change, no chart.
  await expect(
    page.getByRole('slider', { name: monitoring.storageTrend }),
  ).toHaveCount(0);

  // The count is followed by which requests failed: route template, kind
  // and the id of the log line.
  await expect(
    page.getByRole('heading', { name: monitoring.latestErrors }),
  ).toBeVisible();
  const failed = page.getByRole('row').filter({
    hasText: 'POST /api/v1/spaces/{space_id}/memories/{memory_id}/attachments',
  });
  await expect(failed).toContainText('IntegrityError · 500');
  await expect(failed).toContainText('01a26eca-8fbf-7fa0-8ccb-b7fcd162610c');
  await expect(
    page.getByRole('row').filter({ hasText: monitoring.errorRouteUnknown }),
  ).toContainText('PUT');

  // The response-time bars carry their peak and read out one bucket.
  const response = page.getByRole('slider', {
    name: monitoring.responseTrend,
  });
  const responseChart = page
    .locator('.server-admin-chart')
    .filter({ has: response });
  await expect(responseChart.locator('.server-admin-chart-peak')).toHaveText(
    monitoring.chartPeak.replace(
      '{{value}}',
      monitoring.milliseconds.replace('{{value}}', '1.000'),
    ),
  );
  await expect(page.getByText(monitoring.speed.fast)).toBeVisible();
  await response.focus();
  await page.keyboard.press('Home');
  await expect(
    responseChart.locator('.server-admin-chart-axis strong'),
  ).toContainText(monitoring.milliseconds.replace('{{value}}', '100'));
  await capture(page, info, 'monitoring-compact-390-readout-light.png');
  await response.blur();
  await expect(
    responseChart.locator('.server-admin-chart-axis strong'),
  ).toHaveCount(0);

  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expectReflow(page);
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(page, theme);
      await capture(page, info, `monitoring-compact-${width}-${theme}.png`);
      await expectAccessible(page);
    }
    await setTheme(page, 'light');
  }

  // On a phone each failed request is a card: the request, then its facts.
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole('heading', { name: monitoring.latestErrors })
    .evaluate((heading) => heading.scrollIntoView({ block: 'start' }));
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await capture(
      page,
      info,
      `monitoring-latest-errors-compact-390-${theme}.png`,
    );
  }
  await setTheme(page, 'light');
  await page.evaluate(() => window.scrollTo(0, 0));

  await page.setViewportSize({ width: 1280, height: 820 });
  await expectReflow(page);
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await capture(page, info, `monitoring-expanded-1280-${theme}.png`);
    await expectAccessible(page);
  }
  await setTheme(page, 'light');

  // Beyond a day the storage history is drawn as well.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: monitoring.ranges['30d'] }).click();
  await expect(
    page.getByRole('slider', { name: monitoring.storageTrend }),
  ).toBeVisible();
  // A range without server errors says so in words and draws no error chart.
  await expect(page.getByText(monitoring.noErrors)).toBeVisible();
  await expect(
    page.getByRole('slider', { name: monitoring.errorsTrend }),
  ).toHaveCount(0);
  await expectReflow(page);
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await capture(page, info, `monitoring-compact-390-30-days-${theme}.png`);
    await expectAccessible(page);
  }
  await setTheme(page, 'light');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 844 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await expectReflow(page);
  await capture(page, info, 'monitoring-compact-360-large-text.png');
});
