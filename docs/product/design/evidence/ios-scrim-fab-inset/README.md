# Status-bar backdrop and Wir reel end inset: visual evidence

Two findings from the iOS simulator tour (run 48254433077, shared Web code, so Android and mobile
Safari too):

- **Composer with the keyboard open.** The status-bar backdrop (`--color-status-bar-scrim`, #2063,
  #36) was 94 % opaque, so the large „Titel (optional)" showed through behind the clock.
  It is now the page background itself (`var(--color-background)`), opaque in Light and Dark.
- **Wir „Du bist dran" next to the floating create action.** On a Dynamic Island iPhone the reel
  sits at the height of the „+" at the top of the page, and even scrolled to its end the last tile
  („Saatgut") stayed under it. Tile reels on Compact now end with the action's width plus a gap
  after the page gutter (`--shell-floating-create-end-clearance`), so the last tile can always be
  swiped out next to the action.

## Sheets

| File | Content |
| --- | --- |
| `wir-reel-fab-before-after.jpg` | Wir at 360, 390 and 430 px, Light and Dark, the reel scrolled to its end, before and after. |
| `composer-status-bar-before-after.jpg` | The composer's top strip at 360, 390 and 430 px, Light and Dark, with the title under the status bar, before and after. |

## How they were made

The real app on the recorded demo Space (`web/preview/replay.ts`, fictional data) in the Vite dev
server, captured with Playwright (Chromium, 2x). The iPhone 17 insets are emulated
(`--safe-area-inset-top: 62px`, `--safe-area-inset-bottom: 34px`). The keyboard pan cannot happen in
a desktop browser; the composer sheet moves the page up with a transform until the title sits under
the status-bar strip, which is what iOS does with the keyboard open.

Measured with the reel at its end (last tile's right edge vs. the action's left edge, CSS px):

| Width | Before | After |
| --- | --- | --- |
| 360 | 344 / 284 (covered) | 272 / 284 (clear) |
| 390 | 370 / 310 (covered) | 298 / 310 (clear) |
| 430 | 408 / 350 (covered) | 338 / 350 (clear) |

Light and Dark gave the same numbers. The final check on a real iPhone runs in the iOS simulator tour
on a ready `ci:full` pull request that touches `ios/**`, or through a manual dispatch of `iOS native`.
