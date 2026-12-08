import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { BillingApi } from '../api/generated/apis/BillingApi';
import type { StoreChannelView } from '../api/generated/models/StoreChannelView';
import type { StorePurchaseResultView } from '../api/generated/models/StorePurchaseResultView';
import { Configuration } from './apiConfiguration';
import { useApiRuntime } from './apiRuntimeContext';
import { isAndroidApp, isIosApp } from './config';
import {
  type AvailableBillingChannel,
  type BillingChannel,
  currentBillingChannel,
  type ProPlanId,
  type ProPlanOffer,
  type ProPurchaseOutcome,
} from './proBilling';
import { normalizeClientError } from './problemDetails';

/**
 * In-app purchases: Google Play Billing in the Android app (#1525) and the
 * App Store in the iOS app (billing strategy Slice 2).
 *
 * The store sheet is native (`@capgo/native-purchases`: Play Billing Library,
 * StoreKit 2); the paywall stays the shared React page. The flow never decides
 * Pro access:
 *
 * 1. the backend binds the sponsor and Space to an opaque purchase reference;
 * 2. the store takes the payment, receiving only that reference (Google's
 *    obfuscated account ID, Apple's `appAccountToken`);
 * 3. the backend verifies the purchase with the store and records the Space
 *    grant (Google: it also acknowledges; Apple: the app then finishes the
 *    StoreKit transaction);
 * 4. the paywall renews the session entitlement read once.
 */

export interface StoreProductOffer {
  /** Google Play base plan ID. */
  basePlanId: string;
  /** `null` for the base plan itself; set for an offer such as a trial. */
  offerId: string | null;
  offerToken?: string;
  amount: number;
  currency: string;
  trial?: ProPlanOffer['trial'];
}

/** The native store, reduced to what the paywall needs; tests replace it. */
export interface StorePurchasePort {
  supported: () => Promise<boolean>;
  products: (productId: string) => Promise<StoreProductOffer[]>;
  /** Resolves with the purchase token; rejects with the store's error. */
  purchase: (request: {
    productId: string;
    basePlanId: string;
    offerToken?: string;
    reference: string;
  }) => Promise<string | undefined>;
  /** Purchase tokens the signed-in store account owns for this product. */
  purchases: (productId: string) => Promise<string[]>;
  manage: () => Promise<void>;
}

export interface BillingBackendPort {
  channels: () => Promise<StoreChannelView[]>;
  start: (
    plan: ProPlanId,
  ) => Promise<{ purchaseReference: string; storePlanId: string }>;
  submit: (
    purchaseToken: string,
    restore: boolean,
  ) => Promise<StorePurchaseResultView>;
}

const PLAN_ORDER: readonly ProPlanId[] = ['yearly', 'monthly'];
const UNITS = ['day', 'week', 'month', 'year'] as const;

function storeErrorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof code === 'string' && code) return code;
    if (typeof message === 'string' && /pending/i.test(message))
      return 'PENDING';
    // StoreKit reports cancellation only as the message "User cancelled".
    if (typeof message === 'string' && /cancel/i.test(message))
      return 'USER_CANCELED';
  }
  return 'UNKNOWN';
}

function outcomeOf(result: StorePurchaseResultView): ProPurchaseOutcome {
  return result.outcome;
}

async function submitToken(
  backend: BillingBackendPort,
  token: string,
  restore: boolean,
): Promise<ProPurchaseOutcome> {
  try {
    return outcomeOf(await backend.submit(token, restore));
  } catch (error) {
    const problem = await normalizeClientError(error);
    // Google already has the payment; the backend reconciles it from Google's
    // notification, so the honest state is "still being confirmed".
    if (problem.kind === 'offline' || problem.kind === 'server')
      return 'pending';
    return 'failed';
  }
}

const RESTORE_PRIORITY: readonly ProPurchaseOutcome[] = [
  'restored',
  'confirmed',
  'pending',
  'expired',
  'failed',
];

