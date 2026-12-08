# Sign in with Apple: operator set-up

What an operator of eimir. Cloud configures so that "Mit Apple anmelden" works in the browser,
in the Android app and in the iOS app. The code is ready and **off by default**: without the
configuration below no Apple button appears anywhere. Nothing here can be done from the
repository; it lives in the Apple Developer account and in the hosting layer.

Product Owner decision of 2026-12-08: Sign in with Apple is offered as a sign-in and
registration method next to Google and e-mail, on all surfaces, as the first step towards the
iOS release (App Store Review Guideline 4.8 requires an equivalent privacy-focused login when
Google sign-in is offered).

The examples use the production origin `https://app.eimir.de`. Replace it for another
deployment.

## 1. Apple Developer account (Certificates, Identifiers & Profiles)

The account (organization) does not exist yet. Once it does:

1. **App ID** `de.eimir.app` (already the bundle ID of the iOS app): enable the capability
   **Sign in with Apple** and keep it the primary App ID ("Enable as a primary App ID").
2. **Server-to-server notifications.** In the Sign in with Apple configuration of that App ID set
   the endpoint to
   `https://app.eimir.de/api/v1/auth/oidc/apple/notifications`.
   Apple then reports when a person stops using Sign in with Apple for eimir., deletes their
   Apple Account, or turns relay forwarding off or on.
3. **Services ID** for the web flow, for example `de.eimir.app.signin`. Enable Sign in with
   Apple, select `de.eimir.app` as the primary App ID and configure:
   - Domains and Subdomains: `app.eimir.de`
   - Return URLs: `https://app.eimir.de/api/v1/auth/oidc/apple/return`

   Apple sends the result as a form POST to that API address. It forwards the browser to
   `https://app.eimir.de/auth/oidc/apple`, the same return page Google uses, which is also the
   verified Android App Link (`/auth/oidc/` is registered in the Android manifest). The Android
   app therefore uses the same Services ID and Return URL; it needs no custom URI scheme.
4. **Key.** Create a key with **Sign in with Apple** enabled, linked to `de.eimir.app`.
   Download the `.p8` file (Apple offers it exactly once) and note the **Key ID**. The
   **Team ID** is shown in the account membership details. The key is a secret: it never goes
   into a repository, a ticket or a chat.
5. **E-mail relay.** People may hide their address behind
   `…@privaterelay.appleid.com`. Apple delivers mail to such an address only from registered
   senders. Under *Services → Sign in with Apple for Email Communication* register the sending
   domain and the exact sender address of `EIMIR_MAIL_FROM` (for example `no-reply@eimir.de`).
   The domain must pass SPF, and Apple recommends DKIM. Without this, sign-in links,
   notifications and other mail to relay addresses are not delivered.

## 2. Server configuration

1. Put the `.p8` file on the server, readable only by the backend container, and mount it
   read-only into the `api` service, for example at `/run/secrets/apple-sign-in.p8`.
   Settings validation never reads it; the backend reads it only when it signs a request to
   Apple, so a missing or unreadable file shows up as a failed Apple sign-in (logged as
   `apple client secret unavailable`) without naming the path.
2. Add the connection to `EIMIR_OIDC_CONNECTIONS` (see `deploy/cloud-managed.env.example`),
   next to Google:

   ```json
   {"id":"apple","provider":"apple","issuer":"https://appleid.apple.com",
    "client_id":"de.eimir.app.signin",
    "redirect_uri":"https://app.eimir.de/api/v1/auth/oidc/apple/return",
    "android_redirect_uri":"https://app.eimir.de/api/v1/auth/oidc/apple/return",
    "apple_return_uri":"https://app.eimir.de/auth/oidc/apple",
    "apple_team_id":"<Team ID>","apple_key_id":"<Key ID>",
    "apple_private_key_file":"/run/secrets/apple-sign-in.p8",
    "ios_client_id":"de.eimir.app"}
   ```

   - `id` must be `apple`: the Return URL and the notification endpoint contain it.
   - `client_secret` is not allowed: the backend signs a short-lived ES256 client secret per
     request with the key.
   - Without `android_redirect_uri` the Android app does not offer Apple; without
     `ios_client_id` the iOS app does not.
   - Scopes default to `name email`.
3. Restart the backend. The sign-in screens show the Apple button once
   `GET /api/v1/instance/status` lists the connection with `"brand":"apple"`.

Self-Hosted operators can configure Apple the same way with their own Apple Developer account,
origin and key. Nothing in the product requires it.

## 3. What the backend does with Apple

- **Sign-in and registration** follow the Google rules: a new Account on Cloud needs the
  address Apple reports as verified and the accepted terms of use; an address that already has
  an Account is never merged. A relay address is an ordinary verified address.
- **Name.** Apple sends the name only on the very first authorization, beside the code. It
  becomes the display name of a new Account; without it the Account starts with the neutral
  fallback name, which the person can change in the profile.
- **Revocation.** The refresh token Apple issues is stored encrypted (payload key ring) only so
  eimir. can revoke the authorization. When a person removes Apple as a sign-in method or deletes
  their eimir. Account, the security maintenance job (every six hours) calls Apple's revocation
  endpoint and then deletes the token (App Store Review Guideline 5.1.1(v)). Failed calls are
  retried for about ten days.
- **Notifications.** `consent-revoked` and `account-delete` remove the linked Apple identity
  (Apple will not confirm it again). Relay changes are acknowledged and logged without the
  address.

## Not covered by CI

No Apple account exists yet, so every test runs against a mocked Apple. Verify after the
account exists, on `app.eimir.de` and on devices:

- Web: register with Apple (share and hide the address), sign out, sign in again; cancel at
  Apple; link and unlink Apple in Settings; delete an Account that signed in with Apple and
  confirm it disappears from *Settings → Apple ID → Sign in with Apple* on the iPhone.
- Android: sign in with Apple from a cold start. The return is a form POST answered by a 303 to
  the App Link; confirm the Custom Tab hands it to the app instead of staying in the browser.
- iOS: the native sheet for sign-in, registration (name on first use) and account-deletion
  confirmation.
- Mail to a relay address arrives after step 1.5.
- Revoke the app in *Settings → Apple ID* on the iPhone and check that the notification removes
  Apple from the Account's sign-in methods.
