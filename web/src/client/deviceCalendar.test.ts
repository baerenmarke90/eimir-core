// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSyncApi } from '../api/generated/apis/CalendarSyncApi';
import type { DeviceCalendarWork } from '../api/generated/models/DeviceCalendarWork';
import german from '../i18n/locales/calendarSync';
import english from '../i18n/locales/en.json';

const native = vi.hoisted(() => ({
  status: vi.fn(),
  requestAccess: vi.fn(),
  calendars: vi.fn(),
  apply: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({ registerPlugin: () => native }));
vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn(async () => ({ remove: async () => {} })) },
}));
vi.mock('./config', () => ({ isIosApp: () => true }));

const {
  connectDeviceCalendar,
  DeviceCalendarAccessError,
  deviceCalendarChosen,
  runDeviceCalendarSync,
  syncAfterWrites,
  writesDeviceCalendar,
} = await import('./deviceCalendar');

const spaceId = '5d3a1b7e-8b6f-4c55-9d3e-2f0c9a7e1b11';
const planId = '9c1f0a4e-2b7d-4e6a-8f51-7d2c3b4a5e60';

function work(eventRef: string | null = null): DeviceCalendarWork {
  return {
    calendarRef: 'EK-CAL',
    targetStatus: 'ACTIVE',
    operations: [
      {
        planId,
        planVersion: 3,
        action: 'UPSERT',
        uid: `${planId}-target@sync.eimir`,
        eventRef,
        expectedVersion: null,
        overwrite: false,
        event: {
          title: 'Brunch',
          allDay: true,
          startDate: new Date('2031-06-20T00:00:00Z'),
          endDate: new Date('2031-06-23T00:00:00Z'),
        },
      },
    ],
  };
}

function fakeApi() {
  return {
    getDeviceCalendarWork: vi.fn(),
    reportDeviceCalendarResults: vi.fn(async () => undefined),
    connectDeviceCalendar: vi.fn(async () => ({
      connection: {
        id: 'c1',
        service: 'DEVICE',
        label: 'iPhone',
        status: 'ACTIVE',
      },
      calendars: [],
    })),
  };
}

const synced = {
  planId,
  planVersion: 3,
  action: 'UPSERT',
  outcome: 'SYNCED',
  eventRef: 'EK-1',
  version: '1.000',
};

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  native.status.mockResolvedValue({ access: 'full', device: 'iPhone' });
});