async function restoreAll(
  backend: BillingBackendPort,
  owned: () => Promise<string[]>,
): Promise<ProPurchaseOutcome> {
  let tokens: string[];
  try {
    tokens = await owned();
  } catch {
    return 'network';
  }
  if (tokens.length === 0) return 'nothingToRestore';
  const results: ProPurchaseOutcome[] = [];
  for (const token of tokens)
    results.push(await submitToken(backend, token, true));
  return (
    RESTORE_PRIORITY.find((outcome) => results.includes(outcome)) ?? 'failed'
  );
}

/**
 * Builds the Google Play channel from the backend's offer and the store's
 * live prices. Anything incomplete yields `unavailable`, never a guessed price.
 */
export async function loadGooglePlayChannel(
  backend: BillingBackendPort,
  store: StorePurchasePort,
): Promise<BillingChannel> {
  const unavailable: BillingChannel = {
    kind: 'unavailable',
    platform: 'native',
  };
  let play: StoreChannelView | undefined;
  try {
    play = (await backend.channels()).find(
      (channel) => channel.store === 'GOOGLE_PLAY',
    );
  } catch {
    return { ...unavailable, reason: 'store' };
  }
  if (!play) return unavailable;
  const { productId } = play;

  let products: StoreProductOffer[];
  try {
    if (!(await store.supported())) return { ...unavailable, reason: 'store' };
    products = await store.products(productId);
  } catch {
    return { ...unavailable, reason: 'store' };
  }

  const offers: ProPlanOffer[] = [];
  const trialTokens = new Map<ProPlanId, string>();
  for (const id of PLAN_ORDER) {
    const basePlanId = play.plans.find((plan) => plan.plan === id)?.storePlanId;
    const base = products.find(
      (product) =>
        product.basePlanId === basePlanId && product.offerId === null,
    );
    if (!basePlanId || !base || !(base.amount > 0))
      return { ...unavailable, reason: 'store' };
    // Google lists only the offers this customer is eligible for.
    const trial = products.find(
      (product) =>
        product.basePlanId === basePlanId &&
        product.offerId !== null &&
        product.trial &&
        product.offerToken,
    );
    if (trial?.offerToken) trialTokens.set(id, trial.offerToken);
    offers.push({
      id,
      amount: base.amount,
      currency: base.currency,
      period: id === 'yearly' ? 'year' : 'month',
      source: 'provider',
      ...(trial?.trial ? { trial: trial.trial } : {}),
    });
  }

  const channel: AvailableBillingChannel = {
    kind: 'available',
    offers,
    purchase: async (plan) => {
      let started: { purchaseReference: string; storePlanId: string };
      try {
        started = await backend.start(plan);
      } catch (error) {
        const problem = await normalizeClientError(error);
        if (problem.code === 'BILLING_SPACE_ALREADY_PREMIUM')
          return 'partnerActive';
        if (problem.kind === 'offline' || problem.kind === 'server')
          return 'network';
        return 'failed';
      }
      let token: string | undefined;
      try {
        token = await store.purchase({
          productId,
          basePlanId: started.storePlanId,
          offerToken: trialTokens.get(plan),
          reference: started.purchaseReference,
        });
      } catch (error) {
        const code = storeErrorCode(error);
        if (code === 'USER_CANCELED') return 'cancelled';
        if (code === 'PENDING') return 'pending';
        if (code === 'ITEM_ALREADY_OWNED')
          return restoreAll(backend, () => store.purchases(productId));
        if (
          code === 'NETWORK_ERROR' ||
          code === 'SERVICE_DISCONNECTED' ||
          code === 'SERVICE_UNAVAILABLE'
        )
          return 'network';
        return 'failed';
      }
      if (!token) return 'failed';
      return submitToken(backend, token, false);
    },
    restore: () => restoreAll(backend, () => store.purchases(productId)),
    manage: store.manage,
  };
  return channel;
}

