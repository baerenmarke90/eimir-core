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
| `ios/fastlane/metadata/copyright.txt` | Copyright | - |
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

- **Who it is for.** eimir. is aimed at couples for now (Product Owner, 2026-12-10, also for the
  App Store; this supersedes the earlier wording for couples, best friends and siblings, which
  shipped with 1.0). A space holds exactly two people (`MAX_ACTIVE_PARTNERS` in
  `backend/src/eimir/relationship/invitations.py`); the copy promises no groups or families.
- **Address the reader as "du"/"you".** The pair is "ihr"/"you two" where the text speaks about
  both. Store copy has no partner name, so the other person is "dein Partner oder deine
  Partnerin"/"your partner". Following the writing guideline, the app does not speak as "wir"/"we"
  and the copy does not name the "Space"; feature names such as „Was machen wir?“ stay.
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
| Name | `eimir. – die App für Paare` / `eimir. – the app for couples` | Same as the Google Play title (both stores stay in sync, PO 2026-12-10). Changes only with a new version (1.1) |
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
| Copyright | `2026 Philipp Reis` (`copyright.txt`) | The Apple Developer Program enrollment is Individual, not an organization, so the copyright names the account holder as entered for 1.0 |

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
`@capgo/native-purchases` (StoreKit only) and `@capacitor-community/in-app-review` (the StoreKit
rating sheet only); see `ios/App/CapApp-SPM/Package.swift`. No data is shared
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
- **Push notifications** add Device ID (APNs token). Apple delivers them; the push carries a fixed
  neutral alert („Du hast neue Nachrichten.“) and random IDs, not content.
- **Google Photos and Google Calendar** add no new type: selected photos are Photos or Videos, plan
  data sent to a calendar is Other User Content. Google API data follows the Limited Use rules
  (privacy policy 10.7–10.8).
- **Third parties that receive data** (no tracking): Apple (sign-in, purchases, push), Google
  (optional sign-in, Photos, Calendar), komoot/Photon (address search terms from our server),
  OpenFreeMap (map tiles fetched by the device). None of them receives data for advertising.

## Screenshot plan

App Store Connect groups screenshots by display category, not by inch size. Check the current
[screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications)
before producing a set. Upload up to 10 per locale; PNG or JPEG, no alpha channel.

| Category in App Store Connect | Accepted size (portrait) | Status |
| --- | --- | --- |
| iPhone with Dynamic Island, medium display | **1206 × 2622** or 1179 × 2556 | **required**; it is the first iPhone tab |
| iPhone with Dynamic Island, large display | 1320 × 2868, 1290 × 2796 or 1260 × 2736 | optional |
| iPad 13" | 2064 × 2752 (or 2048 × 2732) | required for the iPad app |

**A 1320 × 2868 image is rejected in the required medium-display tab** with an "invalid file dimensions"
error (this happened twice on 2026-12-10: the v1.1 set and the Valentine custom product
page). Every iPhone set handed over for upload therefore includes a 1206 × 2622 version. The
committed sets are captured at 1320 × 2868 on the iPhone 17 Pro Max simulator; derive the medium
version by scaling to 1207 × 2622 and cropping one pixel column (the aspect ratios differ by 0.07 %):

```bash
python -c "import sys;from PIL import Image;Image.open(sys.argv[1]).convert('RGB').resize((1207,2622),Image.LANCZOS).crop((0,0,1206,2622)).save(sys.argv[2])" in.png out.png
```

Screens of the launch set, in this order, with the captions of the launch Play set:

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

