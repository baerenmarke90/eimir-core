import { App } from '@capacitor/app';
import { registerPlugin } from '@capacitor/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { CalendarSyncApi } from '../api/generated/apis/CalendarSyncApi';
import type { CalendarConnectionView } from '../api/generated/models/CalendarConnectionView';
import type { CalendarOption } from '../api/generated/models/CalendarOption';
import type { DeviceCalendarOperation } from '../api/generated/models/DeviceCalendarOperation';
import type { DeviceCalendarResult } from '../api/generated/models/DeviceCalendarResult';
import { calendarSyncApi } from './calendarSync';
import { isIosApp } from './config';

/**
 * Apple Calendar on the iPhone or iPad without a password (#55, eimir. Pro).
 *
 * The iOS app writes the Space's Plans into a calendar on the device through
 * EventKit (`ios/App/App/IosCalendar.swift`). The server decides what to write
 * and records the outcome; the device only fetches its work when the app opens
 * or a write in the app succeeded, and reports back. A random key, kept only on this install, binds the work to
 * it.
 */
type Access = 'full' | 'writeOnly' | 'denied' | 'restricted' | 'notDetermined';

interface DeviceCalendar {
  id: string;
  title: string;
  source: string;
  color: string;
  writable: boolean;
  isDefault: boolean;
}

interface WireOperation {
  planId: string;
  planVersion: number;
  action: string;
  eventRef: string | null;
  expectedVersion: string | null;
  overwrite: boolean;
  event: Record<string, unknown> | null;
}

interface WireResult {
  planId: string;
  planVersion: number;
  action: 'UPSERT' | 'DELETE';
  outcome: DeviceCalendarResult['outcome'];
  eventRef?: string;
  version?: string;
}

interface CalendarDevicePlugin {
  status(): Promise<{ access: Access; device: string }>;
  requestAccess(): Promise<{ access: Access }>;
  calendars(): Promise<{ calendars: DeviceCalendar[] }>;
  apply(options: {
    calendarId: string;
    operations: WireOperation[];
  }): Promise<{ results: WireResult[] }>;
}

const calendarDevice = registerPlugin<CalendarDevicePlugin>('CalendarDevice');

const KEY_STORAGE = 'eimir.calendarDevice.key';
const SPACES_STORAGE = 'eimir.calendarDevice.spaces';
const UNCONFIRMED_STORAGE = 'eimir.calendarDevice.unconfirmed';
const MAX_ROUNDS = 5;
/** One action can send several writes; the calendar follows once they settled. */
const WRITE_SETTLE_MS = 1_500;

/** The person did not allow full calendar access in iOS. */
export class DeviceCalendarAccessError extends Error {
  constructor(readonly access: Access) {
    super(`Calendar access is ${access}.`);
    this.name = 'DeviceCalendarAccessError';
  }
}

/** Only the iOS app reaches the device calendars. */
export function deviceCalendarSupported(): boolean {
  return isIosApp();
}

