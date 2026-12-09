# Apple App Store listing

The App Store listing of `de.eimir.app` (Universal: iPhone and iPad) is versioned here, in the
[fastlane `deliver`](https://docs.fastlane.tools/actions/deliver/) metadata layout, next to the
[Google Play listing](../../android/store/README.md). It is prepared before the Apple Developer
account (organization) exists: every value below is pasted into App Store Connect by the account
holder once the app record exists. Nothing here is uploaded automatically, and no Apple account
action is part of the repository.

The copy reuses the Play listing (`android/fastlane/metadata/android/<locale>/`) and follows the same
sources: the public site, the [Freemium matrix](../../docs/FREEMIUM-FEATURE-MATRIX.md), the
[privacy policy](../../legal/de/privacy-policy.md) and the [terms of use](../../legal/de/terms-of-use.md).
Where the two listings differ, the reason is an App Store rule or an iOS fact listed in
[Differences from the Play listing](#differences-from-the-play-listing).

## Files and App Store Connect fields

| File (per locale `de-DE`, `en-US`) | App Store Connect field | Limit |
| --- | --- | --- |
| `ios/fastlane/metadata/<locale>/name.txt` | Name | 30 |
| `.../subtitle.txt` | Subtitle | 30 |
| `.../promotional_text.txt` | Promotional Text | 170 |
| `.../description.txt` | Description (plain text, no HTML) | 4000 |
| `.../keywords.txt` | Keywords (comma-separated, no spaces after commas) | 100 bytes |
| `.../support_url.txt` | Support URL | - |
| `.../marketing_url.txt` | Marketing URL | - |
| `.../privacy_url.txt` | Privacy Policy URL | - |
| `ios/fastlane/metadata/primary_category.txt` | Primary Category | - |
| `ios/fastlane/metadata/secondary_category.txt` | Secondary Category | - |
| `ios/fastlane/metadata/review_information/notes.txt` | App Review Information → Notes | 4000 |

German (`de-DE`) is the primary language of the app record; `en-US` is its localization. The
locale text files are localized product copy, like the Play listing; `ios/` is outside the scope
of the engineering-language audits today. If an audit starts to cover it, exclude
`ios/fastlane/metadata/<locale>/` as `android/fastlane/metadata/android` is. The review notes are
English because App Review reads them.

`release_notes.txt` ("What's New") is deliberately missing: App Store Connect does not show the
field for the first version. Add it per locale with the first update.

`node ios/store/check-listing.mjs` checks the limits, the keyword rules and the URLs' form. Run it
after every change.

## Copy rules

The Play listing's rules apply ([android/store/README.md](../../android/store/README.md#rules-for-the-copy)),
with these additions:

- **Who it is for.** eimir. is a shared space, not only for couples. A space holds exactly two
  people (`MAX_ACTIVE_PARTNERS` in `backend/src/eimir/relationship/invitations.py`), so the copy
  names pairs that fit a two-person space (couple, best friends, siblings) and promises no groups
  or families of more than two. Widen it only when the product does.
- **Address the reader as "du"/"you".** The pair is "ihr"/"you two" where the text speaks about
  both. The other person is "deine zweite Person"/"your person", never only "Partner".
- **No other platforms.** App Review Guideline 2.3.10 forbids naming other mobile platforms or
  stores in the metadata, so the iOS copy does not mention Android or Google Play. Google Photos and
  Google Calendar are services the app connects to and stay.
- **Only what the iOS build does.** A feature that needs an iOS permission the build does not
  declare yet stays out of the copy (see the location sharing note below).
- **Keywords** do not repeat words of the name or subtitle (Apple indexes those already), never
  name the app itself, other apps or brands, and stay within 100 bytes; umlauts count two bytes.
- **Subscription disclosure** (Guideline 3.1.2): price per period, one subscription per shared
  space, automatic renewal, cancellation at least 24 hours before the period ends in the Apple
  Account's subscription settings, and links to the terms of use and the privacy policy. The App
  Store purchase dialog's prices apply (terms of use, section 12).

## Proposed values for App Store Connect

| Field | Value | Note |
| --- | --- | --- |
| Name | `eimir. – Euer Ort zu zweit` / `eimir. – A place for two` | Must be unique in the App Store; if taken, fall back to `eimir. – zu zweit` |
| Bundle ID | `de.eimir.app` | Same as Android; see `docs/operations/app-store-billing.md` |
| SKU | `de.eimir.app` | Internal, not shown |
| Primary category | Lifestyle (`LIFESTYLE`) | Same intent as the Play listing; private life together |
| Secondary category | Productivity (`PRODUCTIVITY`) | Shared lists, notes, plans and calendar sync. Not Social Networking: eimir. has no feed, followers or public profiles, and that category would suggest otherwise |
| Support URL | `https://eimir.de/impressum/` | Has the contact address. A dedicated help page would be better; the site has none yet |
| Marketing URL | `https://eimir.de` (de-DE), `https://eimir.de/en/` (en-US) | |
| Privacy Policy URL | `https://app.eimir.de/legal/privacy` | Same document for both languages; it switches with the app language |
| Terms of use (EULA) | Custom EULA: `https://app.eimir.de/legal/terms`, or Apple's standard EULA plus the link in the description | Guideline 3.1.2 requires a functional link to the terms in the metadata; the description carries it |
| Price | Free, with the in-app subscriptions of `docs/operations/app-store-billing.md` | `eimir_pro_monthly`, `eimir_pro_yearly` |
| Availability | Every storefront where the German and English app makes sense; at least Germany, Austria, Switzerland | Product Owner decision |
| Copyright | `2026 <legal seller name>` | Must match the organization of the D-U-N-S number; fill in when the account exists |

## Age rating questionnaire

Apple's questionnaire (age categories 4+, 9+, 13+, 16+, 18+). Answers derived from the product:

| Question | Answer | Why |
| --- | --- | --- |
| Parental controls | No | |
| Age assurance | No | The terms require 18+ (terms of use § 4 number 1); the app does not verify age |
| Unrestricted web access | No | Links open in the system browser; the app is no browser |
| User-generated content | Yes | Memories, notes, photos, comments. Shared only with the one other person in the space; nothing is public |
| Messaging and chat | Yes | One-time messages and comments between the two people of a space |
| Advertising | No | Privacy policy section 17 |
| Cartoon or fantasy violence, realistic violence, prolonged graphic violence | None | |
| Profanity or crude humor | None | |
| Mature or suggestive themes | None | Check the date-idea and game question catalogs before submitting; answer "Infrequent" if any item is suggestive |
| Sexual content or nudity, graphic sexual content | None | App-provided content only; user content is private and not part of the rating |
| Horror or fear themes | None | |
| Medical or treatment information | None | |
| Alcohol, tobacco or drug use or references | None | Check the date-idea catalog (a wine tasting is "Infrequent") |
| Simulated gambling, contests, loot boxes | None | The games for two have no stakes, prizes or random paid items |
| Made for Kids | No | |

**Recommendation: set the rating to 18+.** The computed rating with user-generated content and
messaging is likely 13+ or 16+, but the terms of use admit only adults, so the store rating should
not invite younger users. Apple lets the developer choose a higher rating than the computed one.

## App Privacy ("nutrition label")

Derived from the code on `main` and the privacy policy (`legal/de/privacy-policy.md`, the version in
force), not from the Play form. Every collected type is **linked to the user** (it belongs to the
account), its purpose is **App Functionality** only, and it is **not used for tracking**.

**Tracking: No.** The app contains no advertising, analytics, attribution or crash-reporting SDK
(privacy policy section 17). The native dependencies are Capacitor and
`@capgo/native-purchases` (StoreKit only); see `ios/App/CapApp-SPM/Package.swift`. No data is shared
with data brokers or used for third-party advertising, so App Tracking Transparency is not needed.

| Apple data type | Collected | Source in the product | Depends on |
| --- | --- | --- | --- |
| Contact Info → Name | Yes | Display name; taken from Apple or Google at registration if released (privacy policy 3.1, 3.7, 3.8) | Sign in with Apple, Google sign-in (otherwise typed by the person) |
| Contact Info → Email Address | Yes | Account email, sign-in links; Apple's relay address with "Hide My Email" (3.1, 3.8) | Required for every account |
| Contact Info → Phone, Physical Address, Other | No | | |
| Health & Fitness | No | Mood and "battery level" are self-reported moods, not health data; they are User Content | |
| Financial Info → Payment Info, Credit Info | No | Apple processes payment; eimir. never receives card data (18.4) | |
| Financial Info → Other Financial Info | No | | |
| Location → Precise Location | Yes | Saved places with coordinates and the capture location of photos added to shared moments ("Orte aus Fotos", on by default, section 9.1–9.2) | Photo uploads; partner distance once enabled on iOS (see below) |
| Location → Coarse Location | Yes, once location sharing ships on iOS | Partner distance (Pro, opt-in, rounded on the device, one snapshot, deleted after 24 h; 9.6–9.8) | Requires the iOS location permission; not in the current build |
| Sensitive Info | No | Content may reveal sensitive facts (7.1), but the app collects no such field. Declared through User Content | |
| Contacts | No | The app does not read the address book; "People" are typed by the person (User Content) | |
| User Content → Emails or Text Messages | No | One-time messages are encrypted on the sending device for the receiving devices (6.2); comments are Other User Content | |
| User Content → Photos or Videos | Yes | Moment photos, short videos (Pro), profile picture (3.1, 4.1) | Google Photos and Immich import (Pro) add photos the person selects (10.1, 10.3) |
| User Content → Audio Data | Yes | Voice messages in the space (4.1) | |
| User Content → Gameplay Content | No | Game answers are stored as space content; declare under Other User Content | |
| User Content → Customer Support | Yes | "Help & feedback" problem reports and their text (19.2) | Only when the person sends one |
| User Content → Other User Content | Yes | Memories, diary, wishes, plans, lists, notes, comments, reactions, people, important days, game answers, calendar targets (4.1, 10.4) | Google Calendar and CalDAV (Pro) send plans to the chosen calendar |
| Browsing History | No | | |
| Search History | No | Address searches go through our server to Photon and are not stored (9.3) | |
| Identifiers → User ID | Yes | Account ID; Apple and Google subject identifiers linked for sign-in (3.7, 3.8) | Sign in with Apple, Google sign-in |
| Identifiers → Device ID | Yes | The APNs device token used to deliver push notifications | Push notifications, only after the person turns them on |
| Purchases → Purchase History | Yes | Subscription product, plan, status, term and a hash of the original transaction ID (18.5–18.6) | App Store purchases |
| Usage Data | No | Sessions keep only start and last use for sign-in security (3.4); no product-interaction analytics | |
| Diagnostics → Crash Data, Performance Data | No | No crash reporter | |
| Diagnostics → Other Diagnostic Data | Yes | App version, build, OS and version, language, theme, time zone and an error code, sent only with a problem report (19.2) | Only when the person sends one |
| Surroundings, Body | No | | |
| Other Data | Yes | Birthday (optional profile field, 3.1) and the calendar connection details (10.5) | Birthday optional; calendar only with Pro |

Notes for the account holder:

- **Optional collection is still collected.** Apple asks for every type the app can collect; the
  "Depends on" column records why a type applies and is not a reason to leave it out.
- **Sign in with Apple** adds nothing beyond Name, Email Address and User ID, which every account
  already has. **Google sign-in** is the same; it is offered only where the production instance
  enables it.
- **App Store purchases** add Purchase History. Apple's own processing of the payment is Apple's
  responsibility and is not declared by eimir.
- **Push notifications** add Device ID (APNs token). Apple delivers them; the push carries a wake
  signal, not content.
- **Google Photos and Google Calendar** add no new type: selected photos are Photos or Videos, plan
  data sent to a calendar is Other User Content. Google API data follows the Limited Use rules
  (privacy policy 10.7–10.8).
- **Third parties that receive data** (no tracking): Apple (sign-in, purchases, push), Google
  (optional sign-in, Photos, Calendar), komoot/Photon (address search terms from our server),
  OpenFreeMap (map tiles fetched by the device). None of them receives data for advertising.

## Screenshot plan

App Store Connect needs at least one set per device class; the largest size is used for smaller
devices automatically. Upload up to 10 per locale.

| Device class | Required size (portrait) | Simulator |
| --- | --- | --- |
| iPhone 6.9" | 1320 × 2868 (or 1290 × 2796) | iPhone 17 Pro Max / iPhone 16 Pro Max |
| iPad 13" | 2064 × 2752 (or 2048 × 2732) | iPad Pro 13-inch (M4 or later) |

Screens, in this order (same story as the Play set, `android/store/locales/<locale>.json` captions):

1. Today ("Euer gemeinsamer Startpunkt"): the starting point with mood, battery and a moment.
2. Diary by month ("Euer Tagebuch, nach Monaten sortiert").
3. A memory with photos, text and place ("Erinnerungen mit Fotos, Text und Ort").
4. Planning: wishes and plans ("Wünsche sammeln, Pläne machen").
5. Lists and notes ("Listen und Notizen für den Alltag").
6. Story with countdown ("Eure Geschichte mit Countdown").
7. Garden (Pro) ("Ein Garten, der mit euch wächst").
8. Recap film (Pro) ("Euer Monat als kleiner Film").

The iPad set shows the Expanded layout (Product Owner: Universal app with the iPad layout), in
portrait; add landscape only if it reads better.

Source: the iOS simulator screen tour of the `ios-simulator-qa` work in eimir-core CI
(`.github/workflows/ios-native.yml`, job "iOS simulator screens", branch
`feat/ios-simulator-screens` at the time of writing, artifacts `ios-simulator-screens-<label>-attempt-<n>`).
Its device matrix is a QA matrix (iPhone 17, iPhone SE, iPad Air, iPad mini) and its tour covers
sign-in, registration, today, plan, moments, settings, the Pro paywall and the composer. For the
store set it needs:

- one iPhone 6.9" and one iPad 13" simulator entry with the sizes above;
- the store screens above on the demo Space data (fictional only, `docs/DEMO-SPACE.md`), per
  locale, without the demo banner, tour offer and one-time hints;
- the status bar overridden to a clean state (`xcrun simctl status_bar <device> override --time 9:41
  --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3`).

Captions follow the Play set's style: either all screenshots carry the localized caption or none.
Check the final PNGs with `node ios/store/check-listing.mjs --screenshots <dir>`.

## Differences from the Play listing

| Topic | Play listing | App Store listing | Reason |
| --- | --- | --- | --- |
| Audience | "die App für Paare" | "Euer Ort zu zweit": couple, best friends, siblings | Product Owner: shared spaces, not couples only; a space holds two people |
| Address | "ihr" | "du", "ihr" for both | Product Owner |
| Location sharing (Pro) | Listed | Left out | `ios/App/App/Info.plist` declares no `NSLocationWhenInUseUsageDescription`, so WKWebView cannot ask for the location on iOS. Add the line back once the iOS build asks for it and it is verified on a device |
| "Also in the browser" | Names the iPhone | Names the computer only | Guideline 2.3.10 |
| Subscription | Google Play cancellation | Apple Account cancellation, 24-hour rule, terms link | Guideline 3.1.2 |
| Sign-in | Not mentioned | Email link, passkey, Apple | Guideline 4.8 (Sign in with Apple offered next to other sign-ins) |

## Before submitting (account holder checklist)

These are not settled by this document and must be checked on the first App Store build:

1. **Privacy manifest.** The app target has no `PrivacyInfo.xcprivacy`. `IosPush.swift` uses
   `UserDefaults`, a required-reason API (reason `CA92.1`), so App Store Connect rejects the upload
   (ITMS-91053) until the manifest declares it, together with `NSPrivacyTracking = false`.
2. **Usage descriptions.** The WKWebView photo input offers "Take Photo" and voice messages record
   audio; `Info.plist` declares neither `NSCameraUsageDescription` nor
   `NSMicrophoneUsageDescription`. iOS terminates an app that asks without them. Check both flows on
   a device and add the localized strings (`de.lproj`, `en.lproj`) if they are reachable.
3. **Privacy policy for iOS push.** Section 12.3 names push only for Android (FCM, UnifiedPush) and
   section 20 does not list Apple as the push provider. The iOS app registers with APNs
   (`IosPush.swift`). Update the policy before an iOS build with push goes live.
4. **Google sign-in, Google Photos, Google Calendar on iOS.** Google refuses OAuth inside an
   embedded WebView. Confirm on a device that these flows leave the app (system browser or
   `ASWebAuthenticationSession`); if one does not work, hide it on iOS and remove it from the copy.
5. **Review access.** Prepare the demo account as described in
   [App Review access](#app-review-access), then paste the notes with the chosen sign-in steps into
   App Store Connect. Never commit credentials, codes or contact data.
6. **Name availability.** If the name is taken, choose a fallback and keep it within 30 characters.
7. **Production configuration.** Sign in with Apple and App Store billing must be enabled on
   `app.eimir.de` (`docs/operations/sign-in-with-apple.md`, `docs/operations/app-store-billing.md`).
8. **Paywall wording on a device.** Open the paywall in a TestFlight build with a sandbox account:
   both plans show Apple's price and period, the trial (if eligible), the Apple renewal text with
   the 24-hour rule, and links to the terms of use and the privacy policy.
9. **Terms of use cover the App Store.** The paywall links the terms of use (Guideline 3.1.2).
   Section 12 of `legal/de/terms-of-use.md` describes purchases through Google Play only, and other
   sections name the Android app. Before the first iOS release, either the terms also cover the
   App Store, or App Store Connect uses Apple's standard EULA and the description links it too.
   Product Owner and legal decision.

## App Review access

App Review signs in with the demo account entered under **App Review Information → Sign-In
Information** and reads `review_information/notes.txt` (**Notes**). eimir. Cloud has no passwords
(local passwords exist only on Self-Hosted, `backend/src/eimir/auth/policy.py`), so the account
must use a sign-in method that a reviewer can complete without a private mailbox or a second
device.

### What the demo account needs on `app.eimir.de`

| Requirement | Why | How to check |
| --- | --- | --- |
| An active account in a space with exactly two active members (the second is a demo partner account) | Reviewers must see the shared experience; a space holds two people (`MAX_ACTIVE_PARTNERS`) | Wir shows the partner; "More" → "Settings" → "App and account" offers "Leave space" |
| Sample content: several memories with photos, at least one plan, one wish and one list; fictional only | An empty space looks unfinished (Guidelines 2.1, 4.2) | Momente, Planen and Listen show content |
| **No Pro on the space**: no gift code grant, no Google Play subscription (also no license-tester purchase from the Play review), no earlier App Store purchase | With Pro active the paywall says "eimir. Pro is active for you" and the reviewer cannot find the in-app purchase (Guideline 2.1) | "More" → "Settings" → "App and account" shows "eimir. Pro · Explore features and pricing" |
| A sign-in method the reviewer can complete (see below) | Guideline 2.1 | Sign in once on an iPhone with exactly those steps |
| Sign in with Apple and App Store billing enabled on production | The reviewer creates accounts with Apple and buys in the sandbox | Checklist item 7 |

The reviewer should not delete the demo account; the notes ask them to test account deletion with
a new Sign in with Apple account. Deleting an account in the iOS app needs a fresh confirmation
with Apple (or with Google once core#46 is merged). An account that signs in only by email link or
passkey has no confirmation method in the iOS app and cannot be deleted there.

### Sign-in steps for the notes

Replace `<REVIEW_SIGN_IN_STEPS>` in the notes with the text that matches the demo account.

**The demo account signs in with Google.** This needs core#45 and core#46 merged, the
`apple-app-site-association` file served with the real Team ID, and the Google connection's native
callback on production. Turn off 2-Step Verification for this Google account, or Google may stop
the reviewer's sign-in from an unknown device. Enter the Google address and password under
Sign-In Information.

```text
1. Tap "Continue with Google".
2. iOS asks whether "eimir." may use "google.com" to sign in; tap "Continue".
3. Enter the Google email address and password from "Sign-In Information".
```

**The demo account signs in by email link or passkey.** App Review can use neither: the link goes
to a mailbox, the passkey lives on our own device. Use the invitation path instead. The demo
partner account has its own space with the sample content and no second member, and creates an
invitation code in the app shortly before submitting (valid for 7 days, `INVITATION_LIFETIME`).
Set Sign-In Information to "not required".

```text
1. Tap "Continue with Apple" and create an account.
2. Choose "I have a code" and enter <INVITATION_CODE> (valid until <INVITATION_EXPIRY_DATE>).
You then share a space with our demo person.
```

A resubmission after the code expired needs a new code.
