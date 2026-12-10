import type { QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { DashboardView } from '../api/generated/models/DashboardView';
import { isAppTourOpen } from './appTour';
import { isAndroidApp, isIosApp } from './config';
import { dashboardQueryKey } from './dashboardQueries';
import { inGuidedStartPhase } from './guidedStart';

/*
 * Store rating prompt (#67, Product Owner 2026-12-10). The iOS and Android apps
 * ask for a store rating with the platform's own sheet (StoreKit
 * `AppStore.requestReview`, Google Play In-App Review) shortly after a
 * moment was saved. There is no pre-prompt, no star UI of our own, no
 * incentive and no sentiment gate (App Store Review Guideline 1.1.7 / 5.6.1,
 * Google Play policy). The operating system decides whether a sheet appears.
 *
 * The state is local to this device and never leaves it: the last distinct
 * local days the app was used and when the sheet was last requested.
 */

export const STORE_RATING_MIN_USE_DAYS = 3;
export const STORE_RATING_MIN_MEMORIES = 5;
export const STORE_RATING_COOLDOWN_MS = 120 * 24 * 60 * 60 * 1000;
/** Lets the save feedback and the route change finish first. */
export const STORE_RATING_DELAY_MS = 1500;

const STORAGE_KEY = 'eimir-store-rating-v1';

export interface StoreRatingState {
  /** Distinct local days (YYYY-MM-DD) the app was used, oldest first. */
  useDays: readonly string[];
  /** Epoch milliseconds of the last request on this device. */
  lastRequestedAt: number | null;
}

export interface StoreRatingSignals {
  /** The iOS or Android app; never the browser build. */
  nativeApp: boolean;
  /** The partner joined the space (two members). */
  partnerJoined: boolean;
  /** Memories in the space, from the cached Wir read. */
  memories: number;
  /** The app tour or the guided start is showing. */
  onboarding: boolean;
  state: StoreRatingState;
  now: number;
}

const EMPTY_STATE: StoreRatingState = { useDays: [], lastRequestedAt: null };

/** Whether the platform rating sheet may be requested now. */
export function storeRatingEligible(signals: StoreRatingSignals): boolean {
  const { state, now } = signals;
  if (!signals.nativeApp || !signals.partnerJoined || signals.onboarding)
    return false;
  if (signals.memories < STORE_RATING_MIN_MEMORIES) return false;
  if (new Set(state.useDays).size < STORE_RATING_MIN_USE_DAYS) return false;
  if (state.lastRequestedAt === null) return true;
  // A clock set backwards never shortens the cooldown.
  const elapsed = now - state.lastRequestedAt;
  return elapsed >= STORE_RATING_COOLDOWN_MS;
}

/** The local calendar day of `date`, as YYYY-MM-DD. */
export function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Adds a use day; only the most recent days the rule needs are kept. */
export function withUseDay(
  state: StoreRatingState,
  day: string,
): StoreRatingState {
  if (state.useDays.includes(day)) return state;
  const useDays = [...state.useDays, day]
    .sort()
    .slice(-STORE_RATING_MIN_USE_DAYS);
  return { ...state, useDays };
}

export function parseStoreRatingState(raw: string | null): StoreRatingState {
  if (!raw) return EMPTY_STATE;
  try {
    const value = JSON.parse(raw) as Partial<StoreRatingState> | null;
    const useDays = Array.isArray(value?.useDays)
      ? value.useDays.filter(
          (day): day is string =>
            typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day),
        )
      : [];
    const lastRequestedAt =
      typeof value?.lastRequestedAt === 'number' &&
      Number.isFinite(value.lastRequestedAt)
        ? value.lastRequestedAt
        : null;
    return { useDays, lastRequestedAt };
  } catch {
    return EMPTY_STATE;
  }
}

function loadState(): StoreRatingState {
  try {
    return parseStoreRatingState(localStorage.getItem(STORAGE_KEY));
  } catch {
    return EMPTY_STATE;
  }
}

function saveState(state: StoreRatingState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function isStoreApp(): boolean {
  return isIosApp() || isAndroidApp();
}

/** Records today as a use day of the native app. */
export function recordStoreRatingUseDay(now: Date = new Date()): void {
  if (!isStoreApp()) return;
  const state = loadState();
  const next = withUseDay(state, localDayKey(now));
  if (next !== state) saveState(next);
}

/** Counts the days the native app is opened or brought back to the front. */
export function useStoreRatingUseDays(): void {
  useEffect(() => {
    if (!isStoreApp()) return;
    recordStoreRatingUseDay();
    const onVisible = () => {
      if (document.visibilityState === 'visible') recordStoreRatingUseDay();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
}

/** The signals the cached Wir read provides; no request is made for them. */
export function dashboardRatingSignals(view: DashboardView | undefined): Pick<
  StoreRatingSignals,
  'partnerJoined' | 'memories'
> & {
  guidedStart: boolean;
} {
  if (!view) return { partnerJoined: false, memories: 0, guidedStart: true };
  return {
    partnerJoined: Boolean(view.space.partner),
    memories: view.sharedStorySummary.memories,
    guidedStart: inGuidedStartPhase(view, false),
  };
}

let pending: ReturnType<typeof setTimeout> | null = null;

/**
 * After a successful save: waits for the save feedback, then requests the
 * platform rating sheet when every condition holds. Failures stay silent;
 * the request is remembered first so a failing sheet is never retried soon.
 */
export function scheduleStoreRatingRequest(
  queryClient: QueryClient,
  spaceId: string,
): void {
  if (!isStoreApp() || pending !== null) return;
  pending = setTimeout(() => {
    pending = null;
    void requestStoreRatingIfEligible(queryClient, spaceId);
  }, STORE_RATING_DELAY_MS);
}

export async function requestStoreRatingIfEligible(
  queryClient: QueryClient,
  spaceId: string,
  now: number = Date.now(),
): Promise<boolean> {
  const signals = dashboardRatingSignals(
    queryClient.getQueryData<DashboardView>(dashboardQueryKey(spaceId)),
  );
  const state = loadState();
  const eligible = storeRatingEligible({
    nativeApp: isStoreApp(),
    partnerJoined: signals.partnerJoined,
    memories: signals.memories,
    onboarding: signals.guidedStart || isAppTourOpen(),
    state,
    now,
  });
  // Without storage the cooldown cannot hold, so nothing is requested.
  if (!eligible || !saveState({ ...state, lastRequestedAt: now })) return false;
  try {
    const { InAppReview } = await import('@capacitor-community/in-app-review');
    await InAppReview.requestReview();
  } catch {
    // The platform may refuse or be unavailable; the app continues unchanged.
  }
  return true;
}

export function resetStoreRatingForTests(): void {
  if (pending !== null) clearTimeout(pending);
  pending = null;
}
