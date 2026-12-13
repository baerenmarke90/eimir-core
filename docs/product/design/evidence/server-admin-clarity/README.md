# ServerAdmin clarity: readable monitoring, fewer texts, one Accounts page

Visual and behavioural evidence for three corrections to the ServerAdmin area
after the Product Owner's review of the running instance (2026-12-12), and a
fourth the Product Owner added the same day:

1. the monitoring charts could not be judged (no scale, no time axis, a zero
   error rate drawn as a line);
2. explanatory sentences repeated on every page;
3. the area "People" was unclear and held three pages with three search fields;
4. the wide tables (Accounts, Spaces, Jobs, Activity, storage growth) scrolled
   sideways on a phone;
5. eimir. Cloud listed "No backup set up" although a backup ran, because the
   server had no way to learn of it.

The captures are real renders of the running Web app with the ServerAdmin
routes mocked, not a sketch. The UI in the captures is German; this README
quotes the English strings of the same keys.

This is an administration surface (operator only). AGENTS.md allows a denser
information design here; it never reaches couple-facing screens.

## Baseline review

- Baseline `main`: `a023372be`.
- Reviewed screen: `/server-admin` (`ServerAdminPage`) with its areas
  Situation, People (Search, Accounts, Spaces), Help, Pro and System
  (Monitoring, Jobs, Storage, Security, Activity, Settings): the top bar, the
  heading row with eyebrow, title, intro and Refresh, the area navigation (side
  list from 840 px, bottom bar below), the pill sub-navigation, the Situation
  summary banner and its separate "Needs you" card, the service tiles, the
  registration figures, the Usage metrics, the monitoring cards with their
  unlabelled lines, and the privacy paragraph below every page.
- Kept: every route, filter, table, detail view, sheet, confirmation and audit
  link. `?section=` links keep working; `?section=search` opens the Accounts
  list.
- Removed on purpose: the eyebrow and intro of the page head, the body
  sentences under section headings, the privacy paragraph on every page except
  System › Security & sign-in, the three registration figures and the new-report
  count in Usage (both stand on the Situation), the search fields inside the
  Accounts and Spaces lists (the shared field replaces them), and the service
  tile of the media store while the server does not probe it.

## Mobile Interaction Contract

Composed from Compact (360 to 430 px) outward.

- **Goal:** the operator sees at a glance whether the instance is well, and
  finds an Account or a Space with one field.
- **Focal point:** on the Situation the one card that either says "All running"
  or counts what needs the operator; in Monitoring the sentence or figure at the
  top of each card; on Accounts the search field.
- **Primary action:** Situation: opening a "Needs you" row. Monitoring: none
  (reading), with the range switch as the only control above the cards.
  Accounts: typing into the search; the lists below are the fallback.
- **Compact:** one column. Monitoring cards stack; each chart is 6rem high and
  full width. Accounts: search card, then the Accounts | Spaces pills, then the
  list. The count pill keeps its own width under its heading. A wide table
  reads as one card per row: the first cell is the card's title, every other
  value stands beside its column heading, and the row's action closes the card.
  The header row stays in the accessibility tree, so a screen reader still
  announces rows and columns.
- **Expanded:** the errors and response-time cards share a row; storage spans
  the width. Accounts keeps the same order beside the side list. Tables keep
  their columns and visible header row from 840 px.
- **Charts:** bars from zero, one series per chart, the highest value labelled
  on the top line, the first and last bucket below. Pointing at a bar, tapping
  it, or the arrow, Home and End keys on the focused chart replace the bottom
  row with that bucket's time and value. A bucket without a measurement or at
  zero is a short neutral mark. Text uses text tokens; the series colour is the
  shared accent, server errors use the error colour, and the response verdict is
  a word with a repeated dot, never colour alone.
- **Backup:** the Situation tile reads "current", "overdue", "no signal"
  (Cloud without any report) or "unknown" (Self-Hosted without any report), as
  a word beside the tile's dot. A late backup stands in "Needs you" with the
  number of days since the last report and opens System › Monitoring, whose
  service list shows Backup with the time of the last report.
- **States:** Loading and Error use `UiState` as before. Monitoring Empty: "the
  history is just starting". No requests in the range and no server errors are
  each said in words instead of an empty chart. Search: nothing while the field
  is empty, a hint after one character, loading, no results, results.
- **Motion:** none added; the charts do not animate, so reduced motion needs no
  separate case.
- **Privacy:** unchanged. The search still matches email addresses and complete
  ids only, and the Space file still records every view; the sentence saying so
  stays on the Space file, and the general privacy paragraph stays on Security &
  sign-in.

## Open, interact, complete, observe, return

Covered by three specs in `web/e2e/tests` (Chromium, German, API mocked with
the live contract):

- `server-admin-monitoring.spec.ts`, "Monitoring layout in Compact and
  Expanded, Light and Dark": with history the error card counts the server
  errors and draws them; within a day storage has no chart; the response chart
  labels its peak, shows the verdict word, and Home on the focused chart reads
  out the first bucket, which blur clears again; 30 days draws the storage
  history and, for a range without errors, says "No server errors" without a
  chart.
