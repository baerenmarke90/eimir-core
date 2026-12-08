# iOS and iPadOS simulator: visual evidence

The first look at the iOS app (Capacitor, WKWebView) on simulated iPhones and iPads. The screens
come from the `screens` job of the `iOS native` workflow (`ios/scripts/simulator-tour.sh`, CI-only
Web entry `web/simulator-tour/`). The app runs on the recorded public demo Space (fictional data,
`docs/DEMO-SPACE.md`); no backend, account or device is involved.

- Before: run [48138622797](https://github.com/baerenmarke90/eimir-core/actions/runs/48138622797)
  (tour without the fixes).
- After: runs [48175635350](https://github.com/baerenmarke90/eimir-core/actions/runs/48175635350)
  and [48184577276](https://github.com/baerenmarke90/eimir-core/actions/runs/48184577276)
  (fix branch). The full-resolution screenshots, console logs and crash reports are in each
  run's artifacts.

Devices (iOS 26.5): iPhone 17 (Dynamic Island), iPhone SE (3rd generation), iPad Air 11-inch
(portrait and landscape) and iPad mini (A17 Pro). Light and Dark; one iPhone 17 pass at the
largest Dynamic Type size (`accessibility-extra-large`). The sign-in screen is English because the
simulator's locale is English; the signed-in screens use the seeded German demo Space.

## Sheets

| File | Content |
| --- | --- |
| `keyboard-before-after.jpg` | The composer with the software keyboard open, before and after the status-bar backdrop fix, plus the fixed state in Dark, on iPhone SE, in registration and on iPad Air. |
| `iphone-17-light.jpg`, `iphone-17-dark.jpg` | The whole tour on a Dynamic Island iPhone. |
| `iphone-17-large-text.jpg` | The same at the largest Dynamic Type size. |
| `iphone-se-light.jpg`, `iphone-se-dark.jpg` | The whole tour on the smallest supported iPhone (home button, no inset at the bottom). |
| `ipad-air-light.jpg`, `ipad-air-dark.jpg` | iPad Air 11-inch, portrait. |
| `ipad-air-landscape-light.jpg`, `ipad-air-landscape-dark.jpg` | iPad Air 11-inch, landscape. |
| `ipad-mini-light.jpg`, `ipad-mini-dark.jpg` | iPad mini (A17 Pro), portrait. |

Momente is missing from some sheets: on the GitHub macOS runner its media and map snapshots crash
the simulator's paravirtual GPU host (`SimMetalHost`), after which the WebView paints blank. The
tour captures Momente last so that the other screens stay valid. This is a runner limitation;
Momente should be checked once on an iPhone through TestFlight.

## Findings

Fixed in this change:

- **Keyboard and status bar.** iOS opens the keyboard by panning the visual viewport, so the
  status-bar backdrop (#2063) stayed above the screen and the focused composer ran under the
  clock (`keyboard-before-after.jpg`, first two images). The backdrop now follows the pan.
  Android resizes the WebView instead; its offset stays 0.
- **WebView tap highlight.** WKWebView drew a grey box over each tapped control, on top of the
  shared press feedback. Not visible in still images.

Open (reported in the pull request):

- **Dynamic Type.** The WKWebView does not follow the iOS text size: the large-text sheet matches
  the default one, only the keyboard and status bar scale.
- **Keyboard accessory bar.** The up/down/done bar above the keyboard is the WKWebView default.
- **iPad layout.** In portrait (820 pt wide) both iPads use the Compact layout with the bottom tab
  bar, stretched to the full width. Only landscape (1180 pt) reaches the Expanded layout with the
  top navigation, where Settings, Pro and similar pages stay a narrow column with wide empty
  margins. Making the app "larger and better" on iPad is design work for the Expanded templates.
- **Planen** shows its error state because the demo recording has no planning data (tour
  limitation).
- **Pro paywall** shows the active-Pro state of the demo data; purchases need StoreKit.

Android must not regress: the backdrop offset is 0 when the WebView resizes, and the shared press
feedback remains the touch response. The changed hook is covered by
`web/src/client/useStatusBarScrim.test.tsx`.
