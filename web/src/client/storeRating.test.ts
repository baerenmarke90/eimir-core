// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardView } from '../api/generated/models/DashboardView';
import { closeAppTour, openAppTour } from './appTour';
import { isAndroidApp, isIosApp } from './config';
import { dashboardQueryKey } from './dashboardQueries';
import {
  localDayKey,
  parseStoreRatingState,
  requestStoreRatingIfEligible,
  resetStoreRatingForTests,
  STORE_RATING_COOLDOWN_MS,
  STORE_RATING_DELAY_MS,
  type StoreRatingSignals,
  scheduleStoreRatingRequest,
  storeRatingEligible,
  withUseDay,
} from './storeRating';

const requestReview = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('@capacitor-community/in-app-review', () => ({
  InAppReview: { requestReview },
}));
vi.mock('./config', () => ({
  isAndroidApp: vi.fn(() => false),
  isIosApp: vi.fn(() => true),
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 10, 12);
const STORAGE_KEY = 'eimir-store-rating-v1';

function signals(overrides: Partial<StoreRatingSignals> = {}) {
  return {
    nativeApp: true,
    partnerJoined: true,
    memories: 5,
    onboarding: false,
    state: {
      useDays: ['2026-12-01', '2026-12-05', '2026-12-10'],
      lastRequestedAt: null,
    },
    now: NOW,
    ...overrides,
  } satisfies StoreRatingSignals;
}

function memory(id: string) {
  return { id, type: 'MEMORY' };
}

function dashboard(
  overrides: { partner?: boolean; memories?: number } = {},
): DashboardView {
  const memories = overrides.memories ?? 6;
  return {
    space: {
      spaceId: 'space-1',
      partner:
        overrides.partner === false ? null : { id: 'p', displayName: 'Mia' },
    },
    sharedStorySummary: { memories, heartMoments: 0, milestones: 0 },
    relationshipDuration: null,
    upcoming: [],
    recentShared: Array.from({ length: Math.min(memories, 4) }, (_, i) =>
      memory(`m${i}`),
    ),
  } as unknown as DashboardView;
}

describe('storeRatingEligible', () => {
  it('allows the request when every condition holds', () => {
    expect(storeRatingEligible(signals())).toBe(true);
  });

  it('never asks in the browser build', () => {
    expect(storeRatingEligible(signals({ nativeApp: false }))).toBe(false);
  });

  it('waits for the partner to join', () => {
    expect(storeRatingEligible(signals({ partnerJoined: false }))).toBe(false);
  });

  it('needs at least five memories', () => {
    expect(storeRatingEligible(signals({ memories: 4 }))).toBe(false);
    expect(storeRatingEligible(signals({ memories: 5 }))).toBe(true);
  });

  it('needs three different days of use', () => {
    const twoDays = {
      useDays: ['2026-12-09', '2026-12-10', '2026-12-10'],
      lastRequestedAt: null,
    };
    expect(storeRatingEligible(signals({ state: twoDays }))).toBe(false);
  });

  it('stays quiet during onboarding', () => {
    expect(storeRatingEligible(signals({ onboarding: true }))).toBe(false);
  });

  it('keeps a 120-day cooldown per device', () => {
    const useDays = signals().state.useDays;
    const at = (lastRequestedAt: number) =>
      storeRatingEligible(signals({ state: { useDays, lastRequestedAt } }));
    expect(STORE_RATING_COOLDOWN_MS).toBe(120 * DAY);
    expect(at(NOW - 119 * DAY)).toBe(false);
    expect(at(NOW - 120 * DAY)).toBe(true);
    // A clock set backwards does not reopen the request.
    expect(at(NOW + DAY)).toBe(false);
  });
});

describe('use days', () => {
  it('uses the local calendar day', () => {
    expect(localDayKey(new Date(2026, 0, 3, 23, 59))).toBe('2026-01-03');
  });

  it('counts each day once and keeps only the recent days', () => {
    let state = parseStoreRatingState(null);
    for (const day of ['2026-12-01', '2026-12-01', '2026-12-02']) {
      state = withUseDay(state, day);
    }
    expect(state.useDays).toEqual(['2026-12-01', '2026-12-02']);
    state = withUseDay(withUseDay(state, '2026-12-04'), '2026-12-05');
    expect(state.useDays).toEqual(['2026-12-02', '2026-12-04', '2026-12-05']);
  });

  it('ignores damaged stored state', () => {
    expect(parseStoreRatingState('{')).toEqual({
      useDays: [],
      lastRequestedAt: null,
    });
    expect(
      parseStoreRatingState(
        JSON.stringify({
          useDays: ['x', '2026-12-01', 3],
          lastRequestedAt: 'y',
        }),
      ),
    ).toEqual({ useDays: ['2026-12-01'], lastRequestedAt: null });
  });
});

describe('requestStoreRatingIfEligible', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        useDays: ['2026-12-01', '2026-12-05', '2026-12-10'],
        lastRequestedAt: null,
      }),
    );
    requestReview.mockClear();
    vi.mocked(isIosApp).mockReturnValue(true);
    vi.mocked(isAndroidApp).mockReturnValue(false);
  });

  afterEach(() => {
    localStorage.clear();
    closeAppTour();
    resetStoreRatingForTests();
    vi.useRealTimers();
  });

  it('opens the platform sheet once and remembers it on the device', async () => {
    queryClient.setQueryData(dashboardQueryKey('space-1'), dashboard());
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW),
    ).resolves.toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}').lastRequestedAt,
    ).toBe(NOW);
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW + DAY),
    ).resolves.toBe(false);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });

  it('does nothing in the browser build', async () => {
    vi.mocked(isIosApp).mockReturnValue(false);
    queryClient.setQueryData(dashboardQueryKey('space-1'), dashboard());
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW),
    ).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('does nothing without a cached Wir read, a partner or enough memories', async () => {
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW),
    ).resolves.toBe(false);
    queryClient.setQueryData(
      dashboardQueryKey('space-1'),
      dashboard({ partner: false }),
    );
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW),
    ).resolves.toBe(false);
    queryClient.setQueryData(
      dashboardQueryKey('space-1'),
      dashboard({ memories: 4 }),
    );
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW),
    ).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('does nothing while the app tour is open', async () => {
    queryClient.setQueryData(dashboardQueryKey('space-1'), dashboard());
    openAppTour();
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW),
    ).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('stays silent when the platform refuses', async () => {
    requestReview.mockRejectedValueOnce(new Error('unavailable'));
    queryClient.setQueryData(dashboardQueryKey('space-1'), dashboard());
    await expect(
      requestStoreRatingIfEligible(queryClient, 'space-1', NOW),
    ).resolves.toBe(true);
  });

  it('waits for the save feedback before asking', async () => {
    vi.useFakeTimers();
    queryClient.setQueryData(dashboardQueryKey('space-1'), dashboard());
    scheduleStoreRatingRequest(queryClient, 'space-1');
    scheduleStoreRatingRequest(queryClient, 'space-1');
    await vi.advanceTimersByTimeAsync(STORE_RATING_DELAY_MS - 1);
    expect(requestReview).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(requestReview).toHaveBeenCalledTimes(1));
  });
});
