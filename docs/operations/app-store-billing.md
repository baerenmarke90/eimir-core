# App Store purchases: owner setup and operations (billing Slice 2)

The iOS purchase sheet, backend verification and the App Store Server
Notifications handler are covered by tests with Apple-format signed data:
a throwaway test root signs transactions, renewal info and notifications,
and Apple's official verifier checks them unchanged. **Not tested yet:** a real
purchase in Apple's sandbox, a real notification from Apple, the real Apple
root certificate chain with online revocation checks, and the App Store
Server API answering with real credentials. These need the Apple Developer
account, which the Product Owner creates last (section 6).

Only the account holder can perform these steps. No password, two-factor
code, bank/tax detail or private key belongs in an issue, a pull request or a
chat.

## 1. Apple Developer account and agreements (owner)

1. Enroll in the Apple Developer Program with the eimir. publisher identity.
2. App Store Connect → Business: accept the **Paid Apps Agreement** and add
   bank and tax information. Without it, sandbox purchases cannot be tested.
3. Create the app record for bundle ID `de.eimir.app` (the iOS app's bundle
   identifier). Note the numeric **Apple ID** shown under App Information
   (General → App Information); the server needs it.

## 2. Subscriptions (owner)

Mirror the Google Play catalog ([Google Play setup](google-play-billing.md)):

1. App Store Connect → the app → Monetization → Subscriptions → create one
   **subscription group**, reference name `eimir. Pro`.
2. Inside the group create two auto-renewable subscriptions:

   | Product ID | Duration | Price (Germany) |
   | --- | --- | --- |
   | `eimir_pro_monthly` | 1 month | EUR 7.99 |
   | `eimir_pro_yearly` | 1 year | EUR 59.99 |

   Apple derives other storefronts' prices; review them before submitting.
   Both products stay in the same group, so a customer has at most one of them
   and can switch between monthly and yearly.
3. Introductory offer per product (Product Owner decisions 2026-11-16 and
   2026-12-08, same as Google Play): type **Free trial**, all storefronts,
   - `eimir_pro_monthly`: **1 week** (7 days);
   - `eimir_pro_yearly`: **2 weeks** (14 days).

   Apple shows the trial only to customers who are eligible (no earlier
   subscription in the group). The app shows whatever StoreKit offers, so the
   duration is configured here only and needs no code change.
4. Add the localized display name and description (German at least) and the
   review screenshot Apple requires for each subscription.
5. App Store Connect → the app → General → App Information → **Billing Grace
   Period**: turn it on (recommended: 16 days, all renewals). The app follows
   what Apple reports; it adds no extra paid-access window.

## 3. In-App Purchase key and notifications (owner)

1. Users and Access → Integrations → **In-App Purchase** → generate a key.
   Download the `.p8` file **once** (Apple offers it only once) and give it to
   the server operator through the secret store (never by mail or chat). Note
   the **Key ID** and the **Issuer ID** shown on that page.
2. Download Apple's root certificate **Apple Root CA - G3** from
   <https://www.apple.com/certificateauthority/> (`AppleRootCA-G3.cer`) and
   give it to the operator with the key. It is public, not secret; the server
   uses it to check that purchases and notifications really come from Apple.