describe('device calendar (#55)', () => {
  it('asks iOS once and refuses without full access', async () => {
    const api = fakeApi();
    native.status.mockResolvedValue({
      access: 'notDetermined',
      device: 'iPhone',
    });
    native.requestAccess.mockResolvedValue({ access: 'writeOnly' });
    await expect(
      connectDeviceCalendar(api as unknown as CalendarSyncApi, spaceId),
    ).rejects.toBeInstanceOf(DeviceCalendarAccessError);
    expect(native.requestAccess).toHaveBeenCalledTimes(1);
    expect(api.connectDeviceCalendar).not.toHaveBeenCalled();
  });

  it('lists the device calendars with their account and binds one key', async () => {
    const api = fakeApi();
    native.calendars.mockResolvedValue({
      calendars: [
        {
          id: 'A',
          title: 'Zuhause',
          source: 'iCloud',
          color: '#FF0000',
          writable: true,
          isDefault: true,
        },
        {
          id: 'B',
          title: 'Feiertage',
          source: 'Feiertage',
          color: '',
          writable: false,
          isDefault: false,
        },
      ],
    });
    const created = await connectDeviceCalendar(
      api as unknown as CalendarSyncApi,
      spaceId,
    );
    expect(created.calendars).toEqual([
      { ref: 'A', name: 'Zuhause · iCloud', writable: true, primary: false },
      { ref: 'B', name: 'Feiertage', writable: false, primary: false },
    ]);
    const [request] = api.connectDeviceCalendar.mock.calls[0] as unknown as [
      { deviceCalendarConnectionCreate: { deviceKey: string; label: string } },
    ];
    expect(request.deviceCalendarConnectionCreate.deviceKey).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
    await connectDeviceCalendar(api as unknown as CalendarSyncApi, spaceId);
    const [again] = api.connectDeviceCalendar.mock.calls[1] as unknown as [
      { deviceCalendarConnectionCreate: { deviceKey: string } },
    ];
    expect(again.deviceCalendarConnectionCreate.deviceKey).toBe(
      request.deviceCalendarConnectionCreate.deviceKey,
    );
  });

  it('writes the work, reports it, and never creates a write twice', async () => {
    const api = fakeApi();
    api.getDeviceCalendarWork
      .mockResolvedValueOnce(work())
      .mockResolvedValueOnce(work())
      .mockResolvedValue({ ...work(), operations: [] });
    native.apply.mockResolvedValue({ results: [synced] });
    api.reportDeviceCalendarResults.mockRejectedValueOnce(new Error('offline'));

    await expect(
      runDeviceCalendarSync(api as unknown as CalendarSyncApi, spaceId),
    ).rejects.toThrow('offline');
    const first = native.apply.mock.calls[0][0];
    expect(first.calendarId).toBe('EK-CAL');
    expect(first.operations[0]).toMatchObject({
      eventRef: null,
      event: { allDay: true, startDate: '2031-06-20', endDate: '2031-06-23' },
    });

    // The report was lost: the next run updates the same event instead.
    await runDeviceCalendarSync(api as unknown as CalendarSyncApi, spaceId);
    expect(native.apply.mock.calls[1][0].operations[0]).toMatchObject({
      eventRef: 'EK-1',
      expectedVersion: '1.000',
    });
    expect(api.reportDeviceCalendarResults).toHaveBeenLastCalledWith({
      spaceId,
      deviceCalendarResults: expect.objectContaining({
        results: [
          expect.objectContaining({ outcome: 'SYNCED', eventRef: 'EK-1' }),
        ],
      }),
    });
  });

  it('stops writing for a Space whose calendar moved elsewhere', async () => {
    const api = fakeApi();
    deviceCalendarChosen(spaceId);
    expect(writesDeviceCalendar(spaceId)).toBe(true);
    api.getDeviceCalendarWork.mockRejectedValue({
      response: new Response(null, { status: 404 }),
    });
    await expect(
      runDeviceCalendarSync(api as unknown as CalendarSyncApi, spaceId),
    ).rejects.toBeDefined();
    expect(writesDeviceCalendar(spaceId)).toBe(false);
    expect(native.apply).not.toHaveBeenCalled();
  });
});

describe('device calendar follows a change made in the app (#55)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function write(client: QueryClient, mutationFn: () => Promise<unknown>) {
    return client
      .getMutationCache()
      .build(client, { mutationFn, retry: false })
      .execute(undefined);
  }

  it('writes once, shortly after the writes of one action succeeded', async () => {
    const client = new QueryClient();
    const sync = vi.fn();
    const stop = syncAfterWrites(client, sync);

    await write(client, async () => 'plan');
    await write(client, async () => 'place');
    expect(sync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sync).toHaveBeenCalledTimes(1);

    stop();
    await write(client, async () => 'later');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('stays quiet after a write that failed', async () => {
    const client = new QueryClient();
    const sync = vi.fn();
    const stop = syncAfterWrites(client, sync);
    await expect(
      write(client, async () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sync).not.toHaveBeenCalled();
    stop();
  });
});

describe('device calendar wording (#55)', () => {
  it('names no device model, because the app also runs on an iPad', () => {
    expect(JSON.stringify(german)).not.toMatch(/iPhone|iPad/);
    expect(JSON.stringify(english.calendarSync)).not.toMatch(/iPhone|iPad/);
  });
});
