# Issue Tracker & Workflow

Operational instructions for agents working with issues, branches, and pull requests in **QuickDigest**.

## Issue Tracker

- **Tool:** GitHub Issues
- **Project / URL:** https://github.com/barbosatek/QuickDigest/issues

## Labels / Triage

| Label | Meaning |
| --- | --- |
| `bug` | Confirmed defect or regression (must ship with a failing-then-passing regression test). |
| `enhancement` | New feature or improvement tied to a spec in `docs/specs/`. |
| `docs` | Documentation, glossary, spec, or ADR updates. |
| `evals` | Prompt evaluation suites, golden corpus, or grader changes. |
| `chore` | Tooling, dependency, CI, or build-gate maintenance. |

## Branch & PR Conventions

- **Branch naming:** `feat/<issue>-<short-slug>`, `fix/<issue>-<short-slug>`, `docs/<issue>-<short-slug>`, or `chore/<issue>-<short-slug>` (omit `<issue>-` if no issue exists).
- **Commit style:** Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`), imperative mood, one logical change per commit.
- **PR checklist:**
  - Link the originating issue (or `docs/known-bugs.md` ID for bug fixes).
  - Include a concise test plan showing Unit (`≥90%` line coverage), Integration, Browser, and Evals results once scaffolded.
  - Keep each PR focused on one vertical slice and verify `GLOSSARY.md` and `docs/adr/` compliance.