3. The app → General → App Information → **App Store Server Notifications**:
   - Production Server URL:
     `https://app.eimir.de/api/v1/billing/app-store/notifications`
   - Sandbox Server URL: the same URL (the production server also accepts
     sandbox data, see section 4);
   - Version: **Version 2 Notifications**.

   After the server is configured, use "Request a Test Notification" (or the
   App Store Server API's test endpoint); the backend accepts and ignores it.
4. Users and Access → Sandbox → Test Accounts: create sandbox testers with
   e-mail addresses that are not real Apple IDs. On the test iPhone sign in to
   the sandbox account under Settings → App Store → Sandbox Account.

## 4. Server configuration (operator)

eimir. Cloud only (`EIMIR_DEPLOYMENT=cloud`); a Self-Hosted instance rejects
these settings and keeps the signed offline license.

| Variable | Value |
| --- | --- |
| `EIMIR_BILLING_APP_STORE_BUNDLE_ID` | `de.eimir.app` |
| `EIMIR_BILLING_APP_STORE_APP_APPLE_ID` | the numeric Apple ID of the app (section 1) |
| `EIMIR_BILLING_APP_STORE_ISSUER_ID` | the Issuer ID (UUID) of the In-App Purchase key |
| `EIMIR_BILLING_APP_STORE_KEY_ID` | the 10-character Key ID |
| `EIMIR_BILLING_APP_STORE_PRIVATE_KEY_FILE` | absolute path of the mounted `.p8` key |
| `EIMIR_BILLING_APP_STORE_ROOT_CERTIFICATE_FILE` | absolute path of the mounted `AppleRootCA-G3.cer` |
| `EIMIR_BILLING_APP_STORE_ENVIRONMENT` | `production` (default) or `sandbox` |
| `EIMIR_BILLING_APP_STORE_ACCEPT_SANDBOX` | `true` (default) |
| `EIMIR_BILLING_APP_STORE_MONTHLY_PRODUCT_ID` | `eimir_pro_monthly` (default) |
| `EIMIR_BILLING_APP_STORE_YEARLY_PRODUCT_ID` | `eimir_pro_yearly` (default) |

- Without the bundle ID, key and root certificate the app shows no purchase
  button and the notification endpoint rejects every request with 401.
- `production` requires the app's Apple ID; Apple uses it to bind
  notifications to the app.
- **Sandbox on the production server.** Apple's App Review and TestFlight
  builds buy in Apple's sandbox, also against the production server, and Apple
  asks servers to fall back to the sandbox then. With
  `EIMIR_BILLING_APP_STORE_ACCEPT_SANDBOX=true` the server asks Apple's
  production API first and the sandbox API second. Sandbox purchases unlock
  Pro like real ones and are marked as test purchases on the grant; they cost
  nothing, so anyone with a TestFlight build can unlock Pro on production that
  way while the build's sandbox subscription runs. Set it to `false` only if
  that is unwanted and no App Review is pending (App Review then fails).
- Unlike Google Play there is no acknowledgement step: the app finishes the
  StoreKit transaction after the server recorded it.
- Unlike Google Play, notifications carry no separate authentication: the
  server accepts only payloads signed by Apple for this bundle ID and Apple
  ID, verified against the configured root certificate with online revocation
  checks.

## 5. Behavior reference

| Apple subscription status | Space entitlement |
| --- | --- |
| Active (also auto-renew turned off but paid) | `ACTIVE` until Apple's expiry |
| Active in an introductory free trial | `TRIAL` until Apple's expiry |
| Billing grace period | `GRACE_PERIOD` until Apple's grace-period end |
| Billing retry (after grace), expired | `EXPIRED` (Free). Feature-specific access and cleanup apply as described below. |
| Refunded or revoked | `EXPIRED` at Apple's revocation time, immediately |

- The notifications Apple sends (`SUBSCRIBED`, `DID_RENEW`,
  `DID_FAIL_TO_RENEW`, `GRACE_PERIOD_EXPIRED`, `EXPIRED`, `REFUND`,
  `REFUND_REVERSED`, `REVOKE`, `DID_CHANGE_RENEWAL_STATUS`,
  `DID_CHANGE_RENEWAL_PREF`, `PRICE_INCREASE`, `RENEWAL_EXTENDED` and others)
  are triggers only: the server then asks Apple's App Store Server API for the
  subscription's current status and records that. A price increase changes
  nothing until Apple reports its effect (renewal or expiry).
- **Refunds differ from Google Play in one point.** Apple keeps the same
  subscription identity (original transaction) when the customer subscribes
  again later. A refund therefore ends Pro immediately but does not block a
  later new subscription with the same Apple ID; Google Play refunds stay
  terminal for that one purchase.
- One subscription per Space: a second purchase is refused while the Space has
  Pro, from either store (`BILLING_SPACE_ALREADY_PREMIUM`). Pro bought on
  Android is active in the iOS app and vice versa. Two partners buying in the
  same second is not prevented by the stores; such a duplicate must be
  refunded through Apple (the customer requests it at reportaproblem.apple.com).
- Restore: only the sponsor Account can submit its purchase. The grant stays
  with the Space it was bought for while the sponsor is still a member there;
  after the sponsor left, restore moves the paid grant to the sponsor's current
  Space.
- The app passes Apple an opaque reference for the sponsor Account and Space
  as `appAccountToken`, and the chosen product. The backend uses the StoreKit
  transaction ID to ask Apple for the subscription status and records a hash
  of the subscription's original transaction ID, product, plan, status and
  validity. The checkout uses the purchaser's Apple ID and payment method.
  eimir. sends no names or relationship content with the reference, and its
  billing logs omit transaction identifiers.
- One Apple ID, one subscription: Apple ties the subscription to the Apple
  ID, not to the eimir. account. If the same Apple ID is used with two eimir.
  accounts, the subscription unlocks the Space it was first bought for.
- When Pro expires, existing memories and authorized videos remain readable.
  The garden stays stored but requires Pro to open again. Partner location
  sharing ends and its stored positions are cleared.
  [Feature matrix](../FREEMIUM-FEATURE-MATRIX.md) · [Partner location](../m9/PARTNER-LOCATION.md)

## 6. Check the offer, checkout and subscription lifecycle

Not possible before the Apple Developer account exists. Then use a build from
Xcode or TestFlight with a sandbox tester, a disposable eimir. Space and the
production server (sandbox fallback on). Record the build, storefront, plan,
date and observed outcomes in the release record. Redact Apple IDs,
transaction and order numbers. [Testing in-app purchases](https://developer.apple.com/documentation/storekit/testing-in-app-purchases-with-sandbox)

| Check | Evidence to collect |
| --- | --- |
| Test notification | Request a test notification in App Store Connect; the server log shows the request answered with 200. |
| Offer and purchase | Inspect both offers in the paywall and Apple's sheet: price, period, trial eligibility and duration, renewal terms. Complete a sandbox purchase; both partners gain Pro; App Store Connect shows the `SUBSCRIBED` notification as delivered. |
| Renewal and expiry | Sandbox subscriptions renew within minutes and stop after a few renewals. Confirm `DID_RENEW` keeps Pro and the final `EXPIRED` returns the Space to Free. |
| Billing problems | In the sandbox tester's settings, simulate a billing issue; confirm the grace period and the loss of Pro after it. |
| Refund | Request a sandbox refund (StoreKit's refund request sheet or App Store Connect); confirm `REFUND` ends Pro for both partners. |
| Restore | Reinstall the app, sign in with the sponsor account and use "Käufe wiederherstellen". |
| Cross-store | A Space with Pro bought on Android shows Pro in the iOS app and offers no second purchase. |

## 7. Still open (Product Owner)

- Create the Apple Developer account, agreements and app record (section 1).
- Sections 2 and 3 in App Store Connect; hand the key and root certificate to
  the operator; then section 4 on the production server.
- Run the checks of section 6 and record them.
- App Store listing, privacy nutrition labels ("Purchases" linked to the
  user, used for app functionality) and subscription terms text.
