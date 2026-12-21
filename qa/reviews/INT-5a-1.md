# INT-5a review 1 (feat/int-5a-ui, 111a660d9)
Verdict: changes.

Base: stacked on origin/feat/int-4-oauth-life (3b6468d6e, an ancestor of HEAD). INT-1 to INT-4 are not in origin/build, so the branch cannot be "current with build" yet. `git merge-tree --write-tree origin/build HEAD` is clean (no conflicts).

## Closed items
- INT-5-1 (nav, registry, page, grid, Connect dialog): the page renders in Electron (my own capture, below). Nav entry "Integrations" sits under Connections. Cards are grouped Work / Developer / Data / Messaging / Design, with Connect buttons as siblings of the card button.
- INT-5-2 (Context7 and DeepWiki Recommended rows): catalog rows are `navigate` to `settings:integrations/<id>`. `resolve.test.ts` covers it. The ids exist in catalog.json.
- Deep-link gap: `settingsPage('settings:integrations/<id>')` now resolves, and `integrationTarget` only accepts a slug regex (read in nav.ts; covered by integrationsNav.test.ts).
- Server `withClasses`: additive, review step only. Read in the diff; connect.test.ts passes in the scoped run.
- No new coreimports entry. No raw `<button>`. No native `title=`.

## Blocking items
1. **Not verified: no screenshots from the package.** The handoff and spec say none were taken, and no PR-body shot paths exist. The brief requires every after shot, including the smallest window (760x480), narrow, Increase Contrast and Reduce Transparency, plus every banner or notice the surface can show.
   - I captured these myself (Playwright, fake provider, isolated server): small-dark and large-light grid, Linear dialog, Slack dialog, and each at 760x480.
   - Not shown and not verifiable here: the needs-signin, unreachable, review and connected card states, the error Banner, the done step, the stub detail, Increase Contrast and Reduce Transparency.
   - Fix: the fixer captures all of these (stub the API responses where needed) and puts the paths in the PR body.
2. **Slack (bring-your-own app) dialog layout.** At 760x480 (small-dark-slack-dialog-min.png) and at 900x600 the steps list renders as tall separator rows with no numbers, although it is an `ol` and the text says "the two fields below". The Client ID and Client secret fields are scrolled out of view inside the modal body, and Sign in stays disabled with no hint why. At the large size (large-light-slack-dialog.png) the fields are still below the clipped manifest textarea. "Open Slack's app page" butts against the "Redirect addresses" label with no gap.
   - Fix: number the steps (plain `ol` styling, not `.list` rows). Put the Client ID and secret fields before the manifest, or add spacing and keep them visible. Check it at 760x480.
3. **"Try again" after a bring-your-own failure sends an empty secret.** The dialog clears the secret after every attempt (`finally { setClientSecret('') }`). The Banner's `onRetry` calls `next()` without the `needsClient` guard.
   - Repro: Slack, type an ID and secret, Sign in with a failure, then click "Try again". `signInForReview` calls `oauthListen` first, then `start` goes out with clientId only. The server answers 400 needs_client (servers.ts:701), so the retry can never succeed, and a loopback listener is opened first.
   - Fix: hide or disable Retry for a bring-your-own entry until the secret is retyped, or keep the secret in a ref until Cancel. Add a test.

## Minor
- Closing the dialog while waiting for the browser leaves the loopback listener open until the next listen. The main process closes the old one on the next call, so it is not leaked for good.
- Review-step classes come from the entry table plus the name verb only. A read tool not in `reads` shows "Change" (stricter). This is documented in the handoff.
- The info Banner in the dialog renders a bare dot instead of an icon (see the dark shots). Cosmetic.
- Context7 description is clamped with "..." in the grid. Fine.

## Commands and results
- `pnpm test:scoped --no-e2e` through heavy.sh (log scratchpad r1-scoped.log): server 188/188, protocol 6/6, desktop 65/65 pass.
- Typecheck (log r1-tc.log): `pnpm -C packages/desktop typecheck && tsc --noEmit` in server and protocol. No error output; the && chain finished.
- `electron-vite build`, then `playwright test --project small-dark` and `--project large-light` with my probe spec (log r1-pw-*.log). Both passed, and they wrote the shots in scratchpad/shots/{small-dark,large-light}-*.png. The probe spec is deleted; git status is clean.
- Not run by me: the failure proofs at the parent sha (the heavy queue was 20+ minutes per job). The fixer's proof is recorded in the handoff (log i5a-proof.log) but I have not verified it. This does not change the verdict, which is already "changes".
