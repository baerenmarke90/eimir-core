# Sign in with Apple: design preflight and visual evidence

Product Owner decision of 2026-12-08: Sign in with Apple joins Google and e-mail as a sign-in
and registration method on all surfaces.

## Baseline review

- Baseline `main`: `9b0f4d3b6`.
- Reviewed screens: the sign-in entry (`IdentityEntry`, sign-in and registration tabs),
  the shared provider buttons (`ProviderChoices`) and *Settings → Sign-in methods*
  (`SignInMethodsPanel`). Existing capabilities (Google, passkey, e-mail link, code entry, terms
  consent before provider registration) stay unchanged and in the same order.

## Decisions

- **Reference experience / template:** Product Reference v1 entry screen; no new pattern. Apple is
  one more quiet provider button of the same weight as Google and passkey, directly below Google.
  The e-mail link stays the filled primary action.
- **Apple Human Interface Guidelines:** the Apple logo and the title share one colour
  (`currentColor`, so it follows Light and Dark), the logo is the unmodified Apple mark at the same
  size as the Google mark, and the titles are Apple's approved German wordings
  of "Continue with Apple" (`identity.appleContinue`) and "Sign up with Apple" (`identity.appleSignUp`). The button is
  not smaller than the other provider buttons.
- **Visibility:** the button appears only when the operator configured Apple. In the Android app
  it needs `android_redirect_uri`, in the iOS app `ios_client_id`; there the system sheet
  (ASAuthorizationController) is used instead of a web page.
- **States:** registration keeps the existing consent gate (buttons disabled until the terms are
  accepted); cancelling the Apple sheet returns quietly to the entry screen; failures reuse the
  existing provider error message. Loading uses the existing busy state of the button.
- **Motion:** no new motion; the existing tab and busy transitions apply, reduced motion unchanged.
- **Privacy presentation:** a hidden Apple relay address is treated as an ordinary address; no
  technical identifiers are shown.

## Evidence

Rendered against the Vite dev server with `/api/v1/instance/status` mocked to list Google and Apple
(locale `de-DE`, device scale 1).

| Width | Sign-in | Registration |
| --- | --- | --- |
| 360 Light | `signin-360-light.png` | `signup-360-light.png` |
| 390 Light | `signin-390-light.png` | `signup-390-light.png` |
| 390 Dark | `signin-390-dark.png` | `signup-390-dark.png` |
| 1280 Light | `signin-1280-light.png` | `signup-1280-light.png` |
| 1280 Dark | `signin-1280-dark.png` | `signup-1280-dark.png` |

Not covered: the iOS system sheet and the Apple web page itself (no Apple account exists yet);
see `docs/operations/sign-in-with-apple.md`, *Not covered by CI*.
