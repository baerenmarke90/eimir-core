# Google and passkey sign-in: operator set-up (#58, #630)

What an operator of eimir. Cloud configures so that "Continue with Google" and passkeys work in
the browser and in the Android app. The code is ready; nothing below can be done from the
repository because it lives at Google, in the Play Console, or in the hosting layer.

## 1. Google (OpenID Connect)

1. In the Google Cloud console create a project and an OAuth consent screen for eimir.
   Scopes: `openid`, `email`, `profile` only.
2. Create an OAuth client of type **Web application**.
   - Authorized redirect URI: `https://<managed origin>/auth/oidc/google` (for example
     `https://app.eimir.de/auth/oidc/google`).
   - The Android app uses the **same** address. It is a verified Android App Link
     (`/auth/oidc/` is registered in the manifest), so the app needs no custom URI scheme and no
     second Google client.
   - The iOS app uses the same address too. Google refuses sign-in inside the app's web view
     (`disallowed_useragent`), so the app opens Google in the system authentication session
     (`ASWebAuthenticationSession`, `ios/App/App/IosWebAuthSession.swift`). The session ends at this
     HTTPS address, which the app may claim through `webcredentials:app.eimir.de` (iOS 17.4 and later;
     it needs the served `apple-app-site-association`). Older iOS versions open Safari and return
     through the Universal Link `/auth/oidc/*`. Google Calendar and Google Photos open in the
     in-app Safari view and return through `de.eimir.app://` as on Android (`CFBundleURLTypes`).
   - Confirming an account deletion with Google takes the same route in both apps: the server
     sends the app to the `android_redirect_uri`, and the waiting re-authentication claims that
     return so the sign-in intake leaves it alone. Apple keeps its native sheet on iOS.
3. Put the client into `EIMIR_OIDC_CONNECTIONS` (see `deploy/cloud-managed.env.example`):
   `provider` `google`, `issuer` `https://accounts.google.com`, `client_id`, `client_secret`,
   `redirect_uri` and `android_redirect_uri` both the address above. Without
   `android_redirect_uri` the app does not offer Google.
4. Restart the backend. The sign-in screen shows the Google button once
   `GET /api/v1/instance/status` lists the connection.

Google signup on Cloud needs `account_creation` self-service (the default on Cloud); a new Account
needs the verified address Google reports and the accepted terms of use. An address that already
has an Account is never merged: the person signs in another way and links Google in Settings.

Sign in with Apple is configured the same way, as a second provider; see
[`sign-in-with-apple.md`](sign-in-with-apple.md).

## 2. Passkeys in the browser

Set `EIMIR_WEBAUTHN_RP_ID` to the registrable domain of the managed origin (for example
`eimir.de`) when passkeys should work on more than one host, otherwise the host of
`EIMIR_PUBLIC_BASE_URL` is used. List every web origin in `EIMIR_WEBAUTHN_ORIGINS`.

## 3. Passkeys in the Android app (Credential Manager)

The app asks Android Credential Manager directly, so the relying party must trust the app:

1. **Digital Asset Links.** The file `https://<rp id host>/.well-known/assetlinks.json` must
   contain, besides the existing `delegate_permission/common.handle_all_urls` statement, a
   statement with the relation `delegate_permission/common.get_login_creds` for the same
   package (`de.eimir.app`) and the same signing-certificate SHA-256 fingerprints. Use the Play App
   Signing certificate for store builds and the test-channel certificate for test builds.
   **Play Console can hold several app-signing certificates.** After a key upgrade, *App integrity → App
   signing* shows the key in use (a classic certificate and, for a quantum-ready key, a post-quantum
   certificate) and the previous app-signing keys. List every SHA-256 that *Copy all certificate
   fingerprints* returns: a device presents the upgraded key or the previous one depending on its Android
   version. The snippet Play Console shows under *Digital Asset Links JSON file* named only the previous
   key on 2026-12-10, and a file with only that key left the store build without verified App Links and
   without passkeys. Re-read the page before every store release.
2. **Accepted origin.** A ceremony started by a native app carries the origin
   `android:apk-key-hash:<base64url of the SHA-256 of the signing certificate>`. Add that origin
   for each signing certificate to `EIMIR_WEBAUTHN_ORIGINS`, next to the web origin(s):
   `["https://app.eimir.de","android:apk-key-hash:<hash>"]`.
3. Credential Manager needs a credential provider: Android 14 and newer ship one, older versions
   use Google Play services. Where none is present the app hides the passkey buttons.

