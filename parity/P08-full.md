# P08 Diff scopes, options and navigation: remaining rows (feat/parity-p08-rest)

First pass (#1607) built scopes, base picker, options, find, viewed ticks, hide tests, tree, copy path. This pass builds what it left out.

## Built in this pass
- git-review-06: a commit sha (inline code) or a forge `/commit/<sha>` link in a coding transcript reply is a button that opens the Diff view in Commits on that commit (abbreviated shas match the list; a sha outside the branch list is read as it is). Links stay inert text otherwise.
- git-review-07: each file row of the turn Changes card and each edit tool row has "Open in Diff": opens Diff in Turn mode (the turn is found from the rewind point at or after the row) scrolled to that file. New `tab/diffNav.ts` carries the request (same pattern as openFile.ts).
- git-review-11: "Open file" button per diff file (opens it as a file tab); changed images preview inline (existing MediaPreview); on-demand "Load full patch" for a file cut at 200 KB (server routes take `?file=<path>` on branch, worktree, turn and commit diffs and read that one file up to 8 MB).
- settings-misc-24: Diffs defaults in the settings registry: plugin settings diffLayout, diffWrap, diffIgnoreWs, diffContext, diffHideTests, diffColorblind (server defaults and validation in claude-code CODE_SETTINGS), six registry rows `coding.diff-*` rendered on the coding settings page. The toolbar still remembers its own choices per browser; they win once made.
- Cut-patch marker and 409 on no base were done in #1607.

## Left out
- Cmd-click on a commit link to open it in the browser: reason 5, links in worker text are deliberately inert (a hostile worker URL must not be one click from the browser); the sha button is the action.
- Remote (paired computer) diffs forward `?file=`: unverified, the proxy may drop query options like the others.

## Settings added (defaults)
diffLayout stacked, diffWrap off, diffIgnoreWs off, diffContext 3, diffHideTests off, diffColorblind off.

## Tests
Registry pins 159/104 were already stale on build (161/106); now 167/112. New: git.test.ts (only + full patch), diffModel.test.ts (sha parsing).

## QA later
- Click a sha in a reply and a forge commit URL; sha not on the branch; Open in Diff from a Changes card file and from an edit row in an older turn (needs rewind points; unsettled sessions open the latest turn).
- Open file from a diff header; changed PNG preview; a file over 200 KB: Load full patch.
- Settings > coding Diffs rows change a fresh browser's toolbar defaults.
