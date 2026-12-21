# P05b iOS coding: diff and file review (second pass)

Branch feat/parity-p05b-rest. Row remote-devices-33 (part: diff and file review).

## Checked in origin/build (first PR #1544, verified in code)
Scope picker (all/commit/turn), changed-file list, patch view, Files read view, inline comments sent through /send: all present (ios/Boathouse/Views/Work/CodeReviewView.swift, BoathouseKit CodeReview.swift).

## Built in this pass
- remote-devices-33 (part): the owner gate DECISIONS asks for on files opened to other devices. New claude-code plugin setting "Let a paired phone review code" (phoneReview, default off). While off, a paired iPhone gets 403 on GET diff, checkpoints, diff/turn, commits, diff/commit, files and file (the routes #1544 opened); the home device is unaffected. file/range and file/raw were already phone-readable before #1544 and are unchanged.

## Left out
- remote-devices-33 review guide on the phone: reason 1, DECISIONS keeps it owner-only (routes.review.ts denyNonOwner: it calls a model); not in the package Build line.
- Server-side anchoring of comments by diff position: not in the package Build line (comments go as one quoted message, as designed).

## Settings added
claude-code.phoneReview, toggle, default false.

## QA later
- Settings > Claude Code: toggle appears; off: iPhone Review/Files show the 403 text; on: they load; secret files still locked.
- Pre-existing on base, not this PR: routeclass.test fails (duplicate GET /sessions/:id/prs), viewroutes.test "owner shell registry" lists projectfile.ts.