export interface AppStoreProductOffer {
  /** App Store product ID; each plan is its own product in one group. */
  productId: string;
  amount: number;
  currency: string;
  /** Set only when StoreKit says this customer is eligible for the trial. */
  trial?: ProPlanOffer['trial'];
}

/** StoreKit 2, reduced to what the paywall needs; tests replace it. */
export interface AppStorePurchasePort {
  supported: () => Promise<boolean>;
  products: (productIds: string[]) => Promise<AppStoreProductOffer[]>;
  /** Resolves with the StoreKit transaction ID; rejects with StoreKit's error. */
  purchase: (request: {
    productId: string;
    reference: string;
  }) => Promise<string | undefined>;
  /** Finishes the StoreKit transaction once the backend recorded it. */
  finish: (transactionId: string) => Promise<void>;
  /** Asks the App Store to sync this Apple ID's purchases (restore). */
  sync: () => Promise<void>;
  /** Transaction IDs of the Apple ID's current subscriptions of these products. */
  purchases: (productIds: string[]) => Promise<string[]>;
  manage: () => Promise<void>;
}

/** Outcomes after which the backend recorded the App Store transaction. */
const RECORDED: readonly ProPurchaseOutcome[] = [
  'confirmed',
  'restored',
  'expired',
];

/**
 * Builds the App Store channel from the backend's offer and StoreKit's live
 * prices. Anything incomplete yields `unavailable`, never a guessed price.
 */
export async function loadAppStoreChannel(
  backend: BillingBackendPort,
  store: AppStorePurchasePort,
): Promise<BillingChannel> {
  const unavailable: BillingChannel = {
    kind: 'unavailable',
    platform: 'native',
  };
  let apple: StoreChannelView | undefined;
  try {
    apple = (await backend.channels()).find(
      (channel) => channel.store === 'APP_STORE',
    );
  } catch {
    return { ...unavailable, reason: 'store' };
  }
  if (!apple) return unavailable;
  const productIds = apple.plans.map((plan) => plan.storePlanId);

  let products: AppStoreProductOffer[];
  try {
    if (!(await store.supported())) return { ...unavailable, reason: 'store' };
    products = await store.products(productIds);
  } catch {
    return { ...unavailable, reason: 'store' };
  }

  const offers: ProPlanOffer[] = [];
  for (const id of PLAN_ORDER) {
    const productId = apple.plans.find((plan) => plan.plan === id)?.storePlanId;
    const product = products.find((item) => item.productId === productId);
    if (!productId || !product || !(product.amount > 0))
      return { ...unavailable, reason: 'store' };
    offers.push({
      id,
      amount: product.amount,
      currency: product.currency,
      period: id === 'yearly' ? 'year' : 'month',
      source: 'provider',
      ...(product.trial ? { trial: product.trial } : {}),
    });
  }

  const owned = () => store.purchases(productIds);
  const channel: AvailableBillingChannel = {
    kind: 'available',
    offers,
    purchase: async (plan) => {
      let started: { purchaseReference: string; storePlanId: string };
      try {
        started = await backend.start(plan);
      } catch (error) {
        const problem = await normalizeClientError(error);
        if (problem.code === 'BILLING_SPACE_ALREADY_PREMIUM')
          return 'partnerActive';
        if (problem.kind === 'offline' || problem.kind === 'server')
          return 'network';
        return 'failed';
      }
      let transactionId: string | undefined;
      try {
        transactionId = await store.purchase({
          productId: started.storePlanId,
          reference: started.purchaseReference,
        });
      } catch (error) {
        const code = storeErrorCode(error);
        if (code === 'USER_CANCELED') return 'cancelled';
        if (code === 'PENDING') return 'pending';
        return 'failed';
      }
      if (!transactionId) return 'failed';
      const outcome = await submitToken(backend, transactionId, false);
      // Apple keeps redelivering an unfinished transaction; finish it once the
      // backend has it. Unreachable backend: Apple's notification still
      // reaches the server, and StoreKit finishes it on the next app start.
      if (RECORDED.includes(outcome))
        await store.finish(transactionId).catch(() => undefined);
      return outcome;
    },
    restore: async () => {
      try {
        await store.sync();
      } catch (error) {
        if (storeErrorCode(error) === 'USER_CANCELED') return 'cancelled';
        // A failed sync still leaves the purchases StoreKit already knows.
      }
      return restoreAll(backend, owned);
    },
    manage: store.manage,
  };
  return channel;
}

