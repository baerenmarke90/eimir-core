# Account deletion: confirmation by emailed code

Evidence for the email-code method in the "Identität bestätigen" step of the
"Konto löschen" dialog (App Store Review Guideline 5.1.1(v): an Account without
Apple or Google sign-in must be deletable inside the iOS app).

## Baseline

`main` at `8e35f61f5`. Screen reviewed: Mehr → Einstellungen → Konto →
"Konto löschen", steps consequences → reauthenticate → final confirmation.
The step structure, focus handling, Back/Cancel and the final typed
confirmation are unchanged. Accounts with password, passkey (Web), Apple or
Google keep their methods; the code is one additional choice.

## Screens

Rendered at 2× from the real `AccountSettingsPanel` with the app stylesheets
and a mocked API (Chromium, Compact sheet layout below 640 px). The Account in
the mock has only the email-code method, which is the iOS case this fixes.

| State | Light | Dark |
| --- | --- | --- |
| Offer (390 px) | `reauth-390-light-1-offer.png` | `reauth-390-dark-1-offer.png` |
| Code entered (360 px) | `reauth-360-light-2-entry.png` | `reauth-360-dark-2-entry.png` |
| Code entered (390 px) | `reauth-390-light-2-entry.png` | `reauth-390-dark-2-entry.png` |
| Code entered (430 px) | `reauth-430-light-2-entry.png` | `reauth-430-dark-2-entry.png` |
| Wrong or expired code (390 px) | `reauth-390-light-3-invalid.png` | `reauth-390-dark-3-invalid.png` |
| Reduced motion (390 px) | `reauth-390-light-reduced-2-entry.png`, `reauth-390-light-reduced-3-invalid.png` | `reauth-390-dark-reduced-2-entry.png`, `reauth-390-dark-reduced-3-invalid.png` |

The step adds no motion; the reduced-motion captures are identical in layout.

## Mail

`mail-de-light.png`, `mail-de-dark.png`, `mail-en-light.png`,
`mail-en-dark.png`: the HTML part of `reauthentication_code_mail` at 390 px.
The logo is a `cid:` inline attachment that a local file render cannot
resolve; real mail clients show it as in the other service mails.

## Behaviour

Covered by `AccountSettingsPanel.test.tsx` (send → enter → wrong code shows
the inline message → correct code reaches the final step; resend) and the
backend integration tests in `test_recent_authentication_email_code.py`.
Open → interact → complete → observe was checked in the harness above: after a
correct code the dialog moves to the unchanged final confirmation step.
