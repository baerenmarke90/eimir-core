# ServerAdmin: the latest server errors

Visual and behavioural evidence for #101. System › Monitoring counted server
errors and drew them per hour, but could not say which requests had failed. The
Product Owner asked on 2026-12-13 what the count is worth when the errors
themselves cannot be seen.

The captures are real renders of the running Web app with the ServerAdmin
routes mocked, not a sketch. The UI in the captures is German; this README
quotes the English strings of the same keys.

This is an administration surface (operator only). AGENTS.md allows a denser
information design here; it never reaches couple-facing screens.

## Baseline review

- Baseline `main`: `a03547955`.
- Reviewed screen: `/server-admin?section=monitoring`
  (`ServerAdminMonitoringPanel`): the range switch (24 h, 30 days, 90 days),
  the errors card with its count, share and chart, the response-time card,
  storage with its change and forecast, the service list with the backup
  state, and the two alert switches. All of them stay as they are.
- New: the block "Latest server errors" between the two cards and storage.

## Mobile Interaction Contract

- **Focal point:** which request failed. Each entry leads with the method and
  the route as declared (`POST /api/v1/spaces/{space_id}/memories/...`), then
  the time with seconds, the error kind with the status, and the request id.
- **Primary action:** none. The request id is plain selectable text; the
  operator copies it and searches the log with it.
- **Compact:** one card per error (the existing `server-admin-table-cards`
  pattern of Accounts, Spaces, Jobs and Storage): the request as the card's
  heading, the three facts as labelled lines. Long routes and ids wrap inside
  the card; the page does not scroll sideways at 360, 390 and 430 px.
- **Expanded:** a table with four columns: Request, Time, Error, Request ID.
- **States:** loading and error are the panel's existing states. A range
  without server errors has no heading and no list. A range whose errors were
  counted without detail (before this list existed, or beyond the per-minute
  cap) shows the heading and "No details were recorded for these errors."
  Offline and success do not apply: the page only reads.
- **Motion:** none; the list appears with the rest of the panel.
- **Privacy:** an entry never shows a path, an account, a Space or a message.
  A route that is deliberately kept out of the access log, and a request that
  matched no route, reads "route not recorded".

## Components and tokens

Reused: `server-admin-table`, `server-admin-table-cards`,
`server-admin-table-scroll`, `server-admin-row-meta`, `server-admin-muted`.
New: two layout rules without visual values (`min-width: 0` on the block,
`overflow-wrap: anywhere` on the request). No new token.

## Open, interact, complete, observe, return

Covered by `web/e2e/tests/server-admin-monitoring.spec.ts` (Chromium, German,
API mocked with the live contract):

- "the operator reads monitoring, switches the range and turns alert mails and
  push off": a fresh installation has no "Latest server errors" heading.
- "Monitoring layout in Compact and Expanded, Light and Dark": with history the
  heading is visible; the first entry reads its route template, "IntegrityError
  · 500" and its request id; the entry without a route reads "route not
  recorded" beside its method; reflow and the accessibility scan pass at 360,
  390, 430 and 1280 px in both themes and at 200 % text.

Component tests (`ServerAdminMonitoringPanel.test.tsx`) cover the three states:
the list, counted errors without detail, and no errors.

| File | State |
| --- | --- |
| `monitoring-latest-errors-compact-390-{light,dark}.webp` | Three errors as cards: an unhandled error with its exception class, a handled one with its problem code, and one without a route, kind or request id |
| `monitoring-latest-errors-expanded-1280-{light,dark}.webp` | The same three as a table below the two cards |

Reproduce from `web/e2e` (after `npm ci` in `web` and `web/e2e`, Chromium
installed); the run writes PNG files, which were converted to WebP at quality
88:

```bash
VISUAL_EVIDENCE_DIR="$(pwd)/evidence-out" \
  npx playwright test tests/server-admin-monitoring.spec.ts \
  --workers=1 --trace off
```

## Not part of this change

- The message and the stack trace of an error stay in the log of the API
  process; ServerAdmin shows where to look, not the cause itself.
- A server error sends no alert of its own; the existing alerts are unchanged.
