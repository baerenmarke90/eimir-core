# iOS App Review pre-flight: visual evidence

Baseline: `main` at `2109c4bf0`. Reviewed screens: the Pro paywall (`/more/pro`, its "Gut zu
wissen" terms section), the Pro feature catalogue on the paywall, Settings → Appearance (row list),
the Wir quote card and Wir area list (Beta pill), the partner-location permission row and the
video upload hint in the composer.

## Captures

The paywall was rendered at 390 × 844 px with its real component, the product styles and a stubbed
billing channel (both plans from the store, trial eligible). The iOS variant sets the Capacitor iOS
bridge, so `isIosApp()` is true. The harness loads no product web fonts, so the type falls back to
the system font; layout, colours and copy are the product's.

| File | Platform | Theme | Shows |
| --- | --- | --- | --- |
| `paywall-terms-ios-390-light.jpg` | iOS app | Light | Apple renewal disclosure (charge to the Apple Account, 24-hour rule, where to cancel), terms of use link, App Store payment line, privacy policy link |
| `paywall-terms-ios-390-dark.jpg` | iOS app | Dark | The same in Dark |
| `paywall-terms-android-web-390-light.jpg` | Android / Web | Light | Unchanged generic renewal text plus the new terms of use link |

## Changes without a new visual state

These remove or swap content on iOS only; there is no new layout to show:

- The Beta pill (`BetaMark`) renders nothing in the iOS app. The quote card and the Wir area list
  look as they do for a feature without the pill.
- Settings → Appearance lists no "App icon" row in the iOS app, and the Pro catalogue lists no
  "Alternative app icons" in the iOS app. The remaining rows keep their order and spacing.
- The partner-location permission row names the iOS Settings instead of the browser's site
  settings in the iOS app. The video upload hint in the iOS app names no other platform.
- Bottom navigation links get `-webkit-touch-callout: none`: a long press on a tab no longer
  opens the WKWebView link preview. No visual change.

Reduced motion: no motion is added or changed. Compact (390 px) is the reference; Expanded uses
the same terms section unchanged.
