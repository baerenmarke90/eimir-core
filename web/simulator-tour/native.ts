/**
 * Native feature check for the iOS simulator tour (CI only, never shipped).
 *
 * With `VITE_SIMULATOR_TOUR=native`, the tour drives two iOS-only features
 * through their real native code on the simulator:
 *
 * - Apple Calendar without a password (#55): the iOS calendar permission,
 *   the device's calendar list, and EventKit writing two Plans. The server
 *   side is answered here, so the check reads exactly what the device
 *   reported (`SYNCED` with an event reference per Plan).
 * - Apple Fotos (#56): Apple's photo picker (PHPickerViewController) returns
 *   the picked original into a new moment's draft.
 *
 * System UI (the permission alert, the picker) is tapped by
 * `ios/scripts/simulator-tour.sh` on the markers `ALLOW` and `PICK`. A failed
 * check writes `FAIL`, which fails the CI job.
 */

/** Answers for the server endpoints the two features call. */
export interface NativeStubs {
  answer(method: string, url: URL, request: Request): Promise<Response | null>;
  /** What the device reported for the calendar work, once it did. */
  calendarResults(): Record<string, unknown>[] | null;
  /** The upload the app started for the picked photo, once it did. */
  photoUpload(): Record<string, unknown> | null;
}

const CONNECTION_ID = '01a240f6-0000-7000-8000-00000000ca1e';
const PLAN_TIMED = '01a240f6-0000-7000-8000-0000000000a1';
const PLAN_ALL_DAY = '01a240f6-0000-7000-8000-0000000000a2';

function json(body: unknown, status = 200): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function today(offsetHours: number): Date {
  const date = new Date();
  date.setHours(offsetHours, 0, 0, 0);
  return date;
}

function isoDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function nativeStubs(): NativeStubs {
  let connected = false;
  let calendarName = '';
  let calendarRef = '';
  let targetSet = false;
  let results: Record<string, unknown>[] | null = null;
  let upload: Record<string, unknown> | null = null;

  const view = () => ({
    available: true,
    canSync: true,
    services: ['CALDAV', 'GOOGLE', 'DEVICE'],
    connections: connected
      ? [
          {
            id: CONNECTION_ID,
            service: 'DEVICE',
            label: 'iPhone',
            status: 'ACTIVE',
          },
        ]
      : [],
    target: targetSet
      ? {
          service: 'DEVICE',
          calendarName,
          calendarPrimary: false,
          sponsor: { id: 'tour', displayName: 'Lea' },
          sponsoredByMe: true,
          connectionId: CONNECTION_ID,
          status: 'ACTIVE',
          statusReason: null,
          lastSuccessAt: results ? new Date().toISOString() : null,
          syncedCount:
            results?.filter((item) => item.outcome === 'SYNCED').length ?? 0,
          pendingCount: results ? 0 : 2,
          failedCount: 0,
          keptCount: 0,
          conflicts: [],
        }
      : null,
    targetToken: targetSet ? 'target:1' : 'target:absent',
  });

  const work = () => {
    if (results) return { calendarRef, targetStatus: 'ACTIVE', operations: [] };
    const start = today(19);
    const end = today(21);
    const day = today(12);
    return {
      calendarRef,
      targetStatus: 'ACTIVE',
      operations: [
        {
          uid: `${PLAN_TIMED}@eimir`,
          planId: PLAN_TIMED,
          planVersion: 1,
          action: 'UPSERT',
          eventRef: null,
          expectedVersion: null,
          overwrite: false,
          event: {
            title: 'Dinner by the lake',
            notes: 'eimir. simulator check',
            location: null,
            url: null,
            allDay: false,
            start: start.toISOString(),
            end: end.toISOString(),
          },
        },
        {
          uid: `${PLAN_ALL_DAY}@eimir`,
          planId: PLAN_ALL_DAY,
          planVersion: 1,
          action: 'UPSERT',
          eventRef: null,
          expectedVersion: null,
          overwrite: false,
          event: {
            title: 'Hiking day',
            notes: null,
            location: null,
            url: null,
            allDay: true,
            startDate: isoDay(day),
            // Like the server: the day after the last day.
            endDate: isoDay(new Date(day.getTime() + 86_400_000)),
          },
        },
      ],
    };
  };

  async function answer(
    method: string,
    url: URL,
    request: Request,
  ): Promise<Response | null> {
    const path = url.pathname;
    if (method === 'GET' && path.endsWith('/photo-sources')) {
      return json({
        enabled: true,
        canImport: true,
        googleAvailable: true,
        googleAccountEmail: null,
        googleAccountToken: 'google:absent',
        immichConnected: false,
        immichConnectionToken: 'immich:absent',
        immichOrigin: null,
      });
    }
    if (method === 'POST' && /\/spaces\/[^/]+\/attachments$/.test(path)) {
      // Recorded, then refused like every write of the replay: the upload
      // fails, the picked photo stays in the draft.
      upload = (await request.clone().json()) as Record<string, unknown>;
      console.log(`tour: photo upload ${JSON.stringify(upload)}`);
      return null;
    }
    if (!path.includes('/calendar-sync')) return null;
    const body = method === 'GET' ? null : await request.clone().text();
    console.log(`tour: ${method} ${path} ${body ?? ''}`);
    if (method === 'GET' && path.endsWith('/calendar-sync'))
      return json(view());
    if (method === 'POST' && path.endsWith('/connections/device')) {
      connected = true;
      return json(
        {
          connection: view().connections[0],
          calendars: [],
        },
        201,
      );
    }
    if (method === 'PUT' && path.endsWith('/calendar-sync/target')) {
      const save = JSON.parse(body ?? '{}') as {
        calendarRef?: string;
        calendarName?: string;
      };
      calendarRef = save.calendarRef ?? '';
      calendarName = save.calendarName ?? '';
      targetSet = true;
      return json(view());
    }
    if (method === 'POST' && path.endsWith('/device/work')) return json(work());
    if (method === 'POST' && path.endsWith('/device/results')) {
      const report = JSON.parse(body ?? '{}') as {
        results?: Record<string, unknown>[];
      };
      results = report.results ?? [];
      console.log(`tour: device results ${JSON.stringify(results)}`);
      return new Response(null, { status: 204 });
    }
    if (method === 'POST' && path.endsWith('/calendar-sync/sync'))
      return json(view(), 202);
    return json(view());
  }

  return {
    answer,
    calendarResults: () => results,
    photoUpload: () => upload,
  };
}