function readJson<T>(name: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(name);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(name: string, value: unknown): void {
  window.localStorage.setItem(name, JSON.stringify(value));
}

/** This install's key: 32 random bytes, base64url, created once. */
export function deviceKey(): string {
  const stored = window.localStorage.getItem(KEY_STORAGE);
  if (stored && stored.length >= 43) return stored;
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const key = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  window.localStorage.setItem(KEY_STORAGE, key);
  return key;
}

function rememberSpace(spaceId: string, active: boolean): void {
  const spaces = new Set(readJson<string[]>(SPACES_STORAGE, []));
  if (active) spaces.add(spaceId);
  else spaces.delete(spaceId);
  writeJson(SPACES_STORAGE, [...spaces]);
}

/** Whether this install writes the calendar of the Space. */
export function writesDeviceCalendar(spaceId: string): boolean {
  return readJson<string[]>(SPACES_STORAGE, []).includes(spaceId);
}

async function grantedAccess(): Promise<void> {
  let { access } = await calendarDevice.status();
  if (access === 'notDetermined')
    access = (await calendarDevice.requestAccess()).access;
  if (access !== 'full') throw new DeviceCalendarAccessError(access);
}

/** Ask iOS for access, register this install, and list its calendars. */
export async function connectDeviceCalendar(
  api: CalendarSyncApi,
  spaceId: string,
): Promise<{
  connection: CalendarConnectionView;
  calendars: CalendarOption[];
}> {
  await grantedAccess();
  const [{ calendars }, { device }] = await Promise.all([
    calendarDevice.calendars(),
    calendarDevice.status(),
  ]);
  const created = await api.connectDeviceCalendar({
    spaceId,
    deviceCalendarConnectionCreate: {
      deviceKey: deviceKey(),
      label: device || 'iPhone',
      consent: true,
    },
  });
  return {
    connection: created.connection,
    calendars: calendars.map((calendar) => ({
      ref: calendar.id,
      name:
        calendar.source && calendar.source !== calendar.title
          ? `${calendar.title} · ${calendar.source}`
          : calendar.title,
      writable: calendar.writable,
      primary: false,
    })),
  };
}

/** Called after the target was saved for this install. */
export function deviceCalendarChosen(spaceId: string): void {
  rememberSpace(spaceId, true);
}

function wireOperation(
  operation: DeviceCalendarOperation,
  unconfirmed: Record<string, WireResult>,
): WireOperation {
  const event = operation.event
    ? {
        title: operation.event.title,
        notes: operation.event.notes ?? null,
        location: operation.event.location ?? null,
        url: operation.event.url ?? null,
        allDay: operation.event.allDay,
        startDate: operation.event.startDate
          ? operation.event.startDate.toISOString().slice(0, 10)
          : null,
        endDate: operation.event.endDate
          ? operation.event.endDate.toISOString().slice(0, 10)
          : null,
        start: operation.event.start?.toISOString() ?? null,
        end: operation.event.end?.toISOString() ?? null,
      }
    : null;
  // A write the server never confirmed: update it instead of creating twice.
  const earlier = operation.eventRef ? undefined : unconfirmed[operation.uid];
  return {
    planId: operation.planId,
    planVersion: operation.planVersion,
    action: operation.action,
    eventRef: operation.eventRef ?? earlier?.eventRef ?? null,
    expectedVersion: operation.expectedVersion ?? earlier?.version ?? null,
    overwrite: operation.overwrite ?? false,
    event,
  };
}

let running: Promise<void> | null = null;

/** Fetch the work for this install, write it, and report the outcome. */
export function runDeviceCalendarSync(
  api: CalendarSyncApi,
  spaceId: string,
): Promise<void> {
  running ??= (async () => {
    try {
      await syncRounds(api, spaceId);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function syncRounds(api: CalendarSyncApi, spaceId: string) {
  const key = deviceKey();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    let work: Awaited<ReturnType<CalendarSyncApi['getDeviceCalendarWork']>>;
    try {
      work = await api.getDeviceCalendarWork({
        spaceId,
        deviceCalendarWorkRequest: { deviceKey: key },
      });
    } catch (failure) {
      // Another device or calendar took over: this install stops writing.
      if ((failure as { response?: Response }).response?.status === 404)
        rememberSpace(spaceId, false);
      throw failure;
    }
    if (work.operations.length === 0) return;
    if (work.targetStatus !== 'ACTIVE') return;
    const unconfirmed = readJson<Record<string, WireResult>>(
      UNCONFIRMED_STORAGE,
      {},
    );
    const operations = work.operations.map((operation) =>
      wireOperation(operation, unconfirmed),
    );
    await grantedAccess();
    const { results } = await calendarDevice.apply({
      calendarId: work.calendarRef,
      operations,
    });
    const byPlan = new Map(work.operations.map((item) => [item.planId, item]));
    for (const result of results) {
      const uid = byPlan.get(result.planId)?.uid;
      if (uid && result.outcome === 'SYNCED') unconfirmed[uid] = result;
    }
    writeJson(UNCONFIRMED_STORAGE, unconfirmed);
    await api.reportDeviceCalendarResults({
      spaceId,
      deviceCalendarResults: {
        deviceKey: key,
        results: results.map((result) => ({
          planId: result.planId,
          planVersion: result.planVersion,
          action: result.action,
          outcome: result.outcome,
          eventRef: result.eventRef ?? null,
          version: result.version ?? null,
        })),
      },
    });
    for (const result of results) {
      const uid = byPlan.get(result.planId)?.uid;
      if (uid) delete unconfirmed[uid];
    }
    writeJson(UNCONFIRMED_STORAGE, unconfirmed);
    if (
      results.some((result) => result.outcome === 'CALENDAR_GONE') ||
      results.length < operations.length
    )
      return;
  }
}

/**
 * Run `sync` once, shortly after writes in the app succeeded, so a Plan the
 * person just added or changed is in the calendar when they look there. Any
 * write counts: the server decides whether it changed the calendar.
 */
export function syncAfterWrites(
  queryClient: QueryClient,
  sync: () => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = queryClient.getMutationCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(sync, WRITE_SETTLE_MS);
  });
  return () => {
    unsubscribe();
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** On app start, every return to the foreground and after a write, write what changed. */
export function useDeviceCalendarSync(
  apiBaseUrl: string,
  accessToken: string,
  spaceId: string,
): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!deviceCalendarSupported()) return;
    const api = calendarSyncApi(apiBaseUrl, accessToken);
    const sync = () => {
      if (writesDeviceCalendar(spaceId))
        void runDeviceCalendarSync(api, spaceId).catch(() => undefined);
    };
    sync();
    const listener = App.addListener('resume', sync);
    const stop = syncAfterWrites(queryClient, sync);
    return () => {
      stop();
      void listener.then((handle) => handle.remove());
    };
  }, [apiBaseUrl, accessToken, queryClient, spaceId]);
}