For `app.eimir.de` the served file is kept in
[`deploy/app-links/app.eimir.de.assetlinks.json`](../../deploy/app-links/app.eimir.de.assetlinks.json).
The operator's proxy answers `/.well-known/assetlinks.json` with exactly that content; the Web image does
not serve it. `python3 scripts/android_asset_links.py check` rejects a malformed fingerprint, a leftover
placeholder or a missing relation, and `python3 scripts/android_asset_links.py origins` prints the complete
`EIMIR_WEBAUTHN_ORIGINS` value (web origin plus one `android:apk-key-hash:` origin per certificate),
so the base64url value is derived, never typed by hand. Fingerprints are public; the value contains no
secret.

When adding a passkey in the app fails, Settings tells the causes apart (message keys in
`web/src/i18n/locales/accountSettings.ts`):

- `accountSettings.passkeyAppNotLinked` (bridge code `NOT_TRUSTED`): Android refused the ceremony
  because `assetlinks.json` has no `get_login_creds` statement for the installed package and
  signing certificate (step 1).
- `accountSettings.passkeyServerRejected` (`PASSKEY_CEREMONY_INVALID` from the finish call): the
  platform created the passkey, but the origin is not in `EIMIR_WEBAUTHN_ORIGINS` (step 2).
- `accountSettings.passkeyAlreadyOnDevice` (`ALREADY_REGISTERED`): this device already stores a
  passkey of the Account.
- The generic `accountSettings.methodFailed` remains for every other failure.

Passkeys created in the browser and in the app use the same relying party and are listed together
in Settings, Sign-in methods.

### Reading a rejected ceremony in the server log (#78)

The client gets one answer for every rejected ceremony (`422` with `PASSKEY_CEREMONY_INVALID`), so
that a caller learns nothing. The server log names the cause. Every rejection writes exactly one
line from the logger `eimir.auth.passkeys`, level `INFO`, with one of these messages:

- `passkey registration rejected` (adding a passkey),
- `passkey authentication rejected` (signing in),
- `passkey recent authentication rejected` (confirming a sensitive action).

In the JSON log format of a production deployment the cause is the field `extra.reason`:

| `reason` | Meaning | What to check |
| --- | --- | --- |
| `UNEXPECTED_ORIGIN` | The origin the client reported is not in `EIMIR_WEBAUTHN_ORIGINS`. The line also carries `extra.origin`, the reported origin | Compare `extra.origin` with the value the API container runs with. For an `android:apk-key-hash:` origin a signing certificate is missing (step 2 above); a changed value needs a restart of the API container |
| `UNEXPECTED_RP_ID` | The passkey was made for another relying party than `EIMIR_WEBAUTHN_RP_ID` | The RP ID setting and the domain the client used |
| `UNKNOWN_CHALLENGE` | The challenge was never issued, is older than five minutes, was already used, or belongs to another Account or session | Usually a repeated or slow attempt; many lines point to a client that sends a response twice |
| `UNKNOWN_PASSKEY` | No Account holds this passkey, for example after it was removed in Settings while the password manager kept it | Nothing on the server; the person removes the stale passkey from the password manager |
| `FOREIGN_PASSKEY` | A confirmation was answered with a passkey of another Account | Nothing on the server |
| `ALREADY_REGISTERED` | The passkey to add is already stored, for this or another Account | Nothing on the server |
| `ACCOUNT_INACTIVE` | The passkey is known, its Account is disabled. This case answers `401` with `PASSKEY_UNKNOWN`, as before | The Account's state in ServerAdmin |
| `SIGNATURE` | The signature does not match the stored public key | A damaged or replaced passkey; the person adds a new one |
| `COUNTER` | The signature counter did not advance, which can mean a copied authenticator | Treat as a security signal for this passkey |
| `USER_NOT_PRESENT`, `USER_NOT_VERIFIED` | The authenticator reported no user presence, or no user verification where a confirmation requires it | The device's screen lock or biometrics |
| `UNEXPECTED_CEREMONY_TYPE` | A registration response was sent to a sign-in, or the other way round | A client defect |
| `ATTESTATION` | The attestation of a new passkey is missing, unsupported or not verifiable | The authenticator model |
| `MALFORMED_RESPONSE` | The submitted structure cannot be decoded | A client defect or a probing caller |
| `UNCLASSIFIED` | The WebAuthn library rejected the response with a message this server has no reason for yet | Add the message to `_LIBRARY_REASONS` in `backend/src/eimir/auth/passkeys.py` |

The line carries no credential ID, public key, signature, challenge, user handle or Account
identifier of its own; a request that was already signed in keeps the request context every log
line has. `extra.origin` is the only caller-controlled text: it is cut to 255 characters, loses
every non-printable character, and is a field, never part of the message. The text log format of
a development run prints the message without the fields; set `EIMIR_LOG_FORMAT=json` to see them.

Find the lines of one evening, for example:

```sh
docker logs --since 2h <api container> 2>&1 | grep '"logger": "eimir.auth.passkeys"'
```

## 4. The iOS app: Universal Links and HTTPS callbacks