function trialFrom(value: unknown): ProPlanOffer['trial'] {
  if (!value || typeof value !== 'object') return undefined;
  const discount = value as {
    price?: unknown;
    numberOfPeriods?: unknown;
    subscriptionPeriod?: { numberOfUnits?: unknown; unit?: unknown };
  };
  const units = discount.subscriptionPeriod?.numberOfUnits;
  const unit = discount.subscriptionPeriod?.unit;
  const periods =
    typeof discount.numberOfPeriods === 'number' && discount.numberOfPeriods > 0
      ? discount.numberOfPeriods
      : 1;
  if (
    discount.price !== 0 ||
    typeof units !== 'number' ||
    units <= 0 ||
    typeof unit !== 'number' ||
    !UNITS[unit]
  )
    return undefined;
  return { unit: UNITS[unit], count: units * periods };
}

/** `@capgo/native-purchases`, loaded only inside the Android app. */
export async function nativeStore(): Promise<StorePurchasePort> {
  const { NativePurchases, PURCHASE_TYPE } = await import(
    '@capgo/native-purchases'
  );
  return {
    supported: async () =>
      (await NativePurchases.isBillingSupported()).isBillingSupported,
    products: async (productId) =>
      (
        await NativePurchases.getProducts({
          productIdentifiers: [productId],
          productType: PURCHASE_TYPE.SUBS,
        })
      ).products.map((product) => ({
        basePlanId: product.identifier,
        offerId: product.offerId ?? null,
        offerToken: product.offerToken,
        amount: product.price,
        currency: product.currencyCode,
        trial: product.offerId
          ? trialFrom(product.introductoryPrice)
          : undefined,
      })),
    purchase: async ({ productId, basePlanId, offerToken, reference }) =>
      (
        await NativePurchases.purchaseProduct({
          productIdentifier: productId,
          planIdentifier: basePlanId,
          offerToken,
          productType: PURCHASE_TYPE.SUBS,
          // Sent to Google as the obfuscated account ID: random, no PII.
          appAccountToken: reference,
          // The backend acknowledges after verifying the purchase.
          autoAcknowledgePurchases: false,
        })
      ).purchaseToken,
    purchases: async (productId) =>
      (
        await NativePurchases.getPurchases({ productType: PURCHASE_TYPE.SUBS })
      ).purchases
        .filter((purchase) => purchase.productIdentifier === productId)
        .map((purchase) => purchase.purchaseToken)
        .filter((token): token is string => Boolean(token)),
    manage: () => NativePurchases.manageSubscriptions(),
  };
}

