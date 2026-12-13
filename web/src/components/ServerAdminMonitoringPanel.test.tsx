// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerAdminApi } from '../api/generated/apis/ServerAdminApi';
import type { ServerAdminMonitoring } from '../api/generated/models/ServerAdminMonitoring';
import serverAdmin from '../i18n/locales/serverAdmin';
import {
  ServerAdminMonitoringPanel,
  storageChange,
  typicalResponseTime,
} from './ServerAdminMonitoringPanel';

const monitoring = serverAdmin.monitoring;

function data(
  overrides: Partial<ServerAdminMonitoring> = {},
): ServerAdminMonitoring {
  return {
    range: '24h',
    points: [],
    latestServerErrors: [],
    storage: { usedBytes: 0, totalBytes: null, fullInDays: null },
    services: [
      {
        key: 'worker',
        status: 'silent',
        lastSeenAt: new Date('2026-11-26T09:00:00Z'),
      },
      { key: 'video_worker', status: 'no_heartbeat_signal', lastSeenAt: null },
      { key: 'email', status: 'ok', lastSeenAt: null },
      { key: 'push', status: 'problem', lastSeenAt: null },
      {
        key: 'backup',
        status: 'stale',
        lastSeenAt: new Date('2026-11-23T02:30:00Z'),
      },
    ],
    alertsEnabled: true,
    pushEnabled: true,
    ...overrides,
  } as ServerAdminMonitoring;
}

function point(at: string, extra: Record<string, unknown> = {}) {
  return {
    at: new Date(at),
    requests: 100,
    serverErrors: 1,
    p95Ms: 250,
    newAccounts: 1,
    activeSpaces: 2,
    storedBytes: 1_000,
    diskUsedBytes: 60,
    diskTotalBytes: 100,
    failedJobs: 0,
    failedEmails: 0,
    failedPushes: 0,
    ...extra,
  };
}

function renderPanel(get = vi.fn(), put = vi.fn(), putPush = vi.fn()) {
  const api = {
    getServerAdminMonitoringApiV1ServerAdminMonitoringGet: get,
    updateMonitoringAlertsSettingApiV1ServerAdminSettingsMonitoringAlertsPut:
      put,
    updateMonitoringPushSettingApiV1ServerAdminSettingsMonitoringPushPut:
      putPush,
  } as unknown as ServerAdminApi;
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ServerAdminMonitoringPanel api={api} />
    </QueryClientProvider>,
  );
  return { get, put };
}

describe('monitoring figures', () => {
  it('reads the storage change from the first and last point', () => {
    expect(storageChange([])).toBeNull();
    expect(storageChange([point('2026-11-26T08:00:00Z')])).toBeNull();
    expect(
      storageChange([
        point('2026-11-25T00:00:00Z', { diskUsedBytes: 40 }),
        point('2026-11-26T00:00:00Z', { diskUsedBytes: 65 }),
      ]),
    ).toBe(25);
    // Without a disk reading the stored media bytes stand in.
    expect(
      storageChange([
        point('2026-11-25T00:00:00Z', {
          diskUsedBytes: null,
          storedBytes: 900,
        }),
        point('2026-11-26T00:00:00Z', {
          diskUsedBytes: null,
          storedBytes: 700,
        }),
      ]),
    ).toBe(-200);
  });

  it('takes the median of the measured buckets as the typical response time', () => {
    expect(typicalResponseTime([])).toBeNull();
    expect(
      typicalResponseTime([point('2026-11-26T08:00:00Z', { p95Ms: null })]),
    ).toBeNull();
    expect(
      typicalResponseTime([
        point('2026-11-26T06:00:00Z', { p95Ms: 2500 }),
        point('2026-11-26T07:00:00Z', { p95Ms: 100 }),
        point('2026-11-26T08:00:00Z', { p95Ms: null }),
        point('2026-11-26T09:00:00Z', { p95Ms: 250 }),
      ]),
    ).toBe(250);
  });
});

