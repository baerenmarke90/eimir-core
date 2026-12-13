import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ServerAdminApi } from '../api/generated/apis/ServerAdminApi';
import type { ServerAdminMonitoring } from '../api/generated/models/ServerAdminMonitoring';
import { formatBytes } from '../client/formatBytes';
import { resolvedLocale, useTranslation } from '../i18n';
import { EimirIcon } from './EimirIcon';
import {
  type HistoryChartPoint,
  ServerAdminHistoryChart,
} from './ServerAdminHistoryChart';
import { UiState } from './UiState';

type MonitoringRange = '24h' | '30d' | '90d';
const RANGES: MonitoringRange[] = ['24h', '30d', '90d'];

/** A 95th percentile up to this many milliseconds reads as fast. */
const FAST_MS = 250;
/** Above this many milliseconds the page says slow. */
const SLOW_MS = 1000;

function speed(p95Ms: number): 'fast' | 'ok' | 'slow' {
  return p95Ms <= FAST_MS ? 'fast' : p95Ms <= SLOW_MS ? 'ok' : 'slow';
}

/** Stored bytes at the end of the range minus its start; null below two points. */
export function storageChange(
  points: ServerAdminMonitoring['points'],
): number | null {
  if (points.length < 2) return null;
  const bytes = (point: ServerAdminMonitoring['points'][number]) =>
    point.diskUsedBytes ?? point.storedBytes;
  return bytes(points[points.length - 1]) - bytes(points[0]);
}

/**
 * The response time most buckets of the range had: the median of their
 * 95th percentiles. One slow hour moves the chart's peak, not this verdict.
 */
export function typicalResponseTime(
  points: ServerAdminMonitoring['points'],
): number | null {
  const measured = points
    .map((point) => point.p95Ms)
    .filter((value): value is number => value !== null)
    .sort((left, right) => left - right);
  return measured.length ? measured[Math.floor(measured.length / 2)] : null;
}

/**
 * System › Monitoring (ServerAdmin redesign part 2, #2317): history of the
 * chosen range, the latest server errors (#101), storage, which services
 * still report, and the two alert switches: mails and app push (#2314 part 2b).
 */