The iOS app declares `applinks:app.eimir.de` and `webcredentials:app.eimir.de` in
`ios/App/App/App.entitlements` (`com.apple.developer.associated-domains`). iOS acts on them only
when `https://app.eimir.de/.well-known/apple-app-site-association` names the app as
`<Apple Team ID>.de.eimir.app`:

- `applinks` opens the same identity, plan and date ideas links in the app as Android's App Links
  (`/auth/signup`, `/auth/magic-link`, `/auth/invitation`, `/auth/verify-email`, `/auth/recovery`,
  `/auth/oidc/*`, `/p/*`, `/plan/ideas`). A unit test keeps this list equal to the verified paths in
  `AndroidManifest.xml`. `https://app.eimir.de/plan/ideas` is the deep link of App Store In-App
  Events about date ideas (#63); without the app it opens the web date ideas screen.
- `webcredentials` lets the app's Google sign-in session claim the HTTPS return
  `https://app.eimir.de/auth/oidc/google` (iOS 17.4 and later). Without it the session refuses to start.
- `webcredentials` is also what ties the app to the relying party for passkeys (below).

### Passkeys in the iOS app (#77)

The app runs passkey ceremonies through the system sheet (`AuthenticationServices`,
`ios/App/App/IosPasskeys.swift`) behind the same bridge contract as the Android app. Nothing is
configured for it beyond the `webcredentials` entry and the served file above:

- The relying party is the one the server sends (`EIMIR_WEBAUTHN_RP_ID`, by default the host of
  `EIMIR_PUBLIC_BASE_URL`). iOS runs the ceremony only when that host is one of the app's
  `webcredentials` domains.
- iOS signs the relying party's HTTPS origin (`https://app.eimir.de`), not an app-specific one, so
  `EIMIR_WEBAUTHN_ORIGINS` needs no entry for the iOS app. This follows Apple's documentation and is
  confirmed by the device check; a rejected ceremony would show `UNEXPECTED_ORIGIN` with the
  reported origin in the server log.
- A passkey created in the browser or in the Android app works in the iOS app when the person's
  credential provider holds it on the device, and the other way round.
- What differs from Android: without a passkey on the device the system sheet offers one from a
  nearby device, and the app shows no message of its own; an app that is not associated with the
  relying party fails with the general message. Before iOS 17.4 the platform cannot be told which
  passkeys already exist, so adding a second one for the same Account replaces the first on the
  device; the older entry stays in Settings until the person removes it.
- The apps do not offer a passkey as the confirmation before deleting an Account, on iOS as on
  Android.

The versioned file is
[`deploy/app-links/app.eimir.de.apple-app-site-association.json`](../../deploy/app-links/app.eimir.de.apple-app-site-association.json).
It names the app as `CD289NT35M.de.eimir.app`: `CD289NT35M` is eimir.'s Apple Team ID
(Apple Developer → Membership details). The Team ID is public; it is part of every signed app.
Until the proxy serves the file nothing changes: without a served file iOS ignores the entitlement,
and simulator builds are not signed.

1. `python3 scripts/apple_app_site_association.py check` must pass on the versioned file. It rejects
   a malformed Team ID and the former marker `PLACEHOLDER-APPLE-TEAM-ID`.
2. The operator's proxy serves the file next to `assetlinks.json` (the Web image does not serve
   `/.well-known/`): at the exact path `/.well-known/apple-app-site-association` (no extension), status 200
   with no redirect, `Content-Type: application/json`, no authentication. In the OpenResty / Nginx Proxy
   Manager host for `app.eimir.de`, an additional location does this:

   ```nginx
   location = /.well-known/apple-app-site-association {
       default_type application/json;
       return 200 '<content of the versioned file on one line>';
   }
   ```

3. Check the served copy and Apple's CDN copy (Apple fetches it on install and update):

   ```powershell
   curl.exe -sI https://app.eimir.de/.well-known/apple-app-site-association
   curl.exe -s https://app-site-association.cdn-apple.com/a/v1/app.eimir.de
   ```

The provisioning profile must include the *Associated Domains* capability (eimir-pro
`docs/IOS-TESTFLIGHT.md`, App ID set-up).

## Not covered by CI

A real Google round trip and a real passkey ceremony need a configured client, a verified
`assetlinks.json` and a device. Verify on the Pixel: sign in with Google from a cold start of the
app, link and unlink Google in Settings, add a passkey, sign in with it after signing out.

The iOS passkey ceremony needs a signed build with the associated domain, so the simulator build
in CI cannot run it. CI compiles the bridge and checks its JSON translation
(`ios/scripts/passkey-codec-check.swift`). Verify on an iPad or iPhone with the TestFlight build:
add a passkey in Settings, sign out, sign in with it, remove it; then sign in with a passkey that
was created in the browser.
