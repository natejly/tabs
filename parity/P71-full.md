# P71 (rest) Mission step contracts and resume

Branch feat/parity-p71-rest, on top of #1574.

## Built in this pass
- automation-03: per-step real worktree (workspace + baseRef; made under <data root>/mission-worktrees/<mission>, step told to work only there; kept after the step like coding worktrees); per-step model (turn model of the step thread only); per-step time limit (step fails, own Stop not the owner's); plan list shows each step's contract (mode, workspace/worktree, model, limit, returns, wait).
- automation-05: mission_ask options carry a description and requireReason, plus a kind tag; answers record answeredAt, answeredBy and the typed reason; the card (new renderer for missions.ask) has option buttons, a reason box, Withdraw; the Bot reads the reason.
- automation-08: Mission view switch for auto-resume and the next retry time (was API only).
- automation-09: wait step takes waitUntil merged | checks (done when checks pass or fail); PR link in the plan list.
- Settings added: none. Tool schema: 4 more required step params (waitUntil, baseRef, model, timeoutMinutes) and kind on mission_ask.

## Left out
- automation-03 full-access / auto-accept-edits runtime modes: reason 5. Auto-approving a Bot's tools would bypass the owner's approval gate; no spike run, ask and read_only stay.
- automation-03 environment (linked machine) and issue options: reason 4, remote devices / forge packages own them (not verified merged).
- automation-09 pullRequests.comment/act from a plan: Bots already have PR tools in claude-code/forge; no new plan-level actions built.
- automation-08 default-on: kept opt-in per mission (safe default).

## QA later
- Lead plan with new params on a real provider (strict schema accepts nested object options).
- mission_ask card with a requireReason option; step with baseRef in a throwaway repo; timeout; waitUntil checks against a real PR.