export function ServerAdminMonitoringPanel({ api }: { api: ServerAdminApi }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [range, setRange] = useState<MonitoringRange>('24h');
  const query = useQuery({
    queryKey: ['server-admin', 'monitoring', range],
    queryFn: () =>
      api.getServerAdminMonitoringApiV1ServerAdminMonitoringGet({ range }),
    retry: false,
  });
  // The switch moves at once; a failed save puts it back and says so.
  const [alertsDraft, setAlertsDraft] = useState<boolean | null>(null);
  const alerts = useMutation({
    mutationFn: (enabled: boolean) =>
      api.updateMonitoringAlertsSettingApiV1ServerAdminSettingsMonitoringAlertsPut(
        { serverAdminSettingUpdate: { enabled } },
      ),
    onMutate: (enabled) => setAlertsDraft(enabled),
    onSuccess: (_settings, enabled) => {
      queryClient.setQueriesData<ServerAdminMonitoring>(
        { queryKey: ['server-admin', 'monitoring'] },
        (current) =>
          current ? { ...current, alertsEnabled: enabled } : current,
      );
      void queryClient.invalidateQueries({
        queryKey: ['server-admin', 'settings'],
      });
    },
    onSettled: () => setAlertsDraft(null),
  });
  const [pushDraft, setPushDraft] = useState<boolean | null>(null);
  const push = useMutation({
    mutationFn: (enabled: boolean) =>
      api.updateMonitoringPushSettingApiV1ServerAdminSettingsMonitoringPushPut({
        serverAdminSettingUpdate: { enabled },
      }),
    onMutate: (enabled) => setPushDraft(enabled),
    onSuccess: (_settings, enabled) => {
      queryClient.setQueriesData<ServerAdminMonitoring>(
        { queryKey: ['server-admin', 'monitoring'] },
        (current) => (current ? { ...current, pushEnabled: enabled } : current),
      );
      void queryClient.invalidateQueries({
        queryKey: ['server-admin', 'settings'],
      });
    },
    onSettled: () => setPushDraft(null),
  });
  const percent = new Intl.NumberFormat(resolvedLocale(), {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const number = new Intl.NumberFormat(resolvedLocale());
  const time = new Intl.DateTimeFormat(resolvedLocale(), {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  // With seconds: the time is what the matching log line is found by.
  const errorTime = new Intl.DateTimeFormat(resolvedLocale(), {
    dateStyle: 'short',
    timeStyle: 'medium',
  });

  const data = query.data;
  const points = data?.points ?? [];
  // A server from before this list existed sends none.
  const latestErrors = data?.latestServerErrors ?? [];
  const requests = points.reduce((sum, point) => sum + point.requests, 0);
  const errors = points.reduce((sum, point) => sum + point.serverErrors, 0);
  const p95 = typicalResponseTime(points);
  const stored = storageChange(points);
  const bucketTime = new Intl.DateTimeFormat(
    resolvedLocale(),
    range === '24h'
      ? { weekday: 'short', hour: '2-digit', minute: '2-digit' }
      : { day: 'numeric', month: 'short' },
  );
  const formatTime = (at: Date) => bucketTime.format(at);
  const peakLabel = (value: string) =>
    t('serverAdmin.monitoring.chartPeak', { value });
  const milliseconds = (value: number | null) =>
    value === null
      ? t('serverAdmin.monitoring.noValue')
      : t('serverAdmin.monitoring.milliseconds', {
          value: number.format(value),
        });
  const errorPoints: HistoryChartPoint[] = points.map((point) => ({
    at: point.at,
    value: point.requests ? point.serverErrors : null,
  }));
  const responsePoints: HistoryChartPoint[] = points.map((point) => ({
    at: point.at,
    value: point.p95Ms,
  }));
  const storagePoints: HistoryChartPoint[] = points.map((point) => ({
    at: point.at,
    value: point.diskUsedBytes ?? point.storedBytes,
  }));

  return (
    <section
      className="server-admin-panel server-admin-panel-wide server-admin-monitoring"
      aria-labelledby="server-monitoring-title"
    >
      <h2 id="server-monitoring-title">
        {t('serverAdmin.navigation.monitoring')}
      </h2>
      <fieldset className="server-admin-range">
        <legend className="sr-only">
          {t('serverAdmin.monitoring.rangeAria')}
        </legend>
        {RANGES.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={range === value}
            onClick={() => setRange(value)}
          >
            {t(`serverAdmin.monitoring.ranges.${value}`)}
          </button>
        ))}
      </fieldset>

      {query.isPending ? (
        <UiState
          kind="loading"
          title={t('serverAdmin.states.loadingTitle')}
          body={t('serverAdmin.states.loadingBody')}
        />
      ) : query.error || !data ? (
        <UiState
          kind="error"
          title={t('serverAdmin.states.errorTitle')}
          body={t('serverAdmin.states.errorBody')}
          action={
            <button type="button" onClick={() => void query.refetch()}>
              {t('common.refresh')}
            </button>
          }
        />
      ) : (
        <>
          {points.length === 0 ? (
            <p className="server-admin-muted">
              {t('serverAdmin.monitoring.emptyHistory')}
            </p>
          ) : (
            <div className="server-admin-monitoring-cards">
              <div className="server-admin-monitoring-card">
                <span className="server-admin-monitoring-label">
                  {t('serverAdmin.monitoring.errors')}
                </span>
                {requests === 0 ? (
                  <strong>{t('serverAdmin.monitoring.noRequests')}</strong>
                ) : errors === 0 ? (
                  <>
                    <strong className="server-admin-monitoring-verdict is-ok">
                      <EimirIcon name="check" />
                      {t('serverAdmin.monitoring.noErrors')}
                    </strong>
                    <span className="server-admin-muted">
                      {t('serverAdmin.monitoring.requestCount', {
                        count: requests,
                      })}
                    </span>
                  </>
                ) : (
                  <>
                    <strong>
                      {t('serverAdmin.monitoring.errorCount', {
                        count: errors,
                      })}
                    </strong>
                    <span className="server-admin-muted">
                      {t('serverAdmin.monitoring.errorDetail', {
                        count: requests,
                        share: percent.format(errors / requests),
                      })}
                    </span>
                    <ServerAdminHistoryChart
                      tone="danger"
                      label={t('serverAdmin.monitoring.errorsTrend')}
                      points={errorPoints}
                      peakLabel={peakLabel}
                      formatValue={(value) =>
                        value === null
                          ? t('serverAdmin.monitoring.noValue')
                          : number.format(value)
                      }
                      formatTime={formatTime}
                    />
                  </>
                )}
              </div>
              <div className="server-admin-monitoring-card">
                <span className="server-admin-monitoring-label">
                  {t('serverAdmin.monitoring.responseTime')}
                </span>
                <strong className="server-admin-monitoring-verdict">
                  {milliseconds(p95)}
                  {p95 === null ? null : (
                    <span
                      className={`server-admin-monitoring-speed is-${speed(p95)}`}
                    >
                      {t(`serverAdmin.monitoring.speed.${speed(p95)}`)}
                    </span>
                  )}
                </strong>
                <ServerAdminHistoryChart
                  label={t('serverAdmin.monitoring.responseTrend')}
                  points={responsePoints}
                  peakLabel={peakLabel}
                  formatValue={milliseconds}
                  formatTime={formatTime}
                />
              </div>
            </div>
          )}

          {latestErrors.length > 0 ? (
            <div className="server-admin-monitoring-latest-errors">
              <h3>{t('serverAdmin.monitoring.latestErrors')}</h3>
              <div className="server-admin-table-scroll">
                <table className="server-admin-table server-admin-table-cards">
                  <thead>
                    <tr>
                      <th scope="col">
                        {t('serverAdmin.monitoring.errorRequest')}
                      </th>
                      <th scope="col">
                        {t('serverAdmin.monitoring.errorTime')}
                      </th>
                      <th scope="col">
                        {t('serverAdmin.monitoring.errorKind')}
                      </th>
                      <th scope="col">
                        {t('serverAdmin.monitoring.errorRequestId')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {latestErrors.map((error, index) => (
                      <tr
                        key={`${error.occurredAt.toISOString()}-${error.requestId ?? index}`}
                      >
                        <td>
                          <strong className="server-admin-error-request">
                            {error.route
                              ? `${error.method} ${error.route}`
                              : `${error.method} · ${t('serverAdmin.monitoring.errorRouteUnknown')}`}
                          </strong>
                        </td>
                        <td data-label={t('serverAdmin.monitoring.errorTime')}>
                          {errorTime.format(error.occurredAt)}
                        </td>
                        <td data-label={t('serverAdmin.monitoring.errorKind')}>
                          {error.errorKind
                            ? `${error.errorKind} · ${error.status}`
                            : error.status}
                        </td>
                        <td
                          data-label={t(
                            'serverAdmin.monitoring.errorRequestId',
                          )}
                        >
                          <span className="server-admin-row-meta">
                            {error.requestId ??
                              t('serverAdmin.monitoring.noValue')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : errors > 0 ? (
            <div className="server-admin-monitoring-latest-errors">
              <h3>{t('serverAdmin.monitoring.latestErrors')}</h3>
              <p className="server-admin-muted">
                {t('serverAdmin.monitoring.latestErrorsNone')}
              </p>
            </div>
          ) : null}

          <div className="server-admin-monitoring-storage">
            <span className="server-admin-monitoring-label">
              {t('serverAdmin.monitoring.storage')}
            </span>
            <strong>
              {data.storage.totalBytes === null ||
              data.storage.totalBytes === undefined
                ? t('serverAdmin.monitoring.storageUsed', {
                    used: formatBytes(data.storage.usedBytes),
                  })
                : t('serverAdmin.monitoring.storageOf', {
                    used: formatBytes(data.storage.usedBytes),
                    total: formatBytes(data.storage.totalBytes),
                  })}
            </strong>
            {stored === null ? null : (
              <span className="server-admin-muted">
                {stored === 0
                  ? t('serverAdmin.monitoring.storageUnchanged', {
                      range: t(`serverAdmin.monitoring.ranges.${range}`),
                    })
                  : t('serverAdmin.monitoring.storageChange', {
                      delta: `${stored > 0 ? '+' : '−'}${formatBytes(Math.abs(stored))}`,
                      range: t(`serverAdmin.monitoring.ranges.${range}`),
                    })}
              </span>
            )}
            {/* Within a day the bars would all be the same height. */}
            {range === '24h' ? null : (
              <ServerAdminHistoryChart
                label={t('serverAdmin.monitoring.storageTrend')}
                points={storagePoints}
                peakLabel={peakLabel}
                formatValue={(value) =>
                  value === null
                    ? t('serverAdmin.monitoring.noValue')
                    : formatBytes(value)
                }
                formatTime={formatTime}
              />
            )}
            {data.storage.fullInDays !== null &&
            data.storage.fullInDays !== undefined ? (
              <span className="server-admin-muted">
                {t('serverAdmin.monitoring.fullIn', {
                  count: data.storage.fullInDays,
                })}
              </span>
            ) : null}
          </div>

          <div>
            <h3>{t('serverAdmin.monitoring.servicesTitle')}</h3>
            <ul className="server-admin-monitoring-services">
              {data.services.map((service) => (
                <li key={service.key} className={`is-${service.status}`}>
                  <span
                    className="server-admin-service-dot"
                    aria-hidden="true"
                  />
                  <span>
                    <strong>
                      {t(`serverAdmin.monitoring.services.${service.key}`)}
                    </strong>
                    <span>
                      {t(
                        service.key === 'backup'
                          ? `serverAdmin.monitoring.backupStatus.${service.status}`
                          : `serverAdmin.monitoring.status.${service.status}`,
                      )}
                      {service.lastSeenAt
                        ? ` · ${t('serverAdmin.monitoring.lastSeen', {
                            time: time.format(service.lastSeenAt),
                          })}`
                        : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="server-admin-monitoring-alerts">
            <span>
              <label htmlFor="server-monitoring-alerts">
                <strong>{t('serverAdmin.monitoring.alertsLabel')}</strong>
              </label>
            </span>
            <input
              id="server-monitoring-alerts"
              type="checkbox"
              checked={alertsDraft ?? data.alertsEnabled}
              disabled={alerts.isPending}
              onChange={(event) => alerts.mutate(event.target.checked)}
            />
          </div>
          {alerts.isError ? (
            <p className="server-admin-muted" role="alert">
              {t('serverAdmin.monitoring.alertsSaveFailed')}
            </p>
          ) : null}

          <div className="server-admin-monitoring-alerts">
            <span>
              <label htmlFor="server-monitoring-push">
                <strong>{t('serverAdmin.monitoring.pushLabel')}</strong>
              </label>
            </span>
            <input
              id="server-monitoring-push"
              type="checkbox"
              checked={pushDraft ?? data.pushEnabled}
              disabled={push.isPending}
              onChange={(event) => push.mutate(event.target.checked)}
            />
          </div>
          {push.isError ? (
            <p className="server-admin-muted" role="alert">
              {t('serverAdmin.monitoring.pushSaveFailed')}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
