# QF-K-WF: CI workflow fixes from QF-K

## Summary

These are the reviewed .github edits from QF-K (PR #1792, review 3 passed at 29bfd490f). QF-K merged into build without them because the token lacked the workflow scope. Findings: ship-07, ship-08, ship-09, ship-14, ship-V2.

- ci.yml, full-e2e.yml, pr.yml: add `permissions: contents: read`, so the default token is read-only. release.yml alone keeps write access.
- pr.yml: add `timeout-minutes: 30` on the scoped job, and a per-PR concurrency group (`pr-<workflow>-<PR number>`) with cancel-in-progress, so a newer push cancels the older run.
- release.yml, secrets preflight: a first step checks that CSC_LINK, CSC_KEY_PASSWORD, APPLE_API_KEY_B64, APPLE_API_KEY_ID and APPLE_API_ISSUER are set. It prints names only, never values, and fails before checkout and install.
- release.yml, draft release step: `gh release create` no longer ends in `|| true`. A lookup with `gh release view` decides what happens. A missing release is created as a draft (prerelease for beta). An existing draft gets its assets replaced with `--clobber`. A published release is refused, so ship a new version instead. Any other lookup error fails the job.
- release.yml, upload: only the channel feed (latest-mac.yml, or beta-mac.yml for beta) is uploaded, not a `*.yml` glob that also picked up builder-debug.yml.
- scripts/workflows.test.mjs (new, 7 tests): a static check of the shape above. It uses a small indentation parser because the repo root has no YAML dependency. It also checks the Info.plist usage strings against the entitlements, and that docs/shipping.md names the real artifacts.

## Verification

- The four workflow files parse as YAML (ruby YAML.load_file). actionlint is not installed. `git diff --check` is clean.
- No test suites were run, on the owner's instruction (no QA).
- The patch is /Users/natejly/Desktop/personal-agent/audit-1219/recovery/patches/QF-K-workflows.patch. It applied cleanly to origin/build acd7a00bc.

## Notes

- CI cannot run on this repo right now because GitHub Actions is blocked by billing, so these edits are untested in CI. scripts/workflows.test.mjs guards the shape only.
- Landed without further QA on the owner's instruction (2026-12-21).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
