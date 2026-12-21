# QF-C1 review 4 (PR #1770, 442346321)

Verdict: changes.

Checked: gh was not authenticated, so I read the diff with git (origin/build...HEAD) in the worktree. Unit: htmlCsp, officeSandbox, viewerHeader 32/32. e2e feat-html-files-as-pages large-dark after a fresh electron-vite build: run 1 failed (the png upload was still in progress at the 7 s timeout, load), run 2 failed (test body passed, fixture saw console error "Unexpected error while loading URL ... (-3) loading tabspage://...", ERR_ABORTED), run 3 passed 1/1 (WebRTC test passed in run 1). So the spec is updated and green, but flaky; the -3 error likely comes from the net switch re-navigating the guest mid-load.

Blocking:
1. pageDialogs cancelled map not pruned (item not closed). The destroyed hook (cancelHooked) was added inside confirmExternal, but cancelled.set is in confirmFileLink. A guest that only ever used confirmFileLink never gets the hook, so its entry stays forever. The !wc.isDestroyed() guard only covers a cancel after destroy. Fix: hook wc.once('destroyed') in confirmFileLink (or a shared helper called before cancelled.set), and make the wiring test check the hook is in confirmFileLink.
2. will-navigate shut() regression for net-on pages. web.ts nav() calls preventDefault on every file-page navigation except same-token ones (links out open a Browser tab after a prompt, or are dropped). htmlPages.ts also does wc.on('will-navigate', shut) and will-redirect shut. A prevented navigation never commits, so no did-navigate runs and guestNet stays false: a net-on page loses its internet and UDP until reload after any link click, location= or cancelled link prompt. Fails closed, but it is a functional regression with no test. Fix: shut only on did-start-navigation (it does not fire for prevented navigations; if the gap before it matters, shut in will-navigate and restore the prior state on did-stop-loading/did-fail-load or when the event is defaultPrevented), and add a test: net-on page, click a link, still has network.

Minor:
- The swap test is a state-machine unit test plus regex wiring on source; no behaviour test of net-on replaced by net-off. The e2e only covers an edit reload after the page had its internet.
- Navigations that start and never commit (204, download blocked, did-fail-load) leave the guest shut too (same cause as 2).
- e2e spec flake (-3 console error, slow upload timeout); not caused by the fix as far as I can tell.

Bypasses tried by reading: net-on to net-off swap (closed by start/commit), unknown guest id (false), redirect (will-redirect shuts). No probe files added; git status clean.
