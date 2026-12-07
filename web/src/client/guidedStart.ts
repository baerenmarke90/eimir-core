import type { DashboardItem } from '../api/generated/models/DashboardItem';
import type { DashboardView } from '../api/generated/models/DashboardView';

/*
 * The guided start on Wir ("Euer Start"): five short steps. The first is the
 * viewer's own profile; the other four a new couple takes together, from what
 * both partners already read on Wir (the Dashboard). Every state comes from
 * server data, so nothing is remembered per device.
 */

export const GUIDED_START_STEPS = [
  'profile',
  'invite',
  'date',
  'moment',
  'wish',
] as const;
export type GuidedStartStep = (typeof GUIDED_START_STEPS)[number];
export type GuidedStartProgress = Readonly<Record<GuidedStartStep, boolean>>;

/**
 * The name the server gives an Account that never chose one
 * (``FALLBACK_DISPLAY_NAME`` in ``eimir/identity/service.py``).
 */
export const UNNAMED_ACCOUNT_NAME = 'Partner';

/** The own profile's step: a chosen name, a photo and a birthday. */
export function isOwnProfileComplete(
  profile:
    | {
        displayName: string;
        birthday?: Date | null;
        profileAttachmentId?: string | null;
      }
    | null
    | undefined,
): boolean {
  return Boolean(
    profile &&
      profile.displayName !== UNNAMED_ACCOUNT_NAME &&
      profile.birthday &&
      profile.profileAttachmentId,
  );
}

/** The kinds the moment composer creates; any of them is a first moment. */
const MOMENT_TYPES: ReadonlySet<string> = new Set([
  'MEMORY',
  'HEART_MOMENT',
  'MILESTONE',
]);

const isMoment = (item: DashboardItem) => MOMENT_TYPES.has(item.type);
const isWish = (item: DashboardItem) => item.type === 'WISH';
/** The relationship start's yearly return; its only source is the start date. */
const isAnniversary = (item: DashboardItem) => item.type === 'ANNIVERSARY';

type DashboardRead = Pick<
  DashboardView,
  'space' | 'relationshipDuration' | 'upcoming' | 'recentShared'
> &
  Partial<Pick<DashboardView, 'anticipation'>>;

/** Which steps are done, from the shared Wir read. */
export function guidedStartProgress(
  view: DashboardRead,
  ownProfileComplete = false,
): GuidedStartProgress {
  return {
    profile: ownProfileComplete,
    invite: Boolean(view.space.partner),
    // The counter needs the date shown; the agenda carries the date even when
    // the couple keeps the counter hidden.
    date:
      Boolean(view.relationshipDuration) || view.upcoming.some(isAnniversary),
    moment: view.recentShared.some(isMoment),
    wish: view.recentShared.some(isWish),
  };
}

/**
 * Whether the Space is still at its start: it holds nothing but what the
 * start's own steps create (the start date's anniversary, at most one moment
 * and at most one wish). The steps themselves therefore never end the start;
 * anything else the couple shares does, as the empty Wir always did.
 *
 * `pinnedContent`: pinned lists or notes the viewer keeps on Wir.
 */
export function inGuidedStartPhase(
  view: DashboardRead,
  pinnedContent: boolean,
): boolean {
  if (pinnedContent || view.anticipation) return false;
  if (!view.upcoming.every(isAnniversary)) return false;
  const moments = view.recentShared.filter(isMoment).length;
  const wishes = view.recentShared.filter(isWish).length;
  return (
    moments <= 1 && wishes <= 1 && moments + wishes === view.recentShared.length
  );
}

export function guidedStartDoneCount(progress: GuidedStartProgress): number {
  return GUIDED_START_STEPS.filter((step) => progress[step]).length;
}

/** The first open step in the suggested order, or null when all are done. */
export function guidedStartNext(
  progress: GuidedStartProgress,
): GuidedStartStep | null {
  return GUIDED_START_STEPS.find((step) => !progress[step]) ?? null;
}

export function sameGuidedStartProgress(
  a: GuidedStartProgress,
  b: GuidedStartProgress,
): boolean {
  return GUIDED_START_STEPS.every((step) => a[step] === b[step]);
}

/** Whether `later` only adds done steps to `earlier` (a step is never undone in a shown transition). */
export function guidedStartAdvances(
  earlier: GuidedStartProgress,
  later: GuidedStartProgress,
): boolean {
  return GUIDED_START_STEPS.every((step) => !earlier[step] || later[step]);
}

/** The steps that are done in `to` but were open in `from`. */
export function guidedStartNewlyDone(
  from: GuidedStartProgress,
  to: GuidedStartProgress,
): GuidedStartStep[] {
  return GUIDED_START_STEPS.filter((step) => to[step] && !from[step]);
}