/** StoreKit 2 through `@capgo/native-purchases`, loaded only in the iOS app. */
export async function nativeAppStore(): Promise<AppStorePurchasePort> {
  const { NativePurchases, PURCHASE_TYPE, INTRO_ELIGIBILITY_STATUS } =
    await import('@capgo/native-purchases');
  return {
    supported: async () =>
      (await NativePurchases.isBillingSupported()).isBillingSupported,
    products: async (productIds) =>
      (
        await NativePurchases.getProducts({
          productIdentifiers: productIds,
          productType: PURCHASE_TYPE.SUBS,
        })
      ).products.map((product) => ({
        productId: product.identifier,
        amount: product.price,
        currency: product.currencyCode,
        // StoreKit lists the introductory offer for everyone; only eligible
        // customers (no earlier subscription in the group) get it.
        trial:
          product.introEligibility ===
          INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE
            ? trialFrom(product.introductoryPrice)
            : undefined,
      })),
    purchase: async ({ productId, reference }) =>
      (
        await NativePurchases.purchaseProduct({
          productIdentifier: productId,
          productType: PURCHASE_TYPE.SUBS,
          // Sent to Apple as the appAccountToken: a random UUID, no PII.
          appAccountToken: reference,
          // The app finishes the transaction after the backend recorded it.
          autoAcknowledgePurchases: false,
        })
      ).transactionId,
    finish: (transactionId) =>
      NativePurchases.finishTransaction({ transactionId }),
    sync: () => NativePurchases.restorePurchases(),
    purchases: async (productIds) =>
      (
        await NativePurchases.getPurchases({
          productType: PURCHASE_TYPE.SUBS,
          onlyCurrentEntitlements: true,
        })
      ).purchases
        .filter((purchase) => productIds.includes(purchase.productIdentifier))
        .map((purchase) => purchase.transactionId)
        .filter((id): id is string => Boolean(id)),
    manage: () => NativePurchases.manageSubscriptions(),
  };
}

export function billingBackend(
  api: BillingApi,
  spaceId: string,
  store: 'GOOGLE_PLAY' | 'APP_STORE' = 'GOOGLE_PLAY',
): BillingBackendPort {
  return {
    channels: async () =>
      (
        await api.getBillingChannelsApiV1SpacesSpaceIdBillingChannelsGet({
          spaceId,
        })
      ).channels,
    start: (plan) =>
      api.startStorePurchaseApiV1SpacesSpaceIdBillingPurchasesPost({
        spaceId,
        storePurchaseStartRequest: { store, plan },
      }),
    submit: (purchaseToken, restore) =>
      store === 'APP_STORE'
        ? api.submitAppStorePurchaseApiV1SpacesSpaceIdBillingAppStorePurchasesPost(
            {
              spaceId,
              storePurchaseSubmitRequest: { purchaseToken, restore },
            },
          )
        : api.submitGooglePlayPurchaseApiV1SpacesSpaceIdBillingGooglePlayPurchasesPost(
            {
              spaceId,
              storePurchaseSubmitRequest: { purchaseToken, restore },
            },
          ),
  };
}

/**
 * The paywall's channel: an injected test channel, or the runtime platform's.
 * The Android or iOS channel is loaded once per session scope and kept;
 * opening the paywall again reuses it.
 */
export function useBillingChannel(injected?: BillingChannel): {
  channel: BillingChannel;
  retry: () => void;
} {
  const runtime = useApiRuntime();
  const instance = runtime?.apiBaseUrl ?? '';
  const accountId = runtime?.accountId ?? '';
  const spaceId = runtime?.spaceId ?? '';
  const accessToken = runtime?.accessToken ?? '';
  const initial = useMemo(
    () => injected ?? currentBillingChannel(),
    [injected],
  );
  const enabled =
    !injected &&
    initial.kind === 'loading' &&
    (isAndroidApp() || isIosApp()) &&
    Boolean(instance && accountId && spaceId && accessToken);
  const query = useQuery({
    queryKey: ['billing-channel', accountId, spaceId] as const,
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async () => {
      const api = new BillingApi(
        new Configuration({
          basePath: instance,
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      return isIosApp()
        ? loadAppStoreChannel(
            billingBackend(api, spaceId, 'APP_STORE'),
            await nativeAppStore(),
          )
        : loadGooglePlayChannel(
            billingBackend(api, spaceId, 'GOOGLE_PLAY'),
            await nativeStore(),
          );
    },
  });
  if (injected) return { channel: injected, retry: () => undefined };
  if (!enabled) {
    return {
      channel:
        initial.kind === 'loading'
          ? { kind: 'unavailable', platform: 'native' }
          : initial,
      retry: () => undefined,
    };
  }
  return {
    channel:
      query.data ??
      (query.isError
        ? { kind: 'unavailable', platform: 'native', reason: 'store' }
        : { kind: 'loading' }),
    retry: () => void query.refetch(),
  };
}