- `server-admin-people.spec.ts`, "the operator finds a Space, sets an
  individual quota and removes it again": the former search link opens the
  Accounts page with exactly one search field; one character shows the hint and
  hides the lists; an email part finds the Space; opening it clears the field
  and marks Spaces current; the quota journey continues as before.
- `server-admin-people.spec.ts`, "Accounts page layout in Compact and
  Expanded, Light and Dark": the Accounts list, the switch to Spaces with the
  same single field, and the search results; at 390 px the Accounts table has
  no visible header row and the email stands beside its label.
- `server-admin-situation.spec.ts`: the heading of the card counts the items
  and Back returns to it; with nothing to do the card says "All running", has no
  list, and the media store has no tile.
- `server-admin-monitoring.spec.ts`, "the backup state reads on the Situation
  and in Monitoring": without any report the Cloud tile reads "no signal" and
  the queue item opens Monitoring, which lists Backup without a signal; a
  report from three days ago reads "overdue", the queue says "Last backup 3
  days ago" and Monitoring shows the date; last night's report reads "current"
  and the queue is gone.
- `server-admin-situation.spec.ts`, "wide tables read as one card per row on
  Compact": in System › Jobs each value carries its column heading and the
  header row is out of sight, without horizontal overflow at 360, 390 and
  430 px; System › Activity reads the same way; at 1280 px the header row is
  visible again.

Every layout test asserts no horizontal page overflow at 360, 390 and 430 px
and at 1280 px, runs axe (WCAG 2.1 AA) in Light and Dark, and repeats the
reflow check at 200 % text with reduced motion emulated. All 22 tests of the
five ServerAdmin specs pass locally on the captured revision.

## Files

`-light` and `-dark` are the same state in both themes. Compact captures are
390 px wide unless the name says otherwise.

| File | State |
| --- | --- |
| `monitoring-compact-390-{light,dark}.webp` | 24 hours: 6 server errors with their share and one bar in the hour they happened; response time 100 ms "fast" with the peak of 1,000 ms labelled; storage as a figure with its change |
| `monitoring-compact-360-light.webp`, `monitoring-compact-430-light.webp` | The same at 360 and 430 px |
| `monitoring-compact-390-readout-light.webp` | The focused response chart reading out its first bucket |
| `monitoring-compact-390-30-days-{light,dark}.webp` | 30 days: "No server errors" in words, daily bars, the storage history |
| `monitoring-expanded-1280-{light,dark}.webp` | Expanded: errors and response time in one row, services and the two alert switches without their explanatory paragraphs |
| `monitoring-compact-360-large-text.webp` | 200 % text at 360 px |
| `situation-compact-390-{light,dark}.webp` | One card: the heading counts three items above the queue |
| `situation-compact-360-light.webp`, `situation-compact-430-light.webp` | The same at 360 and 430 px |
| `situation-calm-compact-390-{light,dark}.webp` | Nothing to do: "All running", no list and no media store tile |
| `situation-expanded-1280-{light,dark}.webp` | Expanded Situation |
| `situation-compact-360-large-text.webp` | 200 % text at 360 px |
| `situation-backup-late-compact-390-light.webp` | The last backup reported three days ago: one item in the queue |
| `situation-backup-current-compact-390-light.webp` | A backup reported last night: nothing needs the operator |
| `monitoring-backup-current-compact-390-light.webp` | System › Monitoring lists Backup with the time of the last report |
| `accounts-compact-390-{light,dark}.webp` | The Accounts page: search field, Accounts and Spaces pills with the current one inverted, the list |
| `accounts-compact-360-light.webp`, `accounts-compact-430-light.webp` | The same at 360 and 430 px |
| `accounts-cards-compact-390-{light,dark}.webp` | The Accounts list scrolled to its first card: name and id as the title, each value beside its label |
| `accounts-expanded-1280-{light,dark}.webp` | Expanded Accounts page |
| `spaces-compact-390-{light,dark}.webp` | The Spaces list under the same search field, one card per Space |
| `jobs-cards-compact-390-{light,dark}.webp` | System › Jobs: a failed and a waiting job as cards |
| `activity-cards-compact-390-{light,dark}.webp` | System › Activity: two entries as cards |
| `activity-table-expanded-1280-light.webp` | Expanded keeps the table with its header row |
| `accounts-search-compact-390-{light,dark}.webp` | A query replaces the lists with its results |
| `people-search-compact-360-large-text.webp` | The results at 200 % text |

Reproduce from `web/e2e` (after `npm ci` in `web` and `web/e2e`, Chromium
installed); the run writes PNG files, which were converted to WebP at quality
88:

```bash
VISUAL_EVIDENCE_DIR="$(pwd)/evidence-out" \
  npx playwright test tests/server-admin-monitoring.spec.ts \
  tests/server-admin-people.spec.ts tests/server-admin-situation.spec.ts \
  --workers=1 --trace off
```

## Not part of this change

- The short tables (storage by state and by media type, the three-column list
  of recent failed jobs) fit a phone and stay tables.
- A late backup sends no alert mail or push; it shows in ServerAdmin only.
- The media store has no health probe; its tile returns once one exists.