The committed de-DE set is in `ios/fastlane/screenshots/de-DE/`, the
[fastlane `deliver`](https://docs.fastlane.tools/actions/deliver/) screenshot layout:
`iphone-NN_<screen>.png` (1320 × 2868, large display; derive the required 1206 × 2622 version as above) and `ipad-NN_<screen>.png` (2064 × 2752). `deliver` tells the
device class by the image size and keeps the file-name order. Upload them in App Store Connect by
hand (Media Manager, in file-name order) or with `deliver` once the account exists.

It has six of the eight screens, in the order above: today, the memory, planning, lists, the story
and the recaps. Two need a device (or a Mac with a GPU) and are missing:

- **Diary by month.** Its photo wall crashes or blackens the simulator's GPU host on the CI
  runners, so the WebView renders it empty or without its paper.
- **Garden.** The simulator's WebView has no WebGL, so the garden shows only its fallback sky.

Captured on a device later, they go in as `02_diary` and `07_garden`, renumbering the rest to the
order above.

They come from the iOS simulator screen tour in CI (`.github/workflows/ios-native.yml`, job
"App Store screenshots", `web/simulator-tour/tour.ts` in its store mode). It runs only on demand:

```bash
gh workflow run ios-native.yml --ref main -f store_screenshots=true
```

That run skips the build check and the QA tour: one macOS job takes the iPhone and then the iPad,
because two Lea sessions in the public demo at once end each other (the tour joins again when
signed out). It builds the real app against the public demo Space (`https://demo.eimir.de`,
fictional data only, `docs/DEMO-SPACE.md`), joins as the persona Lea like the Play capture and only
reads. It hides the demo banner, the tour offer and one-time hints, uses German as the device
language and region, and overrides the status bar (`xcrun simctl status_bar <device> override
--time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3`; the German
region shows it as 09:41). Simulators: iPhone 17 Pro Max and iPad Pro 13-inch (M5), portrait,
Light. The artifact `ios-store-screenshots-attempt-<n>` holds `ios-store-screenshots/de-DE/`, ready
to copy into the repository. Refresh the set after the demo data or one of the shown screens
changes materially.

The set has no captions (the Play set has them): either all screenshots carry the localized caption
or none. Check the final PNGs with `node ios/store/check-listing.mjs --screenshots <dir>`; the job
does that and removes the simulator's alpha channel first (`ios/scripts/flatten-png.swift`).

### English iPhone set (`en-US`)

`ios/fastlane/screenshots/en-US/` holds the English iPhone set: the eight motifs of the German
iPhone set (today, memories, planning, date ideas, the story with its countdown, years and recaps,
the map, lists in the dark appearance), each with an English headline above a drawn device frame.
The Product Owner asked for it on 2026-12-11, so the English App Store page no longer shows German
screenshots.

`ios/store/capture.mjs` produces it on any machine, without a simulator, and the English Google
Play set with it (`--store play`: the same motifs, headlines and content in a drawn Android phone at
1080 × 1920, written to `android/fastlane/metadata/android/<locale>/images/phoneScreenshots/`):

```bash
npm ci --prefix web/e2e
node ios/store/capture.mjs --locale en-US
node ios/store/check-listing.mjs --screenshots ios/fastlane/screenshots/en-US
node ios/store/capture.mjs --store play --locale en-US
node android/store/check-listing.mjs
```

It opens the public demo Space in the pinned Playwright Chromium at the large iPhone layout
(440 × 956 points with the status bar and home indicator areas), joins as the persona Lea and only
reads. The app language, the demo content and the saying of the day are replaced in the answers
that browser receives. `ios/store/locales/<locale>.json` holds the headline and subline per screen
(`captions`) and the saying (`dailyQuote`). The demo texts come from the table the demo client
itself shows to visitors with that interface language,
`web/src/i18n/locales/demoSampleContent.<language>.json` (see `docs/DEMO-SPACE.md`).
The shared demo is never changed. Output is 1320 × 2868 RGB PNG; derive the required 1206 × 2622
set as above.

After the demo content changes, run it with `--dump <directory>`: that writes each raw screen and
its visible text, which shows every demo text that still lacks a line in that table. A set is
finished only when no screen shows text in another language. `--only <id>` recaptures single
screens. The memories screen taps forward to a memory with a photo (`advance` in `SCREENS`); check
that the chosen memory still has one.

## Differences from the Play listing

| Topic | Play listing | App Store listing | Reason |
| --- | --- | --- | --- |
| Audience | "die App für Paare" | "Euer Ort zu zweit", for couples | Both for couples (Product Owner, 2026-12-10); the App Store name stays as entered for 1.0 |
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
3. **Privacy policy for iOS push.** Done in version `2026-12-11` (§ 12.3, § 12.5, § 20, § 21.6):
   APNs, what Apple receives and how the registration ends. Check that the published
   `/legal/privacy` shows that version before the first iOS build with push goes live.
4. **Google sign-in, Google Photos, Google Calendar on iOS.** Google refuses OAuth inside an
   embedded WebView. Confirm on a device that these flows leave the app (system browser or
   `ASWebAuthenticationSession`); if one does not work, hide it on iOS and remove it from the copy.
5. **Review access.** Prepare the demo account as described in
   [App Review access](#app-review-access), enter its Google address and password under Sign-In
   Information and paste the notes into App Store Connect. Never commit credentials, codes or
   contact data.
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
of its own (local passwords exist only on Self-Hosted, `backend/src/eimir/auth/policy.py`), so the
account must use a sign-in method that a reviewer can complete without a private mailbox or a
second device: an email link or a passkey alone is not enough.

### What the demo account needs on `app.eimir.de`

| Requirement | Why | How to check |
| --- | --- | --- |
| An active account in a space with exactly two active members (the second is a demo partner account) | Reviewers must see the shared experience; a space holds two people (`MAX_ACTIVE_PARTNERS`) | Wir shows the partner; "More" → "Settings" → "App and account" offers "Leave space" |
| Sample content: several memories with photos, at least one plan, one wish and one list; fictional only | An empty space looks unfinished (Guidelines 2.1, 4.2) | Momente, Planen and Listen show content |
| **No Pro on the space**: no gift code grant, no Google Play subscription (also no license-tester purchase from the Play review), no earlier App Store purchase | With Pro active the paywall says "eimir. Pro is active for you" and the reviewer cannot find the in-app purchase (Guideline 2.1) | "More" → "Settings" → "App and account" shows "eimir. Pro · Explore features and pricing" |
| Signs in with "Continue with Google" (primary) and by email link (fallback), see below | Guideline 2.1 | Sign in once on an iPhone with exactly the steps in the notes |
| Sign in with Apple and App Store billing enabled on production | The reviewer creates accounts with Apple and buys in the sandbox | Checklist item 7 |

The reviewer should not delete the demo account; the notes ask them to test account deletion with
a new Sign in with Apple account. Deleting an account in the iOS app needs a fresh confirmation:
with Apple, with Google, or with a one-time code sent to the account's verified address (#53). A
passkey signs in and can be added in the iOS app (#77), but the apps do not offer it as a
confirmation, on iOS as on Android; an account with only a passkey confirms with the emailed code.

### Sign-in for App Review

The 1.0 submission used the email-link path with a demo mailbox instead of Google; see
[Version 1.0 as submitted](#version-10-as-submitted). The Google path below stays documented for a
later submission.

Product Owner decision (2026-12-09): App Review uses the same demo account as the Google Play
review. Its primary sign-in is **"Continue with Google"** with the demo Google account; the
reviewer gets its address and password under Sign-In Information and needs no other mailbox. The
**email sign-in link** is the fallback: the account's address is the Google account's mailbox, so
the same credentials open it. The notes describe both.

What must be true for the Google path in the iOS app:

| Prerequisite | Where | Verifiable before a device test |
| --- | --- | --- |
| core#46 merged: "Continue with Google" opens `ASWebAuthenticationSession` (system sign-in sheet) and returns through the HTTPS callback `/auth/oidc/google` | `ios/App/App/IosWebAuthSession.swift`, `web/src/client/oidcSignIn.ts` | Code and unit tests only |
| core#45 merged: Associated Domains `applinks:` and `webcredentials:app.eimir.de` in the signed build | `ios/App/App/App.entitlements` | Entitlement in the archive (`codesign -d --entitlements`) |
| `https://app.eimir.de/.well-known/apple-app-site-association` served with the real Team ID (`webcredentials` and `applinks` incl. `/auth/oidc/*` and `/auth/magic-link`) | eimir-pro proxy, `deploy/app-links/` | `curl` on production after the Team ID exists |
| The production Google connection has its native callback (`android_redirect_uri`, the same address the Android app uses) | `EIMIR_OIDC_CONNECTIONS` on production | Already true for Android |
| The Google account has no 2-Step Verification, its OAuth consent screen allows it to sign in, and it was signed in once from a new device beforehand | Google account | No: Google may still ask App Review to verify an unknown device |
| iOS 17.4 or later on the review device | Apple | Below 17.4 the code falls back to the in-app Safari view, which also needs the Universal Link |

Only verifiable on a device (TestFlight build signed with the Team ID): that the system sheet
appears and returns to eimir. signed in, that Google accepts the sign-in without a device
challenge, that the email link opens the app as a Universal Link instead of Safari, and that
account deletion re-authentication with Google works (#46).

If the Google path cannot be verified on a device before submitting, use the invitation path
instead: the demo partner account has its own space with the sample content and no second member
and creates an invitation code in the app shortly before submitting (valid for 7 days,
`INVITATION_LIFETIME`). Replace the sign-in steps in the notes with:

```text
1. Tap "Continue with Apple" and create an account.
2. Choose "I have a code" and enter <INVITATION_CODE> (valid until <INVITATION_EXPIRY_DATE>).
You then share a space with our demo person.
```

A resubmission after the code expired needs a new code.

## Version 1.0 as submitted

The Product Owner submitted iOS 1.0 on 2026-12-09. The files in `ios/fastlane/metadata/` match what
was entered in App Store Connect; keep them in sync when a value changes there.

| Topic | Value entered | Note |
| --- | --- | --- |
| Description, Pro list | Immich only for photo import, CalDAV only for calendar sync | Google Photos and Google Calendar are switched off on production until Google's verification is complete, and Apple rejects descriptions that list unavailable features (Guideline 2.3.1). Add them back in both locales once production offers them |
| Copyright | `2026 Philipp Reis` | Individual enrollment |
| App Review sign-in | Demo account "Alex" (space shared with demo partner "Lea") signs in by email link; the reviewer opens the demo mailbox in Safari | The review notes name the address and the webmail URL. The mailbox user name and password exist only under Sign-In Information in App Store Connect, never in this repository |
| Content rights | "Yes, it contains, shows or accesses third-party content and has the rights to it" | Map tiles (OpenFreeMap, OpenStreetMap data) and public-domain quotes for the daily quote |
| Availability | All storefronts except China mainland | |
| DAC7 (EU Digital Platforms) | "No personal services" | eimir. does not arrange services between sellers and buyers |

Known limitation for review and support: Universal Links (`app.eimir.de` sign-in links) open the app
from Safari, but not from Firefox on iOS, which opens them in the browser. The review notes ask the
reviewer to use Safari for the mailbox.

## Version 1.1: couples only

Product Owner decision 2026-12-10: the app is aimed at couples for now, also in the App Store. For
1.1, the description, promotional text, keywords and review notes address couples only. Name and
subtitle are unchanged. The same change removes the app "wir"/"we" from the privacy lines of both
store listings. Because Google Photos and Google Calendar are still switched off on production,
they are also removed from the Play description (Play is not live yet).
