# Status Sources and Drift Rules

<!-- status-surface: governance-contract -->

## Purpose

This document defines the status contract of this repository: which facts it shows,
which it does not publish, and which files are historical records. The goal is to
reduce duplicated living truth instead of attempting to parse arbitrary documentation
prose.

## Project status is not published here

This repository publishes no living project status and no roadmap. Planning, the
current project state and open acceptance work are maintained privately;
contributors with access find them through the
[private project handbook](../AGENTS.md#private-project-handbook).

GitHub remains canonical for operational facts that change independently of
documentation:

- current `main` commit;
- Issue and Pull Request state;
- repository visibility;
- branch/ruleset enforcement and required checks.

Documentation therefore stores no supposedly current `main` SHA and does not copy a
static required-check list. Individual Issues and Pull Requests are the detailed
operational work records; their state is not duplicated into prose across several
documents.

## Placeholder and overview surfaces

These surfaces carry no status:

- root `README.md` — stable product/repository overview; it carries no status and no
  roadmap;
- `docs/IMPLEMENTATION-STATUS.md` — placeholder; it held the living project/gate
  status until December 2026;
- `docs/ROADMAP.md` — placeholder; it held the milestone sequence and Release Gate
  definitions until December 2026;
- `docs/assets/roadmap/roadmap-overview.svg` — release-sequence graphic of the former
  roadmap; no document shows it.

They must not introduce "current", "active", "next", blocker, or launch-ready claims.
Status and planning content is not added back to the placeholders; they exist so
that links from older documents and the guard below keep working.

## Evidence and historical records

`docs/m6/G5-EVIDENCE.md` is the criterion/evidence index for G5. It is evidence
input, not the final gate decision; that decision is
`docs/m6/G5-GATE-REVIEW-2026-09-20-V0.1.2.md`.

Dated gate reviews and evidence reports are records of what was reviewed or
executed at a specific point in time. They are never rewritten retroactively merely
because later evidence changes the current state. Where they cite the roadmap or
the implementation status, they mean the content those files had at that time.

`docs/m6/README.md` is a **frozen M6-S0 readiness/planning snapshot**. Its planning
baseline, workstream states, and forward-looking language are historical context.

## Machine-checkable contract

The status surfaces use explicit role identifiers:

- `status-surface: authoritative-living` (`docs/IMPLEMENTATION-STATUS.md`);
- `status-surface: secondary-overview` (`README.md`);
- `status-surface: secondary-roadmap` (`docs/ROADMAP.md`);
- `status-surface: secondary-roadmap-visual`
  (`docs/assets/roadmap/roadmap-overview.svg`);
- `status-surface: historical-m6-planning` (`docs/m6/README.md`);
- `status-surface: governance-contract` (this document).

The identifiers are stable names for the guard. They keep their original wording
although two of them now mark placeholders.

`tools/ci/status_drift.py` protects only objective rules:

1. every declared status surface exists and has exactly its expected role;
2. current-facing surfaces contain no static "Current main" SHA;
3. an open Issue task (`- [ ] ... #123`) in `docs/IMPLEMENTATION-STATUS.md` refers to
   an open GitHub Issue when the online check runs; the placeholder carries none;
4. a small set of known obsolete status phrases cannot be reintroduced;
5. historical review/evidence files remain outside prose drift scanning.

The guard deliberately does **not** attempt semantic NLP, infer gate acceptance from
CI, or query privileged ruleset APIs. GitHub itself remains authoritative for those
facts.

## Automated guard

Run locally without network access:

```bash
python3 tools/ci/test_status_drift.py
python3 tools/ci/status_drift.py
```

Pull Requests run the online Issue-state check in the existing mandatory
`Reuse Review` workflow:

```bash
python3 tools/ci/status_drift.py --online
```

The online check uses only `contents: read` and `issues: read`. It writes no
GitHub data.

The check reads the Issues of one tracker repository: `--repository owner/name`,
else the repository variable `EIMIR_STATUS_TRACKER_REPOSITORY` (passed by the
workflow), else `GITHUB_REPOSITORY`. An open task names its Issue as `#N` (an
Issue of the tracker) or as `owner/name#N`. A qualified reference to the tracker
itself is checked; a qualified reference to any other repository is printed as
`Not checked` and never queried, because the workflow token cannot read another
private repository. The repository split of
[Decision 0019](decisions/0019-repository-split-and-cutover.md) used this for the
open items it carried over from the archived repository
([cut-over runbook](CUTOVER-RUNBOOK.md), step C20).

## Maintenance responsibility

A change that alters milestone, gate or blocker state is recorded in the private
project handbook, not in this repository. README remains a concise overview.
Evidence and dated reviews preserve their own roles.

If a new current-facing status surface is genuinely necessary, add an explicit role
and guard it through the existing status-drift contract rather than creating a
parallel status-governance mechanism.
