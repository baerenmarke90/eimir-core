# Privacy policy draft: review notes

Status: published by Product Owner decision on 2026-12-07 as version `2026-12-07`
of [`de/privacy-policy.md`](de/privacy-policy.md) (text of `2026-12-06.draft-24` plus the
effective date), without a lawyer's review; see
[Publication decision of 2026-12-07](#publication-decision-of-2026-12-07).
Version `2026-12-08` adds the Google API Limited Use disclosure (§§ 10.7, 10.8); see
[Google API Limited Use disclosure (2026-12-08)](#google-api-limited-use-disclosure-2026-12-08).
Version `2026-12-09` adds Sign in with Apple (§§ 3.8, 20, 21.6, 22); see
[Sign in with Apple (2026-12-09)](#sign-in-with-apple-2026-12-09).
Version `2026-12-10` adds App Store purchases (§§ 18, 20, 21.6, 22); see
[App Store purchases (2026-12-10)](#app-store-purchases-2026-12-10).
Version `2026-12-11` adds iOS push notifications through APNs (§§ 12.3, 12.5, 20, 21.6); see
[iOS push notifications (2026-12-11)](#ios-push-notifications-2026-12-11).
Version `2026-12-13` describes that a browser stays signed in (§ 15.2); see
[Browser sign-in retention (2026-12-13)](#browser-sign-in-retention-2026-12-13).
Version `2026-12-14` names the iOS app's sign-in storage (§ 15.2); see
[iOS sign-in storage (2026-12-14)](#ios-sign-in-storage-2026-12-14).
This file is not legal advice and is not shown to users. It records where each
statement comes from, which facts the operator must supply and which decisions
are open, so that the reviewer can check the draft against the product instead
of against assumptions.

Baseline: `main` at `aa62b721aafcb6fd56d4176f46f9f0dcda07d578` (includes the voice notes #1671 and the one-time messages #1673).

## Scope

The notice covers eimir. Cloud and the official apps (`legal/README.md`).
Self-Hosted operators are their own controllers and receive no Cloud legal
texts; the Web app shows the notice only where the instance publishes a Cloud
terms version. The notice is informational: it is never accepted, never part of
the terms acceptance and never blocks a flow (Art. 13 GDPR, terms § 7).

## Data-flow inventory

Each section of the draft states only what the repository implements today.
Where a feature is not yet available, the draft says so explicitly.

| Draft section | Statement | Repository source |
| --- | --- | --- |
| 3 | Account fields: email and verification, display name, optional avatar and birthday, locale/time zone/quiet hours/notification settings | `backend/src/eimir/identity/models.py` (`Account`, `AccountEmail`) |
| 3 | Cloud signup needs only the email address; an omitted display name falls back to a neutral default | `backend/src/eimir/api/v1/auth.py` (`SignupConsumeRequest`), `backend/src/eimir/identity/service.py` |
| 3 | Terms acceptance: version, time and origin (`signup_request` / `signup_redemption`), no IP or device data, deleted with the Account | `backend/src/eimir/legal/models.py`, `docs/product/design/references/terms-of-use-acceptance/README.md` |
| 3 | Cloud sign-in by emailed link, passkey or optionally a configured Google OpenID Connect provider. Provider signup binds the accepted terms to the verified identity. | `backend/src/eimir/auth/oidc.py`, `backend/tests/integration/test_oidc_cloud_signup.py` |
| 3, 20–22 | Sign in with Apple (optional, off until configured): verified address (also a private relay address), the name Apple sends once on the first authorization, `(issuer, subject)` link and last use; Apple's refresh token stored encrypted only to revoke the authorization on unlink or Account deletion (revoked by the six-hourly maintenance job, retried for about ten days); Apple's server-to-server notifications remove the link on consent revocation or Apple Account deletion; relay on/off events store nothing | `backend/src/eimir/auth/apple.py`, `backend/src/eimir/auth/apple_notifications.py`, `backend/src/eimir/identity/models.py` (`OidcProviderGrant`), `backend/tests/integration/test_oidc_apple.py`, `docs/operations/sign-in-with-apple.md` |
| 3 | Link lifetimes 15 min (magic link, signup proof), 24 h (email verification); unredeemed signup proofs, which hold the plain address, are pruned by the six-hourly maintenance job | `backend/src/eimir/auth/action_tokens.py`, `backend/src/eimir/jobs/maintenance.py` |
| 3 | Passkey record: public key, credential ID, AAGUID, transports, name, flags, last use; biometrics never leave the device | `backend/src/eimir/identity/models.py` (WebAuthn credential) |
| 3 | Sessions: platform, start, last use, hashed tokens; 60-day sliding and 180-day absolute lifetime | `backend/src/eimir/auth/tokens.py`, `backend/src/eimir/identity/models.py` (`DeviceSession`) |
| 4 | Shared vs. owner-only content, server-enforced; partner may edit opted-in shared Story items and export shared content; only the author deletes | `docs/PRIVACY-MODEL.md`, `docs/m5/S6-CACHE-PORTABILITY-DECISIONS.md` |
| 4 | Partner presence: one overwritten `last_active_at` per member and Space; partner sees only „now“/„recently“ (2/10 min windows), no timestamp; no personal switch | `backend/src/eimir/relationship/presence.py`, `backend/src/eimir/api/v1/spaces.py` |
| 4 | „Gefühl für heute“/Akku: rows kept for the current and the previous Space day only | `backend/src/eimir/daily_checkins/retention.py`, ADR 0007 § 9 |
| 4 | Moment photos keep readable EXIF/ICC incl. GPS in the original; thumbnails, avatars, other uploads and videos are stripped | ADR 0014, `backend/src/eimir/attachments/videos.py` (`-map_metadata`) |
| 4, 22 | Leaving a Space deletes the leaver's owner-only data there; a zero-active Space is purged after exactly 30 days, or at once when its last active member deletes the Account (#2389) or both members delete it together (#2405) | `docs/m6/SPACE-OFFBOARDING-LIFECYCLE.md` § 8, `backend/src/eimir/relationship/policy.py` |
| 4 | Voice notes: in-app recording (microphone only while recording; Android `RECORD_AUDIO`) or audio import incl. Android share intent; ≤ 180 s / 20 MiB; normalized to metadata-stripped AAC/M4A; no transcription; parent visibility, export and deletion apply | `docs/product/design/heart-voice-notes.md`, `backend/src/eimir/attachments/audios.py`, `limits.py`, `AndroidManifest.xml` |
| 5 | Application-controlled encryption at rest (required on Cloud Production) for protected payloads and every media object, voice notes included; keys apart from DB and media; plaintext metadata listed; never E2EE | `docs/ENCRYPTION-AT-REST.md` §§ 4, 5, 11; `docs/CONTENT-PRIVACY-GUIDELINES.md` § 4 |
| 5 | ServerAdmin sees account metadata only, no content | `docs/SERVER-ADMIN.md` |
| 6 | One-time messages „Nur für dich“: Pro sending, bilateral per-device reception opt-in; non-extractable RSA-OAEP device keys in IndexedDB, public keys on the server; JWE envelope encrypted on the sending device; client-side metadata-free JPEG; unopened 24 h, claim lease 5 min, envelope destroyed on acknowledgement; withdrawal/discard/opt-out delete pending messages; no export; official dumps exclude the tables, infrastructure snapshots may hold opaque envelopes; neutral push, no email; no audited-E2EE claim | `docs/product/once-messages.md`, `backend/src/eimir/once_messages/service.py`, `web/src/client/onceMessageCrypto.ts`, `scripts/self_hosted_recovery.py` |
| 4, 22 | Heart Hunt expires 30 days after hiding or 14 days after finding; keeping it as a Memory creates a separate copy. | `backend/pro/src/eimir_pro/heart_hunt/service.py`, `backend/pro/pro_tests/integration/test_heart_hunt.py` |
| 8 | Related persons: name, relationship, optional birthday | `docs/PRIVACY-MODEL.md` (Third parties), `docs/RELATED-PERSONS.md` |
| 9 | Photo places default ON, account-wide opt-out | `docs/PRIVACY-MODEL.md` (#1459/#1478) |
| 9 | Android delivers photo location only with `ACCESS_MEDIA_LOCATION` (asked once) or the system picker's own metadata consent; declined means photos without location | `android/app/src/main/java/de/eimir/app/PhotoFileChooser.java` |
| 9 | Photon receives only query or coordinates plus language from the backend; default origin `https://photon.komoot.io` | `backend/src/eimir/providers/photon.py`, `place_search.py`, `docs/PHOTO-PLACE-RESOLUTION.md` |
| 9 | Map tiles load in the browser from `tile.openstreetmap.org` with `referrerPolicy: origin`; only on opening a map, or in the small map of a chapter once a map was opened in the same app session; the CSP allows no other external image, font, frame or script origin | `web/src/components/PlaceMapCanvas.tsx`, `web/nginx.conf` (CSP) |
| 9 | Partner distance (#1792, Premium, opt-in per person): approximate location by default; precise location only after the person's own choice (2026-11-17), rounded to about 100 m on the device before it is sent; background location only after a second opt-in; no history | `web/src/client/approximateLocation.ts`, `android/app/src/main` (`ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION` for the opt-in precise choice, `ACCESS_BACKGROUND_LOCATION`); policy text in § 9 (version `2026-11-17.draft-4`); Google Play Data safety answers in `docs/operations/play-data-safety-location.md`, to be entered by the listing owner before release |
| 9 | One leading device per person (#1792, PO 2026-11-30): only it measures while sharing; the person's other devices show the distance computed from the person's own stored rounded snapshot (own consent active, unexpired, no coordinates returned); the lead is a reference to the device session, shown to the owner only and never exported | `backend/pro/src/eimir_pro/presence/lead.py`, `service.py`, `web/src/client/partnerLocation.ts` |
| 9 | „In Google Maps öffnen“ passes coordinates only | `web/src/client/photoPlaces.ts` |
| 10 | Immich: personal HTTPS origin and API key, encrypted, account-scoped; selected-item copy; 10-min selection | `docs/product/integrations/1444-photo-source-delivery.md`, `backend/src/eimir/photo_sources/service.py` |
| 10, 15 | Google Photos (Pro, `integration.external_sync`): online-only OAuth (`access_type=online`), Picker selection of chosen items only, copy into eimir.; its OAuth browser binding is the only cookie (`__Host-`, 10 min). Draft-24 words § 10.3 conditionally („Wird dir … angeboten“) because the general gate `google_import_available()` is still hard-coded off (#1467) and only operator-listed test accounts can use it | `docs/product/integrations/1444-google-security-gate.md`, `backend/pro/src/eimir_pro/photo_sources/service.py`, `backend/pro/src/eimir_pro/providers/google_photos.py`, `backend/pro/src/eimir_pro/photo_sources/browser_binding.py` |
| 10 | Google API Limited Use (version `2026-12-08`): Google Photos returns only Picker-selected items (`photospicker.mediaitems.readonly`); Google Calendar reads the calendar list, the primary calendar id as the account label shown to the connecting person, and only events eimir. created (deterministic event id from the Plan UID); no `events.list`. Google data is not used for advertising, not sold, not used for AI training (tag proposals run locally on bounded shared text only, § 11), transferred only to Space members the person shares imported content with, to the hosting processors and on legal obligation; human access only in the § 5.4 cases | `backend/pro/src/eimir_pro/providers/google_photos.py`, `backend/pro/src/eimir_pro/providers/google_calendar.py` (`SCOPES`, `account_label`, `list_calendars`, `get_event`), `backend/src/eimir/context_tags/jobs.py`, `docs/SERVER-ADMIN.md` |
| 11 | Local Ollama for shared tag proposals only (the weekly AI review was retired in #2203). Only bounded inputs are sent, and prompts and responses stay out of logs. | `docs/LOCAL-RECAP-AI.md`, `backend/src/eimir/context_tags/jobs.py` |
| 4, 22 | Daily Check-in retention: only the current Space day for every Space; the hourly cleanup deletes rows of an earlier day (#2210) | `docs/decisions/0007-daily-check-in-and-mutual-reveal.md` (amendment 2026-11-22, #2210), `backend/src/eimir/daily_checkins/retention.py` |
| 11 | Einblicke (weekly brief, history, recap good-days rhythm) removed and deferred (#2210); retained ratings of the former weekly review deleted with their table (migration 0171); counts frozen into older recaps deleted by a one-off worker job | `backend/alembic/versions/0171_drop_daily_insight_feedback.py`, `backend/src/eimir/recaps/mood_purge.py` |
| 12 | Mails: magic link, signup, verification; notification mail opt-in and content-free | `backend/src/eimir/i18n/locales/de.json`, `backend/src/eimir/engagement/email_delivery.py` |
| 12 | Push on Android only (no browser Web Push): FCM wake payload `type`+`activationId`, or UnifiedPush; auto-init off; FID cleanup; Google's 180-day deletion statement | `docs/PRIVACY-MODEL.md` (#565), `android/app/build.gradle`, `AndroidManifest.xml` |
| 13 | Link previews: explicit action, server-side fetch, nothing persisted | `backend/src/eimir/api/v1/link_previews.py` |
| 14 | Copy on request (draft-12, ADR 0020; personal copy includes own support reports and replies, #2245): free, machine-readable, shared and personal scopes, credentials and one-time messages not included; the self-service Transfer Bundle and its 24-hour export files are gone | `docs/decisions/0020-remove-transfer-bundle-self-service.md`, `docs/FREEMIUM-FEATURE-MATRIX.md` |
| 15 | Browser storage: session in `sessionStorage` and, in browsers, retained in `localStorage` until sign-out (Android: Keystore-encrypted; iOS: Keychain item bound to the device); IndexedDB read cache of shared content and drafts, each at most seven days; image cache bounded to 2000 items (Android: every image AES-GCM sealed under a Keystore-wrapped per-login key); small `localStorage` preferences; service worker caches static files only; everything cleared on sign-out; Android `allowBackup=false` | `web/src/client/sessionPersistence.ts`, `browserSessionRetention.ts`, `productReadCache.ts`, `durableMediaStore.ts`, `memoryDiaryDraft.ts`, `web/public/service-worker.js`, `NativeSessionStoragePlugin.java`, `ios/App/App/IosSessionStorage.swift` |
| 16 | Application access log: method, path, status, duration, request ID; no IP or payload. The Web nginx disables its access log for API and health routes; static file requests use the stock log format, and the ingress may log client IPs | `backend/src/eimir/observability/middleware.py`, `web/nginx.conf` |
| 16 | Rate limiting: SHA-256 of the lower-cased key (email or IPv4 / IPv6 /64), pruned after one day | `backend/src/eimir/auth/rate_limit.py`, `passkey_abuse.py` |
| 16 | Restore re-applies accepted Account deletions from a pseudonymous journal before traffic resumes; the journal is kept as long as older backups exist | `docs/m6/ACCOUNT-DELETION-RETENTION.md` § 7 |
| 16, 20–22 | Backups (PO 2026-12-06, draft-24): regular encrypted database backups and an optional media mirror, described as a recipient category (hosting or storage service providers in the EU, Art. 13(1)(e) GDPR); retention 14 days, matching `EIMIR_ACCOUNT_DELETION_BACKUP_RETENTION_DAYS=14` of the production plan | `docs/m6/ACCOUNT-DELETION-RETENTION.md` § 7.3, `deploy/cloud-managed.env.example` |
| 19, 14, 15, 22 | Support reports (#2189, draft-10): sent only by the person from „Hilfe & Feedback“ or an error state after the sheet lists what is sent; strict allow-list payload (kind, note ≤ 2,000 characters, optional for a problem and required for feedback; for a problem from an error state the generalized failure reference: method, route template without ids or query, status or transport outcome, problem code, app/web, plus the `x-request-id` when present; client context: app version and build, app/web, OS and browser/engine with version but no device model or identifier, locale, theme, online state, local time and time zone; opaque account id); client context read only at send time; protected payload (note, failure, context) encrypted at rest, kind/state/timestamps plain; per-account rate limit 5/hour and 20/day; report and reply readable by the operator; optional technical ticket described below; one reply ≤ 500 characters as an in-app notification for the reporter only (`SUPPORT_REPLY`: neutral push without text, no email, no notice without an active Membership); closed reports deleted 90 days after closing, any report 365 days after creation, by the six-hourly maintenance job; reports and replies deleted with the Account; own reports and replies are part of the operator-provided personal copy, export-only, without the operator's ticket link (#2245, draft-12); unsent draft in `localStorage` per Account, removed on send, discard, sign-out and Account or Space change. The support-report switch and the external tracker are configured independently | `backend/src/eimir/support_reports/payload.py`, `service.py` (`CLOSED_RETENTION`, `MAX_RETENTION`), `models.py`, `backend/src/eimir/api/v1/support_reports.py`, `backend/src/eimir/auth/rate_limit.py`, `backend/src/eimir/identity/deletion.py` (`PERSONAL_ACCOUNT_ROWS`), `backend/src/eimir/jobs/maintenance.py`, `backend/src/eimir/engagement/push_preview.py`, `web/src/client/supportReport.ts`, `failureReference.ts`, `supportReportDraftStorage.ts`, `sessionPersistence.ts`, `docs/product/support-reports-core-design.md` |
| 19 | Support report tickets (#2189 operator plugin, draft-13, § 19.4): a ServerAdmin may create one tracker ticket per report (GitHub Issues in the repository the operator configures). The request carries the operator's own title and body plus a server-composed footer: report id, kind, app version, build, platform (app/web), failure reference and request id. The note, the reply and the account id are never read into the request; no automatic ticket | `backend/admin/src/eimir_admin/support_tickets/service.py` (`compose_body`), `backend/admin/src/eimir_admin/tracker/github.py`, `docs/SERVER-ADMIN.md` (Support reports) |
| 10, 20–22 | CalDAV and optionally Google Calendar receive selected Plan details. Connection credentials are encrypted, removing a connection deletes them and leaves exported events in the target calendar. | `docs/product/integrations/1895-calendar-sync.md`, `backend/pro/src/eimir_pro/calendar_sync/` |
| 16 | Application log entries carry the request ID (`X-Request-ID`), which a support report can reference; draft-10 names it in § 16.1 | `backend/src/eimir/observability/middleware.py`, `formatting.py` |
| 17 | No analytics, advertising or crash-reporting SDK in Web or Android (Android: AndroidX, Capacitor, UnifiedPush connector, Firebase Messaging/Installations, Nimbus JOSE, Play In-App Review for the store's own rating sheet); no external fonts or update checks | `web/package.json`, `android/app/build.gradle`, `docs/PRIVACY-MODEL.md` (Analytics) |
| 18, 20–22 | Android uses Google Play Billing when sales are enabled. The store handles payment; eimir. verifies the purchase, binds it to the paying account and Space, and updates the entitlement from Play. | `backend/src/eimir/billing/`, `docs/operations/google-play-billing.md` |
| 22 | Account deletion: emails, credentials, sessions, profile, owner-only content removed; shared history kept under an anonymous former member with a random id; the day the Membership ended stays; the person chooses to keep, to delete own content or everything created, and the journal records it (#2389) | `docs/m6/ACCOUNT-DELETION-RETENTION.md` § 5 |
| 22 | Shared notes rest in a trash for 30 days after deletion (PO 2026-12-01): either partner brings them back, no other surface reads them, who deleted one is not stored; the six-hourly retention job erases them with their notices; account and Space deletion reach the trash, a data copy holds it | `backend/src/eimir/shared_notes/service.py` (`prune_trash`), `models.py`, `backend/src/eimir/jobs/maintenance.py` |

Product changes that contradict one of these statements need a new version of
the notice before or with the change (`legal/README.md`).

## Placeholder register

| Placeholder | Needed fact | Notes from the repository |
| --- | --- | --- |
| `EFFECTIVE_DATE` | Date the published version takes effect | Resolved on publication: 7 December 2026 (version `2026-12-07`) |
| `PROVIDER_NAME`, `PROVIDER_ADDRESS`, `IMPRINT_URL` | Controller identity and imprint | Shared with the terms of use |
| `PRIVACY_CONTACT` | Contact channel for privacy requests | May equal the terms' `CONTACT_EMAIL` |
| `DATA_PROTECTION_OFFICER` | DPO contact | See open decisions 2 and 3; most likely required |
| `SPECIAL_CATEGORY_LEGAL_BASIS` | Art. 9 legal basis | Removed in draft-24 by Product Owner decision of 2026-12-06 (open decision 1) |
| `HOSTING_PROVIDER`, `SERVER_LOCATION` | Hoster/processor and region for compute, managed PostgreSQL, media and backups | Single-region, co-located topology (`docs/m6/CLOUD-MANAGED-TOPOLOGY.md` § 3.10) |
| `MAIL_PROVIDER` | SMTP processor | `EIMIR_SMTP_*` |
| `PUSH_PROVIDER` | Contracting Google entity of the operator's Firebase project | Processor once the Firebase Data Processing and Security Terms are accepted in that project (decision 4) |
| `GEOCODING_PROVIDER` | Photon operator | Default public instance `photon.komoot.io` (komoot), no SLA; review before a managed launch (`docs/PHOTO-PLACE-RESOLUTION.md`) |
| `LOG_RETENTION` | Retention of application, Web server and ingress/proxy logs | Ingress IP logging depends on the selected platform |
| `BACKUP_RETENTION` | Backup horizon | Resolved in draft-24: 14 days (PO 2026-12-06). Also bounds the deletion journal (`ACCOUNT-DELETION-RETENTION.md` § 7.3) |
| `SUPERVISORY_AUTHORITY` | Competent authority for the controller's seat | — |

## Operator facts entered (2026-11-14)

The Product Owner supplied the operator facts step by step; they are now in the text (version
`2026-11-17.draft-4`) and in the public imprint of the main site (#1835). The text stays
`status: draft` with `legal_review: pending`.

| Fact | Entered value | Check before publication |
| --- | --- | --- |
| Controller, address, imprint URL, contact | Sole proprietor (name and address as in the imprint), `https://eimir.de/impressum/`, one contact address for imprint and privacy requests | Matches the imprint page |
| Hoster, server location | Corrected by the Product Owner on 2026-12-07 (published version `2026-12-07`): app and database servers and the self-run mail server at netcup GmbH (Karlsruhe), data centre Vienna (Austria); media storage (S3) at Hetzner Online GmbH (Gunzenhausen), Nuremberg (NBG1, Germany). Draft-24 had wrongly placed the servers at Hetzner | Confirm the data processing agreements in the netcup and Hetzner accounts |
| Mail | Own mail server run at the hoster (no separate processor) | The processor list names the hoster for it |
| Push | Google Ireland Limited, Dublin (Ireland) | Verify the contracting entity in the Firebase/Cloud terms of the project; the Product Owner confirmed the data processing terms were accepted |
| Geocoding | komoot GmbH, Schönefeld (public Photon instance) | Review before a managed launch |
| Payment | Google Play Billing for the planned Android Cloud sale | Confirm the checkout seller, release, data declarations and licence-test purchase before enabling sales |
| Logs | 30 days | Confirm the real rotation of application, Docker and proxy logs |
| Supervisory authority | The state data protection authority of the controller's seat (Saarland) | Verify the address with the authority |
| Data protection officer | None designated | Open legal question: Art. 37 may apply because of the special-category content; decide in the legal review |

For the planned Hetzner media rollout (#1595), confirm the contracted processor, bucket, replica and backup regions, access arrangements, deletion of noncurrent versions and an independent restore before sending production media. Track these separately from the netcup application and database hosting.

## Product Owner decisions of 2026-12-06 (draft-24)

Taken for the Google Play setup (privacy policy URL and Data safety form) and the greenfield
`eimir-prod` instance that replaces the instance behind `app.eimir.de` without a data migration.
Draft-24 describes that target state.

| Decision | Applied in | Note for the legal review and operations |
| --- | --- | --- |
| Remove the Art. 9 legal-basis placeholder; no Art. 9 consent flow („viel zu hypothetisch“) | § 7 | § 7 now states that eimir. asks for no special-category data, that mood/battery are freely chosen mood statements with same-day deletion, and that content is processed only to provide the service (Art. 6(1)(b)). Residual risk: see open decision 1 |
| Backups and a later media mirror as a recipient category, no provider name | §§ 16.3, 20, 21.1 | Changing the backup target inside the EU needs no new text. A target outside the EU, or a provider that is not a processor under Art. 28 (except storage on the operator's own hardware), needs a new version |
| Backup retention 14 days | §§ 16.3, 22 | Set `EIMIR_ACCOUNT_DELETION_BACKUP_RETENTION_DAYS=14`; prune database dumps after 14 days; configure the media mirror so deletions reach it within 14 days |
| Google Photos available | § 10.3 | The flow is described as available with Pro; see the inventory row for the remaining code gate |
| Hosting at Hetzner, Nuremberg (NBG1, Germany) — **corrected on 2026-12-07**, see [Publication decision of 2026-12-07](#publication-decision-of-2026-12-07) | §§ 20, 21.1 | Now: netcup (Vienna) for app, database and mail server; Hetzner NBG1 for media only |
| Effective date = date of publication | Header | `[[EFFECTIVE_DATE]]` stays the only placeholder on purpose; the Product Owner enters the date in the publishing change together with `status: published` and `effective` |

Resolved on publication (2026-12-07): `EFFECTIVE_DATE` is 7 December 2026.

## Publication decision of 2026-12-07

The Product Owner decided on 2026-12-07 to put the privacy policy and the terms of use in
force once everything is adapted („ja, wenn du alles angepasst hast“). The publishing change
sets both documents to `status: published`, version `2026-12-07`, `effective: 2026-12-07`.

- **Legal review:** none was performed. The front matter says `legal_review: not-performed`.
  The texts are published on the Product Owner's own decision and responsibility; the
  judgment calls under [Limits of this review](#limits-of-this-review) and the open decisions
  below remain unconfirmed by a lawyer. A later review that changes the text needs a new
  version.
- **Effective date:** the day of the publishing pull request. If it merges on a later day,
  the date in both documents and the version ids move to the merge day before merging.
- **Terms of use placeholders** resolved in the same change: `SECURITY_CONTACT` → the contact
  address or GitHub private vulnerability reporting of `eimir-core` (enabled) with a link to
  its security policy; `NOTICE_EMAIL` → the contact address, which § 2 already names as the
  DSA point of contact; `NOTICE_IN_APP_PATH` → removed, because support reports are disabled
  on app.eimir.de (`supportReportsAvailable: false`) and the app has no notice entry point.
  Notices therefore go by e-mail only (Art. 16 DSA allows electronic submission). The Product
  Owner confirmed e-mail-only notices for § 9.2 on 2026-12-07.
- **Hosting correction (Product Owner, 2026-12-07):** the eimir-prod app and database servers
  run at netcup in the Vienna data centre (Austria); media storage (S3) runs at Hetzner,
  Nuremberg NBG1 (Germany). §§ 20 and 21.1 say so. The self-run mail server is named with the
  app servers at netcup, as before draft-24. Backups and the later media mirror stay a neutral
  recipient category (providers in the EU).
- **Facts that must hold for the published text to be true** (operations, not text): app,
  database and mail server at netcup Vienna, media in Hetzner Object Storage NBG1, backups
  only with EU providers and pruned after 14 days. A standby host or backup target outside
  the EU, or app servers moved to another provider, need a new version.

## Google API Limited Use disclosure (2026-12-08)

Google's OAuth app verification of the production Google Cloud project (Google Photos Picker
and Google Calendar, sensitive scopes only) expects the privacy policy to state that the use
and transfer of information received from Google APIs adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements. Version `2026-12-08` adds §§ 10.7 and 10.8:

- § 10.7 states the adherence and lists exactly which Google user data eimir. receives
  (selected photos and videos; calendar list, primary calendar id as account label, and the
  events eimir. itself created). The account label was not named before; it is stored
  encrypted in the connection payload and shown only to the connecting person.
- § 10.8 restricts use to user-facing features the person uses (photo import, calendar sync,
  and the normal eimir. features for imported photos and videos, like own uploads) and states, as
  already true per §§ 5.4, 11.3 and 17: no advertising, no sale, no AI model development or
  training, transfer only as the features need (Space members the person shares with,
  hosting processors of § 20, legal obligation), human reading only in the § 5.4 cases,
  which fall within the policy's exceptions (affirmative request, abuse/security
  investigation, legal compliance).
- No new processing is introduced; the text describes existing behaviour. The effective date
  moves to the merge day if the change merges later.

## Sign in with Apple (2026-12-09)

Product Owner decision of 2026-12-08: Sign in with Apple is offered next to Google and e-mail
on all surfaces (App Store Review Guideline 4.8). Version `2026-12-09` describes it:

- § 3.8 mirrors the Google paragraph (§ 3.7) and adds what differs: the name only on the first
  authorization, the private relay address and its forwarding, the encrypted refresh token kept
  only for revocation (unlink, Account deletion; App Store Review Guideline 5.1.1(v)), and the
  notifications through which Apple reports consent revocation or Apple Account deletion.
- § 20 lists Apple among the services a person calls up themselves; § 21.6 points to Apple's
  privacy policy for processing outside the EU. Apple acts as an independent controller for the
  sign-in, as Google does. No Data Privacy Framework certification of Apple is asserted because
  it was not verified.
- § 22 states the retention of the revocation token.
- Worded conditionally („Wird dir … angeboten“): the connection is off until the operator
  configures it (`docs/operations/sign-in-with-apple.md`); the Apple Developer account does not
  exist yet. The effective date moves to the merge day if the change merges on another day.

## App Store purchases (2026-12-10)

Billing strategy Slice 2: eimir. Pro can be bought in the iOS app through Apple's App Store,
mirroring Google Play. Version `2026-12-10` describes it:

- § 18 (renamed „… über Google Play und den App Store“) items 4–6 mirror items 1–3 for Apple:
  Apple Distribution International Ltd. (Cork) is the EEA contracting party and an independent
  controller for order and payment; eimir. sends Apple only the chosen product and the random
  purchase reference (`appAccountToken`); the backend asks Apple's App Store Server API for the
  subscription status with the StoreKit transaction ID, verifies Apple's signature and receives
  Apple's signed App Store Server Notifications; it stores a hash of the original transaction ID,
  product, plan, status, validity and auto-renewal. Item 7 states that one Space entitlement covers
  purchases from both stores.
  Source: `backend/src/eimir/billing/app_store.py`, `backend/src/eimir/billing/service.py`,
  `docs/operations/app-store-billing.md`.
- § 20 names Apple next to Google Play as purchase recipient; § 21.6 extends the Apple pointer
  to purchases; § 22 names Apple's own retention for orders in the Apple Account.
- Worded conditionally („Wird dir … angeboten“): the App Store channel is off until the operator
  configures it; the Apple Developer account does not exist yet. The effective date moves to the
  merge day if the change merges on another day.

## Browser sign-in retention (2026-12-13)

§ 15.2 said the Web app keeps the sign-in in the browser's session storage until sign-out or
until the tab is closed. Since #103 a browser stays signed in until sign-out (Product Owner
decision, 2026-12-13). Version `2026-12-13` describes it:

- The Web app keeps the session record (account view, tokens, Space id) in the origin's
  `localStorage` in addition to the tab's `sessionStorage`. Closing the tab or the browser keeps
  it. Sign-out, account deletion and a rejected refresh remove it; a record whose refresh
  credential has expired is removed on the next page load. Source:
  `web/src/client/browserSessionRetention.ts`, `web/src/client/sessionPersistence.ts`.
- The session lifetime is unchanged and already stated in § 3.4 and § 22 (60 days without use,
  180 days at most); § 15.2 points to § 3.
- The sentence advises signing out on a device other people use. That is guidance, not a
  description of processing.
- The native apps and demo mode do not use the retained record. The sentence still names only
  the Android app for the encrypted native storage; the iOS app is not named there. That gap is
  older than this version and is left for a separate change.
- No recipient, purpose or category of data changes: the record stays on the person's device.
  Whether this is a material change under § 25, which promises notice in advance, is a Product
  Owner decision; this version gives no separate notice.
- The effective date moves to the merge day if the change merges on another day.

## iOS sign-in storage (2026-12-14)

§ 15.2 named only the Android app for the native storage of the sign-in, although the iOS app
is in the App Store since 2026-12-11. Version `2026-12-14` adds it (Product Owner decision,
2026-12-13). The product is unchanged.

- The iOS app keeps the session record as a generic-password item in the Keychain, one item
  per instance address. The Keychain is encrypted by iOS. Source:
  `ios/App/App/IosSessionStorage.swift`.
- The item is written with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`: it is not part
  of iCloud Keychain and is not restored to another device. The sentence states this as "is
  not transferred to other devices".
- The item is removed on sign-out (`clear`). A Keychain item can outlive an uninstall; the app
  deletes one left by an earlier installation on its first start (`clearPriorInstallation`).
  The policy does not describe this.
- Not changed and still Android-only: § 15.3 says that the Android app excludes its data from
  automatic device backups. What an iOS device backup contains of the app's other local data
  has not been reviewed.
- No recipient, purpose or category of data changes. The effective date moves to the merge
  day if the change merges on another day.

## iOS push notifications (2026-12-11)

The iOS app delivers push notifications through the Apple Push Notification service; § 12 named
Android (Firebase Cloud Messaging, UnifiedPush) only. Version `2026-12-11` describes it:

- § 12.3 says push exists in both apps and is off until switched on and allowed by the device;
  the FCM/UnifiedPush sentence is now scoped to the Android app.
- § 12.5 (new; the legal-basis item moves to 12.6): what Apple receives. Unlike the Android wake
  signal, the APNs request is a visible alert with fixed neutral text (`push.neutral`,
  „Du hast neue Nachrichten.“ / "You have new messages.") plus the random `notificationId` and
  `activationId`, sent to the device token that iOS issues; no names, account data or Space
  content. The app loads the notification from the server only when it is opened. Switching push
  off or signing out marks the endpoint disabled (`revoke_endpoint`, no further sends) and the app
  calls `unregisterForRemoteNotifications`; Account deletion deletes the endpoint row with the
  token. Source: `backend/src/eimir/engagement/apns_push.py`, `backend/src/eimir/engagement/push.py`
  (`revoke_endpoint`), `backend/src/eimir/identity/deletion.py`, `ios/App/App/IosPush.swift`.
- § 20 lists Apple for APNs delivery; § 21.6 extends the Apple pointer to delivery data.
- Apple's role: worded as processing „in eigener Verantwortung“, consistent with the Sign in with
  Apple and App Store paragraphs. No data processing agreement with Apple for APNs is in place; APNs use is governed by the
  Apple Developer Program License Agreement. Whether APNs is better classified as a processor
  (as Firebase Cloud Messaging is in § 20) is an open point for a legal review. No Data Privacy
  Framework certification of Apple is asserted.
- Worded for the iOS app as such: APNs is configured per operator (`EIMIR_PUSH_APNS_*`); the Apple
  Developer account does not exist yet, so there is no published iOS app. The effective date moves
  to the merge day if the change merges on another day.

## Self-review (2026-11-06)

The Product Owner asked the drafting agent to review the draft itself. The
review checked the mandatory information, re-verified the riskiest factual
claims against the code and verified the legal status of every adequacy
decision and statute the draft relies on. Its limits are stated at the end of
this section.

### Mandatory information

| Requirement | Draft | Result |
| --- | --- | --- |
| Controller identity and contact (Art. 13(1)(a)) | § 1 | Placeholders |
| DPO contact (Art. 13(1)(b)) | § 1.3 | Depends on decisions 2 and 3 |
| Purposes and legal basis (Art. 13(1)(c)) | §§ 3–19 | Present for every purpose; draft-2 adds presence, retained shared content and map tiles |
| Legitimate interests (Art. 13(1)(d)) | §§ 3.5, 4.4, 4.8, 8.2, 9.2, 9.4, 16.4, 19.7 | Stated for every use of lit. f |
| Recipients (Art. 13(1)(e)) | § 20 | Complete for the current flows (CSP and dependency review) |
| Third-country transfers (Art. 13(1)(f)) | § 21 | Both adequacy decisions verified as current |
| Storage period or criteria (Art. 13(2)(a)) | §§ 3–16, 19, 22 | Concrete periods bound to the code by `test_privacy_policy_statements.py`; logs and backups are placeholders |
| Rights, withdrawal, complaint (Art. 13(2)(b)–(d)) | §§ 23, 24 | Present; the objection right is separate and bold (Art. 21(4)) |
| Requirement to provide data and consequences (Art. 13(2)(e)) | § 3.6 | Present; the Cloud display name is optional |
| Automated decisions and profiling (Art. 13(2)(f)) | § 11 | No Art. 22 decisions; only tag proposals remain (the weekly brief was removed, #2210) |
| Data from other sources (Art. 14) | §§ 2.1, 8.4 | Partner: own notice at signup (Art. 14(5)(a)); third persons: public notice and rights path (Art. 14(5)(b)) |
| Transparency (Art. 12) | whole notice | Layered summary, plain language; German only (decision 6) |
| Device storage and access (§ 25 TDDDG) | §§ 9.2, 12.5, 15, 19.7 | Strictly necessary items under § 25(2) no. 2; Android photo location under § 25(1) |

### Changes in draft-2

- Summary: no unqualified claim that content is never looked at; § 5.4 lists
  the exceptions.
- Grammar in §§ 4.2 and 4.3 and in the summary.
- § 2.4: adults only, as in terms § 4.
- § 4.4: presence based on legitimate interest, with objection (decision 10).
- § 4.8: legal basis for keeping a leaver's shared content, deletion before
  leaving and an objection path (decision 15).
- § 5.2: voice notes are media objects and are encrypted like photos and videos.
- § 7: indirect revelation (C-184/20) and check-in values; no diagnoses or
  personality traits.
- § 8.4: Art. 14 path for people who appear in content without using eimir.
- § 9.2: Android photo location only with the user's permission and the
  consequence of declining.
- § 9.4: map tiles under legitimate interest instead of contract necessity
  (decision 4).
- § 11.1: tag proposals only; the weekly brief and the weekly AI review were
  removed (#2203, #2210).
- § 16.1: the application log has no IP address; Web server and ingress logs
  may contain it.
- § 16.3: restore order as in `ACCOUNT-DELETION-RETENTION.md` § 7.3.
- § 18: invoices are kept for eight years since 1 January 2025.
- § 20: FCM as processor; UnifiedPush as a service the user chooses.
- § 24: examples of processing the user can object to.

### Legal status verified on 2026-11-06

- **UK adequacy:** renewed on 19 December 2025 until 27 December 2031.
- **EU-U.S. Data Privacy Framework:** in force. The General Court dismissed
  Latombe (T-553/23, 3 September 2025); the appeal C-703/25 P is pending.
  Re-check at publication and keep standard contractual clauses as fallback.
- **Digital Omnibus (GDPR amendments, 2025/0360(COD)):** not adopted. The
  Council agreed its mandate on 21 October 2026; the Parliament position is
  pending. The current GDPR text applies (decision 17).
- **CJEU C-492/23 Russmedia (Grand Chamber, 2 December 2025):** a platform
  operator is a controller of personal data in user content, including Art. 9
  data, regardless of knowledge; hosting liability exemptions do not displace
  GDPR duties. This supports decision 1.
- **Retention of invoices and accounting vouchers:** eight years since
  1 January 2025 (Viertes Bürokratieentlastungsgesetz; § 147 AO, § 257 HGB,
  § 14b UStG); books and financial statements remain ten years.

### Limits of this review

The review checks completeness, accuracy against the repository and internal
consistency, and applies case law and guidance known to the drafting agent. It
is not legal advice, carries no professional liability and can miss newer
developments. Decisions 1, 2, 3, 4 and 15 are judgment calls with real
liability: the Product Owner decides them, and a lawyer or the data protection
officer should confirm them before publication.

## Open decisions before publication

1. **Special categories (Art. 9 GDPR).** Couple content can directly or
   indirectly reveal sexual orientation (a Space with a same-sex partner), sex
   life, health (illness, pregnancy, mood/energy check-ins) and beliefs. Photos
   can be marked as sensitive. The CJEU reads Art. 9 broadly: indirect
   revelation suffices (C-184/20, 1 August 2022), an operator that processes
   data revealing such information processes special categories regardless of
   its purpose (C-252/21, 4 July 2023; C-21/23, 4 October 2024), and a platform
   is a controller of special-category data in user content even without
   knowledge (C-492/23, 2 December 2025). Art. 9(2) has no contract-necessity
   ground; „manifestly made public“ does not apply to a private Space.
   **Recommendation:** treat the processing as Art. 9 processing and rely on
   explicit consent (Art. 9(2)(a)). The product is built for intimate content,
   and two flows reveal special categories in structured form: the couple
   pairing and the Vibe/Energy check-ins with their weekly evaluation. The
   consent needs its own unticked checkbox at Cloud account creation, separate
   from the terms acceptance (Art. 7(2)), a versioned record like the terms
   acceptance, and withdrawal in the settings. Because the service cannot run
   without this processing, conditioning the contract on it is permissible
   (Art. 7(4)), and withdrawal ends the account with the deletion semantics of
   § 22. § 7.3 then names this consent and its withdrawal. This is a product
   change and is not part of this draft; the placeholder keeps the notice
   unpublishable until it exists. Residual risk: special-category data of
   third persons (no consent possible) and of a leaver in retained shared
   content (decision 15). The one-time message consent copy itself says that
   messages can contain intimate texts, photos or audio, and its per-device
   reception opt-in is an existing affirmative step the review may assess.
   **Product Owner decision of 2026-12-06:** no Art. 9 consent flow; the
   placeholder is removed (draft-24). § 7 relies on Art. 6(1)(b) and states
   that no feature asks for or requires special-category data. **Residual
   risk, accepted by the Product Owner:** under the CJEU case law above,
   content that reveals special categories is Art. 9 data whatever the
   purpose, and Art. 6 alone does not lift the Art. 9(1) prohibition. A
   supervisory authority or court may therefore find the processing of such
   content without an Art. 9(2) ground unlawful. Re-check if the Digital
   Omnibus (decision 17) changes Art. 9.
2. **Data protection impact assessment (Art. 35 GDPR).** **Recommendation:**
   carry one out before launch. The processing meets several criteria of the
   EDPB-endorsed WP248 rev.01: data of a highly personal nature (shared
   diaries and life-logging, criterion 4), innovative technology (local LLM,
   criterion 8), evaluation of personal aspects (criterion 1, no longer met since Einblicke was removed, #2210) and,
   with growth, large scale (criterion 5). Two criteria usually require a
   DPIA. The German supervisory authorities' list for the private sector also
   names AI that evaluates personal aspects.
3. **Data protection officer.** If a DPIA is required, § 38(1) sentence 2 BDSG
   requires a DPO regardless of head count; at scale, Art. 37(1)(c) GDPR may
   require one anyway. The controller's owner or managing director cannot be
   the DPO (conflict of interest); an external DPO is common. The DPO can also
   confirm this notice and decisions 1 and 4.
4. **Roles and contracts of third parties.** Hoster and mail provider are
   processors (Art. 28). Firebase Cloud Messaging: Google acts as processor
   under the Firebase Data Processing and Security Terms; accept them in the
   operator's Firebase project and record that. Photon: the public demo
   instance has no agreement and no SLA; use an operator-run instance before
   launch. OSM tiles: direct browser requests give the user's IP address to the
   OpenStreetMap Foundation in the UK. A German court denied a legitimate
   interest for comparable third-party font requests when self-hosting was
   possible (LG München I, 20 January 2022, 3 O 17493/20). Serve tiles through
   an operator proxy or self-hosted tiles before launch, after a reuse review;
   §§ 9.4, 20, 21 and 24 then change. The OSMF tile usage policy also limits
   production volume.
5. **Third-country transfers.** Verified on 2026-11-06 (see above); re-check
   both adequacy decisions and CDN locations at publication.
6. **Language.** **Recommendation:** publish an English version before the
   Cloud launch if the English UI is offered there (Art. 12; WP260 rev.01,
   para. 13).
7. **Google Photos.** Product Owner decision of 2026-12-06: available
   (draft-24, § 10.3), enabled in production from the start. The production
   gate `google_import_available()` in
   `backend/pro/src/eimir_pro/photo_sources/service.py` still returns `False`
   (#1467), so only accounts in `EIMIR_GOOGLE_PHOTOS_TEST_ACCOUNT_EMAILS` can
   import; § 10.3 is worded conditionally so it stays true either way.
8. **Pro purchases.** Section 18 describes the Android flow and store roles conditionally until purchases are offered. Verify the actual checkout and store disclosures before enabling purchases.
9. **Terms acceptance after account deletion.** The record is deleted with the
   Account today. **Recommendation:** keep that; once Pro exists, the billing
   records kept under tax law document the contract.
10. **Partner presence.** „Jetzt da / vor Kurzem da“ is always on and has no
    personal switch; draft-2 bases it on legitimate interest with objection.
    `docs/PRIVACY-MODEL.md` (Location) says presence is off by default; that
    refers to location presence, but the wording invites confusion.
    **Recommendation:** add a personal switch. It makes the objection
    self-service and matches terms § 8.2.
11. **Daily check-in history.** Resolved by removal: the Product Owner removed
    and deferred Einblicke on 2026-11-22 (#2210). Every Space keeps check-ins
    only for the current Space day; the hourly cleanup deletes earlier rows,
    the recap good-days counts and the retained ratings are deleted as well.
    Draft-9 updates §§ 4.5, 11.1 and 22. The legal review of the 90-day history
    (closed PR #2209, summarised in #2210) applies if a history returns: it is
    health-related special-category data and needs explicit consent.
12. **Change notification.** **Recommendation:** use the channel of the terms
    changes (email and in-app), without acceptance.
13. **One-time messages in Cloud backups.** The canonical dump excludes the
    message and device tables, but Cloud relies on managed database snapshots
    that may contain opaque envelopes until their retention ends. Confirm that
    this matches section 6 and the backup horizon.
14. **Photo places default ON (Art. 25(2) GDPR).** Privacy by default favours
    opt-in for optional processing. The Product Owner decision (#1459) is
    defensible because the partner already receives the original with its
    EXIF, but consider a one-time hint when the first place is derived.
15. **Shared content after leaving or account deletion.** The leaver's shared
    content stays with the partner (§§ 4.8, 22) on the partner's legitimate
    interest; the leaver can object. For intimate images, German courts grant
    the depicted person a deletion claim after the relationship ends (BGH,
    13 October 2015, VI ZR 271/14). With Art. 9 consent (decision 1, not adopted),
    withdrawal or deletion also removes the ground for the leaver's
    special-category data in retained content. **Recommendation:** offer to
    remove one's own photos, videos and other authored shared content when
    leaving or deleting the account, and keep a support path for content the
    partner authored.
16. **Restore and individually deleted content.** The reconciliation journal
    re-applies Account deletions only. Restoring an older backup can bring back
    individually deleted items. Journal item deletions as well, or describe the
    behaviour in § 16.3.
17. **Digital Omnibus.** If the GDPR amendments are adopted, re-check the
    Art. 9 scope and the information duties.
18. **Support reports (#2189, draft-10).** § 19.2–19.7 describe the in-app
    problem and feedback reports. Points for the legal review: the split legal
    basis (contract for problem reports, legitimate interest for feedback), the
    reading of app and device facts at send time under § 25(2) no. 2 TDDDG.
    The Product Owner decided on 2026-11-24 that no separate consent or
    special handling is planned for special-category content someone might
    type into the optional note, because it will not be solved technically.
    **Implemented (#2245, draft-12; Product Owner decision of
    2026-11-24 on the recommendation):** the operator-provided personal copy
    (§ 14) carries the requester's own reports and replies, so Art. 15 and
    Art. 20 are served completely; the shared copy never does, and the
    operator's ticket link is not part of it. Draft-13 adds one sentence to
    § 19.4: the operator may create a technical ticket without the person's
    text. The tracker (GitHub Issues) receives technical, pseudonymous data
    (report id, request id). Product Owner decision of 2026-11-24: the
    drafted wording stays as it is; no further legal review is made a
    precondition for enabling `EIMIR_SUPPORT_REPORTS_ENABLED`. Draft-14 distinguishes the original report from the optional GitHub ticket. The application only removes the local link; the operator must check access to the target repository, the applicable contract/transfer terms and how identifying ticket data will be removed on GitHub, including when handling a deletion request.

## Related follow-ups outside this draft

- Imprint (`[[IMPRINT_URL]]`).
- If OIDC sign-in is enabled for Cloud, add a section for the identity provider.
