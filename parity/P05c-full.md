# P05c iOS coding: PR list and read-only browser tab view

Branch feat/parity-p05c. Rows remote-devices-33 (part: browser, PR views) and git-review-58 (mobile pull requests). P05a (#1533, second pass merged), P05b (#1544) and P30 (#1649) are merged.

## Built
- git-review-58: Work tab > Pull requests. Segmented state filter (open, merged, closed, all), sections "Needs your review / Yours / Others", PR detail (description, head to base, check runs, timeline, per-file diff using the existing patch view, read only), last open list kept on the phone and shown offline, "Work on PR" (picks the approved folder whose name matches the repo, starts a Claude Code session with `pr` = the PR url through the ordinary start route).
- remote-devices-33 (part): Work tab > Bot browsers. Lists Bots with a running browser; opening one shows the current tab as a JPEG about once a second with the address, read only (no input route exists).
- Server: GET /api/pulls, /view, /diff, /review accept a paired iPhone while claude-code "Let a paired phone review code" is on (same gate as P05b). Acting routes stay owner only. New plugin file boathouse-browser/phonepeek.ts: GET /api/boathouse-browser/phone/tabs and /phone/:id/frame (never starts a browser, never touches lastUsed, one frame a second per Bot, halted refuses).

## Left out
- Owner's own tabs that are not handed to a Bot: reason 5, they live only in the desktop's webviews; the server has no screenshot path for them (the relay only serves Bot tabs), and mirroring them would expose every signed-in page to the phone. Needs a desktop to server owner-tab mirror and its own gate; no spike run. Bot tabs the owner handed over do show.
- Streamed live (screencast) frames instead of 1 Hz pictures: not needed for a read-only view.

## Settings added
- boathouse-browser.phoneWatch, toggle, default false ("Let a paired phone watch Bot browsers", labelled not verified on a device).
- Reuses claude-code.phoneReview (default false) for the PR reads.

## Tests
- Kit: PullRequestsTests (list decode, labels, frame decode, start body). Server: boathouse-browser/phonegate.test.ts. xcodebuild generic simulator build succeeded; server typecheck shows only the 17 existing cli-chat/client.test.ts errors.

## QA later
- Paired phone, phoneReview on: PR list loads (gh signed in on the Mac), detail and diff open, offline shows the last list; off: the 403 text names the setting.
- Work on PR starts a session on the PR branch (owner-paired phone; a limited token gets the usual 403 text).
- phoneWatch on, Bot with a browser open: picture refreshes; off: 403 text. Page content can show signed-in pages.
- Not run on a device or the Simulator.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
