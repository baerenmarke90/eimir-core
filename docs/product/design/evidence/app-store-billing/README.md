# App Store purchase on the shared Pro paywall: preflight and visual evidence

Billing strategy Slice 2: eimir. Pro can be bought in the iOS app through Apple's App Store,
exactly like Google Play in the Android app.

## Baseline review

- Baseline `main`: `076f0dec9`.
- Reviewed screen: the shared Pro paywall (`ProPaywallPage`, route `/more/pro` and the contextual
  entries) with its Google Play states ([#1525 evidence](../../references/1525-google-play-billing/evidence/README.md),
  [paywall specification](../../pro-paywall.md)). Hero, benefits, plan choice, "for both of you",
  feature catalogue, terms and the sticky purchase bar stay unchanged and in the same order.

## Decisions

- **Reference experience / template:** the existing paywall; no new pattern, component or token.
  The iOS app reuses the Android layout and states 1:1.
- **What differs on iOS:** only the store's name in four texts (`proPaywall.appStore.*`):
  manage action, loading status, unreachable title and the payment term. The runtime platform
  (`isIosApp()`), never the viewport, decides.
- **Trial:** the trial line appears only when StoreKit reports the customer eligible for the
  introductory offer (1 week monthly, 2 weeks yearly in App Store Connect).
- **States:** loading (reference prices as information, no purchase), offers (purchase and
  restore), store unreachable (calm note with retry), active Pro (continue and manage in the App
  Store), cancelled purchase (quiet), pending purchase (existing pending note). Browser and
  Self-Hosted keep the existing "not available here" note.
- **Motion:** unchanged; reduced motion unchanged.

## Captures

Captured 2026-12-08 from the production paywall component and stylesheet in the mocked Web E2E
harness (`installDateIdeaMocks`, Chromium, reduced motion, full page). The iOS channel was injected
through a temporary local stub that is **not** part of the repository; neither StoreKit nor Apple
was involved. On a full-page capture the sticky purchase bar and the navigation appear in the middle
of the image; on screen they stay at the bottom edge. The prices and trials are sample store values.

| File | State |
| --- | --- |
| `appstore-offers-390-light.png`, `appstore-offers-390-dark.png`, `appstore-offers-360-light.png`, `appstore-offers-430-light.png` | Free Space, live App Store offers with eligible trials, purchase and restore; payment term names the App Store |
| `appstore-offers-320-light-200pct.png` | 320 px with 200 % text; no horizontal scrolling |
| `appstore-offers-1280-light.png`, `appstore-offers-1280-dark.png` | Expanded (iPad), same single reading column |
| `appstore-loading-390-light.png` | Offers loading from the App Store: target prices as information, no purchase action |
| `appstore-unreachable-390-dark.png` | App Store unreachable: calm note with retry, no purchase action |

The active-Pro state with the App Store manage action (`proPaywall.appStore.manage`) is the existing active layout with the
store-specific label; it is covered by `ProPaywallPage.test.tsx` ("names the App Store instead of
Google Play in the iOS app").

## Not verified

No Apple Developer account exists yet: no StoreKit sheet on a device, no sandbox purchase, no
restore against a real Apple ID, no iPad device run. See
[the operations guide](../../../../operations/app-store-billing.md).