describe('ServerAdminMonitoringPanel', () => {
  afterEach(() => cleanup());

  it('says the history is just starting when there are no points', async () => {
    renderPanel(vi.fn().mockResolvedValue(data()));
    expect(await screen.findByText(monitoring.emptyHistory)).toBeTruthy();
  });

  it('asks for the chosen range', async () => {
    const { get } = renderPanel(vi.fn().mockResolvedValue(data()));
    await screen.findByText(monitoring.emptyHistory);
    fireEvent.click(
      screen.getByRole('button', { name: monitoring.ranges['30d'] }),
    );
    await waitFor(() => expect(get).toHaveBeenLastCalledWith({ range: '30d' }));
  });

  it('shows a storage total only when the server knows it', async () => {
    renderPanel(
      vi.fn().mockResolvedValue(
        data({
          points: [
            point('2026-11-26T08:00:00Z'),
            point('2026-11-26T09:00:00Z'),
          ],
          storage: { usedBytes: 60, totalBytes: 100, fullInDays: 40 },
        }),
      ),
    );
    expect(
      await screen.findByText(
        monitoring.fullIn_other.replace('{{count, number}}', '40'),
      ),
    ).toBeTruthy();
  });

  it('says in words that there were no server errors, without a chart', async () => {
    renderPanel(
      vi.fn().mockResolvedValue(
        data({
          points: [
            point('2026-11-26T08:00:00Z', { serverErrors: 0 }),
            point('2026-11-26T09:00:00Z', { serverErrors: 0 }),
          ],
        }),
      ),
    );
    expect(await screen.findByText(monitoring.noErrors)).toBeTruthy();
    expect(
      screen.getByText(
        monitoring.requestCount_other.replace('{{count, number}}', '200'),
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('slider', { name: monitoring.errorsTrend }),
    ).toBeNull();
  });

  it('counts server errors and draws them per bucket', async () => {
    renderPanel(
      vi.fn().mockResolvedValue(
        data({
          points: [
            point('2026-11-26T08:00:00Z', { serverErrors: 0 }),
            point('2026-11-26T09:00:00Z', { serverErrors: 3 }),
          ],
        }),
      ),
    );
    expect(
      await screen.findByText(
        monitoring.errorCount_other.replace('{{count, number}}', '3'),
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('slider', { name: monitoring.errorsTrend }),
    ).toBeTruthy();
  });

  it('lists the latest server errors with route, kind and request id', async () => {
    renderPanel(
      vi.fn().mockResolvedValue(
        data({
          points: [point('2026-11-26T09:00:00Z', { serverErrors: 2 })],
          latestServerErrors: [
            {
              occurredAt: new Date('2026-11-26T09:41:07Z'),
              method: 'POST',
              route: '/api/v1/spaces/{space_id}/memories',
              status: 500,
              errorKind: 'IntegrityError',
              requestId: 'req-42',
            },
            {
              occurredAt: new Date('2026-11-26T09:12:30Z'),
              method: 'GET',
              route: null,
              status: 503,
              errorKind: null,
              requestId: null,
            },
          ],
        }),
      ),
    );

    expect(
      await screen.findByRole('heading', { name: monitoring.latestErrors }),
    ).toBeTruthy();
    const [, first, second] = screen.getAllByRole('row');
    expect(first.textContent).toContain(
      'POST /api/v1/spaces/{space_id}/memories',
    );
    expect(first.textContent).toContain('IntegrityError · 500');
    expect(first.textContent).toContain('req-42');
    expect(second.textContent).toContain(
      `GET · ${monitoring.errorRouteUnknown}`,
    );
    expect(second.textContent).toContain('503');
    expect(screen.queryByText(monitoring.latestErrorsNone)).toBeNull();
  });

  it('says so when errors were counted but none was recorded', async () => {
    renderPanel(
      vi
        .fn()
        .mockResolvedValue(
          data({
            points: [point('2026-11-26T09:00:00Z', { serverErrors: 4 })],
          }),
        ),
    );

    expect(await screen.findByText(monitoring.latestErrorsNone)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows no list of errors when the range had none', async () => {
    renderPanel(
      vi
        .fn()
        .mockResolvedValue(
          data({
            points: [point('2026-11-26T09:00:00Z', { serverErrors: 0 })],
          }),
        ),
    );

    expect(await screen.findByText(monitoring.noErrors)).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: monitoring.latestErrors }),
    ).toBeNull();
  });

  it('says so when the range had no requests', async () => {
    renderPanel(
      vi.fn().mockResolvedValue(
        data({
          points: [
            point('2026-11-26T08:00:00Z', {
              requests: 0,
              serverErrors: 0,
              p95Ms: null,
            }),
          ],
        }),
      ),
    );
    expect(await screen.findByText(monitoring.noRequests)).toBeTruthy();
    expect(
      screen.queryByRole('slider', { name: monitoring.responseTrend }),
    ).toBeNull();
  });

  it('gives the typical response time a verdict and the chart its peak', async () => {
    renderPanel(
      vi.fn().mockResolvedValue(
        data({
          points: [
            point('2026-11-26T07:00:00Z', { p95Ms: 100 }),
            point('2026-11-26T08:00:00Z', { p95Ms: 100 }),
            point('2026-11-26T09:00:00Z', { p95Ms: 500 }),
          ],
        }),
      ),
    );
    const verdict = (await screen.findByText(monitoring.speed.fast)).closest(
      'strong',
    );
    expect(verdict?.textContent).toContain(
      monitoring.milliseconds.replace('{{value}}', '100'),
    );
    expect(
      screen.getByText(
        monitoring.chartPeak.replace(
          '{{value}}',
          monitoring.milliseconds.replace('{{value}}', '500'),
        ),
      ),
    ).toBeTruthy();
  });

  it('draws the storage history only beyond a day', async () => {
    const points = [
      point('2026-11-25T00:00:00Z', { diskUsedBytes: 50 }),
      point('2026-11-26T00:00:00Z', { diskUsedBytes: 60 }),
    ];
    const get = vi.fn(({ range }: { range: string }) =>
      Promise.resolve(data({ range, points } as never)),
    );
    renderPanel(get);
    await screen.findByText(monitoring.speed.fast);
    expect(
      screen.queryByRole('slider', { name: monitoring.storageTrend }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: monitoring.ranges['30d'] }),
    );
    expect(
      await screen.findByRole('slider', { name: monitoring.storageTrend }),
    ).toBeTruthy();
  });

  it('names a silent worker as silent', async () => {
    renderPanel(vi.fn().mockResolvedValue(data()));
    const worker = (
      await screen.findByText(monitoring.services.worker)
    ).closest('li');
    expect(worker?.textContent).toContain(monitoring.status.silent);
  });

  it('moves the switch at once and back with a message when saving fails', async () => {
    const put = vi.fn().mockRejectedValue(new Error('offline'));
    renderPanel(vi.fn().mockResolvedValue(data()), put);
    const toggle = (await screen.findByRole('checkbox', {
      name: monitoring.alertsLabel,
    })) as HTMLInputElement;
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(await screen.findByText(monitoring.alertsSaveFailed)).toBeTruthy();
    expect(toggle.checked).toBe(true);
  });

  it('turns alert mails off through the settings route', async () => {
    const put = vi.fn().mockResolvedValue({});
    renderPanel(vi.fn().mockResolvedValue(data()), put);
    const toggle = await screen.findByRole('checkbox', {
      name: monitoring.alertsLabel,
    });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith({
        serverAdminSettingUpdate: { enabled: false },
      }),
    );
  });

  it('turns alert push off through its own route, leaving mails on', async () => {
    const put = vi.fn().mockResolvedValue({});
    const putPush = vi.fn().mockResolvedValue({});
    renderPanel(vi.fn().mockResolvedValue(data()), put, putPush);
    const mails = (await screen.findByRole('checkbox', {
      name: monitoring.alertsLabel,
    })) as HTMLInputElement;
    const push = (await screen.findByRole('checkbox', {
      name: monitoring.pushLabel,
    })) as HTMLInputElement;
    expect(push.checked).toBe(true);
    fireEvent.click(push);
    expect(push.checked).toBe(false);
    await waitFor(() =>
      expect(putPush).toHaveBeenCalledExactlyOnceWith({
        serverAdminSettingUpdate: { enabled: false },
      }),
    );
    expect(put).not.toHaveBeenCalled();
    expect(mails.checked).toBe(true);
  });

  it('puts the push switch back with a message when saving fails', async () => {
    const putPush = vi.fn().mockRejectedValue(new Error('offline'));
    renderPanel(vi.fn().mockResolvedValue(data()), vi.fn(), putPush);
    const push = (await screen.findByRole('checkbox', {
      name: monitoring.pushLabel,
    })) as HTMLInputElement;
    fireEvent.click(push);
    expect(await screen.findByText(monitoring.pushSaveFailed)).toBeTruthy();
    expect(push.checked).toBe(true);
  });
});
